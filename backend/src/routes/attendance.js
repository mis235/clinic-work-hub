import { Router } from "express";
import { randomUUID } from "node:crypto";
import {
  generateRegistrationOptions,
  verifyRegistrationResponse,
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import db from "../db.js";
import { requireAuth, requirePermission } from "../middleware/auth.js";
import { syncLateFines, shiftWindow, isLateArrival, dayStatus } from "./leave.js";
import { shiftOn, fmtRange, upcomingFor } from "./roster.js";
import { notifyUser } from "../engage.js";
import { queueSheet, pushAll, sheetState, saveSheetSettings, sheetScript } from "../attendanceSheet.js";
import fs from "node:fs";
import path from "node:path";

const router = Router();

const RP_ID = process.env.WEBAUTHN_RP_ID || "localhost";
const RP_NAME = process.env.WEBAUTHN_RP_NAME || "Clinic Work Hub";
const ORIGIN = process.env.WEBAUTHN_ORIGIN || "http://localhost:4000";

function saveChallenge(userId, challenge, purpose) {
  db.prepare(
    `INSERT INTO webauthn_challenges (user_id, challenge, purpose) VALUES (?, ?, ?)
     ON CONFLICT(user_id) DO UPDATE SET challenge = excluded.challenge, purpose = excluded.purpose, created_at = datetime('now')`
  ).run(userId, challenge, purpose);
}

function consumeChallenge(userId, purpose) {
  const row = db.prepare("SELECT * FROM webauthn_challenges WHERE user_id = ? AND purpose = ?").get(userId, purpose);
  db.prepare("DELETE FROM webauthn_challenges WHERE user_id = ?").run(userId);
  return row?.challenge || null;
}

// ---------------------------------------------------------------------------
// STEP 1 of registration: server hands the phone a challenge to sign with a
// newly-created biometric-locked key. This runs once per device per user.
// ---------------------------------------------------------------------------
router.get("/register/options", requireAuth, async (req, res) => {
  const user = db.prepare("SELECT * FROM users WHERE id = ?").get(req.user.userId);
  const existing = db.prepare("SELECT id FROM webauthn_credentials WHERE user_id = ?").all(user.id);

  const options = await generateRegistrationOptions({
    rpName: RP_NAME,
    rpID: RP_ID,
    userID: Buffer.from(user.id),
    userName: user.email || user.phone || user.name,
    userDisplayName: user.name,
    attestationType: "none",
    excludeCredentials: existing.map((c) => ({ id: c.id })),
    authenticatorSelection: {
      // "platform" forces the phone's own biometric (Face ID / fingerprint),
      // not a USB security key — this is the whole point of the feature.
      authenticatorAttachment: "platform",
      residentKey: "preferred",
      userVerification: "required",
    },
  });

  saveChallenge(user.id, options.challenge, "register");
  res.json(options);
});

// STEP 2 of registration: verify the phone's signed response and store the
// public key. From now on, this phone can authenticate this user biometrically.
router.post("/register/verify", requireAuth, async (req, res) => {
  const userId = req.user.userId;
  const expectedChallenge = consumeChallenge(userId, "register");
  if (!expectedChallenge) return res.status(400).json({ error: "No registration in progress. Request options again." });

  try {
    const verification = await verifyRegistrationResponse({
      response: req.body,
      expectedChallenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
    });
    if (!verification.verified || !verification.registrationInfo) {
      return res.status(400).json({ error: "Could not verify this device." });
    }
    const { credential } = verification.registrationInfo;
    db.prepare(
      `INSERT INTO webauthn_credentials (id, user_id, public_key, counter, device_label, transports)
       VALUES (?, ?, ?, ?, ?, ?)`
    ).run(
      credential.id,
      userId,
      Buffer.from(credential.publicKey).toString("base64url"),
      credential.counter,
      req.body.deviceLabel || "Registered device",
      JSON.stringify(req.body.response?.transports || [])
    );
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// ---------------------------------------------------------------------------
// STEP 1 of In Time/out: server issues a challenge only this user's already-
// registered phone(s) can sign, using their fingerprint/Face ID.
// ---------------------------------------------------------------------------
router.get("/checkin/options", requireAuth, requirePermission("attendance:checkin"), async (req, res) => {
  const userId = req.user.userId;
  const creds = db.prepare("SELECT id, transports FROM webauthn_credentials WHERE user_id = ?").all(userId);
  if (creds.length === 0) {
    return res.status(400).json({ error: "No registered device yet. Register this phone first." });
  }

  const options = await generateAuthenticationOptions({
    rpID: RP_ID,
    userVerification: "required",
    allowCredentials: creds.map((c) => ({
      id: c.id,
      transports: c.transports ? JSON.parse(c.transports) : undefined,
    })),
  });

  saveChallenge(userId, options.challenge, "checkin");
  res.json(options);
});

// STEP 2: verify the biometric signature, then record the attendance event.
// Automatically alternates check_in / check_out based on the user's last record today.
router.post("/checkin/verify", requireAuth, requirePermission("attendance:checkin"), async (req, res) => {
  const userId = req.user.userId;
  const { credential, latitude, longitude } = req.body || {};
  const expectedChallenge = consumeChallenge(userId, "checkin");
  if (!expectedChallenge) return res.status(400).json({ error: "In Time missing in progress. Request options again." });

  const stored = db.prepare("SELECT * FROM webauthn_credentials WHERE id = ? AND user_id = ?").get(credential?.id, userId);
  if (!stored) return res.status(400).json({ error: "Unrecognized device for this user." });

  try {
    const verification = await verifyAuthenticationResponse({
      response: credential,
      expectedChallenge,
      expectedOrigin: ORIGIN,
      expectedRPID: RP_ID,
      credential: {
        id: stored.id,
        publicKey: Buffer.from(stored.public_key, "base64url"),
        counter: stored.counter,
      },
    });
    if (!verification.verified) return res.status(400).json({ error: "Biometric verification failed." });

    db.prepare("UPDATE webauthn_credentials SET counter = ? WHERE id = ?").run(
      verification.authenticationInfo.newCounter,
      stored.id
    );

    const todayStart = new Date();
    todayStart.setHours(0, 0, 0, 0);
    const lastToday = db
      .prepare(
        `SELECT * FROM attendance WHERE user_id = ? AND recorded_at >= ? ORDER BY recorded_at DESC LIMIT 1`
      )
      .get(userId, todayStart.toISOString());

    const type = !lastToday || lastToday.type === "check_out" ? "check_in" : "check_out";
    const id = randomUUID();
    db.prepare(
      `INSERT INTO attendance (id, user_id, type, method, latitude, longitude) VALUES (?, ?, ?, 'biometric', ?, ?)`
    ).run(id, userId, type, latitude ?? null, longitude ?? null);

    res.json({ ok: true, type, recordedAt: new Date().toISOString() });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// GET /api/attendance — own records, or everyone's with attendance:view_all
router.get("/", requireAuth, (req, res) => {
  const granted = db
    .prepare(`SELECT p.action FROM role_permissions rp JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = ?`)
    .all(req.user.roleId)
    .map((r) => r.action);

  let rows;
  if (granted.includes("attendance:view_all")) {
    rows = db
      .prepare(
        `SELECT a.*, u.name AS user_name, u.department_id, d.name AS department
         FROM attendance a JOIN users u ON u.id = a.user_id
         LEFT JOIN departments d ON d.id = u.department_id
         ORDER BY a.recorded_at DESC LIMIT 200`
      )
      .all();
  } else if (granted.includes("attendance:view_own")) {
    rows = db.prepare("SELECT * FROM attendance WHERE user_id = ? ORDER BY recorded_at DESC LIMIT 100").all(req.user.userId);
  } else {
    return res.status(403).json({ error: "Missing permission" });
  }
  res.json(rows);
});

// ---------------------------------------------------------------------------
// One-tap attendance. Works on every phone over plain http or https -- no
// fingerprint hardware or special browser support needed. The server decides
// whether the tap is a In Time or a Out Time from what the person already
// did today (India time), so staff can never get it "the wrong way round".
// ---------------------------------------------------------------------------
const IST = "'+5 hours', '+30 minutes'";
const istDay = (col) => `date(${col}, ${IST})`;

function todayRecords(userId) {
  return db
    .prepare(`SELECT * FROM attendance WHERE user_id = ? AND ${istDay("recorded_at")} = ${istDay("'now'")} ORDER BY recorded_at ASC`)
    .all(userId);
}

router.get("/today", requireAuth, (req, res) => {
  const recs = todayRecords(req.user.userId);
  const last = recs[recs.length - 1];
  res.json({ records: recs, next: !last || last.type === "check_out" ? "check_in" : "check_out" });
});

router.post("/punch", requireAuth, (req, res) => {
  const { latitude, longitude, note } = req.body || {};
  const user = db.prepare("SELECT active FROM users WHERE id = ?").get(req.user.userId);
  if (!user?.active) return res.status(403).json({ error: "This account is not active" });
  const recs = todayRecords(req.user.userId);
  const last = recs[recs.length - 1];
  // Ignore accidental double-taps within 20 seconds.
  if (last && Date.now() - new Date(last.recorded_at.replace(" ", "T") + "Z").getTime() < 20000) {
    return res.json({ ok: true, duplicate: true, type: last.type, recorded_at: last.recorded_at });
  }
  const type = !last || last.type === "check_out" ? "check_in" : "check_out";
  const id = randomUUID();
  db.prepare("INSERT INTO attendance (id, user_id, type, method, latitude, longitude, note) VALUES (?, ?, ?, 'tap', ?, ?, ?)")
    .run(id, req.user.userId, type, Number.isFinite(latitude) ? latitude : null, Number.isFinite(longitude) ? longitude : null, note ? String(note).slice(0, 200) : null);
  const row = db.prepare("SELECT * FROM attendance WHERE id = ?").get(id);
  res.status(201).json({ ok: true, type, recorded_at: row.recorded_at });
});

// ---------------------------------------------------------------------------
// Attendance register. Staff do NOT punch in on the app: the admin / manager marks each day
// (like the paper sheet), and everything else (dashboard, fines, payroll hints) reads from these marks.
// ---------------------------------------------------------------------------
db.exec(`CREATE TABLE IF NOT EXISTS attendance_marks (
  user_id TEXT NOT NULL REFERENCES users(id),
  mark_date TEXT NOT NULL,           -- YYYY-MM-DD (India date)
  status TEXT NOT NULL,              -- P present | L late | H half day | LV leave | A absent | W week off / holiday
  note TEXT,
  marked_by TEXT REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, mark_date)
);`);
for (const col of ["in_time", "out_time", "late_reason", "late_reason_at"]) { try { db.exec(`ALTER TABLE attendance_marks ADD COLUMN ${col} TEXT`); } catch {} } // "HH:MM" India time, set by the face attendance
export const MARKS = { P: "Present", L: "Late", H: "Half day", LV: "Leave", A: "Absent", W: "Week off / holiday" };
const isLead = (u) => u?.roleName === "admin" || u?.roleName === "manager";
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
// From this day, Present / Late / Half day come ONLY from the In Time and Out Time times (face attendance), not from hand marking.
// Leave, Absent and Week off can still be recorded by HR. Change with the app setting att_manual_cutoff.
const manualCutoff = () => db.prepare("SELECT value FROM app_settings WHERE key = 'att_manual_cutoff'").get()?.value || process.env.ATT_MANUAL_CUTOFF || "2026-11-18";
const hhmmOk = (t) => /^([01]\d|2[0-3]):[0-5]\d$/.test(t || "");
const mm = (t) => { const [h, m] = t.split(":").map(Number); return h * 60 + m; };

/** { P: n, L: n, ... } plus present-day total for one person in one month (used by the staff home screen). */
export function monthCounts(userId, month) {
  const rows = db.prepare("SELECT status, COUNT(*) n FROM attendance_marks WHERE user_id = ? AND substr(mark_date,1,7) = ? GROUP BY status").all(userId, month);
  const c = { P: 0, L: 0, H: 0, LV: 0, A: 0, W: 0 };
  for (const r of rows) c[r.status] = r.n;
  return { ...c, present: c.P + c.L + c.H * 0.5 };
}
export const markFor = (userId, date) => db.prepare("SELECT status FROM attendance_marks WHERE user_id = ? AND mark_date = ?").get(userId, date)?.status || null;

// ---- Auto leave: a working day nobody marked and who never punched in becomes Leave ----------------------------------
// Safeguards: weekly-off days (default Sunday; app setting att_weekoff, e.g. "0,6") are skipped; a day on which NOBODY has
// any mark at all is skipped (the clinic was closed or the app was off); admins and people who joined later are skipped.
// A later In Time or a manual change simply replaces the auto mark.
db.exec("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)");
export const AUTO_NOTE = "Auto: no attendance";
export function autoMarkLeave(date, { allowToday = false, force = false } = {}) {
  if (!DATE_RE.test(date) || date > istToday() || (date === istToday() && !allowToday)) return { marked: 0, skipped: "not a finished day" };
  // Never touches the past: it only starts from the day this feature was first switched on.
  let since = db.prepare("SELECT value FROM app_settings WHERE key = 'att_autoleave_since'").get()?.value;
  if (!since) { since = istToday(); db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('att_autoleave_since', ?)").run(since); }
  if (date < since && !force) return { marked: 0, skipped: "before auto-leave started" };
  const off = String(db.prepare("SELECT value FROM app_settings WHERE key = 'att_weekoff'").get()?.value ?? "0").split(",").map((x) => x.trim());
  if (off.includes(String(new Date(date + "T00:00:00Z").getUTCDay()))) return { marked: 0, skipped: "weekly off" };
  // A real working day has marks for a good part of the staff; a day with only a couple of marks means the clinic was closed or the app was off.
  const total = db.prepare("SELECT COUNT(*) n FROM users WHERE active = 1 AND COALESCE(no_attendance,0) = 0").get().n;
  const markedN = db.prepare("SELECT COUNT(DISTINCT user_id) n FROM attendance_marks WHERE mark_date = ? AND status IN ('P','L','H')").get(date).n;
  if (markedN < 3 || markedN < total * 0.3) return { marked: 0, skipped: "too few people were marked that day" };
  const users = db.prepare(
    `SELECT u.id FROM users u LEFT JOIN roles r ON r.id = u.role_id
     WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 AND COALESCE(r.name, '') != 'admin' AND (COALESCE(u.joined_at, '') = '' OR u.joined_at <= ?)
     AND NOT EXISTS (SELECT 1 FROM attendance_marks m WHERE m.user_id = u.id AND m.mark_date = ?)`).all(date, date);
  const ins = db.prepare("INSERT OR IGNORE INTO attendance_marks (user_id, mark_date, status, note, marked_by) VALUES (?,?,'LV',?,NULL)");
  db.transaction(() => users.forEach((u) => ins.run(u.id, date, AUTO_NOTE)))();
  return { marked: users.length };
}
router.post("/auto-leave", requireAuth, (req, res) => {
  if (req.user.roleName !== "admin") return res.status(403).json({ error: "Only the admin can run this" });
  const { date } = req.body || {};
  const r = autoMarkLeave(date, { force: !!req.body?.force }); // force = the admin deliberately backfills one earlier day
  res.json({ ok: true, ...r });
});

router.get("/board", requireAuth, requirePermission("attendance:view_all"), (req, res) => {
  const date = DATE_RE.test(req.query.date || "") ? req.query.date : istToday();
  const rows = db.prepare(
    `SELECT u.id, u.name, u.designation, d.name AS department, m.status AS mark, m.note, m.in_time, m.out_time
     FROM users u LEFT JOIN departments d ON d.id = u.department_id
     LEFT JOIN attendance_marks m ON m.user_id = u.id AND m.mark_date = ?
     WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 ORDER BY d.name, u.name`).all(date);
  const counts = { P: 0, L: 0, H: 0, LV: 0, A: 0, W: 0, unmarked: 0 };
  for (const r of rows) counts[r.mark || "unmarked"]++;
  res.json({ date, rows, counts, total: rows.length, present: counts.P + counts.L + counts.H, labels: MARKS });
});

// Mark one person for one day. status "" clears the mark.
router.put("/mark", requireAuth, (req, res) => {
  if (!isLead(req.user)) return res.status(403).json({ error: "Only admin or a manager can mark attendance" });
  const { userId, date, status, note } = req.body || {};
  if (!DATE_RE.test(date || "") || date > istToday()) return res.status(400).json({ error: "Choose today or an earlier date" });
  if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND active = 1").get(userId)) return res.status(400).json({ error: "Choose a staff member" });
  if (["P", "L", "H"].includes(status) && date >= manualCutoff()) return res.status(400).json({ error: "From Wednesday 18 Nov, Present, Late and Half day come only from In and Out times. If someone forgot to punch in, use Fix Times on the Time Table." });
  if (!status) db.prepare("DELETE FROM attendance_marks WHERE user_id = ? AND mark_date = ?").run(userId, date);
  else if (!MARKS[status]) return res.status(400).json({ error: "Unknown status" });
  else db.prepare(
    `INSERT INTO attendance_marks (user_id, mark_date, status, note, marked_by) VALUES (?,?,?,?,?)
     ON CONFLICT(user_id, mark_date) DO UPDATE SET status = excluded.status, note = excluded.note, marked_by = excluded.marked_by, updated_at = datetime('now')`
  ).run(userId, date, status, note ? String(note).slice(0, 200) : null, req.user.userId);
  try { syncLateFines(date.slice(0, 7)); } catch {}
  queueSheet(date.slice(0, 7));
  res.json({ ok: true });
});

// Mark everyone who is still unmarked for a day in one go (e.g. all Present, then fix the exceptions).
router.post("/mark-day", requireAuth, (req, res) => {
  if (!isLead(req.user)) return res.status(403).json({ error: "Only admin or a manager can mark attendance" });
  const { date, status, department } = req.body || {};
  if (!DATE_RE.test(date || "") || date > istToday()) return res.status(400).json({ error: "Choose today or an earlier date" });
  if (!MARKS[status]) return res.status(400).json({ error: "Unknown status" });
  if (["P", "L", "H"].includes(status) && date >= manualCutoff()) return res.status(400).json({ error: "From Wednesday 18 Nov, attendance comes only from In and Out times." });
  const users = db.prepare(
    `SELECT u.id FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 ${department ? "AND d.name = ?" : ""}
     AND NOT EXISTS (SELECT 1 FROM attendance_marks m WHERE m.user_id = u.id AND m.mark_date = ?)`).all(...(department ? [department, date] : [date]));
  const ins = db.prepare("INSERT INTO attendance_marks (user_id, mark_date, status, marked_by) VALUES (?,?,?,?)");
  db.transaction(() => users.forEach((u) => ins.run(u.id, date, status, req.user.userId)))();
  queueSheet(date.slice(0, 7));
  res.json({ ok: true, marked: users.length });
});

// ---- Time Table: who came when, how many minutes late, when they left, hours worked -----------------------------------
router.get("/timesheet", requireAuth, requirePermission("attendance:view_all"), (req, res) => {
  const date = DATE_RE.test(req.query.date || "") ? req.query.date : istToday();
  const month = date.slice(0, 7);
  const staff = db.prepare(`SELECT u.id, u.name, u.designation, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id
    WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 AND COALESCE((SELECT name FROM roles WHERE id = u.role_id), '') != 'admin' ORDER BY d.name, u.name`).all();
  const day = new Map(db.prepare("SELECT user_id, status, in_time, out_time, note FROM attendance_marks WHERE mark_date = ?").all(date).map((r) => [r.user_id, r]));
  const monthRows = db.prepare("SELECT user_id, mark_date, in_time FROM attendance_marks WHERE substr(mark_date,1,7) = ? AND in_time IS NOT NULL AND mark_date <= ?").all(month, date);
  const lateSum = new Map();
  for (const r of monthRows) {
    const late = mm(r.in_time) - mm(shiftWindow(r.user_id, r.mark_date).start);
    const cur = lateSum.get(r.user_id) || { days: 0, minutes: 0 };
    if (late > 0 && isLateArrival(r.user_id, r.mark_date, r.in_time)) { cur.days++; cur.minutes += late; }
    lateSum.set(r.user_id, cur);
  }
  const rows = staff.map((u) => {
    const w = shiftWindow(u.id, date), m = day.get(u.id) || {};
    const lateMin = m.in_time ? Math.max(0, mm(m.in_time) - mm(w.start)) : null;
    const earlyMin = m.out_time ? Math.max(0, mm(w.end) - mm(m.out_time)) : null;
    const worked = m.in_time && m.out_time ? Math.max(0, mm(m.out_time) - mm(m.in_time)) : null;
    return { id: u.id, name: u.name, department: u.department || "", designation: u.designation || "", shiftStart: w.start, shiftEnd: w.end,
      shift: fmtRange(shiftOn(u.id, date)), status: m.status || "", inTime: m.in_time || "", outTime: m.out_time || "", lateMin, isLate: !!(m.in_time && isLateArrival(u.id, date, m.in_time)),
      earlyMin, workedMin: worked, monthLate: lateSum.get(u.id) || { days: 0, minutes: 0 }, note: m.note || "" };
  });
  res.json({ date, month, rows, manualCutoff: manualCutoff(), graceMin: Number(db.prepare("SELECT value FROM app_settings WHERE key = 'late_grace_min'").get()?.value || 15) });
});

// HR fixes a missing or wrong time (someone forgot to punch in/out). The status (Present / Late) follows the time.
router.put("/time", requireAuth, (req, res) => {
  if (!isLead(req.user)) return res.status(403).json({ error: "Only admin or a manager can fix times" });
  const { userId, date, inTime, outTime } = req.body || {};
  if (!DATE_RE.test(date || "") || date > istToday()) return res.status(400).json({ error: "Choose today or an earlier date" });
  if (!db.prepare("SELECT 1 FROM users WHERE id = ? AND active = 1").get(userId)) return res.status(400).json({ error: "Choose a staff member" });
  if ((inTime && !hhmmOk(inTime)) || (outTime && !hhmmOk(outTime))) return res.status(400).json({ error: "Use the time like 09:45" });
  if (!inTime && !outTime) return res.status(400).json({ error: "Enter an In Time or an Out Time" });
  if (inTime && outTime && mm(outTime) <= mm(inTime)) return res.status(400).json({ error: "Out Time must be after In Time" });
  const cur = db.prepare("SELECT * FROM attendance_marks WHERE user_id = ? AND mark_date = ?").get(userId, date);
  const newIn = inTime || cur?.in_time || null, newOut = outTime || cur?.out_time || null;
  const status = newIn ? dayStatus(userId, date, newIn, newOut) : (cur?.status || "P");
  const note = `Time fixed by ${db.prepare("SELECT name FROM users WHERE id = ?").get(req.user.userId)?.name || "admin"}`;
  db.prepare(`INSERT INTO attendance_marks (user_id, mark_date, status, in_time, out_time, note, marked_by) VALUES (?,?,?,?,?,?,?)
    ON CONFLICT(user_id, mark_date) DO UPDATE SET status = excluded.status, in_time = excluded.in_time, out_time = excluded.out_time, note = excluded.note, marked_by = excluded.marked_by, updated_at = datetime('now')`)
    .run(userId, date, status, newIn, newOut, note, req.user.userId);
  try { syncLateFines(date.slice(0, 7)); } catch {}
  queueSheet(date.slice(0, 7));
  res.json({ ok: true, status });
});

// The month register: one row per person, one column per day, with totals and fines.
// ---- Late reasons -----------------------------------------------------------------------------------------------
// A person who arrived late can say why (their own days only, today or the last 7 days). The admin and managers are told at once
// and see every reason in the attendance page.
const lateInfo = (userId, date) => {
  const m = db.prepare("SELECT status, in_time, late_reason FROM attendance_marks WHERE user_id = ? AND mark_date = ?").get(userId, date);
  if (!m) return null;
  if (!m.in_time) return m.out_time && ["P", "L", "H"].includes(m.status) ? { kind: "noin", in_time: "", late: 0, reason: m.late_reason || "" } : null; // only a Out Time: forgot the morning scan
  const late = isLateArrival(userId, date, m.in_time) ? Math.max(0, mm(m.in_time) - mm(shiftWindow(userId, date).start)) : 0;
  return late > 0 || m.status === "L" ? { kind: "late", in_time: m.in_time, late, reason: m.late_reason || "" } : null;
};
// Which of my recent days were late, and which still need a reason.
router.get("/late/mine", requireAuth, (req, res) => {
  const out = [];
  for (let i = 0; i < 7; i++) {
    const date = new Date(Date.now() + 19800000 - i * 86400000).toISOString().slice(0, 10);
    const l = lateInfo(req.user.userId, date);
    if (l) out.push({ date, ...l });
  }
  res.json(out);
});
router.put("/late-reason", requireAuth, (req, res) => {
  const date = DATE_RE.test(req.body?.date || "") ? req.body.date : istToday();
  const reason = String(req.body?.reason || "").trim().replace(/\s+/g, " ").slice(0, 200);
  if (reason.length < 3) return res.status(400).json({ error: "Please write the reason (a few words)." });
  const days = (new Date(istToday()) - new Date(date)) / 86400000;
  if (days < 0 || days > 7) return res.status(400).json({ error: "A reason can be added for today or the last 7 days." });
  const l = lateInfo(req.user.userId, date);
  if (!l) return res.status(400).json({ error: "There is nothing to explain on that day." });
  db.prepare("UPDATE attendance_marks SET late_reason = ?, late_reason_at = datetime('now') WHERE user_id = ? AND mark_date = ?").run(reason, req.user.userId, date);
  const me = db.prepare("SELECT name FROM users WHERE id = ?").get(req.user.userId);
  for (const a of db.prepare("SELECT u.id FROM users u JOIN roles r ON r.id = u.role_id WHERE u.active = 1 AND r.name IN ('admin','manager')").all())
    notifyUser(a.id, "late_" + req.user.userId, l.kind === "noin" ? `${me?.name || "Someone"} has no morning In Time` : `${me?.name || "Someone"} was late${l.late ? ` by ${l.late} min` : ""}`, `${date}: ${reason}`);
  res.json({ ok: true, date, reason });
});
// Admin / manager: everything to look at for the month, one list: late arrivals, no morning In Time, no Out Time,
// left early, half days, each with the person's reason when they gave one.
router.get("/late", requireAuth, requirePermission("attendance:view_all"), (req, res) => {
  const today = istToday(), rows = [], D = /^\d{4}-\d{2}-\d{2}$/;
  const month = /^\d{4}-\d{2}$/.test(req.query.month || "") ? req.query.month : today.slice(0, 7);
  // A date range (from / to) or, without one, a whole month. Read live from the same marks as the Month register, so every HR edit shows here.
  let from = D.test(req.query.from || "") ? req.query.from : `${month}-01`, to = D.test(req.query.to || "") ? req.query.to : (D.test(req.query.from || "") ? from : `${month}-31`);
  if (to < from) [from, to] = [to, from];
  if (new Date(to) - new Date(from) > 366 * 86400000) return res.status(400).json({ error: "Choose a range of one year or less" });
  const marks = db.prepare(`SELECT m.user_id, u.name, m.mark_date AS date, m.in_time, m.out_time, m.status, m.late_reason AS reason
      FROM attendance_marks m JOIN users u ON u.id = m.user_id WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 AND m.mark_date BETWEEN ? AND ?
      AND m.status IN ('P','L','H') ORDER BY m.mark_date DESC, u.name`).all(from, to);
  for (const r of marks) {
    const w = shiftWindow(r.user_id, r.date), base = { user_id: r.user_id, name: r.name, date: r.date, in_time: r.in_time || "", out_time: r.out_time || "", reason: r.reason || "" };
    const late = r.in_time && isLateArrival(r.user_id, r.date, r.in_time) ? Math.max(0, mm(r.in_time) - mm(w.start)) : 0;
    if (r.status === "H") rows.push({ ...base, type: "half", late, detail: r.in_time && r.out_time ? `Half day · worked ${Math.floor((mm(r.out_time) - mm(r.in_time)) / 60)}h ${(mm(r.out_time) - mm(r.in_time)) % 60}m` : "Half day" });
    else if (late > 0 || r.status === "L") rows.push({ ...base, type: "late", late, detail: `Late ${late} min` });
    if (!r.in_time && r.out_time) rows.push({ ...base, type: "noin", late: 0, detail: "No morning In Time (only a Out Time)" });
    if (r.in_time && !r.out_time && r.date < today) rows.push({ ...base, type: "noout", late: 0, detail: "Out Time missing" });
    if (r.in_time && r.out_time && r.status !== "H" && mm(r.out_time) < mm(w.end) - 15) rows.push({ ...base, type: "early", late: 0, detail: `Left ${mm(w.end) - mm(r.out_time)} min early` });
  }
  res.json({ month, from, to, rows });
});

router.get("/register", requireAuth, requirePermission("attendance:view_all"), (req, res) => registerFor(req, res, null));
// Every person can see their own month: login/logout times, late minutes, fines.
router.get("/mine", requireAuth, (req, res) => registerFor(req, res, req.user.userId));

// ---- Calendar rules for the month register and the Excel sheet (shown automatically; nothing is saved, an explicit mark always wins) ----
//  Week off day (Sunday unless att_weekoff says otherwise): nobody came -> everyone shows Week off. Somebody came -> that person is an EXTRA day, the rest stay Week off.
//  Any other finished day on which nobody at all came (and attendance was already in use) -> Holiday / festival for everyone.
export function calendarRules(month, staffIds) {
  const [y, m] = month.split("-").map(Number), n = new Date(y, m, 0).getDate(), now = istToday();
  const off = String(db.prepare("SELECT value FROM app_settings WHERE key = 'att_weekoff'").get()?.value ?? "0").split(",").map((x) => x.trim());
  const first = db.prepare("SELECT MIN(mark_date) d FROM attendance_marks WHERE status IN ('P','L','H')").get()?.d || "9999-12-31";
  const came = new Map(db.prepare("SELECT mark_date, COUNT(DISTINCT user_id) n FROM attendance_marks WHERE substr(mark_date,1,7) = ? AND status IN ('P','L','H') GROUP BY mark_date").all(month).map((r) => [r.mark_date, r.n]));
  const events = db.prepare("SELECT title, event_type, event_date, recurring FROM clinic_events WHERE event_type IN ('holiday','festival')").all();
  const days = {};
  for (let d = 1; d <= n; d++) {
    const date = `${month}-${String(d).padStart(2, "0")}`;
    if (date > now) continue;
    const isOff = off.includes(String(new Date(date + "T00:00:00Z").getUTCDay())), worked = (came.get(date) || 0) > 0;
    const ev = events.find((e) => (e.recurring ? e.event_date === date.slice(5) : e.event_date === date));
    if (worked) { if (isOff || ev) days[date] = { kind: isOff ? "W" : "", extra: true, name: ev?.title || "" }; continue; }
    if (isOff) days[date] = { kind: "W", name: ev?.title || "" };
    else if ((date < now || ev) && (date >= first || ev)) days[date] = { kind: "HO", name: ev?.title || "" };
  }
  return days;
}
function registerFor(req, res, onlyUser) {
  const now = istToday();
  const month = /^\d{4}-\d{2}$/.test(req.query.month || "") ? req.query.month : now.slice(0, 7);
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const staff = db.prepare(
    `SELECT u.id, u.name, u.designation, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id
     WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 ORDER BY d.name, u.name`).all().filter((u) => !onlyUser || u.id === onlyUser);
  const marks = db.prepare("SELECT user_id, mark_date, status, in_time, out_time, late_reason FROM attendance_marks WHERE substr(mark_date,1,7) = ?").all(month);
  const by = new Map(marks.map((r) => [r.user_id + "|" + r.mark_date, r.status]));
  const tby = new Map(marks.map((r) => [r.user_id + "|" + r.mark_date, r]));
  const fines = db.prepare("SELECT user_id, COALESCE(SUM(amount),0) AS total, COUNT(*) AS n FROM fines WHERE substr(fine_date,1,7) = ? GROUP BY user_id").all(month);
  const fineBy = new Map(fines.map((f) => [f.user_id, f]));
  const cal0 = calendarRules(month, staff.map((u) => u.id));
  const rows = staff.map((u) => {
    const c = { P: 0, L: 0, H: 0, LV: 0, A: 0, W: 0 };
    const days = [], times = [], notes = []; let lateMinutes = 0, extra = 0, holidays = 0;
    for (let d = 1; d <= daysInMonth; d++) {
      const date = `${month}-${String(d).padStart(2, "0")}`;
      const mark = by.get(u.id + "|" + date) || "", cal = cal0[date];
      let st = mark, note = "";
      if (!mark && cal) { st = cal.kind; note = cal.kind === "HO" ? `Holiday${cal.name ? ": " + cal.name : " (nobody came)"}` : `Week off${cal.name ? ": " + cal.name : ""}`; }
      if (mark && cal?.extra && ["P", "L", "H"].includes(mark)) { extra++; note = `Extra day: worked on a ${cal.name ? cal.name : "week off"}`; }
      if (st === "HO") holidays++; else if (st) c[st]++;
      days.push(st); notes.push(note);
      const t = tby.get(u.id + "|" + date);
      let late = 0;
      if (t?.in_time) { late = Math.max(0, mm(t.in_time) - mm(shiftWindow(u.id, date).start)); if (!isLateArrival(u.id, date, t.in_time)) late = 0; lateMinutes += late; }
      times.push(t && (t.in_time || t.out_time) ? { i: t.in_time || "", o: t.out_time || "", l: late, r: t.late_reason || "" } : null);
    }
    const f = fineBy.get(u.id);
    return { ...u, shift: fmtRange(shiftOn(u.id, now)), days, times, notes, extra, weekoff: c.W, holidays, lateMinutes, present: c.P + c.L + c.H * 0.5, late: c.L, absent: c.A, leave: c.LV, fine_count: f?.n || 0, fine_total: f?.total || 0 };
  });
  const st = (k, d) => Number(db.prepare("SELECT value FROM app_settings WHERE key = ?").get(k)?.value || d);
  res.json({ month, daysInMonth, today: now, upcoming: onlyUser ? upcomingFor(onlyUser, 7) : undefined, labels: { ...MARKS, HO: "Holiday" }, rows, rule: { grace: st("late_grace_min", 15), limit: st("late_limit", 3), fine: st("late_fine", 100) } });
}

// One person's attendance for any date range: counts, late days (Mondays kept apart), extra time and the day-by-day list.
// Late = after shift start + grace. Extra time = hours worked beyond the shift length (15+ minutes). "Completed the shift" = late, but worked the full shift length.
router.get("/person", requireAuth, (req, res) => {
  const me = req.user; let canAll = false; requirePermission("attendance:view_all")(req, { status: () => ({ json: () => {} }) }, () => { canAll = true; });
  const userId = canAll ? String(req.query.userId || me.userId) : me.userId;
  const u = db.prepare("SELECT u.id, u.name, u.designation, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.id = ?").get(userId);
  if (!u) return res.status(404).json({ error: "Person not found" });
  const now = istToday(), D = /^\d{4}-\d{2}-\d{2}$/;
  let from = D.test(req.query.from || "") ? req.query.from : now.slice(0, 8) + "01", to = D.test(req.query.to || "") ? req.query.to : now;
  if (to > now) to = now; if (from > to) from = to;
  if ((new Date(to) - new Date(from)) / 864e5 > 400) return res.status(400).json({ error: "Choose a range of up to one year" });
  const marks = new Map(db.prepare("SELECT mark_date, status, in_time, out_time, late_reason FROM attendance_marks WHERE user_id = ? AND mark_date BETWEEN ? AND ?").all(userId, from, to).map((r) => [r.mark_date, r]));
  const cals = {}; for (let m = from.slice(0, 7); m <= to.slice(0, 7); m = new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 1)).toISOString().slice(0, 7)) Object.assign(cals, calendarRules(m, [userId]));
  const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const t = { present: 0, late: 0, half: 0, leave: 0, absent: 0, weekoff: 0, holiday: 0, extraDays: 0, lateMon: { days: 0, minutes: 0 }, lateOther: { days: 0, minutes: 0 }, extraMinutes: 0, lateButCompleted: 0, workedMinutes: 0 };
  const days = [];
  for (let d = from; d <= to; d = new Date(new Date(d + "T00:00:00Z").getTime() + 864e5).toISOString().slice(0, 10)) {
    const mk = marks.get(d), cal = cals[d], wd = new Date(d + "T00:00:00Z").getUTCDay();
    let st = mk?.status || ""; let note = "";
    if (!st && cal) { st = cal.kind; note = cal.kind === "HO" ? `Holiday${cal.name ? ": " + cal.name : ""}` : "Week off"; }
    if (!st) continue;
    if (st === "HO") t.holiday++; else if (st === "W") t.weekoff++; else if (st === "P") t.present++; else if (st === "L") { t.late++; t.present++; } else if (st === "H") t.half++; else if (st === "LV") t.leave++; else if (st === "A") t.absent++;
    if (mk && cal?.extra && ["P", "L", "H"].includes(st)) { t.extraDays++; note = "Extra day (worked on a week off / holiday)"; }
    const w = shiftWindow(userId, d), shiftMin = Math.max(0, mm(w.end) - mm(w.start));
    const worked = mk?.in_time && mk?.out_time ? Math.max(0, mm(mk.out_time) - mm(mk.in_time)) : 0;
    const lateMin = mk?.in_time && isLateArrival(userId, d, mk.in_time) ? Math.max(0, mm(mk.in_time) - mm(w.start)) : 0;
    const extra = worked && shiftMin && worked - shiftMin >= 15 ? worked - shiftMin : 0;
    const completed = !!(lateMin && worked && shiftMin && worked >= shiftMin);
    if (lateMin) { const k = wd === 1 ? t.lateMon : t.lateOther; k.days++; k.minutes += lateMin; if (completed) t.lateButCompleted++; }
    t.extraMinutes += extra; t.workedMinutes += worked;
    days.push({ date: d, weekday: WD[wd], monday: wd === 1, status: st, inTime: mk?.in_time || "", outTime: mk?.out_time || "", shift: w.start && w.end ? `${w.start} – ${w.end}` : "", shiftMin, workedMin: worked, lateMin, extraMin: extra, completed, reason: mk?.late_reason || "", note });
  }
  res.json({ person: u, from, to, totals: t, days });
});

// Download the month as an Excel sheet: every person, every day: status, login time, logout time, hours.
const hoursBetween = (a, b) => { if (!a || !b) return null; const [h1, m1] = a.split(":").map(Number), [h2, m2] = b.split(":").map(Number); const x = (h2 * 60 + m2) - (h1 * 60 + m1); return x > 0 ? Math.round(x / 6) / 10 : null; };
router.get("/export", requireAuth, requirePermission("attendance:view_all"), async (req, res) => {
  const now = istToday();
  const okMonth = (v) => /^\d{4}-\d{2}$/.test(v || "");
  const from = okMonth(req.query.from) ? req.query.from : okMonth(req.query.month) ? req.query.month : now.slice(0, 7);
  let to = okMonth(req.query.to) ? req.query.to : okMonth(req.query.month) ? req.query.month : from;
  if (to < from) to = from;
  const months = []; for (let c = from; c <= to && months.length < 24; ) { months.push(c); const [yy, mm] = c.split("-").map(Number); c = mm === 12 ? `${yy + 1}-01` : `${yy}-${String(mm + 1).padStart(2, "0")}`; }
  const staff = db.prepare(`SELECT u.id, u.name, u.employee_code, u.designation, d.name AS department FROM users u LEFT JOIN departments d ON d.id = u.department_id WHERE u.active = 1 AND COALESCE(u.no_attendance,0) = 0 ORDER BY d.name, u.name`).all();
  const { default: ExcelJS } = await import("exceljs");
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Daily log");
  ws.columns = [["Date", 12], ["Employee code", 14], ["Name", 24], ["Department", 18], ["Designation", 24], ["Status", 16], ["Login time", 11], ["Logout time", 11], ["Hours", 8], ["Note", 28]].map(([header, width]) => ({ header, width }));
  const sm = wb.addWorksheet("Month summary");
  sm.columns = [["Month", 10], ["Name", 24], ["Department", 18], ["Present", 9], ["Late", 7], ["Half day", 9], ["Leave", 8], ["Absent", 8], ["Week off", 9], ["Holiday", 9], ["Extra days", 10], ["Not marked", 11], ["Total hours", 11], ["Fines (Rs)", 11]].map(([header, width]) => ({ header, width }));
  for (const month of months) {
    const [y, m] = month.split("-").map(Number);
    const last = month > now.slice(0, 7) ? 0 : Math.min(new Date(y, m, 0).getDate(), month === now.slice(0, 7) ? Number(now.slice(8)) : 31);
    const marks = new Map(db.prepare("SELECT * FROM attendance_marks WHERE substr(mark_date,1,7) = ?").all(month).map((r) => [r.user_id + "|" + r.mark_date, r]));
    const fines = new Map(db.prepare("SELECT user_id, COALESCE(SUM(amount),0) t FROM fines WHERE substr(fine_date,1,7) = ? GROUP BY user_id").all(month).map((f) => [f.user_id, f.t]));
    const cal0 = calendarRules(month, staff.map((u) => u.id));
    for (const u of staff) {
      const c = { P: 0, L: 0, H: 0, LV: 0, A: 0, W: 0, HO: 0, none: 0, extra: 0 }; let hrs = 0;
      for (let d = 1; d <= last; d++) {
        const date = `${month}-${String(d).padStart(2, "0")}`;
        const r = marks.get(u.id + "|" + date), cal = cal0[date];
        const h = hoursBetween(r?.in_time, r?.out_time);
        if (h) hrs += h;
        let label = "Not marked", note = r?.note || "";
        if (r) { label = MARKS[r.status]; c[r.status]++; if (cal?.extra && ["P", "L", "H"].includes(r.status)) { c.extra++; note = note ? note + " · Extra day" : "Extra day (worked on a week off / holiday)"; } }
        else if (cal?.kind === "W") { label = "Week off"; c.W++; note = cal.name || note; }
        else if (cal?.kind === "HO") { label = "Holiday"; c.HO++; note = cal.name || "Nobody came"; }
        else c.none++;
        ws.addRow([date, u.employee_code || "", u.name, u.department || "", u.designation || "", label, r?.in_time || "", r?.out_time || "", h ?? "", note]);
      }
      sm.addRow([month, u.name, u.department || "", c.P, c.L, c.H, c.LV, c.A, c.W, c.HO, c.extra, c.none, Math.round(hrs * 10) / 10, fines.get(u.id) || 0]);
    }
  }
  for (const sh of [ws, sm]) { sh.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } }; sh.getRow(1).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF6D4AFF" } }; sh.views = [{ state: "frozen", ySplit: 1 }]; }
  ws.autoFilter = { from: "A1", to: "J1" };
  res.setHeader("Content-Type", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  res.setHeader("Content-Disposition", `attachment; filename="attendance-${from === to ? from : from + "_to_" + to}.xlsx"`);
  await wb.xlsx.write(res); res.end();
});

// GET /api/attendance/registered — whether the current user has a registered device
router.get("/registered", requireAuth, (req, res) => {
  const rows = db
    .prepare("SELECT id, device_label, created_at FROM webauthn_credentials WHERE user_id = ?")
    .all(req.user.userId);
  res.json(rows);
});

// Admin override — for the day someone's phone breaks and they need attendance logged manually.
// Always recorded with method 'manual' so it's clearly distinguishable in reports.
router.post("/manual", requireAuth, requirePermission("attendance:manual_override"), (req, res) => {
  const { userId, type } = req.body || {};
  if (!userId || !["check_in", "check_out"].includes(type)) {
    return res.status(400).json({ error: "userId and type ('check_in'|'check_out') are required" });
  }
  const id = randomUUID();
  db.prepare("INSERT INTO attendance (id, user_id, type, method) VALUES (?, ?, ?, 'manual')").run(id, userId, type);
  res.status(201).json({ id, userId, type, method: "manual" });
});

// ---- Google Sheet copy of attendance (admin) ----
const isAdmin = (u) => u?.roleName === "admin";
router.get("/sheet", requireAuth, (req, res) => { if (!isAdmin(req.user)) return res.status(403).json({ error: "Admin only" }); res.json({ ...sheetState(), script: sheetScript() }); });
router.put("/sheet", requireAuth, (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).json({ error: "Admin only" });
  const url = String(req.body?.url || "").trim(), link = String(req.body?.link || "").trim();
  if (url && !/^https:\/\/script\.google\.com\/(a\/macros\/[^/]+\/)?macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url)) return res.status(400).json({ error: "That is not the Apps Script web app link. It ends with /exec" });
  if (link && !/^https:\/\/docs\.google\.com\/spreadsheets\//.test(link)) return res.status(400).json({ error: "The sheet link should start with https://docs.google.com/spreadsheets/" });
  saveSheetSettings({ url, link }); res.json({ ok: true });
});
router.post("/sheet/send", requireAuth, async (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).json({ error: "Admin only" });
  const r = await pushAll(); res.status(r.ok ? 200 : 400).json(r.ok ? { ok: true, status: sheetState().status } : { error: r.error });
});

// ---- Clear old attendance (admin). A copy is always saved on the server first. ----
router.get("/clear-old/preview", requireAuth, (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).json({ error: "Admin only" });
  const before = String(req.query.before || "");
  if (!DATE_RE.test(before)) return res.status(400).json({ error: "Choose a date" });
  const r = db.prepare("SELECT COUNT(*) n, MIN(mark_date) a, MAX(mark_date) b FROM attendance_marks WHERE mark_date < ?").get(before);
  res.json({ count: r.n, from: r.a, to: r.b });
});
router.post("/clear-old", requireAuth, (req, res) => {
  if (!isAdmin(req.user)) return res.status(403).json({ error: "Admin only" });
  const { before, confirm } = req.body || {};
  if (!DATE_RE.test(before || "") || before > istToday()) return res.status(400).json({ error: "Choose a date up to today" });
  if (confirm !== "DELETE") return res.status(400).json({ error: "Type DELETE to confirm" });
  const rows = db.prepare("SELECT * FROM attendance_marks WHERE mark_date < ?").all(before);
  if (!rows.length) return res.json({ ok: true, deleted: 0 });
  const dir = path.join(process.env.DATA_DIR || path.join(process.cwd()), "attendance-backups"); fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `attendance-before-${before}-${Date.now()}.json`); fs.writeFileSync(file, JSON.stringify(rows));
  const months = [...new Set(rows.map((r) => r.mark_date.slice(0, 7)))];
  db.prepare("DELETE FROM attendance_marks WHERE mark_date < ?").run(before);
  for (const m of months) { try { syncLateFines(m); } catch {} }
  res.json({ ok: true, deleted: rows.length, backup: path.basename(file) });
});

export default router;
