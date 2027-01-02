import { Router } from "express";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import db from "../db.js";
import { withFines } from "./fines.js";
import { stampPayslip } from "./leave.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { generatePayslipPdf, computeNet } from "../payslip-pdf.js";
import { sendEmail, isEmailConfigured, payslipSendOn, setPayslipSendOn, payslipCc, friendlyMailError } from "../email.js";
import { accessFor } from "../access.js";

const router = Router();

// GET /api/payroll/companies is served by routes/companies.js — this file is payslips/profiles only.

// GET /api/payroll/profile/:userId — admin: any profile. Staff: only their own.
router.get("/profile/:userId", requireAuth, (req, res) => {
  if (req.user.userId !== req.params.userId) {
    const granted = db
      .prepare(`SELECT p.action FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?`)
      .all(req.user.roleId).map((r) => r.action);
    if (!granted.includes("payroll:manage")) return res.status(403).json({ error: "Not authorized" });
  }
  const profile = db.prepare("SELECT * FROM pay_profiles WHERE user_id = ?").get(req.params.userId);
  res.json(profile || null);
});

// POST /api/payroll/profile — admin sets/updates a user's recurring pay structure
router.post("/profile", requireAuth, requirePermission("payroll:manage"), (req, res) => {
  const { userId, companyId, employeeCode, position, pan, basicSalary, leaveBonus, overtime, otherAllowances, pf, tds, otherDeductions, retention, incentive, arrears } = req.body || {};
  if (!userId || !companyId) return res.status(400).json({ error: "userId and companyId are required" });
  db.prepare(
    `INSERT INTO pay_profiles (user_id, company_id, employee_code, position, pan, basic_salary, leave_bonus, overtime, other_allowances, pf, tds, other_deductions, retention, incentive, arrears, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
     ON CONFLICT(user_id) DO UPDATE SET
       company_id=excluded.company_id, employee_code=excluded.employee_code, position=excluded.position, pan=excluded.pan,
       basic_salary=excluded.basic_salary, leave_bonus=excluded.leave_bonus, overtime=excluded.overtime,
       other_allowances=excluded.other_allowances, pf=excluded.pf, tds=excluded.tds,
       other_deductions=excluded.other_deductions, retention=excluded.retention, incentive=excluded.incentive, arrears=excluded.arrears, updated_at=datetime('now')`
  ).run(userId, companyId, employeeCode || null, position || null, pan || null,
    basicSalary || 0, leaveBonus || 0, overtime || 0, otherAllowances || 0, pf || 0, tds || 0, otherDeductions || 0, retention || 0, incentive || 0, arrears || 0);
  res.json({ ok: true });
});

// PUT /api/payroll/profile/:userId/details — pay type, pay rate, PAN and bank details (admin or HR). Does not touch salary figures.
router.put("/profile/:userId/details", requireAuth, (req, res) => {
  if (!accessFor(req.user.userId, req.user.roleName).isHr) return res.status(403).json({ error: "Only the admin or HR can change pay and bank details" });
  const id = req.params.userId;
  if (!db.prepare("SELECT 1 FROM users WHERE id = ?").get(id)) return res.status(404).json({ error: "Staff member not found" });
  const b = req.body || {}, t = (v, n = 80) => (v == null || String(v).trim() === "" ? null : String(v).trim().slice(0, n));
  const payType = t(b.payType, 10); if (payType && !["monthly", "daily", "hourly"].includes(payType)) return res.status(400).json({ error: "Pay type must be monthly, daily or hourly" });
  const rate = b.payRate === "" || b.payRate == null ? null : Number(b.payRate);
  if (rate != null && (!Number.isFinite(rate) || rate < 0)) return res.status(400).json({ error: "Pay rate must be a number" });
  const pan = t(b.pan, 10)?.toUpperCase() || null; if (pan && !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return res.status(400).json({ error: "PAN looks wrong. It should be like ABCDE1234F" });
  const ifsc = t(b.ifsc, 11)?.toUpperCase() || null; if (ifsc && !/^[A-Z]{4}0[A-Z0-9]{6}$/.test(ifsc)) return res.status(400).json({ error: "IFSC looks wrong. It should be like HDFC0001234" });
  const acct = t(b.accountNumber, 20)?.replace(/\s+/g, "") || null; if (acct && !/^\d{6,20}$/.test(acct)) return res.status(400).json({ error: "Account number should be digits only (6 to 20)" });
  if (!db.prepare("SELECT 1 FROM pay_profiles WHERE user_id = ?").get(id)) {
    const co = db.prepare("SELECT id FROM companies ORDER BY rowid LIMIT 1").get();
    if (!co) return res.status(400).json({ error: "Add a company under Payroll first" });
    db.prepare("INSERT INTO pay_profiles (user_id, company_id) VALUES (?, ?)").run(id, co.id);
  }
  db.prepare("UPDATE pay_profiles SET pay_type=?, pay_rate=?, pan=?, bank_name=?, account_holder=?, account_number=?, ifsc=?, branch=?, updated_at=datetime('now') WHERE user_id=?")
    .run(payType, rate, pan, t(b.bankName), t(b.accountHolder), acct, ifsc, t(b.branch), id);
  res.json({ ok: true });
});

// GET /api/payroll/profiles — admin: list every employee's pay profile (for the payroll admin screen)
router.get("/profiles", requireAuth, requirePermission("payroll:manage"), (req, res) => {
  const rows = db.prepare(
    `SELECT pp.*, u.name, u.email FROM pay_profiles pp JOIN users u ON u.id = pp.user_id ORDER BY u.name`
  ).all();
  res.json(rows);
});


export async function generateOneSlip({ profile: baseProfile, period, payDate, adminUserId, sendNow }) {
  const profile = withFines(baseProfile, period); // this month's fines come off the payslip
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(profile.user_id);
  const company = db.prepare("SELECT * FROM companies WHERE id = ?").get(profile.company_id);
  const netPayable = computeNet(profile);
  const id = randomUUID();
  const before = db.prepare("SELECT published_at, emailed_at FROM payslips WHERE user_id = ? AND pay_period = ?").get(user.id, period);

  db.prepare(
    `INSERT OR REPLACE INTO payslips
     (id, user_id, company_id, pay_period, pay_date, basic_salary, leave_bonus, overtime, other_allowances, pf, tds, other_deductions, retention, net_payable, incentive, arrears)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, user.id, company.id, period, payDate,
    profile.basic_salary, profile.leave_bonus, profile.overtime, profile.other_allowances,
    profile.pf, profile.tds, profile.other_deductions, profile.retention, netPayable, profile.incentive || 0, profile.arrears || 0);

  stampPayslip(id, profile);
  db.prepare("UPDATE payslips SET fines_amount = ? WHERE id = ?").run(profile.fines || 0, id);
  if (before?.published_at) db.prepare("UPDATE payslips SET published_at = ?, emailed_at = ? WHERE id = ?").run(before.published_at, before.emailed_at, id);
  const payslip = db.prepare("SELECT * FROM payslips WHERE id = ?").get(id);
  const pdfPath = generatePayslipPdf({
    company,
    employee: { name: user.name, employeeCode: profile.employee_code, position: profile.position, pan: profile.pan, phone: user.phone, joinedAt: user.joined_at },
    payslip,
  });
  db.prepare("UPDATE payslips SET pdf_path = ? WHERE id = ?").run(pdfPath, id);

  if (sendNow) db.prepare("UPDATE payslips SET published_at = COALESCE(published_at, datetime('now')) WHERE id = ?").run(id); // visible in the staff login
  if (sendNow && user.email) {
    try {
      await sendEmail({
        to: user.email,
        cc: payslipCc(),
        subject: `Payslip — ${period} — ${company.name}`,
        html: `<p>Hi ${user.name},</p><p>Please find attached your payslip for ${period} from ${company.name}.</p>`,
        attachments: [{ filename: pdfPath.split("/").pop(), path: pdfPath }],
      });
      db.prepare("UPDATE payslips SET emailed_at = datetime('now'), email_error = NULL WHERE id = ?").run(id);
    } catch (err) {
      db.prepare("UPDATE payslips SET email_error = ? WHERE id = ?").run(friendlyMailError(err), id);
    }
  }

  return db.prepare("SELECT * FROM payslips WHERE id = ?").get(id);
}

/** Rebuild an existing payslip for this person and month from the latest fines, leave and attendance (no email). Does nothing if no slip exists. */
export function refreshSlip(userId, period) {
  const slip = db.prepare("SELECT id, pay_date FROM payslips WHERE user_id = ? AND pay_period = ?").get(userId, period);
  const profile = db.prepare("SELECT * FROM pay_profiles WHERE user_id = ?").get(userId);
  if (!slip || !profile) return null;
  return generateOneSlip({ profile, period, payDate: slip.pay_date, sendNow: false });
}

// POST /api/payroll/generate — admin triggers generation for one or all employees for a given month.
// body: { period: 'YYYY-MM', userId?: string (omit for all), sendEmail?: boolean }
router.post("/generate", requireAuth, requirePermission("payroll:manage"), async (req, res) => {
  const { period, userId } = req.body || {};
  const shouldSend = false; // nothing is emailed when payslips are prepared; staff get them only when someone presses Send
  if (!period || !/^\d{4}-\d{2}$/.test(period)) return res.status(400).json({ error: "period must be 'YYYY-MM'" });

  const profiles = userId
    ? [db.prepare("SELECT * FROM pay_profiles WHERE user_id = ?").get(userId)].filter(Boolean)
    : db.prepare("SELECT * FROM pay_profiles").all();

  if (profiles.length === 0) return res.status(400).json({ error: "No matching pay profile(s) found" });
  if (shouldSend && !isEmailConfigured()) {
    return res.status(503).json({ error: "Email is not set up yet. Open System & Backups → Email settings first." });
  }

  const payDate = new Date().toISOString().slice(0, 10);
  const results = [];
  for (const profile of profiles) {
    const slip = await generateOneSlip({ profile, period, payDate, adminUserId: req.user.userId, sendNow: !!shouldSend });
    results.push(slip);
  }
  res.status(201).json(results);
});

// The master switch for sending payslips (starts OFF).
router.get("/send-switch", requireAuth, requirePermission("payroll:manage"), (req, res) => res.json({ on: payslipSendOn() }));
router.post("/send-switch", requireAuth, requirePermission("payroll:manage"), (req, res) => { setPayslipSendOn(!!req.body?.on); res.json({ on: payslipSendOn() }); });

// POST /api/payroll/:id/send — (re)email one payslip to its owner, copying accounts and COO.
router.post("/:id/send", requireAuth, requirePermission("payroll:manage"), async (req, res) => {
  const slip = db.prepare("SELECT * FROM payslips WHERE id = ?").get(req.params.id);
  if (!slip) return res.status(404).json({ error: "Payslip not found" });
  if (!slip.pdf_path || !fs.existsSync(slip.pdf_path)) return res.status(404).json({ error: "PDF not found. Prepare the payslip again." });
  if (!payslipSendOn()) return res.status(403).json({ error: "Payslip sending is OFF. Turn it ON at the top of the Payroll page when you are ready to send." });
  // Step 1: put it in the staff member's own login (this is the "sent" step)
  db.prepare("UPDATE payslips SET published_at = COALESCE(published_at, datetime('now')) WHERE id = ?").run(slip.id);
  const user = db.prepare("SELECT name, email FROM users WHERE id = ?").get(slip.user_id), company = db.prepare("SELECT name FROM companies WHERE id = ?").get(slip.company_id);
  // Step 2: email it (with the copy to accounts and COO) if email is ready
  if (!isEmailConfigured()) return res.json({ ok: true, published: true, emailed: false, warning: "Now in their login. The email did not go because email is not set up yet (System & Backups → Email settings)." });
  if (!user?.email) return res.json({ ok: true, published: true, emailed: false, warning: `Now in ${user?.name || "their"} login. No email address on their profile, so no email went. Add it in Staff Profiles → Edit.` });
  try {
    await sendEmail({ to: user.email, cc: payslipCc(), subject: `Payslip — ${slip.pay_period} — ${company?.name || "Clinic"}`, html: `<p>Hi ${user.name},</p><p>Please find attached your payslip for ${slip.pay_period} from ${company?.name || "the clinic"}.</p>`, attachments: [{ filename: slip.pdf_path.split("/").pop(), path: slip.pdf_path }] });
    db.prepare("UPDATE payslips SET emailed_at = datetime('now'), email_error = NULL WHERE id = ?").run(slip.id);
    res.json({ ok: true, published: true, emailed: true, to: user.email });
  } catch (err) { const m = friendlyMailError(err); db.prepare("UPDATE payslips SET email_error = ? WHERE id = ?").run(m, slip.id); res.json({ ok: true, published: true, emailed: false, warning: `Now in their login, but the email did not go: ${m}` }); }
});

// PUT /api/payroll/:id — edit a generated payslip (amounts and the details printed on it), rebuild the PDF. Admin / payroll only.
const NUM = ["basic_salary", "leave_bonus", "overtime", "other_allowances", "incentive", "arrears", "pf", "tds", "retention"];
router.put("/:id", requireAuth, requirePermission("payroll:manage"), (req, res) => {
  const slip = db.prepare("SELECT * FROM payslips WHERE id = ?").get(req.params.id);
  if (!slip) return res.status(404).json({ error: "Payslip not found" });
  const b = req.body || {}, next = { ...slip };
  for (const k of NUM) if (b[k] !== undefined) { const v = Number(b[k] === "" ? 0 : b[k]); if (!Number.isFinite(v) || v < 0) return res.status(400).json({ error: `${k.replace(/_/g, " ")} must be a number` }); next[k] = v; }
  if (b.lop_amount !== undefined || b.other_deductions !== undefined) {
    const fin = Number(slip.fines_amount || 0), lop = Number(b.lop_amount ?? slip.lop_amount ?? 0), oth = Number(b.other_deductions ?? Math.max(0, (slip.other_deductions || 0) - (slip.lop_amount || 0) - fin));
    if (![lop, oth].every((v) => Number.isFinite(v) && v >= 0)) return res.status(400).json({ error: "Deductions must be numbers" });
    next.lop_amount = lop; next.other_deductions = oth + lop + fin;
  }
  let info = {}; try { info = JSON.parse(slip.info_json || "{}"); } catch { /* ignore */ }
  for (const k of ["name", "employeeCode", "position", "pan", "joinedAt", "phone", "payDate", "payPeriod", "title"]) if (typeof b.info?.[k] === "string") info[k] = b.info[k].trim().slice(0, 120);
  next.net_payable = computeNet(next);
  db.prepare(`UPDATE payslips SET ${NUM.map((k) => `${k}=?`).join(", ")}, other_deductions=?, lop_amount=?, net_payable=?, info_json=?, emailed_at=NULL WHERE id=?`)
    .run(...NUM.map((k) => next[k] || 0), next.other_deductions || 0, next.lop_amount || 0, next.net_payable, JSON.stringify(info), slip.id);
  const fresh = db.prepare("SELECT * FROM payslips WHERE id = ?").get(slip.id);
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(fresh.user_id), company = db.prepare("SELECT * FROM companies WHERE id = ?").get(fresh.company_id);
  const prof = db.prepare("SELECT * FROM pay_profiles WHERE user_id = ?").get(fresh.user_id) || {};
  const pdfPath = generatePayslipPdf({ company, employee: { name: user.name, employeeCode: prof.employee_code, position: prof.position, pan: prof.pan, phone: user.phone, joinedAt: user.joined_at }, payslip: fresh });
  db.prepare("UPDATE payslips SET pdf_path = ? WHERE id = ?").run(pdfPath, slip.id);
  res.json(db.prepare("SELECT * FROM payslips WHERE id = ?").get(slip.id));
});

// DELETE /api/payroll/:id — remove one month's payslip (admin / payroll only). The staff member stops seeing it; nothing is emailed.
router.delete("/:id", requireAuth, requirePermission("payroll:manage"), (req, res) => {
  const slip = db.prepare("SELECT * FROM payslips WHERE id = ?").get(req.params.id);
  if (!slip) return res.status(404).json({ error: "Payslip not found" });
  db.prepare("DELETE FROM payslips WHERE id = ?").run(slip.id);
  try { if (slip.pdf_path && fs.existsSync(slip.pdf_path)) fs.unlinkSync(slip.pdf_path); } catch { /* the record is gone; a leftover file is harmless */ }
  res.json({ ok: true });
});

// GET /api/payroll — own payslips, or all with payroll:view_all
router.get("/", requireAuth, (req, res) => {
  const granted = db
    .prepare(`SELECT p.action FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?`)
    .all(req.user.roleId).map((r) => r.action);

  const rows = granted.includes("payroll:view_all")
    ? db.prepare(`SELECT ps.*, u.name AS user_name, c.name AS company_name FROM payslips ps JOIN users u ON u.id = ps.user_id JOIN companies c ON c.id = ps.company_id ORDER BY ps.pay_period DESC`).all()
    : db.prepare(`SELECT ps.*, c.name AS company_name FROM payslips ps JOIN companies c ON c.id = ps.company_id WHERE ps.user_id = ? AND ps.published_at IS NOT NULL ORDER BY ps.pay_period DESC`).all(req.user.userId);
  res.json(rows);
});

// GET /api/payroll/:id/pdf — download, permission-checked (own slip or payroll:view_all)
router.get("/:id/pdf", requireAuth, (req, res) => {
  const slip = db.prepare("SELECT * FROM payslips WHERE id = ?").get(req.params.id);
  if (!slip) return res.status(404).json({ error: "Payslip not found" });
  if (slip.user_id !== req.user.userId) {
    const granted = db
      .prepare(`SELECT p.action FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?`)
      .all(req.user.roleId).map((r) => r.action);
    if (!granted.includes("payroll:view_all")) return res.status(403).json({ error: "Not authorized" });
  } else if (!slip.published_at && !db.prepare("SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.action = 'payroll:manage'").get(req.user.roleId)) {
    return res.status(404).json({ error: "Payslip not found" }); // still a draft, not sent to the staff member yet
  }
  if (!slip.pdf_path || !fs.existsSync(slip.pdf_path)) return res.status(404).json({ error: "PDF not found on disk" });
  res.download(slip.pdf_path);
});

export default router;
