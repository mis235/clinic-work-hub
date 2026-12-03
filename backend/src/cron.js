import { runBackup, backupDue } from "./backup.js";
import cron from "node-cron";
import db from "./db.js";
import { withFines } from "./routes/fines.js";
import { refreshLive, refreshHeavy } from "./routes/liveNumbers.js";
import { pushMonth } from "./attendanceSheet.js";
import { stampPayslip, syncLateFines } from "./routes/leave.js";
import { autoMarkLeave } from "./routes/attendance.js";
import { staffMessagesOn } from "./engage.js";
import { sendEmail, isEmailConfigured, payslipCc } from "./email.js";
import { syncChecklistSheet, pushMissing } from "./routes/shiftChecklist.js";
import { generatePayslipPdf, computeNet } from "./payslip-pdf.js";
import { randomUUID } from "node:crypto";
import { pullDashboard } from "./routes/clinicAi.js";
import { runAutoMessages } from "./routes/autoMessages.js";


/**
 * Generates and emails this month's payslip for every employee with a pay
 * profile. Designed to be safe to run more than once for the same month —
 * INSERT OR REPLACE means re-running just regenerates the same period's slip
 * rather than duplicating it.
 */
export async function runMonthlyPayroll() {
  const period = new Date().toISOString().slice(0, 7); // 'YYYY-MM'
  const payDate = new Date().toISOString().slice(0, 10);
  const profiles = db.prepare("SELECT * FROM pay_profiles").all();
  const results = [];

  for (const baseProfile of profiles) {
    const profile = withFines(baseProfile, period);
    const user = db.prepare("SELECT * FROM users WHERE id = ?").get(profile.user_id);
    const company = db.prepare("SELECT * FROM companies WHERE id = ?").get(profile.company_id);
    if (!user || !company) continue;

    const netPayable = computeNet(profile);
    const id = randomUUID();
    db.prepare(
      `INSERT OR REPLACE INTO payslips
       (id, user_id, company_id, pay_period, pay_date, basic_salary, leave_bonus, overtime, other_allowances, pf, tds, other_deductions, retention, net_payable, incentive, arrears)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(id, user.id, company.id, period, payDate,
      profile.basic_salary, profile.leave_bonus, profile.overtime, profile.other_allowances,
      profile.pf, profile.tds, profile.other_deductions, profile.retention, netPayable, profile.incentive || 0, profile.arrears || 0);

    stampPayslip(id, profile);
    const payslip = db.prepare("SELECT * FROM payslips WHERE id = ?").get(id);
    const pdfPath = generatePayslipPdf({
      company,
      employee: { name: user.name, employeeCode: profile.employee_code, position: profile.position, pan: profile.pan, phone: user.phone, joinedAt: user.joined_at },
      payslip,
    });
    db.prepare("UPDATE payslips SET pdf_path = ? WHERE id = ?").run(pdfPath, id);

    if (isEmailConfigured() && user.email) {
      try {
        await sendEmail({
          to: user.email,
          cc: payslipCc(),
        subject: `Payslip — ${period} — ${company.name}`,
          html: `<p>Hi ${user.name},</p><p>Please find attached your payslip for ${period} from ${company.name}.</p>`,
          attachments: [{ filename: pdfPath.split("/").pop(), path: pdfPath }],
        });
        db.prepare("UPDATE payslips SET emailed_at = datetime('now') WHERE id = ?").run(id);
      } catch (err) {
        db.prepare("UPDATE payslips SET email_error = ? WHERE id = ?").run(err.message, id);
      }
    }
    results.push({ userId: user.id, period, netPayable });
  }
  return results;
}

/**
 * Emails each active staff member (who has an email on file) their currently
 * open tasks. Skips anyone with zero open tasks -- nobody needs an empty
 * checklist email.
 */
export async function runDailyChecklistDigest() {
  if (!isEmailConfigured()) return { sent: 0, skipped: "email not configured" };

  const users = db.prepare("SELECT * FROM users WHERE active = 1 AND email IS NOT NULL").all();
  let sent = 0;
  for (const user of users) {
    const openTasks = db
      .prepare("SELECT title, category, due_date FROM tasks WHERE user_id = ? AND status != 'done' ORDER BY due_date")
      .all(user.id);
    if (openTasks.length === 0) continue;

    const rows = openTasks
      .map((t) => `<li>${t.title}${t.category ? ` <em>(${t.category})</em>` : ""}${t.due_date ? ` — due ${new Date(t.due_date).toLocaleString()}` : ""}</li>`)
      .join("");
    if (!staffMessagesOn()) continue; // staff messages are paused
    try {
      await sendEmail({
        to: user.email,
        subject: `Today's checklist — ${user.name}`,
        html: `<p>Hi ${user.name},</p><p>Here's what's still open on your checklist:</p><ul>${rows}</ul>`,
      });
      sent++;
    } catch {
      // Non-fatal — one failed email shouldn't stop the rest of the batch.
    }
  }
  return { sent, total: users.length };
}

/**
 * Registers the actual cron schedules. Call once at server startup.
 * Disabled entirely when DISABLE_CRON=true (used by the automated test
 * suite so tests never accidentally trigger real emails).
 */
export function startScheduledJobs() {
  if (process.env.DISABLE_CRON === "true") return;

  // Daily backup at the time chosen in System & Backups (default 6:30 pm). Checked every 10 minutes and shortly after
  // start-up, so if the computer was off at that time the backup runs as soon as it is on again.
  const backupIfDue = () => { if (backupDue()) runBackup().catch((e) => console.error("Backup failed:", e)); };
  cron.schedule("*/10 * * * *", backupIfDue);
  setTimeout(backupIfDue, 15000).unref();

  // Pull the old Google sheet's checklist log into the app every 2 minutes (only does anything once a sheet link is saved).
  cron.schedule("30 23 * * *", () => { try { syncLateFines(new Date(Date.now() + 19800000).toISOString().slice(0, 7)); } catch (e) { console.error("Late fines:", e.message); } }, { timezone: "Asia/Kolkata" });
  // Every night at 11:45 pm: people nobody marked (and who never checked in) become "Leave" for that day. Catch-up for the last
  // 7 days shortly after start-up, in case the computer was off. See autoMarkLeave() for the safeguards.
  const ist = (n = 0) => new Date(Date.now() + 19800000 - n * 86400000).toISOString().slice(0, 10);
  const nightlyLeave = () => { try { autoMarkLeave(ist(), { allowToday: true }); syncLateFines(ist().slice(0, 7)); } catch (e) { console.error("Auto leave:", e.message); } };
  cron.schedule("45 23 * * *", nightlyLeave, { timezone: "Asia/Kolkata" });
  setTimeout(() => { try { for (let n = 1; n <= 7; n++) autoMarkLeave(ist(n)); } catch (e) { console.error("Auto leave catch-up:", e.message); } }, 25000).unref();
  cron.schedule("*/10 * * * *", () => { pushMonth(ist().slice(0, 7)).catch(() => {}); }, { timezone: "Asia/Kolkata" });
  cron.schedule("*/10 * * * *", () => { refreshLive().catch(() => {}); }, { timezone: "Asia/Kolkata" });
  cron.schedule("7 * * * *", () => { refreshHeavy().catch(() => {}); }, { timezone: "Asia/Kolkata" });
  cron.schedule("*/2 * * * *", () => { syncChecklistSheet().catch((e) => console.error("Checklist sync failed:", e.message)); });
  setTimeout(() => syncChecklistSheet().catch(() => {}), 20000).unref();
  // App checklists that did not reach the Google Sheet (Google was slow, link saved later…) are sent again every 10 minutes.
  cron.schedule("*/10 * * * *", () => { pushMissing(ist(7), ist()).catch(() => {}); }, { timezone: "Asia/Kolkata" });

  cron.schedule("* * * * *", () => { try { runAutoMessages(); } catch (e) { console.error("Auto messages:", e.message); } }, { timezone: "Asia/Kolkata" });

  cron.schedule("*/20 * * * *", () => { pullDashboard().catch(() => {}); }, { timezone: "Asia/Kolkata" });   // patient dashboard follows its Drive file

  const payrollSchedule = process.env.PAYROLL_CRON || "0 9 1 * *"; // 9am on the 1st of each month
  const digestSchedule = process.env.CHECKLIST_DIGEST_CRON || "0 8 * * *"; // 8am daily

  cron.schedule(payrollSchedule, () => {
    runMonthlyPayroll().catch((err) => console.error("Monthly payroll job failed:", err));
  });

  cron.schedule(digestSchedule, () => {
    runDailyChecklistDigest().catch((err) => console.error("Checklist digest job failed:", err));
  });

  console.log(`Scheduled jobs registered: payroll="${payrollSchedule}", checklist digest="${digestSchedule}"`);
}
