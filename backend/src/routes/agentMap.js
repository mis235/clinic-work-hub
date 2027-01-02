// AI Agents: one map of every automation in the clinic, what each one does, and whether it is really running.
// "job" agents run here: at the chosen time the app works out the live count and gives the chosen person one task with the steps.
//   They never call, message or store a patient. Staff do that part and mark the task done.
// "system" agents are features this app already runs. "outside" agents run in another tool (Sarvam, Claude) that this app cannot see.
import { Router } from "express";
import { randomUUID } from "node:crypto";
import db from "../db.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { requireLeadership } from "../access.js";
import { listBackups } from "../backup.js";
import { notifyUser, staffMessagesOn } from "../engage.js";

db.exec(`CREATE TABLE IF NOT EXISTS agent_jobs (
  agent_id TEXT PRIMARY KEY, active INTEGER NOT NULL DEFAULT 0, owner_id TEXT REFERENCES users(id) ON DELETE SET NULL, send_time TEXT NOT NULL,
  weekdays TEXT NOT NULL DEFAULT '1,2,3,4,5,6', last_run TEXT, last_note TEXT, set_by TEXT REFERENCES users(id) ON DELETE SET NULL
);
CREATE TABLE IF NOT EXISTS agent_runs (
  id INTEGER PRIMARY KEY AUTOINCREMENT, agent_id TEXT NOT NULL, run_date TEXT NOT NULL, task_id TEXT, note TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_agent_runs ON agent_runs(agent_id, run_date);`);

const ist = (back = 0) => { const d = new Date(Date.now() + 19800000 - back * 86400000); return { date: d.toISOString().slice(0, 10), hhmm: d.toISOString().slice(11, 16), dow: d.getUTCDay() }; };
const setting = (k) => db.prepare("SELECT value FROM app_settings WHERE key = ?").get(k)?.value || "";
const json = (k) => { try { return JSON.parse(setting(k) || "null"); } catch { return null; } };
const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");

// ---- live figures: totals only, null when the source is not connected ----
const FIG = {
  notReached: (l) => l?.leads && { n: l.leads.byStatus.filter((s) => /not rec|no answer|busy|not reach|unreach|rnr/i.test(s.k)).reduce((a, s) => a + s.n, 0), label: "leads marked not reached" },
  newLeads: (l) => l?.leads && { n: l.leads.last14.at(-2)?.n ?? 0, label: "new leads yesterday" },
  suggested: (l) => l?.suggested && { n: l.suggested.pending, label: "suggested procedures not done yet" },
  pending: (l) => l?.revenue && { n: l.revenue.pendingAll, text: inr(l.revenue.pendingAll), label: "payments pending" },
};
const figure = (key, live) => (key && FIG[key](live)) || null;

const job = (id, name, time, does, steps, extra = {}) => ({ id, name, kind: "job", time, does, steps, ...extra });
export const DEPARTMENTS = [
  { id: "front", name: "Front desk", agents: [
    { id: "first-call", name: "First call to new leads", kind: "outside", tool: "Sarvam", does: "Calls each new lead, asks what they need and their preferred time.",
      steps: ["A lead fills in the form and TeleCRM saves it", "Sarvam calls in Telugu, Hindi or English", "It notes the request and a preferred time", "The front office checks the calendar and confirms the slot"],
      need: "This app cannot see Sarvam yet. Check its calls in Sarvam or TeleCRM.", human: "Only the front office confirms a slot." },
    job("lead-callback", "Lead call-back", "10:30", "Gives one person the leads the first call could not reach.",
      ["Open TeleCRM and filter leads marked not received or busy", "Call each one, newest first", "Update the status and the next date", "Leave anyone who said do not call"], { fig: "notReached", human: "Staff make the calls." }),
    job("missed-calls", "Missed calls and WhatsApp", "12:30", "Makes sure every missed call, WhatsApp and Instagram message gets a reply.",
      ["Check missed calls on all clinic phones", "Reply to open WhatsApp and Instagram messages", "Add new enquiries to TeleCRM with their source", "Pass medical questions to the doctor"], { human: "Staff reply. Medical questions go to the doctor." }),
  ] },
  { id: "visits", name: "Visits and no-shows", agents: [
    job("reminders", "Visit reminders", "09:30", "Starts the reminder calls for everyone booked today and tomorrow.",
      ["Open the appointment list", "Call or message each patient to confirm", "Mark confirmed, late, cancelled or no answer", "Tell the doctor about cancellations and late patients"], { human: "Staff make the calls." }),
    job("no-shows", "No-show follow-up", "18:00", "Follows up today's missed visits the same day.",
      ["List everyone who did not come today", "Call to ask the reason and offer a new slot", "Update the No Show Patients tab of the follow-up tracker", "Offer the freed slots to waiting patients"], { human: "Staff make the calls." }),
    job("next-day", "Next-day list", "19:00", "Gets tomorrow ready before the clinic closes.",
      ["Finish tomorrow's appointment list", "Enter it in HealthPlix", "Share the procedure list with the stock controller", "Flag overbooked times to the manager"], { human: "Staff check the list." }),
  ] },
  { id: "follow", name: "Follow-ups", agents: [
    job("due-visits", "Patients due to return", "11:00", "Works through the follow-up queue a little every day.",
      ["Open the Outbound Calling Queue", "Filter by next follow-up date: today or earlier", "Call, and set the next date for each", "Book those who want a slot"], { human: "Staff make the calls." }),
    job("suggested", "Suggested, not done", "15:00", "Reviews procedures the doctor suggested that have not happened.",
      ["Open the suggested procedures sheet", "Ask the doctor if it is still advised where more than 3 months have passed", "Ask the patient once if they have questions", "Record the answer. Do not press and do not offer discounts"], { fig: "suggested", human: "The doctor decides what is still advised." }),
    job("packages", "Package sessions due", "11:30", "Spots patients whose next package session is due.",
      ["Open the package sheet and sort by next due date", "Call patients due this week", "Book the next session", "Mark sessions already completed"], { human: "Staff make the calls." }),
  ] },
  { id: "care", name: "Treatment care", agents: [
    job("aftercare", "Aftercare check", "16:00", "Checks on patients three days after a procedure.",
      ["List procedures done three days ago", "Call and ask how the skin is", "Burning, blisters, swelling or fever: tell the doctor at once", "Note the answer in the patient's record"], { human: "Any reaction goes straight to the doctor." }),
    job("doctor-questions", "Questions for the doctor", "13:30", "Collects patients' medical questions into one list for the doctor.",
      ["Gather open medical questions from calls and messages", "Give the doctor one list", "Send back the doctor's answers, word for word", "Close each question"], { human: "Only the doctor answers medical questions." }),
  ] },
  { id: "billing", name: "Billing", agents: [
    job("payments", "Pending payments", "12:00", "Keeps pending balances from being forgotten.",
      ["Open the invoices sheet and filter Pending", "Check the amount with the bill before calling", "Remind the patient politely, once a week at most", "Record the payment and the date"], { fig: "pending", human: "Staff check each amount first.", weekdays: "1" }),
    job("daily-close", "Daily sales match", "20:00", "Matches the day's cash, card and UPI to the bills.",
      ["Total cash, card and UPI", "Match them to clinic and pharmacy bills", "Write down any difference and why", "Hand over the cash sheet"], { human: "Accounts signs off." }),
    { id: "register", name: "Register to sheet", kind: "outside", tool: "Claude", does: "Reads photos of the daily register and fills the Google Sheet.",
      steps: ["Staff photograph the day's register pages", "Claude types the rows into the sheet", "It compares them with the book's day-end totals", "Differences are listed for staff to check"],
      need: "Start it from Claude with the register photos.", human: "Staff check any difference." },
  ] },
  { id: "feedback", name: "Feedback", agents: [
    job("feedback", "Feedback call", "17:00", "Asks every patient seen yesterday the same short question.",
      ["Call everyone seen yesterday, not only happy patients", "Ask: how was your visit, and what should we do better?", "Unhappy patients go to the manager the same day", "Never post a patient's words, photo or name"], { human: "The manager handles complaints." }),
  ] },
  { id: "ops", name: "Clinic operations", agents: [
    { id: "attendance", name: "Attendance and leave", kind: "system", does: "Marks attendance, works out late fines and fills in leave every night.",
      steps: ["Staff punch in at the clinic phone", "Late marks are worked out from the roster", "At 11:45 pm unmarked people become leave", "HR corrects anything wrong"], human: "HR can change any mark.", view: "Attendance" },
    { id: "checklists", name: "Checklist reminders", kind: "system", does: "Reminds people who have not submitted their shift checklist or finished their tasks.",
      steps: ["Checks submissions at the set time", "Finds who still has something open", "Reminds only those people"], human: "HR writes the wording.", view: "Auto Messages" },
    job("stock", "Stock and next-day trays", "18:30", "Checks stock and prepares tomorrow's consumables.",
      ["Read tomorrow's procedure list", "Check tips, trays and consumables for each", "List anything low or finished for pharmacy", "Post a photo of the prepared trays"], { human: "Pharmacy approves orders." }),
    { id: "backup", name: "Nightly backup", kind: "system", does: "Saves a copy of this app's data every day.", steps: ["Copies the database at the set time", "Keeps recent copies", "Sends one to Google Drive when connected"], view: "System" },
  ] },
  { id: "marketing", name: "Marketing", agents: [
    { id: "weekly-content", name: "Weekly scripts and video", kind: "outside", tool: "Claude", does: "Writes three researched reel scripts and makes one video every Monday.",
      steps: ["Researches common skin and hair questions", "Writes three scripts with sources", "Makes one animated video", "Waits for the doctor's approval"],
      need: "Runs in the Marketing Agents project in Claude. Results arrive there.", human: "The doctor approves. Nothing is posted automatically." },
    job("marketing-check", "Approve and post", "11:00", "Reminds one person to get the week's content approved and posted.",
      ["Open the week's scripts and video in Claude", "Get the doctor's approval on the medical points", "Check name, qualifications and register number are shown", "Post it, then save the numbers after a week"], { human: "The doctor approves every post.", weekdays: "2" }),
  ] },
];
const JOBS = new Map(DEPARTMENTS.flatMap((d) => d.agents.filter((a) => a.kind === "job").map((a) => [a.id, { ...a, dept: d.name }])));
const rowOf = (id) => db.prepare("SELECT j.*, u.name AS owner_name, u.active AS owner_active FROM agent_jobs j LEFT JOIN users u ON u.id = j.owner_id WHERE j.agent_id = ?").get(id);
const openTask = (id) => db.prepare("SELECT t.id FROM agent_runs r JOIN tasks t ON t.id = r.task_id WHERE r.agent_id = ? AND t.status != 'done' ORDER BY r.id DESC LIMIT 1").get(id);

function systemState(id) {
  if (id === "attendance") { const r = db.prepare("SELECT MAX(mark_date) d FROM attendance_marks").get(); return r.d ? { state: "on", last: r.d } : { state: "setup", need: "No attendance has been marked yet." }; }
  if (id === "checklists") {
    const n = db.prepare("SELECT COUNT(*) n FROM auto_messages WHERE active = 1 AND trigger_type IN ('checklist_pending','attendance_missing','task_pending')").get().n;
    if (!staffMessagesOn()) return { state: "off", need: "Automatic messages are switched off for all staff." };
    return n ? { state: "on" } : { state: "off", need: "All three reminders are paused." };
  }
  const b = listBackups()[0];
  return b ? { state: "on", last: new Date(new Date(b.at).getTime() + 19800000).toISOString().slice(0, 10) } : { state: "setup", need: "No backup has been made yet." };
}
function describe(a, live) {
  const base = { id: a.id, name: a.name, kind: a.kind, tool: a.tool, does: a.does, steps: a.steps, human: a.human || "", view: a.view || "", figure: figure(a.fig, live), need: a.need || "" };
  if (a.kind === "outside") return { ...base, state: "outside" };
  if (a.kind === "system") return { ...base, ...systemState(a.id) };
  const j = rowOf(a.id), ownerGone = j?.active && !j.owner_active;
  const wk = db.prepare("SELECT COUNT(r.task_id) n, SUM(t.status = 'done') d FROM agent_runs r JOIN tasks t ON t.id = r.task_id WHERE r.agent_id = ? AND r.run_date > ?").get(a.id, ist(7).date);
  return { ...base, state: ownerGone ? "setup" : j?.active ? "on" : "off", need: ownerGone ? "The chosen person has left. Choose someone else." : "",
    job: { ownerId: j?.owner_id || "", owner: j?.owner_name || "", time: j?.send_time || a.time, weekdays: (j?.weekdays || a.weekdays || "1,2,3,4,5,6").split(",").map(Number), last: j?.last_run || "", note: j?.last_note || "" },
    week: { given: wk.n || 0, done: wk.d || 0 } };
}

/** Gives the owner one task. If the last one is still open, no second task is added. */
function give(a, j, by) {
  const t = ist();
  if (openTask(a.id)) { const note = "The last task is still open, so no new one was given."; db.prepare("UPDATE agent_jobs SET last_run = ?, last_note = ? WHERE agent_id = ?").run(t.date, note, a.id); return { given: false, note }; }
  const f = figure(a.fig, json("live_numbers")), id = randomUUID();
  const title = f ? `${a.name}: ${f.text || f.n} ${f.label}` : a.name, note = f ? `${f.text || f.n} ${f.label}` : "Task given";
  db.transaction(() => {
    db.prepare("INSERT INTO tasks (id, user_id, title, category, notes, due_date, status, created_by) VALUES (?,?,?,?,?,?,'pending',?)")
      .run(id, j.owner_id, title, a.dept, a.steps.map((s, i) => `${i + 1}. ${s}`).join("\n"), t.date, by);
    db.prepare("INSERT INTO task_events (task_id, event, detail, channel) VALUES (?, 'created', ?, 'web')").run(id, `Given by the ${a.name} agent`);
    db.prepare("INSERT INTO agent_runs (agent_id, run_date, task_id, note) VALUES (?,?,?,?)").run(a.id, t.date, id, note);
    db.prepare("UPDATE agent_jobs SET last_run = ?, last_note = ? WHERE agent_id = ?").run(t.date, note, a.id);
  })();
  notifyUser(j.owner_id, "agent:" + a.id, title, a.does);
  return { given: true, note, taskId: id };
}

/** Called every minute. A job runs once on each chosen day, at its time (or later that day if the server was off). */
export function runAgentJobs(now = ist()) {
  for (const j of db.prepare("SELECT j.* FROM agent_jobs j JOIN users u ON u.id = j.owner_id WHERE j.active = 1 AND u.active = 1").all()) {
    const a = JOBS.get(j.agent_id);
    if (!a || j.last_run === now.date || j.send_time > now.hhmm || !j.weekdays.split(",").includes(String(now.dow))) continue;
    try { give(a, j, j.set_by || j.owner_id); } catch (e) { console.error("agent job:", j.agent_id, e.message); }
  }
}

/** The morning page: what happened yesterday and what needs someone today. Totals only. */
function morning(live) {
  const t = ist(), y = ist(1).date, n = (sql, ...p) => db.prepare(sql).get(...p).n;
  const day = (s) => s?.last14?.find((x) => x.d === y)?.n;
  const roles = n("SELECT COUNT(*) n FROM users WHERE active = 1 AND shift_role IS NOT NULL AND shift_role != ''");
  const sent = n("SELECT COUNT(DISTINCT user_id) n FROM shift_checklist_submissions WHERE work_date = ? AND status = 'submitted'", y);
  return { date: t.date, updated: live?.updatedAt || "", connected: !!live, items: [
    { key: "leads", label: "New leads yesterday", n: day(live?.leads) ?? null },
    { key: "procedures", label: "Procedures yesterday", n: day(live?.procedures) ?? null },
    { key: "pending", label: "Payments pending", n: live?.revenue ? live.revenue.pendingAll : null, text: live?.revenue ? inr(live.revenue.pendingAll) : "" },
    { key: "overdue", label: "Staff tasks overdue", n: n("SELECT COUNT(*) n FROM tasks WHERE status != 'done' AND due_date IS NOT NULL AND substr(due_date,1,10) < ?", t.date), warn: true },
    { key: "leave", label: "Staff on leave today", n: n("SELECT COUNT(*) n FROM attendance_marks m JOIN users u ON u.id = m.user_id WHERE u.active = 1 AND m.mark_date = ? AND m.status = 'LV'", t.date) },
    { key: "checklists", label: "Shift checklists sent yesterday", n: sent, text: `${sent} of ${roles}` },
  ] };
}

const router = Router();
router.use(requireAuth, requireLeadership);
router.get("/", (req, res) => {
  const live = json("live_numbers");
  const canManage = !!db.prepare("SELECT 1 FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ? AND p.action = 'task:assign'").get(req.user.roleId);
  res.json({ morning: morning(live), canManage, departments: DEPARTMENTS.map((d) => ({ id: d.id, name: d.name, agents: d.agents.map((a) => describe(a, live)) })),
    staff: canManage ? db.prepare("SELECT id, name FROM users WHERE active = 1 ORDER BY name").all() : [] });
});
router.put("/:id", requirePermission("task:assign"), (req, res) => {
  const a = JOBS.get(req.params.id); if (!a) return res.status(404).json({ error: "This agent is not run from here" });
  const { active, ownerId, time, weekdays } = req.body || {};
  const days = [...new Set((Array.isArray(weekdays) ? weekdays : []).map(Number).filter((n) => Number.isInteger(n) && n >= 0 && n <= 6))].sort();
  if (active && !db.prepare("SELECT 1 FROM users WHERE id = ? AND active = 1").get(String(ownerId || ""))) return res.status(400).json({ error: "Choose who does this job" });
  if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(time || "")) return res.status(400).json({ error: "Choose a time" });
  if (!days.length) return res.status(400).json({ error: "Choose at least one day" });
  const t = ist(), prev = rowOf(a.id), owner = ownerId && db.prepare("SELECT 1 FROM users WHERE id = ?").get(String(ownerId)) ? String(ownerId) : null;
  // Switched on after today's time: start from the next chosen day, so nobody gets a surprise task. "Run now" is there for today.
  const last = prev?.last_run === t.date || time <= t.hhmm ? t.date : prev?.last_run || null;
  db.prepare(`INSERT INTO agent_jobs (agent_id, active, owner_id, send_time, weekdays, last_run, set_by) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(agent_id) DO UPDATE SET active = excluded.active, owner_id = excluded.owner_id, send_time = excluded.send_time, weekdays = excluded.weekdays, last_run = excluded.last_run, set_by = excluded.set_by`)
    .run(a.id, active ? 1 : 0, owner, time, days.join(","), last, req.user.userId);
  res.json(describe(a, json("live_numbers")));
});
router.post("/:id/run", requirePermission("task:assign"), (req, res) => {
  const a = JOBS.get(req.params.id), j = a && rowOf(a.id);
  if (!a) return res.status(404).json({ error: "This agent is not run from here" });
  if (!j?.active || !j.owner_active) return res.status(400).json({ error: "Switch it on and choose a person first" });
  res.json(give(a, j, req.user.userId));
});
export default router;
