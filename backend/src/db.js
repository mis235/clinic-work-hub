import Database from "better-sqlite3";
import path from "node:path";
import fs from "node:fs";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// CLINIC_DB_FILE lets test scripts point at a throwaway database instead of the real one.
// DATA_DIR points at a persistent disk when hosted (e.g. /var/data on Render); locally it defaults to backend/.
const dataDir = process.env.DATA_DIR || path.join(__dirname, "..");
fs.mkdirSync(dataDir, { recursive: true });
const dbFile = process.env.CLINIC_DB_FILE || "clinic.db";
const db = new Database(path.join(dataDir, dbFile));

db.pragma("journal_mode = WAL");
db.pragma("foreign_keys = ON");

// ---------------------------------------------------------------------------
// RBAC core: USER -> ROLE -> DEPARTMENT -> PERMISSION -> ACTION
// This is the single source of truth for authorization across every device
// and every channel (web, PWA, WhatsApp). Nothing checks "is this an admin
// device" anywhere in the codebase — only "does this user's role grant this
// permission".
// ---------------------------------------------------------------------------
db.exec(`
CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE
);

CREATE TABLE IF NOT EXISTS roles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE          -- 'admin' | 'manager' | 'staff' (extensible)
);

CREATE TABLE IF NOT EXISTS permissions (
  id TEXT PRIMARY KEY,
  action TEXT NOT NULL UNIQUE        -- e.g. 'task:assign', 'task:view_all', 'staff:manage'
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role_id TEXT NOT NULL REFERENCES roles(id),
  permission_id TEXT NOT NULL REFERENCES permissions(id),
  PRIMARY KEY (role_id, permission_id)
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  phone TEXT UNIQUE,                 -- used for WhatsApp matching; nullable for system-only accounts
  email TEXT UNIQUE,                 -- used for password login (admins/managers) AND payslip/notification delivery for everyone
  password_hash TEXT,                -- for email/password login
  pin_hash TEXT,                     -- for quick PIN login (mobile-friendly, staff)
  role_id TEXT NOT NULL REFERENCES roles(id),
  department_id TEXT REFERENCES departments(id),
  active INTEGER NOT NULL DEFAULT 1,
  birthday TEXT,                      -- 'MM-DD' format, nullable until provided
  joined_at TEXT,                     -- ISO date, used to compute years of experience
  designation TEXT,                   -- job title, e.g. "MIS", "COS", "Director" — shown in the Staff directory
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Every device/session a user is logged in on. Lets us show "Devices" and
-- support remote revocation, per the multi-device security requirement.
CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  device_label TEXT,                 -- e.g. "Chrome on Windows", "iPhone PWA"
  channel TEXT NOT NULL DEFAULT 'web', -- 'web' | 'pwa' | 'whatsapp'
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT
);

CREATE TABLE IF NOT EXISTS checklist_templates (
  id TEXT PRIMARY KEY,
  category TEXT NOT NULL,
  title TEXT NOT NULL,
  default_notes TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- The single, central task record. Every channel (web, PWA, WhatsApp) reads
-- and writes to this same table — this is what makes "accept on WhatsApp,
-- see it on desktop instantly" possible: there is only ever one record.
CREATE TABLE IF NOT EXISTS tasks (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  title TEXT NOT NULL,
  category TEXT NOT NULL,
  notes TEXT,
  due_date TEXT,
  status TEXT NOT NULL DEFAULT 'pending',  -- pending|sent|accepted|in_progress|done|extension_requested|issue_reported
  whatsapp_message_id TEXT,
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL REFERENCES tasks(id),
  event TEXT NOT NULL,
  detail TEXT,
  channel TEXT NOT NULL DEFAULT 'web',   -- which channel produced this event
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS whatsapp_inbound_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  from_phone TEXT NOT NULL,
  raw_payload TEXT NOT NULL,
  matched_task_id TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- --------------------------------------------------------------------------
-- Policies: versioned documents every staff member must acknowledge reading.
-- A new version does NOT retroactively count old acknowledgments -- if the
-- text changes, everyone needs to re-acknowledge, so admin can always see
-- exactly who has and hasn't read the CURRENT version of each policy.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS policies (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  category TEXT NOT NULL,          -- e.g. 'HR', 'Clinical', 'Conduct', 'Safety'
  body TEXT NOT NULL,              -- markdown/plain text content
  version INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS policy_acknowledgments (
  id TEXT PRIMARY KEY,
  policy_id TEXT NOT NULL REFERENCES policies(id),
  policy_version INTEGER NOT NULL,   -- which version was acknowledged
  user_id TEXT NOT NULL REFERENCES users(id),
  acknowledged_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(policy_id, policy_version, user_id)
);

-- --------------------------------------------------------------------------
-- Remaining Google Site sections: Management/team profiles, HR offer letters,
-- Learning & Resources training videos, and Upcoming Events. These pages were
-- EMPTY on the source site, so there's no content to migrate -- these tables
-- exist so admin has somewhere real to put content once it's ready, not
-- because I invented data to fill them.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS team_profiles (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  title TEXT,
  bio TEXT,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS offer_letters (
  id TEXT PRIMARY KEY,
  user_id TEXT REFERENCES users(id),  -- nullable: an offer letter can be issued before the person has a login yet
  candidate_name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  department TEXT,
  salary_text TEXT,                    -- kept as free text -- currency/structure varies too much to force a schema
  start_date TEXT,
  body_text TEXT NOT NULL,             -- the generated letter, stored so it can be reprinted identically later
  created_by TEXT NOT NULL REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS training_videos (
  id TEXT PRIMARY KEY,
  department TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS training_video_views (
  video_id TEXT NOT NULL REFERENCES training_videos(id),
  user_id TEXT NOT NULL REFERENCES users(id),
  viewed_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (video_id, user_id)
);

-- Festivals and one-off important dates (recurring yearly). Birthdays and
-- years-of-experience are NOT stored here -- they're computed live from
-- users.birthday and users.joined_at so there's only ever one place that
-- data lives.
CREATE TABLE IF NOT EXISTS clinic_events (
  id TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  event_type TEXT NOT NULL,      -- 'festival' | 'important_date' | 'event'
  event_date TEXT NOT NULL,      -- MM-DD for recurring, or full ISO date for one-off events
  recurring INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- --------------------------------------------------------------------------
-- Multi-company payroll. You operate three legal entities (Shanta's Derma
-- Pharmacy, Dr. Nishita's Clinic, Dr. Nishita Skin Hair & Aesthetics) that
-- share one staff app but need separate letterheads and payslip records.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS companies (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL UNIQUE,
  address TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Recurring monthly pay structure per employee. Admin sets this once; the
-- monthly payslip generator uses it as the default each month (a one-off
-- change like a bonus is entered when generating that month's slip, not
-- stored here permanently).
CREATE TABLE IF NOT EXISTS pay_profiles (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  employee_code TEXT,          -- e.g. NC2025MIS02
  position TEXT,                -- e.g. "MIS Executive" -- shown on the payslip
  pan TEXT,
  basic_salary REAL NOT NULL DEFAULT 0,
  leave_bonus REAL NOT NULL DEFAULT 0,
  overtime REAL NOT NULL DEFAULT 0,
  other_allowances REAL NOT NULL DEFAULT 0,
  pf REAL NOT NULL DEFAULT 0,
  tds REAL NOT NULL DEFAULT 0,
  other_deductions REAL NOT NULL DEFAULT 0,
  retention REAL NOT NULL DEFAULT 0,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- One generated payslip per employee per month. Stored as a snapshot (not
-- recalculated from pay_profiles later) so a payslip never silently changes
-- after the fact even if the employee's ongoing salary structure changes.
CREATE TABLE IF NOT EXISTS payslips (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  company_id TEXT NOT NULL REFERENCES companies(id),
  pay_period TEXT NOT NULL,        -- 'YYYY-MM'
  pay_date TEXT NOT NULL,          -- ISO date
  basic_salary REAL NOT NULL,
  leave_bonus REAL NOT NULL,
  overtime REAL NOT NULL,
  other_allowances REAL NOT NULL,
  pf REAL NOT NULL,
  tds REAL NOT NULL,
  other_deductions REAL NOT NULL,
  retention REAL NOT NULL,
  net_payable REAL NOT NULL,
  pdf_path TEXT,
  emailed_at TEXT,
  email_error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, pay_period)
);

-- --------------------------------------------------------------------------
-- Biometric attendance via the staff member's own phone (WebAuthn).
-- No physical scanner: the phone's fingerprint/Face ID unlocks a
-- cryptographic credential registered to that user. The clinic never sees
-- or stores the actual fingerprint/face data — only the device vendor's OS
-- does that. We only store the public key half of a standard WebAuthn
-- credential, which is useless without the matching phone.
-- --------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS webauthn_credentials (
  id TEXT PRIMARY KEY,               -- credential ID (base64url), from the authenticator
  user_id TEXT NOT NULL REFERENCES users(id),
  public_key TEXT NOT NULL,          -- base64url-encoded public key
  counter INTEGER NOT NULL DEFAULT 0,
  device_label TEXT,                 -- e.g. "iPhone 13 — registered 4 Sep"
  transports TEXT,                   -- JSON array, e.g. ["internal"]
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- Short-lived challenges between "start" and "verify" calls of a WebAuthn
-- ceremony. One row per in-flight attempt; deleted once consumed.
CREATE TABLE IF NOT EXISTS webauthn_challenges (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  challenge TEXT NOT NULL,
  purpose TEXT NOT NULL,             -- 'register' | 'checkin'
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS fines (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  fine_date TEXT NOT NULL,            -- YYYY-MM-DD (India date the fine is for)
  category TEXT NOT NULL,             -- late | dress_code | misbehaviour | absent | other
  amount REAL NOT NULL,
  note TEXT,
  added_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_fines_user_date ON fines(user_id, fine_date);

CREATE TABLE IF NOT EXISTS attendance (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  type TEXT NOT NULL,                -- 'check_in' | 'check_out'
  method TEXT NOT NULL DEFAULT 'biometric', -- 'biometric' | 'manual' (manual = admin override, always logged as such)
  latitude REAL,
  longitude REAL,
  recorded_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------------------
-- Shift checklists: the recurring, section-based Opening / During-the-day /
-- End-of-day checklist each role fills in once per shift, with optional photo
-- evidence + AI check and role-specific KPI metrics. This is distinct from
-- "tasks" above, which are one-off items an admin assigns ad hoc. Ported from
-- the clinic's real Google Apps Script + Sheets checklist system (role_name
-- here matches the "Role" column from that system's submission log).
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS shift_checklist_templates (
  id TEXT PRIMARY KEY,
  role_name TEXT NOT NULL,           -- e.g. "Pharmacy Coordinator" — matches users.shift_role
  shift TEXT NOT NULL DEFAULT 'Morning', -- default shift this role usually works
  section TEXT NOT NULL,             -- e.g. "Opening", "During the Day", "End of Day"
  item_text TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shift_checklist_metric_fields (
  id TEXT PRIMARY KEY,
  role_name TEXT NOT NULL,
  field_name TEXT NOT NULL,          -- e.g. "Patients Counselled"
  sort_order INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shift_checklist_submissions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  role_name TEXT NOT NULL,
  shift TEXT NOT NULL,               -- 'Morning' | 'Evening'
  work_date TEXT NOT NULL,           -- 'YYYY-MM-DD'
  items_json TEXT NOT NULL,          -- [{ section, text, done }]
  metrics_json TEXT,                 -- { fieldName: value }
  completed INTEGER NOT NULL,
  total INTEGER NOT NULL,
  completion_pct INTEGER NOT NULL,
  photo_path TEXT,                   -- served from /uploads
  photo_live_timestamp TEXT,         -- captured client-side at the moment the photo was taken (anti-fraud, mirrors the real system)
  photo_ai_check TEXT,               -- AI verification verdict, or a plain-language reason it wasn't available
  submitted_at TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE(user_id, work_date, shift)
);
`);

// --- lightweight migrations for databases created before a column existed ---
// CREATE TABLE IF NOT EXISTS above only helps brand-new databases; anyone who
// seeded before this column was added needs it patched in. Safe to run every
// boot — it's a no-op once the column exists.
function ensureColumn(table, column, ddl) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes(column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${ddl}`);
}
{ // payslips made before the draft/sent step existed count as already sent, so staff do not lose sight of them
  const had = db.prepare("PRAGMA table_info(payslips)").all().some((c) => c.name === "published_at");
  ensureColumn("payslips", "published_at", "published_at TEXT");
  if (!had) db.exec("UPDATE payslips SET published_at = COALESCE(emailed_at, datetime('now'))");
}
ensureColumn("fines", "locked", "locked INTEGER DEFAULT 0");
// A payslip that was emailed must also be in the staff login (earlier versions emailed without publishing).
db.exec("UPDATE payslips SET published_at = emailed_at WHERE published_at IS NULL AND emailed_at IS NOT NULL");
ensureColumn("payslips", "fines_amount", "fines_amount REAL DEFAULT 0"); // fines taken in this slip (shown on its own line; also inside other_deductions)
ensureColumn("pay_profiles", "incentive", "incentive REAL DEFAULT 0");
ensureColumn("pay_profiles", "arrears", "arrears REAL DEFAULT 0");
ensureColumn("payslips", "incentive", "incentive REAL DEFAULT 0");
ensureColumn("payslips", "arrears", "arrears REAL DEFAULT 0");
ensureColumn("payslips", "info_json", "info_json TEXT");
ensureColumn("pay_profiles", "pay_type", "pay_type TEXT");            // monthly | daily | hourly
ensureColumn("pay_profiles", "pay_rate", "pay_rate REAL");            // amount per month / day / hour (to match pay_type)
ensureColumn("pay_profiles", "bank_name", "bank_name TEXT");
ensureColumn("pay_profiles", "account_holder", "account_holder TEXT");
ensureColumn("pay_profiles", "account_number", "account_number TEXT");
ensureColumn("pay_profiles", "ifsc", "ifsc TEXT");
ensureColumn("pay_profiles", "branch", "branch TEXT");
ensureColumn("users", "designation", "designation TEXT");
ensureColumn("users", "shift_role", "shift_role TEXT"); // which shift-checklist template this person fills in (matches shift_checklist_templates.role_name); null = no daily shift checklist

// --- Staff onboarding record (added for the Onboarding module) ---
ensureColumn("users", "employee_code", "employee_code TEXT");
ensureColumn("users", "employment_type", "employment_type TEXT");          // Full-time | Part-time | Contract | Intern
ensureColumn("users", "reporting_to", "reporting_to TEXT");                // name of the manager they report to
ensureColumn("users", "gender", "gender TEXT");
ensureColumn("users", "blood_group", "blood_group TEXT");
ensureColumn("users", "no_attendance", "no_attendance INTEGER DEFAULT 0");   // 1 = attendance is not required for this person
try { // one time: the director and the doctor-owner do not mark attendance
  if (!db.prepare("SELECT 1 FROM app_settings WHERE key = 'noatt_seeded'").get()) {
    db.prepare("UPDATE users SET no_attendance = 1 WHERE active = 1 AND (name LIKE 'Shreyas%' OR (name LIKE '%Nishita%' AND name LIKE '%Ranka%'))").run();
    db.prepare("INSERT OR REPLACE INTO app_settings (key, value) VALUES ('noatt_seeded', '1')").run();
  }
} catch {}
ensureColumn("users", "address", "address TEXT");
ensureColumn("users", "emergency_contact_name", "emergency_contact_name TEXT");
ensureColumn("users", "emergency_contact_phone", "emergency_contact_phone TEXT");
ensureColumn("users", "onboarding_docs", "onboarding_docs TEXT");          // JSON {docKey: true} — which paperwork has been collected
ensureColumn("users", "must_change_pin", "must_change_pin INTEGER NOT NULL DEFAULT 0");
// Live progress: a checklist row exists as 'in_progress' from the first tick, 'submitted' after Submit.
ensureColumn("shift_checklist_submissions", "status", "status TEXT NOT NULL DEFAULT 'submitted'");
ensureColumn("shift_checklist_submissions", "updated_at", "updated_at TEXT");

// --- Documents hub, document templates, generated documents, richer training ---
db.exec(`
CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  department_id TEXT REFERENCES departments(id),
  title TEXT NOT NULL,
  category TEXT NOT NULL DEFAULT 'Document',   -- Sheet | Dashboard | Document | Report | Other
  kind TEXT NOT NULL DEFAULT 'file',           -- 'file' | 'link'
  url TEXT,                                    -- for links (Google Sheet, dashboard, ...)
  file_path TEXT,                              -- for uploaded files (private folder, served only via authenticated route)
  file_name TEXT,
  mime TEXT,
  size INTEGER,
  note TEXT,
  uploaded_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS library_folders (
  id TEXT PRIMARY KEY,
  parent_id TEXT REFERENCES library_folders(id),
  name TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS library_files (
  id TEXT PRIMARY KEY,
  folder_id TEXT REFERENCES library_folders(id),
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  mime TEXT,
  size INTEGER,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS doc_templates (
  id TEXT PRIMARY KEY,
  kind TEXT NOT NULL,                          -- 'offer_letter' | 'payslip'
  name TEXT NOT NULL,
  company_id TEXT REFERENCES companies(id),    -- null = any company
  file_path TEXT NOT NULL,
  file_name TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS generated_docs (
  id TEXT PRIMARY KEY,
  template_id TEXT REFERENCES doc_templates(id),
  kind TEXT NOT NULL,
  user_id TEXT REFERENCES users(id),
  company_id TEXT REFERENCES companies(id),
  period TEXT,
  file_path TEXT NOT NULL,
  file_name TEXT,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
db.exec(`
CREATE TABLE IF NOT EXISTS role_duties (   -- job responsibilities remembered per job title, reused in the next offer letter
  designation TEXT PRIMARY KEY, duties TEXT NOT NULL
);
`);
db.prepare("INSERT OR IGNORE INTO role_duties (designation, duties) VALUES (?, ?)").run("Therapist", JSON.stringify(["Perform skin, hair, and aesthetic treatments according to clinic protocols", "Assist with patient consultations and provide treatment recommendations", "Manage client appointments and maintain treatment schedules", "Ensure all equipment and tools are clean, sterilised, and well-maintained", "Keep accurate records of patient treatments and progress", "Provide excellent customer service and maintain a professional environment", "Any other duties as assigned by Dr. Nishita Ranka or authorised supervisors"]));
db.exec(`
CREATE TABLE IF NOT EXISTS app_links (
  key TEXT PRIMARY KEY,            -- 'assistant' | 'dashboard' | any future connected tool
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  audience TEXT NOT NULL DEFAULT 'all',   -- 'all' | 'lead' (admin + managers)
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
`);
db.prepare("INSERT OR IGNORE INTO app_links (key, title, url, audience) VALUES (?, ?, ?, ?)").run("assistant", "Clinic Assistant", "http://72.60.101.59:3005", "all");
db.prepare("INSERT OR IGNORE INTO app_links (key, title, url, audience) VALUES (?, ?, ?, ?)").run("patient_live", "Patients Dashboard (live link)", "", "lead");
db.prepare("INSERT OR IGNORE INTO app_links (key, title, url, audience) VALUES (?, ?, ?, ?)").run("dashboard", "Clinic Dashboards", "https://claude.ai/code/artifact/c04a5c65-a3ee-4deb-be45-01658e364d8d", "lead");
db.prepare("INSERT OR IGNORE INTO app_links (key, title, url, audience) VALUES (?, ?, ?, ?)").run("checklist_dashboard", "Checklist Dashboard", "https://script.google.com/a/macros/drnishitaranka.com/s/AKfycbykM1B3b4PZGN7wdWn4lxE6GjLnl-uwtrhgwtldX4m4HzVZd4XKoJW2L-CgOZqded8/exec?dashboard=1", "lead");
ensureColumn("documents", "staff_user_id", "staff_user_id TEXT REFERENCES users(id)");  // set = a personal HR file (ID proof, certificates...) visible to admin + that person only
ensureColumn("documents", "doc_type", "doc_type TEXT");                                   // key from the onboarding document checklist
ensureColumn("training_videos", "description", "description TEXT");
ensureColumn("training_videos", "file_path", "file_path TEXT");            // uploaded video file (private, streamed via authenticated route)
ensureColumn("training_videos", "mime", "mime TEXT");
ensureColumn("training_videos", "sort_order", "sort_order INTEGER NOT NULL DEFAULT 0");
ensureColumn("users", "photo_path", "photo_path TEXT");                    // profile picture (private file, served through an authenticated route)
ensureColumn("users", "alt_phone", "alt_phone TEXT");                      // alternate phone number
ensureColumn("training_videos", "folder", "folder TEXT");                  // optional folder inside a department's library
ensureColumn("training_videos", "kind", "kind TEXT NOT NULL DEFAULT 'video'"); // video | file (PDF, slides, sheets...)
ensureColumn("training_videos", "file_name", "file_name TEXT");
db.exec(`
CREATE TABLE IF NOT EXISTS face_templates (
  user_id TEXT PRIMARY KEY REFERENCES users(id),
  descriptors TEXT NOT NULL,           -- JSON array of 128-number face descriptors (no photo is stored for matching)
  enrolled_by TEXT REFERENCES users(id),
  enrolled_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE TABLE IF NOT EXISTS kiosk_devices (
  id TEXT PRIMARY KEY,
  label TEXT NOT NULL,
  created_by TEXT REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  revoked_at TEXT,
  last_seen TEXT
);
CREATE TABLE IF NOT EXISTS face_checkins (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id),
  device_id TEXT,
  distance REAL,
  mark TEXT,
  snapshot_path TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);`);
ensureColumn("face_templates", "embeddings", "embeddings TEXT"); // v2: 512-number face prints made by the server face engine (JSON array of arrays)

ensureColumn("generated_docs", "emailed_at", "emailed_at TEXT");
ensureColumn("generated_docs", "email_error", "email_error TEXT");
ensureColumn("face_checkins", "kind", "kind TEXT");
ensureColumn("face_checkins", "undone_at", "undone_at TEXT");
ensureColumn("face_checkins", "prev", "prev TEXT");
ensureColumn("face_checkins", "phone_id", "phone_id TEXT");
db.exec(`CREATE TABLE IF NOT EXISTS kiosk_phones (
  id TEXT PRIMARY KEY,
  device_id TEXT,
  label TEXT NOT NULL,
  first_seen TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen TEXT,
  blocked_at TEXT
)`);
ensureColumn("kiosk_phones", "scan_mode", "scan_mode TEXT");
ensureColumn("kiosk_phones", "ready_ms", "ready_ms INTEGER");
ensureColumn("attendance", "note", "note TEXT");
ensureColumn("attendance", "selfie_path", "selfie_path TEXT");
ensureColumn("users", "shift_start", "shift_start TEXT");
ensureColumn("users", "shift_end", "shift_end TEXT");
ensureColumn("users", "late_fine_type", "late_fine_type TEXT");
ensureColumn("users", "late_fine_value", "late_fine_value REAL");
ensureColumn("policies", "file_name", "file_name TEXT");
ensureColumn("policies", "file_path", "file_path TEXT");
ensureColumn("library_folders", "admin_only", "admin_only INTEGER NOT NULL DEFAULT 0");
ensureColumn("library_folders", "dept_id", "dept_id TEXT");
ensureColumn("library_files", "url", "url TEXT");

export default db;
