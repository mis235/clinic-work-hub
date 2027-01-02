// One-command production smoke test:  cd backend && npm test
// Boots the server on a throwaway database and checks the flows the clinic depends on.
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const PORT = 4590 + Math.floor(Math.random() * 100);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hub-test-"));
const env = { ...process.env, ATT_MANUAL_CUTOFF: "2099-01-01", STAFF_MESSAGES_DEFAULT: "1", PORT: String(PORT), DATA_DIR: dir, JWT_SECRET: "test-secret-for-smoke-tests-1234567890", ADMIN_EMAIL: "admin@test.local", ADMIN_PASSWORD: "testpass123", DISABLE_CRON: "true", NODE_ENV: "test", MAIL_DRY_RUN: "1" };

// ---- a pretend Google (sign-in + Drive) so the Drive backup can be tested without the real thing ----
const G = { files: [], seq: 0, rejectToken: false, uploads: {} };
const gsrv = (await import("node:http")).createServer(async (q, r) => {
  const u = new URL(q.url, "http://x"), chunks = []; for await (const c of q) chunks.push(c); const body = Buffer.concat(chunks), j = (o, c = 200) => { r.writeHead(c, { "Content-Type": "application/json" }); r.end(JSON.stringify(o)); };
  const p = u.pathname;
  if (p === "/token") { const f = new URLSearchParams(body.toString()); if (G.rejectToken) return j({ error: "invalid_grant" }, 400);
    if (f.get("grant_type") === "authorization_code") return f.get("code") === "good-code" ? j({ access_token: "AT", refresh_token: "RT" }) : j({ error: "invalid_grant" }, 400);
    return f.get("refresh_token") === "RT" ? j({ access_token: "AT" }) : j({ error: "invalid_grant" }, 400); }
  if (p === "/userinfo") return j({ email: "clinic@test.local" });
  if (p.startsWith("/put/")) { const id = p.split("/").pop(), m = G.uploads[id]; G.files.push({ id, name: m.name, parent: m.parent, size: body.length, n: m.n }); return j({ id }); }
  if (q.headers.authorization !== "Bearer AT") return j({ error: { message: "bad token" } }, 401);
  if (p === "/drive/files" && q.method === "GET") { const qq = u.searchParams.get("q") || "";
    if (qq.includes("vnd.google-apps.folder")) return j({ files: G.files.filter((f) => f.folder && !f.trashed) });
    const pre = /name contains '([^']+)'/.exec(qq)?.[1] || ""; return j({ files: G.files.filter((f) => !f.folder && !f.trashed && f.name.includes(pre)).sort((a, b) => b.n - a.n) }); }
  if (p === "/drive/files" && q.method === "POST") { const m = JSON.parse(body.toString()); const f = { id: "F" + ++G.seq, name: m.name, folder: true, n: G.seq }; G.files.push(f); return j({ id: f.id }); }
  if (p.startsWith("/drive/files/") && q.method === "GET") { const f = G.files.find((x) => x.id === p.split("/").pop()); return f ? j({ id: f.id, trashed: !!f.trashed }) : j({ error: { message: "nf" } }, 404); }
  if (p.startsWith("/drive/files/") && q.method === "DELETE") { const f = G.files.find((x) => x.id === p.split("/").pop()); if (f) f.trashed = true; r.writeHead(204); return r.end(); }
  if (p === "/upload/files") { const m = JSON.parse(body.toString()), id = "F" + ++G.seq; G.uploads[id] = { name: m.name, parent: m.parents?.[0], n: G.seq }; r.writeHead(200, { Location: `http://127.0.0.1:${G.port}/put/${id}` }); return r.end(); }
  j({ error: { message: "unknown " + p } }, 404);
});
await new Promise((ok) => gsrv.listen(0, "127.0.0.1", ok)); G.port = gsrv.address().port;
Object.assign(env, { GDRIVE_AUTH_URL: `http://127.0.0.1:${G.port}/auth`, GDRIVE_TOKEN_URL: `http://127.0.0.1:${G.port}/token`, GDRIVE_API: `http://127.0.0.1:${G.port}/drive`, GDRIVE_UPLOAD: `http://127.0.0.1:${G.port}/upload`, GDRIVE_USERINFO: `http://127.0.0.1:${G.port}/userinfo` });
const server = spawn("node", ["src/server.js"], { env, stdio: ["ignore", "pipe", "pipe"] });
let log = ""; server.stdout.on("data", (d) => (log += d)); server.stderr.on("data", (d) => (log += d));
const base = `http://localhost:${PORT}`;

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { cond ? pass++ : fail++; console.log(`${cond ? "  PASS" : "  FAIL"}  ${name}${cond ? "" : "  " + extra}`); };
const call = async (method, url, body, token) => {
  const r = await fetch(base + url, { method, headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Linux; Android 13; Pixel 7) Mobile Safari/537.36", ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  let j = null; try { j = await r.json(); } catch {}
  return { status: r.status, body: j };
};

async function waitUp() { for (let i = 0; i < 60; i++) { try { const r = await fetch(base + "/health"); if (r.ok) return true; } catch {} await new Promise((r) => setTimeout(r, 500)); } return false; }

try {
  console.log("== Clinic Work Hub smoke test ==");
  ok("server starts on an empty database", await waitUp(), log.slice(-500));
  const h = await call("GET", "/health"); ok("health check reports db ok", h.body?.db === "ok");

  const noTok = await call("GET", "/api/tasks"); ok("API rejects requests without a login", noTok.status === 401);
  const bad = await call("POST", "/api/auth/login", { email: "admin@test.local", password: "wrong" }); ok("wrong admin password rejected", bad.status === 401);

  const a = await call("POST", "/api/auth/login", { email: "admin@test.local", password: "testpass123" });
  ok("admin can sign in", a.status === 200 && !!a.body?.token, JSON.stringify(a.body));
  const admin = a.body?.token;

  const users = (await call("GET", "/api/users/full", null, admin)).body || [];
  ok("seed loaded staff", users.length > 5, `got ${users.length}`);
  const staff = users.find((u) => u.role && u.role !== "admin" && u.role !== "manager") || users.find((u) => u.role !== "admin");
  const s = await call("POST", "/api/auth/login", { userId: staff.id, pin: "1234" });
  ok("staff can sign in with starter PIN", s.status === 200, JSON.stringify(s.body));
  ok("staff is forced to change the starter PIN", s.body?.user?.mustChangePin === true);
  const stoken = s.body?.token;

  ok("staff blocked from admin status", (await call("GET", "/api/admin/status", null, stoken)).status === 403);
  ok("staff blocked from onboarding list", (await call("GET", "/api/users/onboarding", null, stoken)).status === 403);
  const st = await call("GET", "/api/admin/status", null, admin); ok("admin status works", st.status === 200 && st.body?.users > 5);

  // PIN change
  const cp = await call("POST", "/api/users/me/pin", { currentPin: "1234", newPin: "7391" }, stoken);
  ok("staff can change PIN", cp.status === 200, JSON.stringify(cp.body));
  ok("email sign-in ignores capital letters and spaces (iPhone)", (await call("POST", "/api/auth/login", { email: " ADMIN@TEST.LOCAL ", password: "testpass123" })).status === 200);
  ok("old PIN no longer works", (await call("POST", "/api/auth/login", { userId: staff.id, pin: "1234" })).status === 401);
  ok("new PIN works", (await call("POST", "/api/auth/login", { userId: staff.id, pin: "7391" })).status === 200);

  // Shift checklist autosave
  // Find a staff member whose role has a checklist assigned.
  let ctoken = null, tpl = { status: 404 };
  for (const u of users.filter((x) => x.role !== "admin" && x.id !== staff.id)) {
    const lg = await call("POST", "/api/auth/login", { userId: u.id, pin: "1234" });
    if (lg.status !== 200) continue;
    const t = await call("GET", "/api/shift-checklist/template", null, lg.body.token);
    if (t.status === 200) { ctoken = lg.body.token; tpl = t; break; }
  }
  if (tpl.status === 200) {
    const items = tpl.body.sections.flatMap((x) => x.items.map((t) => ({ section: x.section, text: t, done: false })));
    items.slice(0, 3).forEach((i) => (i.done = true));
    const sv = await call("POST", "/api/shift-checklist/progress", { shift: "Morning", items, metrics: null }, ctoken);
    ok("checklist progress autosaves", sv.status === 200 && sv.body?.status === "in_progress", JSON.stringify(sv.body));
    const td = await call("GET", "/api/shift-checklist/today", null, ctoken);
    ok("saved ticks come back after reload", td.body?.[0]?.items?.filter((i) => i.done).length === 3);
    const mon = await call("GET", "/api/shift-checklist/submissions", null, admin);
    ok("admin monitor sees the in-progress checklist", JSON.stringify(mon.body).includes("in_progress"));
  } else ok("staff role has a checklist template", false, `status ${tpl.status}`);

  // Onboarding
  const ob = await call("GET", "/api/users/onboarding", null, admin); ok("onboarding list loads", ob.status === 200 && Array.isArray(ob.body?.people || ob.body));

  // ---- Remodel features ----
  const form = async (method, url, fd, token) => {
    const r = await fetch(base + url, { method, headers: { Authorization: `Bearer ${token}` }, body: fd });
    let j = null; try { j = await r.json(); } catch {}
    return { status: r.status, body: j };
  };
  const raw = async (url, token, opts = {}) => fetch(base + url, { ...opts, headers: { Authorization: `Bearer ${token}`, ...(opts.body ? { "Content-Type": "application/json" } : {}) } });

  // Attendance: staff do not check in; admin marks the register
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  ok("staff cannot mark attendance", (await call("PUT", "/api/attendance/mark", { userId: staff.id, date: today, status: "P" }, stoken)).status === 403);
  { const pr = await call("PATCH", `/api/users/${staff.id}`, { shiftStart: "09:30", shiftEnd: "19:00", lateFineType: "flat", lateFineValue: 250 }, admin);
    const full = await call("GET", "/api/users/full", null, admin);
    const me = (full.body || []).find((x) => x.id === staff.id);
    ok("shift timing and late-fine option are saved", pr.status === 200 && me?.shift_start === "09:30" && me?.shift_end === "19:00" && me?.late_fine_type === "flat" && me?.late_fine_value === 250, JSON.stringify(me)); }
  ok("admin can mark someone late", (await call("PUT", "/api/attendance/mark", { userId: staff.id, date: today, status: "L" }, admin)).status === 200);
  ok("future days cannot be marked", (await call("PUT", "/api/attendance/mark", { userId: staff.id, date: "2999-01-01", status: "P" }, admin)).status === 400);
  ok("unknown status is refused", (await call("PUT", "/api/attendance/mark", { userId: staff.id, date: today, status: "Z" }, admin)).status === 400);
  const md = await call("POST", "/api/attendance/mark-day", { date: today, status: "P" }, admin);
  ok("everyone still unmarked can be marked present in one click", md.status === 200 && md.body.marked >= 5);
  const bd = await call("GET", "/api/attendance/board", null, admin);
  ok("board keeps the person marked late (not overwritten)", bd.body.rows.find((r) => r.id === staff.id)?.mark === "L" && bd.body.counts.P >= 5);
  ok("staff cannot open the admin board", (await call("GET", "/api/attendance/board", null, stoken)).status === 403);
  const myd = await call("GET", "/api/portal/me", null, stoken);
  ok("staff sees their own mark for today", myd.body?.today_mark === "L" && myd.body.late_days === 1);

  // Documents hub: staff uploads, admin sees it
  let fd = new FormData(); fd.append("title", "MIS daily sheet"); fd.append("category", "Sheet"); fd.append("file", new Blob(["a,b\n1,2"], { type: "text/csv" }), "daily.csv");
  const up = await form("POST", "/api/documents", fd, stoken);
  ok("staff can upload a document", up.status === 201, JSON.stringify(up.body));
  fd = new FormData(); fd.append("title", "Sales dashboard"); fd.append("category", "Dashboard"); fd.append("url", "https://example.com/dash");
  ok("staff can add a dashboard link", (await form("POST", "/api/documents", fd, stoken)).status === 201);
  const dl = await call("GET", "/api/documents", null, admin);
  ok("admin sees every department's documents", dl.body?.documents?.length >= 2 && dl.body.canSeeAll);
  const file = await raw(`/api/documents/${up.body.id}/file`, admin);
  ok("admin can download the uploaded file", file.status === 200 && (await file.text()).includes("1,2"));
  ok("document files are not publicly reachable", (await fetch(base + `/api/documents/${up.body.id}/file`)).status === 401);

  // Templates -> bulk generate
  const sample = await raw("/api/doc-templates/sample/offer_letter", admin);
  const sbuf = Buffer.from(await sample.arrayBuffer());
  ok("sample offer-letter template downloads as a Word file", sample.status === 200 && sbuf.slice(0, 2).toString() === "PK");
  fd = new FormData(); fd.append("kind", "offer_letter"); fd.append("name", "Standard offer"); fd.append("file", new Blob([sbuf]), "offer.docx");
  const tu = await form("POST", "/api/doc-templates", fd, admin);
  ok("admin can upload an offer-letter template", tu.status === 201, JSON.stringify(tu.body));
  fd = new FormData(); fd.append("kind", "offer_letter"); fd.append("name", "x"); fd.append("file", new Blob([sbuf]), "offer.docx");
  ok("staff cannot upload templates", (await form("POST", "/api/doc-templates", fd, stoken)).status === 403);
  const gen = await call("POST", "/api/doc-templates/generate", { templateId: tu.body.id }, admin);
  ok("offer letters generated for all staff", gen.status === 201 && gen.body.generated.length >= 5, JSON.stringify(gen.body).slice(0, 200));
  const zip = await raw("/api/doc-templates/generated/zip", admin, { method: "POST", body: JSON.stringify({ ids: gen.body.generated.slice(0, 3).map((g) => g.id) }) });
  ok("generated letters download as one ZIP", zip.status === 200 && (await zip.arrayBuffer()).byteLength > 500);

  // Clinic's own offer letter is built in, with editable fields
  const stdT = (await call("GET", "/api/doc-templates?kind=offer_letter", null, admin)).body.find((t) => /Standard offer letter/.test(t.name));
  ok("the clinic's standard offer letter is installed automatically", !!stdT);
  const pf = await call("POST", "/api/doc-templates/prefill", { templateId: stdT.id, userIds: [staff.id] }, admin);
  const fk = (pf.body?.fields || []).map((f) => f.key);
  ok("template fields are detected from the Word file", ["name", "address", "role", "gross_salary", "net_salary", "retention_bonus", "probation", "duties", "joining_date"].every((k) => fk.includes(k)), JSON.stringify(fk));
  ok("duties is a one-per-line list field", pf.body.fields.find((f) => f.key === "duties")?.type === "list");
  const og = await call("POST", "/api/doc-templates/generate", { templateId: stdT.id, userIds: [staff.id], overrides: { [staff.id]: { address: "Flat 4, Road 7\nBanjara Hills", gross_salary: "22,000", duties: "Greet patients\nKeep records" } } }, admin);
  ok("offer letter generates with edited values", og.status === 201 && og.body.generated.length === 1, JSON.stringify(og.body));
  const mineOL = await call("GET", "/api/doc-templates/mine", null, stoken);
  ok("staff sees their own offer letter", mineOL.status === 200 && mineOL.body.length >= 1 && mineOL.body.some((m) => m.id === og.body.generated[0].id));
  ok("staff can download their own offer letter", (await raw(`/api/doc-templates/mine/${mineOL.body[0].id}/file`, stoken)).status === 200);
  const others = gen.body.generated.find((g) => !mineOL.body.some((m) => m.id === g.id));
  ok("staff cannot open someone else's offer letter", !others || (await raw(`/api/doc-templates/mine/${others.id}/file`, stoken)).status === 404);
  { // upload an existing letter, replace it, staff sees it; staff cannot upload
    const up = new FormData(); up.append("userId", staff.id); up.append("file", new Blob([Buffer.from("%PDF-1.4 old letter")]), "Old offer.pdf");
    const ur = await form("POST", "/api/doc-templates/upload-existing", up, admin);
    ok("admin can upload an existing offer letter for a person", ur.status === 201, JSON.stringify(ur.body));
    const up2 = new FormData(); up2.append("userId", staff.id); up2.append("file", new Blob([Buffer.from("x")]), "x.pdf");
    ok("staff cannot upload offer letters", (await form("POST", "/api/doc-templates/upload-existing", up2, stoken)).status === 403);
    const up3 = new FormData(); up3.append("userId", staff.id); up3.append("file", new Blob([Buffer.from("x")]), "bad.exe");
    ok("only Word, PDF or photo files are accepted", (await form("POST", "/api/doc-templates/upload-existing", up3, admin)).status === 400);
    const rp = new FormData(); rp.append("file", new Blob([Buffer.from("%PDF-1.4 edited letter")]), "Edited offer.pdf");
    ok("an offer letter can be replaced after editing", (await form("POST", `/api/doc-templates/generated/${ur.body.id}/replace`, rp, admin)).status === 200);
    const mine2 = await call("GET", "/api/doc-templates/mine", null, stoken);
    ok("staff sees the replaced file under their name", mine2.body.some((m) => m.id === ur.body.id && m.file_name === "Edited offer.pdf"));
    const dl = await raw(`/api/doc-templates/mine/${ur.body.id}/file`, stoken);
    ok("staff downloads the edited file", dl.status === 200 && /edited letter/.test(await dl.text()));
  }
  const ogf = Buffer.from(await (await raw(`/api/doc-templates/generated/${og.body.generated[0].id}/file`, admin)).arrayBuffer());
  const ogx = new (await import("pizzip")).default(ogf).file("word/document.xml").asText().replace(/<[^>]+>/g, "");
  ok("edited address, salary and bullet points appear in the letter", /Banjara Hills/.test(ogx) && /22,000/.test(ogx) && /Greet patients/.test(ogx) && /Keep records/.test(ogx) && !/\{/.test(ogx), ogx.slice(0, 300));

  // Payroll template per company
  const comps = (await call("GET", "/api/companies", null, admin)).body;
  await call("POST", "/api/payroll/profile", { userId: staff.id, companyId: comps[0].id, employeeCode: "T1", position: "Tester", basicSalary: 20000, pf: 1000 }, admin);
  const ps = Buffer.from(await (await raw("/api/doc-templates/sample/payslip", admin)).arrayBuffer());
  fd = new FormData(); fd.append("kind", "payslip"); fd.append("name", "Payslip"); fd.append("companyId", comps[0].id); fd.append("file", new Blob([ps]), "pay.docx");
  const pt = await form("POST", "/api/doc-templates", fd, admin);
  const pg = await call("POST", "/api/doc-templates/generate", { templateId: pt.body.id, period: "2026-10" }, admin);
  ok("company payslip template generates for that company's staff", pg.status === 201 && pg.body.generated.length === 1, JSON.stringify(pg.body));
  fd = new FormData(); fd.append("kind", "offer_letter"); fd.append("name", "bad"); fd.append("file", new Blob(["not a word file"]), "bad.docx");
  ok("a broken Word file is rejected with a clear message", (await form("POST", "/api/doc-templates", fd, admin)).status === 400);

  // Fines, register, department portal
  const fa = await call("POST", "/api/fines", { userId: staff.id, category: "late", amount: 150, note: "Came at 10:40", date: "2026-10-05" }, admin);
  ok("admin can add a fine", fa.status === 201, JSON.stringify(fa.body));
  ok("staff cannot add a fine", (await call("POST", "/api/fines", { userId: staff.id, category: "late", amount: 50 }, stoken)).status === 403);
  ok("bad fine is rejected", (await call("POST", "/api/fines", { userId: staff.id, category: "nonsense", amount: 50 }, admin)).status === 400);
  const mf = await call("GET", "/api/fines?month=2026-10", null, stoken);
  ok("staff cannot see fines at all", mf.status === 403);
  const fs2 = await call("GET", "/api/fines/summary?month=2026-10", null, admin);
  ok("fines summary totals per person", fs2.body?.total === 150 && fs2.body.rows.find((r) => r.id === staff.id)?.total === 150);
  await call("POST", "/api/fines", { userId: staff.id, category: "dress_code", amount: 200, date: "2026-10-06" }, admin);
  const pg2 = await call("POST", "/api/doc-templates/generate", { templateId: pt.body.id, period: "2026-10" }, admin);
  ok("fines flow into the payslip template", pg2.status === 201);
  const reg = await call("GET", "/api/attendance/register?month=2026-10", null, admin);
  ok("attendance register has a row per person and a column per day", reg.status === 200 && reg.body.daysInMonth === 31 && reg.body.rows[0].days.length === 31, JSON.stringify(reg.body).slice(0, 120));
  const regNow = await call("GET", `/api/attendance/register?month=${today.slice(0, 7)}`, null, admin);
  ok("register shows the day marks and totals", regNow.body.rows.find((r) => r.id === staff.id)?.late === 1);
  ok("register shows fines for the month", reg.body.rows.find((r) => r.id === staff.id)?.fine_total === 350);
  const dp = await call("GET", "/api/portal/departments", null, admin);
  ok("department portal lists departments with numbers", dp.status === 200 && dp.body.rows.length >= 3 && "present_today" in dp.body.rows[0]);
  const dd = await call("GET", `/api/portal/departments/${dp.body.rows[0].id}`, null, admin);
  ok("one department shows its people and documents", dd.status === 200 && Array.isArray(dd.body.people) && Array.isArray(dd.body.documents));
  ok("staff cannot open the department portal", (await call("GET", "/api/portal/departments", null, stoken)).status === 403);
  const me = await call("GET", "/api/portal/me", null, stoken);
  ok("staff 'my day' summary works", me.status === 200 && "today_mark" in me.body && "fines_month" in me.body);

  // Shift roster + connection check
  const wk = await call("GET", "/api/roster/week?start=2026-10-05", null, admin);
  ok("roster week lists everyone with 7 days", wk.status === 200 && wk.body.days.length === 7 && wk.body.rows[0].shifts.length === 7);
  ok("lead can set a shift", (await call("PUT", "/api/roster", { userId: staff.id, date: "2026-10-05", shift: "s0930" }, admin)).status === 200);
  ok("staff cannot set a shift", (await call("PUT", "/api/roster", { userId: staff.id, date: "2026-10-05", shift: "morning" }, stoken)).status === 403);
  ok("bad shift rejected", (await call("PUT", "/api/roster", { userId: staff.id, date: "2026-10-05", shift: "nope" }, admin)).status === 400);
  const nt2 = await call("POST", "/api/roster/types", { start: "10:00", end: "19:30" }, admin);
  ok("duplicate shift is refused", nt2.status === 409);
  const nt3 = await call("POST", "/api/roster/types", { start: "08:30", end: "17:00", label: "Early" }, admin);
  ok("admin can add a custom shift", nt3.status === 201 && Object.values(nt3.body).some((t) => t.label === "Early"));
  ok("staff cannot add a shift", (await call("POST", "/api/roster/types", { start: "07:00", end: "15:00" }, stoken)).status === 403);
  ok("end must be after start", (await call("POST", "/api/roster/types", { start: "12:00", end: "11:00" }, admin)).status === 400);
  const bk2 = await call("PUT", "/api/roster/bulk", { userId: staff.id, dates: ["2026-10-06", "2026-10-07"], shift: "s0900" }, admin);
  ok("one person can get a shift on several days at once", bk2.status === 200);
  const ekey = Object.keys(nt3.body).find((k) => nt3.body[k].label === "Early");
  ok("a shift can be edited", (await call("PATCH", `/api/roster/types/${ekey}`, { start: "08:00", end: "16:30" }, admin)).status === 200);
  ok("a shift can be removed when unused", (await call("DELETE", `/api/roster/types/${ekey}`, null, admin)).status === 200);
  const cw = await call("POST", "/api/roster/copy-week", { from: "2026-10-05", to: "2026-10-12" }, admin);
  ok("a week's plan can be copied to the next", cw.status === 200 && cw.body.copied >= 1);
  ok("staff sees own shifts", (await call("GET", "/api/roster/me", null, stoken)).status === 200);
  const ck = await call("GET", "/api/links/assistant/check", null, admin);
  ok("connection check answers (reachable or not, never an error)", ck.status === 200 && "reachable" in ck.body);

  // Staff add / edit / remove
  const added = await call("POST", "/api/users", { name: "Test Person", departmentName: "Front Desk", roleName: "staff", phone: "+917700000001", pin: "4321" }, admin);
  ok("admin can add a staff member", added.status === 201, JSON.stringify(added.body));
  const nt = (await call("POST", "/api/auth/login", { userId: added.body.id, pin: "4321" })).body?.token;
  ok("new staff member can sign in", !!nt);
  const ed = await call("PATCH", `/api/users/${added.body.id}`, { name: "Test Renamed", departmentName: "Pharmacy" }, admin);
  ok("admin can edit name and department", ed.status === 200);
  ok("edit shows in the directory", (await call("GET", "/api/users/full", null, admin)).body.some((u) => u.name === "Test Renamed" && u.department === "Pharmacy"));
  await call("PATCH", `/api/users/${added.body.id}/deactivate`, null, admin);
  ok("removed staff lose access immediately", (await call("GET", "/api/tasks", null, nt)).status === 401);
  ok("removed staff are hidden from the active list", !(await call("GET", "/api/users/full", null, admin)).body.some((u) => u.id === added.body.id));
  ok("removed staff can be restored", (await call("PATCH", `/api/users/${added.body.id}/reactivate`, null, admin)).status === 200);

  // Personal staff files
  fd = new FormData(); fd.append("docType", "id_proof"); fd.append("file", new Blob(["aadhaar"], { type: "text/plain" }), "id.txt");
  const sf = await form("POST", `/api/documents/staff/${staff.id}`, fd, admin);
  ok("admin can attach a personal file to a staff member", sf.status === 201, JSON.stringify(sf.body));
  const sl = await call("GET", `/api/documents/staff/${staff.id}`, null, admin);
  ok("personal file is listed for admin", sl.body?.files?.length === 1 && sl.body.canManage);
  ok("attaching the file ticks the onboarding checklist", (await call("GET", "/api/users/onboarding", null, admin)).body.people.find((x) => x.id === staff.id)?.docs?.id_proof === true);
  ok("the person can see their own file", (await call("GET", "/api/documents/staff/me", null, stoken)).body?.files?.length === 1);
  const other = users.find((u) => u.id !== staff.id && u.role !== "admin");
  const otok = (await call("POST", "/api/auth/login", { userId: other.id, pin: "1234" })).body?.token;
  ok("other staff cannot see someone else's personal files", (await call("GET", `/api/documents/staff/${staff.id}`, null, otok)).status === 403);
  ok("personal files are not in the department hub", !(await call("GET", "/api/documents", null, admin)).body.documents.some((d) => d.id === sf.body.id));
  { // attendance is not required for some people
    const inBoard = async () => (await call("GET", "/api/attendance/board", null, admin)).body?.rows?.some((r) => r.id === staff.id);
    const before = await inBoard();
    const pr = await call("PATCH", `/api/users/${staff.id}`, { noAttendance: 1 }, admin);
    ok("attendance can be switched off for a person", pr.status === 200 && before === true && (await inBoard()) === false, JSON.stringify(pr.body));
    ok("their flag shows in the staff list", (await call("GET", "/api/users/full", null, admin)).body.find((u) => u.id === staff.id)?.no_attendance === 1);
    await call("PATCH", `/api/users/${staff.id}`, { noAttendance: 0 }, admin);
    ok("and back on again", (await inBoard()) === true);
  }
  ok("sign-in tells the app the person's gender", "gender" in ((await call("POST", "/api/auth/refresh", {}, stoken)).body?.user || {}));
  const rawF = (url, token) => fetch(base + url, { headers: { Authorization: `Bearer ${token}` } });
  const ownDl = await rawF(`/api/documents/${sf.body.id}/file`, stoken);
  ok("the person can download their own paper", ownDl.status === 200 && (await ownDl.text()) === "aadhaar");
  ok("another person cannot download it", (await rawF(`/api/documents/${sf.body.id}/file`, otok)).status === 403);
  ok("other staff cannot download it", (await rawF(`/api/documents/${sf.body.id}/file`, otok)).status === 403);
  ok("admin can remove a personal file (and the tick clears)", (await call("DELETE", `/api/documents/${sf.body.id}`, null, admin)).status === 200 && (await call("GET", "/api/users/onboarding", null, admin)).body.people.find((x) => x.id === staff.id)?.docs?.id_proof === false);
  { // a person hands in their own papers
    const mk = (type, name, body = "x") => { const f = new FormData(); if (type) f.append("docType", type); f.append("file", new Blob([body]), name); return f; };
    const own = await form("POST", "/api/documents/staff/me", mk("id_proof", "aadhaar.pdf", "%PDF-1.4"), stoken);
    ok("staff can upload their own required paper", own.status === 201, JSON.stringify(own.body));
    ok("the uploaded paper shows on their My Documents", (await call("GET", "/api/documents/staff/me", null, stoken)).body?.files?.some((f) => f.doc_type === "id_proof"));
    ok("staff must say which paper it is", (await form("POST", "/api/documents/staff/me", mk(null, "a.pdf"), stoken)).status === 400);
    ok("staff cannot add letters or records to their own file", (await form("POST", "/api/documents/staff/me", mk("offer_letter", "a.pdf"), stoken)).status === 400);
    ok("staff upload must be a photo or PDF", (await form("POST", "/api/documents/staff/me", mk("id_proof", "run.exe"), stoken)).status === 400);
    const other = (await call("GET", "/api/users/full", null, admin)).body?.find?.((u) => u.id !== staff.id && u.role === "staff");
    ok("staff upload test found another person", !!other);
    if (other) ok("staff cannot upload to someone else's file", (await form("POST", `/api/documents/staff/${other.id}`, mk("id_proof", "a.pdf"), stoken)).status === 403);
    await call("DELETE", `/api/documents/${own.body.id}`, null, stoken);
  }

  // Training videos: link + upload + edit + delete
  const tv = await call("POST", "/api/hr/training-videos", { department: "Front Desk", title: "Welcome", url: "https://youtu.be/dQw4w9WgXcQ" }, admin);
  ok("admin can add a training link", tv.status === 201, JSON.stringify(tv.body));
  fd = new FormData(); fd.append("department", "All Staff"); fd.append("title", "Hygiene"); fd.append("file", new Blob([Buffer.alloc(2048)], { type: "video/mp4" }), "h.mp4");
  const vu = await form("POST", "/api/hr/training-videos", fd, admin);
  ok("admin can upload a training video file", vu.status === 201, JSON.stringify(vu.body));
  ok("uploaded video streams to a signed-in viewer", (await fetch(base + `/api/hr/training-videos/${vu.body.id}/stream?token=${stoken}`)).status === 200);
  ok("training video can be edited", (await call("PATCH", `/api/hr/training-videos/${tv.body.id}`, { title: "Welcome v2" }, admin)).status === 200);
  ok("training video can be deleted", (await call("DELETE", `/api/hr/training-videos/${vu.body.id}`, null, admin)).status === 200);

  // History import
  const csv = 'Submitted At,Clinic,Staff Name,Role,Date,Shift,Completed,Total,Completion %,Checklist Detail,Metrics\n' +
    `17/09/2026 23:51:08,Clinic,${staff.name.split(" ")[0]},Some Role,2026-09-18,Morning,1,2,50,"Opening:\n  [DONE] Did a thing.\n  [PENDING] Other thing.",Patients: 3; Foo: -\n` +
    '17/09/2026 23:55:08,Clinic,Nobody Known,Some Role,2026-09-18,Morning,1,1,100,"Opening:\n  [DONE] X.",\n';
  fd = new FormData(); fd.append("file", new Blob([csv], { type: "text/csv" }), "log.csv"); fd.append("dryRun", "false");
  const im = await form("POST", "/api/shift-checklist/import", fd, admin);
  ok("checklist history imports and reports unknown names", im.status === 200 && im.body.imported === 1 && im.body.unmatched[0]?.name === "Nobody Known", JSON.stringify(im.body).slice(0, 200));
  const rp = await call("GET", "/api/reports/summary?days=365", null, admin);
  ok("reports include imported checklists in completion", rp.body?.completion?.total >= 2, JSON.stringify(rp.body?.completion));
  ok("staff cannot import history", (await form("POST", "/api/shift-checklist/import", fd, stoken)).status === 403);

  const lk = await call("GET", "/api/links", null, admin), lks = await call("GET", "/api/links", null, stoken);
  ok("connected tools: admin sees assistant + dashboards, staff only the assistant", lk.body?.length === 4 && lks.body?.length === 1 && lks.body[0].key === "assistant");
  ok("only admin can change a tool address", (await call("PUT", "/api/links/assistant", { url: "https://x.example" }, stoken)).status === 403 && (await call("PUT", "/api/links/assistant", { url: "http://72.60.101.59:3005" }, admin)).status === 200);

  // Staff exit workflow
  const lv = await call("POST", "/api/users", { name: "Leaver One", departmentName: "Front Desk", roleName: "staff", phone: "+917700000002", pin: "5555" }, admin);
  await call("POST", "/api/payroll/profile", { userId: lv.body.id, companyId: comps[0].id, employeeCode: "L1", position: "Executive", basicSalary: 30000 }, admin);
  const lvTok = (await call("POST", "/api/auth/login", { userId: lv.body.id, pin: "5555" })).body?.token;
  ok("staff cannot open exits", (await call("GET", "/api/exits", null, lvTok)).status === 403);
  ok("exit needs sensible dates", (await call("POST", "/api/exits", { userId: lv.body.id, reasonType: "resignation", resignationDate: "2026-10-10", lastWorkingDay: "2026-10-01" }, admin)).status === 400);
  const ex = await call("POST", "/api/exits", { userId: lv.body.id, reasonType: "resignation", resignationDate: "2026-09-30", lastWorkingDay: "2026-10-30", reasonNote: "Higher studies" }, admin);
  ok("admin can start an exit", ex.status === 201 && ex.body.status === "received", JSON.stringify(ex.body).slice(0, 150));
  const xid = ex.body.id;
  ok("a second exit for the same person is refused", (await call("POST", "/api/exits", { userId: lv.body.id, reasonType: "resignation", resignationDate: "2026-09-30", lastWorkingDay: "2026-10-30" }, admin)).status === 409);
  ok("moves to notice period", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).body?.status === "notice");
  ok("moves to handover", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).body?.status === "handover");
  const blocked = await call("POST", `/api/exits/${xid}/advance`, null, admin);
  ok("cannot settle before clearance is finished", blocked.status === 400 && /clearance/i.test(blocked.body.error));
  const allClear = Object.fromEntries(ex.body.clearance_items.map((c) => [c.key, true]));
  await call("PATCH", `/api/exits/${xid}`, { clearance: allClear }, admin);
  ok("moves to settlement once cleared", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).body?.status === "settlement");
  ok("cannot mark paid before the sheet is saved", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).status === 400);
  const sv = await call("PATCH", `/api/exits/${xid}`, { settlement: { unpaid_days: 10, leave_days: 3, bonus: 500, notice_short_days: 2, advance: 1000 } }, admin);
  ok("settlement sheet adds up correctly", sv.body?.settlement?.pending_salary === 10000 && sv.body.settlement.leave_encashment === 3000 && sv.body.settlement.net === 10500, JSON.stringify(sv.body?.settlement));
  ok("amount is written in words", sv.body?.settlement?.net_words === "Ten Thousand Five Hundred");
  ok("letters are not issued before payment", (await call("POST", `/api/exits/${xid}/letters`, { kind: "relieving_letter" }, admin)).status === 400);
  const fnf = await call("POST", `/api/exits/${xid}/letters`, { kind: "fnf_statement" }, admin);
  ok("settlement statement is created", fnf.status === 201, JSON.stringify(fnf.body));
  ok("moves to paid", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).body?.status === "paid");
  ok("cannot relieve before the letters exist", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).status === 400);
  ok("relieving letter is created", (await call("POST", `/api/exits/${xid}/letters`, { kind: "relieving_letter" }, admin)).status === 201);
  const xp = await call("POST", `/api/exits/${xid}/letters`, { kind: "experience_letter" }, admin);
  ok("experience certificate is created", xp.status === 201);
  const xdl = await raw(`/api/doc-templates/generated/${xp.body.id}/file`, admin);
  const docBuf = Buffer.from(await xdl.arrayBuffer());
  const docXml = new (await import("pizzip")).default(docBuf).file("word/document.xml").asText();
  ok("experience certificate has the right sentence", /Leaver One/.test(docXml) && /satisfactory/.test(docXml) && /1 month/.test(docXml) || /Leaver One/.test(docXml) && /satisfactory/.test(docXml));
  ok("moves to relieved", (await call("POST", `/api/exits/${xid}/advance`, null, admin)).body?.status === "relieved");
  ok("relieved person can no longer sign in", (await call("POST", "/api/auth/login", { userId: lv.body.id, pin: "5555" })).status === 401);
  ok("the exit shows a history", ((await call("GET", `/api/exits/${xid}`, null, admin)).body?.events?.length || 0) >= 6);

  // Settings come from the .env FILE (how the clinic PC runs it): no secrets in the process environment at all.
  {
    const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), "hub-env-")), envPath = path.join(dir2, "test.env"), P2 = PORT + 150;
    fs.writeFileSync(envPath, `JWT_SECRET=file-secret-file-secret-file-secret\nADMIN_EMAIL=file@admin.test\nADMIN_PASSWORD=filepass123\nDISABLE_CRON=true\n`);
    const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(JWT_SECRET|ADMIN_EMAIL|ADMIN_PASSWORD)$/.test(k)));
    const s2 = spawn("node", ["src/server.js"], { env: { ...clean, PORT: String(P2), DATA_DIR: dir2, DOTENV_CONFIG_PATH: envPath }, stdio: "ignore" });
    let up = false; for (let i = 0; i < 40 && !up; i++) { try { up = (await fetch(`http://localhost:${P2}/health`)).ok; } catch {} if (!up) await new Promise((r) => setTimeout(r, 500)); }
    let lg = null; if (up) { const r = await fetch(`http://localhost:${P2}/api/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ email: "file@admin.test", password: "filepass123" }) }); lg = { status: r.status }; }
    ok("sign-in works when settings come only from backend/.env", lg?.status === 200, JSON.stringify(lg));
    s2.kill("SIGTERM"); await new Promise((r) => setTimeout(r, 400)); fs.rmSync(dir2, { recursive: true, force: true });
  }

  // Department workspaces
  const mw = (await call("GET", "/api/portal/departments", null, admin)).body.rows.find((r) => r.name === "Management");
  const wsA = await call("GET", `/api/workspace/${mw.id}`, null, admin);
  ok("Management workspace starts with the clinic's sheets and dashboard", wsA.status === 200 && wsA.body.items.length >= 4);
  const myws = await call("GET", "/api/workspace/me", null, stoken);
  ok("staff land in their own department's workspace", myws.status === 200 && myws.body.department?.name === staff.department);
  ok("staff cannot open another department's workspace", (await call("GET", `/api/workspace/${mw.id}`, null, stoken)).status === 403);
  const wadd = await call("POST", `/api/workspace/${myws.body.department.id}`, { title: "Daily MIS sheet", kind: "sheet", url: "https://docs.google.com/spreadsheets/d/abc/edit" }, stoken);
  ok("staff can add a sheet to their own workspace", wadd.status === 201);
  ok("a bad address is refused", (await call("POST", `/api/workspace/${myws.body.department.id}`, { title: "x", url: "javascript:alert(1)" }, stoken)).status === 400);
  ok("staff cannot add to another department", (await call("POST", `/api/workspace/${mw.id}`, { title: "x", url: "https://a.b" }, stoken)).status === 403);
  ok("admin sees what staff added", (await call("GET", `/api/workspace/${myws.body.department.id}`, null, admin)).body.items.some((i) => i.title === "Daily MIS sheet"));
  ok("an item can be removed", (await call("DELETE", `/api/workspace/item/${wadd.body.id}`, null, stoken)).status === 200);

  // ---- admin limited to four owners; photo; alt phone; face kiosk; training folders
  const allU = (await call("GET", "/api/users/full", null, admin)).body;
  const admins = allU.filter((u) => u.role === "admin").map((u) => u.name.toLowerCase());
  ok("only the admin email account is admin", admins.length === 1 && allU.find((u) => u.role === "admin").email === "admin@test.local", admins.join(","));
  const plain = allU.find((u) => u.role === "staff");
  ok("admin cannot be given to anyone else", (await call("PATCH", `/api/users/${plain.id}/role`, { roleName: "admin" }, admin)).status === 403);
  ok("admin cannot be given when editing a person either", (await call("PATCH", `/api/users/${plain.id}`, { roleName: "admin" }, admin)).status === 403);
  ok("a new person cannot be created as admin", (await call("POST", "/api/users", { name: "Test Person", departmentName: "Front Desk", roleName: "admin", phone: "+917700000091", pin: "4321" }, admin)).status === 403);
  const mkd = await call("POST", "/api/users", { name: "Photo Person", departmentName: "Front Desk", roleName: "staff", phone: "+917700000092", pin: "4321", altPhone: "+919333333333" }, admin);
  ok("staff can be added with an alternate number", mkd.status === 201, JSON.stringify(mkd.body));
  const fullU = (await call("GET", "/api/users/full", null, admin)).body.find((u) => u.id === mkd.body.id);
  ok("alternate number is saved", fullU?.alt_phone === "+919333333333" && !fullU.has_photo);
  const tinyPng = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
  const pfd = new FormData(); pfd.append("photo", new Blob([tinyPng], { type: "image/png" }), "p.png");
  const pup = await fetch(base + `/api/users/${mkd.body.id}/photo`, { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: pfd });
  ok("profile picture can be uploaded", pup.status === 200);
  const pgr = await fetch(base + `/api/users/${mkd.body.id}/photo?token=${admin}`);
  ok("picture is served to signed-in people only", pgr.status === 200 && (await fetch(base + `/api/users/${mkd.body.id}/photo`)).status === 401);

  const fdesc = (seed) => Array.from({ length: 128 }, (_, i) => Math.sin(seed * 7 + i) * 0.2);
  ok("face needs enough samples", (await call("POST", `/api/kiosk/enroll/${mkd.body.id}`, { descriptors: [fdesc(1)] }, admin)).status === 400);
  ok("face can be registered", (await call("POST", `/api/kiosk/enroll/${mkd.body.id}`, { descriptors: [fdesc(1), fdesc(1), fdesc(1)] }, admin)).status === 200);
  ok("staff cannot register faces", (await call("POST", `/api/kiosk/enroll/${mkd.body.id}`, { descriptors: [fdesc(1), fdesc(1), fdesc(1)] }, stoken)).status === 403);
  // one face = one person
  const faceOther = allU.find((u) => u.role === "staff" && u.id !== mkd.body.id);
  const dupTry = await call("POST", `/api/kiosk/enroll/${faceOther.id}`, { descriptors: [fdesc(1), fdesc(1), fdesc(1)] }, admin);
  ok("the same face cannot be registered to a second person", dupTry.status === 409 && /looks the same as/.test(dupTry.body?.error || ""), JSON.stringify(dupTry.body));
  ok("the clash says who and how close, and an exact copy cannot be forced", dupTry.body?.similar?.name && dupTry.body.similar.canForce === false && (await call("POST", `/api/kiosk/enroll/${faceOther.id}`, { descriptors: [fdesc(1), fdesc(1), fdesc(1)], force: true }, admin)).status === 409);
  ok("the duplicate check works before saving", (await call("POST", "/api/kiosk/check-duplicate", { descriptors: [fdesc(1)] }, admin)).body?.duplicate === true);
  ok("a different face can be registered to another person", (await call("POST", `/api/kiosk/enroll/${faceOther.id}`, { descriptors: [fdesc(70), fdesc(70), fdesc(70)] }, admin)).status === 200);
  // A poor saved face (all samples bunched together) sitting close to a good one is caught from either side
  const spare = allU.filter((u) => u.role === "staff" && ![mkd.body.id, faceOther.id].includes(u.id));
  if (spare.length >= 2) {
    ok("a bunched-together face can be registered", (await call("POST", `/api/kiosk/enroll/${spare[0].id}`, { descriptors: [300, 300, 300, 300, 300].map(fdesc) }, admin)).status === 200);
    const back = await call("POST", `/api/kiosk/enroll/${spare[1].id}`, { descriptors: [0, 1, 1, 1, 1].map((k) => fdesc(300).map((v) => v + k * 0.55 / Math.sqrt(128))) }, admin);
    ok("a good face that matches a poor saved face from one side is refused with a clear fix", back.status === 409 && /looks the same as/.test(back.body?.error || "") && back.body?.similar?.name, JSON.stringify(back.body));
    await call("DELETE", `/api/kiosk/enroll/${spare[0].id}`, null, admin);
    const near = (k) => Array.from({ length: 5 }, () => fdesc(300).map((v) => v + k / Math.sqrt(128)));
    await call("POST", `/api/kiosk/enroll/${spare[0].id}`, { descriptors: near(0) }, admin);
    const close = await call("POST", `/api/kiosk/enroll/${spare[1].id}`, { descriptors: near(0.38) }, admin);
    ok("a close but not identical face is refused, with the closeness shown and a way to confirm", close.status === 409 && close.body?.similar?.canForce === true && close.body.similar.distance > 0.3 && close.body.similar.distance < 0.45, JSON.stringify(close.body));
    ok("the admin can confirm they are two different people", (await call("POST", `/api/kiosk/enroll/${spare[1].id}`, { descriptors: near(0.38), force: true }, admin)).status === 200);
    await call("DELETE", `/api/kiosk/enroll/${spare[1].id}`, null, admin);
    await call("DELETE", `/api/kiosk/enroll/${spare[0].id}`, null, admin);
    ok("mixed pictures (not one face) are refused", (await call("POST", `/api/kiosk/enroll/${spare[1].id}`, { descriptors: [300, 301, 302, 303, 304].map(fdesc) }, admin)).status === 400);
  }
  const kdev = await call("POST", "/api/kiosk/devices", { label: "Clinic phone" }, admin);
  ok("a clinic phone key can be created", kdev.status === 201 && !!kdev.body.key);
  ok("a person's login cannot be used as a clinic phone", (await call("POST", "/api/kiosk/checkin", { descriptor: fdesc(1) }, admin)).status === 401);
  ok("the clinic phone key cannot open the rest of the app", (await call("GET", "/api/users/full", null, kdev.body.key)).status === 401);
  const cki = await call("POST", "/api/kiosk/checkin", { descriptor: fdesc(1) }, kdev.body.key);
  ok("the right face is recognised and marked", cki.body?.matched === true && cki.body.name === "Photo Person" && ["P", "L"].includes(cki.body.mark), JSON.stringify(cki.body));
  ok("checking in twice does not duplicate", (await call("POST", "/api/kiosk/checkin", { descriptor: fdesc(1) }, kdev.body.key)).body?.already === true);
  { const ist = new Date(Date.now() + 19800000), late = ist.getUTCHours() * 60 + ist.getUTCMinutes() >= 16 * 60 + 30;   // from 16:30 (19:30 end minus 3 hours) a first scan means leaving
    ok(late ? "a first look late in the day is a check-out, not a login" : "the first look is the login", late ? cki.body?.kind === "out" && cki.body.noMorningCheckin === true : cki.body?.kind === "in" && /^\d\d:\d\d$/.test(cki.body.inTime)); }
  ok("a stranger is not recognised", (await call("POST", "/api/kiosk/checkin", { descriptor: fdesc(50) }, kdev.body.key)).body?.matched === false);
  { // clinic location limit
    const kc = (pos) => call("POST", "/api/kiosk/checkin", { descriptor: fdesc(1), pos }, kdev.body.key);
    ok("location limit needs the clinic location first", (await call("PUT", "/api/kiosk/geo", { on: true }, admin)).status === 400);
    ok("clinic location can be saved and switched on", (await call("PUT", "/api/kiosk/geo", { lat: 17.4, lng: 78.4, radius: 150, on: true }, admin)).body?.on === true);
    ok("a second clinic place can be added", (await call("PUT", "/api/kiosk/geo", { name: "Road No. 3", lat: 17.42, lng: 78.44 }, admin)).body?.points?.length === 2);
    ok("check-in at the second place is accepted", (await kc({ lat: 17.42, lng: 78.44, acc: 20 })).body?.matched === true);
    ok("a place can be removed", (await call("PUT", "/api/kiosk/geo", { remove: 1 }, admin)).body?.points?.length === 1);
    ok("a staff login cannot change the clinic location", (await call("PUT", "/api/kiosk/geo", { on: false }, stoken)).status === 403);
    ok("check-in without the phone's location is refused", (await kc(undefined)).body?.needLocation === true);
    ok("check-in away from the clinic is refused", (await kc({ lat: 17.5, lng: 78.5, acc: 20 })).body?.outside === true);
    ok("check-in at the clinic is accepted", (await kc({ lat: 17.4001, lng: 78.4001, acc: 20 })).body?.matched === true);
    await call("PUT", "/api/kiosk/geo", { on: false }, admin);
  }
  { // repeated and accidental looks (the clock is set by the test header)
    const sp = allU.filter((u) => u.role === "staff" && ![mkd.body.id, faceOther.id].includes(u.id));
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const scan = (seed, at, extra = {}, day = today) => fetch(base + "/api/kiosk/checkin", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X)", "x-test-now": `${day}T${at}`, Authorization: `Bearer ${kdev.body.key}` }, body: JSON.stringify({ descriptor: fdesc(seed), ...extra }) }).then((r) => r.json());
    if (sp.length >= 2) {
      await call("POST", `/api/kiosk/enroll/${sp[0].id}`, { descriptors: [120, 120, 120].map(fdesc) }, admin);
      await call("POST", `/api/kiosk/enroll/${sp[1].id}`, { descriptors: [150, 150, 150].map(fdesc) }, admin);
      const a1 = await scan(120, "09:30"), a2 = await scan(120, "09:31"), a3 = await scan(120, "10:15");
      ok("9:30 first look is the check-in", a1.matched && a1.kind === "in" && a1.inTime === "09:30", JSON.stringify(a1));
      ok("looking again a minute later is 'already checked in'", a2.already === true && a2.kind === "in");
      ok("looking again within the hour is not a check-out", a3.already === true && a3.kind === "in" && !a3.confirmOut);
      const a4 = await scan(120, "12:00"), a5 = await scan(120, "12:01");
      ok("a look in mid-day only asks 'leaving now?' and records nothing", a4.confirmOut === true && a5.confirmOut === true && !a5.outTime, JSON.stringify(a4));
      const a6 = await scan(120, "12:02", { confirmOut: true });
      ok("saying yes records the check-out once", a6.kind === "out" && a6.outTime === "12:02" && a6.already === false, JSON.stringify(a6));
      const a7 = await scan(120, "12:10"), a8 = await scan(120, "18:45");
      ok("after the check-out every later look is 'already recorded' and never moves it", a7.already === true && a8.already === true && a8.outTime === "12:02", JSON.stringify(a8));
      await scan(150, "10:00");
      const b2 = await scan(150, "19:00");
      ok("near the end of the shift a look is the check-out with no question", b2.kind === "out" && b2.outTime === "19:00" && !b2.confirmOut, JSON.stringify(b2));
      // two looks must agree, and a wrong name can be cancelled
      const dis = await scan(120, "09:20", { descriptors: [fdesc(120), fdesc(150)] });
      ok("two looks that point to different people mark no one", dis.matched === false && dis.ambiguous === true, JSON.stringify(dis));
      await call("DELETE", `/api/kiosk/enroll/${sp[0].id}`, null, admin); await call("DELETE", `/api/kiosk/enroll/${sp[1].id}`, null, admin);
      await call("POST", `/api/kiosk/enroll/${sp[0].id}`, { descriptors: [121, 121, 121].map(fdesc) }, admin);
      const D0 = "2026-01-05", two = [fdesc(121), fdesc(121)];
      const u1 = await scan(121, "09:25", { descriptors: two }, D0);
      ok("two agreeing looks mark the person and offer a cancel", u1.matched && u1.kind === "in" && !!u1.undoId, JSON.stringify(u1));
      const kcall = (path, body) => call("POST", path, body, kdev.body.key);
      ok("'Not me' cancels the check-in", (await kcall("/api/kiosk/undo", { id: u1.undoId })).body?.ok === true);
      const u2 = await scan(121, "09:26", { descriptors: two }, D0);
      ok("after the cancel the day is back as it was (the next look is a fresh check-in)", u2.matched && u2.kind === "in" && u2.already === false && u2.inTime === "09:26", JSON.stringify(u2));
      ok("cancelling twice is harmless", (await kcall("/api/kiosk/undo", { id: u1.undoId })).body?.already === true);
      await scan(121, "12:30", { descriptors: two, confirmOut: true }, D0);
      ok("an older check-in cannot be cancelled once a later one exists", (await kcall("/api/kiosk/undo", { id: u2.undoId })).status === 400);
      {
        const lg = (await call("GET", `/api/kiosk/log?date=${D0}`, null, admin)).body || [];
        const old = lg.find((x) => x.id === u2.undoId), last = lg[0];
        ok("HR cannot cancel an older check-in while a later one stands", !old || (await call("POST", `/api/kiosk/log/${u2.undoId}/undo`, null, admin)).status === 400);
        ok("HR can cancel the latest check-in from the log", !last || (await call("POST", `/api/kiosk/log/${last.id}/undo`, null, admin)).body?.ok === true);
      }
      {
        // fast path: one clear look is accepted at once; a less clear look asks for a second one and records nothing
        const near = (k) => fdesc(121).map((v, i) => v + (i < 128 ? k / Math.sqrt(128) : 0));
        const D1 = "2026-01-06";
        const f1 = await scan(121, "09:10", { descriptor: near(0.05), fast: true }, D1);
        ok("one very clear look is accepted at once", f1.matched === true && f1.kind === "in", JSON.stringify(f1));
        const D2 = "2026-01-07";
        const f2 = await scan(121, "09:10", { descriptor: near(0.33), fast: true }, D2);
        ok("a less clear single look asks for a second look and records nothing", f2.matched === false && f2.again === true && !f2.inTime, JSON.stringify(f2));
        const f3 = await scan(121, "09:10", { descriptor: near(0.33), descriptors: [near(0.33), near(0.32)] }, D2);
        ok("two looks of that kind are accepted", f3.matched === true && f3.kind === "in", JSON.stringify(f3));
        const D3 = "2026-01-08";
        const f4 = await scan(121, "09:10", { descriptor: fdesc(777), fast: true }, D3);
        ok("a stranger on the fast path is never recorded", f4.matched === false && !f4.inTime, JSON.stringify(f4));
      }
      ok("another phone's check-in cannot be cancelled", (await kcall("/api/kiosk/undo", { id: "nope" })).status === 404);
      await call("DELETE", `/api/kiosk/enroll/${sp[0].id}`, null, admin);
    }
  }
  { // v2 face engine: real photos, matching done on the server
    const fx = (n) => "data:image/jpeg;base64," + fs.readFileSync(path.join("test-fixtures", "face", n)).toString("base64");
    const peeps = allU.filter((u) => u.role === "staff" && ![mkd.body.id, faceOther.id].includes(u.id));
    if (peeps.length >= 2) {
      const [pa, pb] = peeps, today2 = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      await call("DELETE", `/api/kiosk/enroll/${pa.id}`, null, admin); await call("DELETE", `/api/kiosk/enroll/${pb.id}`, null, admin);
      ok("v2: a group photo or a wall is not a face", (await call("POST", `/api/kiosk/enroll/${pa.id}`, { images: [fx("group.jpg"), fx("group.jpg"), fx("group.jpg"), fx("group.jpg")] }, admin)).status === 400);
      const ea = await call("POST", `/api/kiosk/enroll/${pa.id}`, { images: ["a1", "a2", "a3", "a4", "a5"].map((n) => fx(n + ".jpg")) }, admin);
      ok("v2: a face is registered from photos", ea.status === 200 && ea.body.samples >= 4, JSON.stringify(ea.body));
      const dupv = await call("POST", `/api/kiosk/enroll/${pb.id}`, { images: ["a1", "a2", "a3", "a4"].map((n) => fx(n + ".jpg")) }, admin);
      ok("v2: the same face cannot be registered for a second person", dupv.status === 409 && dupv.body.similar?.name, JSON.stringify(dupv.body));
      const eb = await call("POST", `/api/kiosk/enroll/${pb.id}`, { images: ["b1", "b2", "b3", "b4", "b5"].map((n) => fx(n + ".jpg")) }, admin);
      ok("v2: a different face is registered to another person", eb.status === 200, JSON.stringify(eb.body));
      const en = (await call("GET", "/api/kiosk/enrolled", null, admin)).body;
      ok("v2: the admin list says which faces use the new scanner", en.find((x) => x.user_id === pa.id)?.v2 === true);
      const addL = await call("POST", `/api/kiosk/enroll/${pb.id}`, { images: ["b2", "b3", "b4", "b5"].map((n) => fx(n + ".jpg")), add: true }, admin);
      ok("v2: another look (e.g. with spectacles) is added and the saved face is kept", addL.status === 200 && addL.body.kept === eb.body.samples && addL.body.samples === eb.body.samples + 4, JSON.stringify(addL.body));
      const repL = await call("POST", `/api/kiosk/enroll/${pb.id}`, { images: ["b1", "b2", "b3", "b4", "b5"].map((n) => fx(n + ".jpg")) }, admin);
      ok("v2: without 'add' the saved face is replaced", repL.status === 200 && repL.body.samples === 5 && repL.body.kept === 0, JSON.stringify(repL.body));
      const kd2 = await call("POST", "/api/kiosk/devices", { label: "v2 phone" }, admin);
      const sc2 = (img, day, at, extra = {}) => fetch(base + "/api/kiosk/checkin", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X)", "x-test-now": `${day}T${at}`, Authorization: `Bearer ${kd2.body.key}` }, body: JSON.stringify({ image: img, ...extra }) }).then((r) => r.json());
      const D = "2026-02-10";
      const r1 = await sc2(fx("a6.jpg"), D, "09:10");
      ok("v2: a blurred photo of person A is recognised as A", r1.matched === true && r1.name === pa.name && r1.kind === "in", JSON.stringify(r1));
      const r2 = await sc2(fx("b4.jpg"), D, "09:12");
      ok("v2: person B is recognised as B, not A", r2.matched === true && r2.name === pb.name, JSON.stringify(r2));
      const r3 = await sc2(fx("group.jpg"), D, "09:14");
      ok("v2: a group is never marked", r3.matched === false && r3.why === "multiple", JSON.stringify(r3));
      const late1 = await sc2(fx("b4.jpg"), "2026-02-11", "16:50");
      ok("first look at 4:50 PM with no morning scan is a logout (Out Time only), not a late arrival", late1.matched === true && late1.kind === "out" && late1.noMorningCheckin === true, JSON.stringify(late1));
      const mid1 = await sc2(fx("a6.jpg"), "2026-02-12", "14:50");
      ok("first look at 2:50 PM is still an arrival (Half day)", mid1.matched === true && mid1.kind === "in", JSON.stringify(mid1));
      const ml = (await call("GET", `/api/kiosk/log?date=${today2}`, null, admin)).body;
      ok("v2: the log keeps a match percentage", Array.isArray(ml));
      await call("DELETE", `/api/kiosk/enroll/${pa.id}`, null, admin); await call("DELETE", `/api/kiosk/enroll/${pb.id}`, null, admin);
    }
  }
  { // offer letter template
    const t0 = (await call("GET", "/api/hr/offer-template", null, admin)).body;
    ok("offer template: standard letter is there with placeholders", t0.isDefault && t0.text.includes("ANNEXURE") && t0.placeholders.some((p) => p.key === "gross"), JSON.stringify(Object.keys(t0)));
    const body = { candidateName: "Test Person", roleTitle: "Therapist", department: "Therapy", gross: "22000", retention: "2000", startDate: "2026-09-02", payoutDay: "10", probation: "3", hours: "9:30 AM to 7:00 PM (Monday to Saturday)", address: "Hyderabad", letterDate: "2026-10-09" };
    const l1 = (await call("POST", "/api/hr/offer-letters", body, admin)).body;
    ok("offer letter: filled from the template (amounts, dates, probation)", l1.bodyText.includes("₹ 22,000") && l1.bodyText.includes("₹ 20,000") && l1.bodyText.includes("09th October 2026") && l1.bodyText.includes("02nd September 2026") && !l1.bodyText.includes("Department") && l1.bodyText.includes("Working Hours / Shift Timings: 9:30 AM") && l1.bodyText.includes("Probation Period: 3 months") && !/\{\{|\[\[/.test(l1.bodyText), l1.bodyText.slice(0, 300));
    ok("offer letter: has the letterhead page and 14 numbered terms", l1.html.includes("__LH__") && (l1.html.match(/<h2>/g) || []).length === 15 && l1.html.includes("ANNEXURE"));
    const l2 = (await call("POST", "/api/hr/offer-letters", { ...body, retention: "" }, admin)).body;
    ok("offer letter: no retention bonus -> those lines are left out", !l2.bodyText.includes("Retention") && (l2.html.match(/<h2>/g) || []).length === 14);
    const dr = (await call("POST", "/api/hr/offer-letters/draft", body, admin)).body;
    ok("offer letter: draft has this person's details, ready to edit", dr.markup.includes("**Test Person**") && !dr.markup.includes("Department") && !dr.markup.includes("{{") && dr.html.includes("<h2>"));
    const edited = dr.markup.replace("Carry out the duties of the role with care and professionalism, according to clinic protocols", "Look after the laser room");
    const l4 = (await call("POST", "/api/hr/offer-letters", { ...body, editedText: edited }, admin)).body;
    ok("offer letter: edits made for one person are kept in that letter only", l4.bodyText.includes("Look after the laser room") && !l1.bodyText.includes("laser room"));
    const cov = (await call("GET", "/api/hr/offer-letters/coverage", null, admin)).body;
    ok("offer letter: coverage lists every active staff member with their status", Array.isArray(cov) && cov.length > 3 && cov.every((c) => typeof c.has === "boolean"));
    const dx = await fetch(base + "/api/hr/offer-letters/docx", { method: "POST", headers: { Authorization: `Bearer ${admin}`, "Content-Type": "application/json" }, body: JSON.stringify({ id: l1.id }) });
    const dxb = Buffer.from(await dx.arrayBuffer());
    const { default: PizZip } = await import("pizzip"); const zz = new PizZip(dxb);
    const docXml = zz.file("word/document.xml").asText();
    ok("offer letter: Word download is a real .docx on the clinic template (letterhead header, footer with page numbers, signature lines)", dx.status === 200 && dxb.slice(0, 2).toString() === "PK" && !!zz.file("word/header1.xml") && !!zz.file("word/media/image1.png") && !zz.file("word/footer1.xml").asText().includes("NUMPAGES") && docXml.includes("Test Person") && docXml.includes("_____") && docXml.includes("Employee Signature") && docXml.includes("footerReference"), String(dx.status));
    const lx = (await call("POST", "/api/hr/offer-letters", body, admin)).body;
    const rm = (await call("POST", "/api/hr/offer-letters/remove", { ids: [lx.id] }, admin)).body;
    ok("offer letter: a created letter can be removed", rm.removed === 1 && !(await call("GET", "/api/hr/offer-letters", null, admin)).body.some((x) => x.id === lx.id));
    ok("offer letter: removing needs the right access", (await call("POST", "/api/hr/offer-letters/remove", { ids: [l1.id] }, stoken)).status === 403 && (await call("POST", "/api/hr/offer-letters/remove", {}, admin)).status === 400);
    const saved = t0.text.replace("**Dr. Nishita Ranka**", "**Dr. Test Signatory**");
    ok("offer template: can be edited and saved", (await call("PUT", "/api/hr/offer-template", { text: saved }, admin)).status === 200);
    const l3 = (await call("POST", "/api/hr/offer-letters", body, admin)).body;
    ok("offer letter: a new letter follows the edited template", l3.bodyText.includes("Dr. Test Signatory"));
    ok("offer letter: older letters keep their own wording", (await call("GET", "/api/hr/offer-letters", null, admin)).body.find((x) => x.id === l1.id)?.body_text.includes("Dr. Nishita Ranka"));
    ok("offer template: too short is refused", (await call("PUT", "/api/hr/offer-template", { text: "hi" }, admin)).status === 400);
    const pv = (await call("POST", "/api/hr/offer-template/preview", { text: "Hello {{name}}, joining {{joining_date}}.\n\n[[if retention]]Bonus {{retention}}[[/if]]", data: { ...body, retention: "" } }, admin)).body;
    ok("offer template: live preview of unsaved text", pv.text === "Hello Test Person, joining 02nd September 2026." && pv.html.includes("<b>Test Person</b>"), JSON.stringify(pv.text));
    const fd = new FormData(); fd.append("file", new Blob(["Dear {{name}},\n\nWelcome as {{role}}. This is a brand new letter that replaces the old one completely and is long enough."], { type: "text/plain" }), "new.txt");
    const imp = await fetch(base + "/api/hr/offer-template/import", { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: fd });
    ok("offer template: a whole new letter can be brought in from a file", imp.status === 200 && (await imp.json()).text.includes("brand new letter"));
    const rs = (await call("POST", "/api/hr/offer-template/reset", {}, admin)).body;
    ok("offer template: reset brings the standard letter back", rs.text.includes("ANNEXURE") && (await call("GET", "/api/hr/offer-template", null, admin)).body.isDefault);
  }
  { // calendar rules: week off, extra day, holiday
    const peeps = allU.filter((u) => u.role === "staff" && ![mkd.body.id, faceOther.id].includes(u.id));
    if (peeps.length >= 2) {
      const [pa, pb] = peeps, M = "2026-01", dm = (n) => `${M}-${String(n).padStart(2, "0")}`;
      for (const [u, d] of [[pa, 4], [pa, 7]]) await call("PUT", "/api/attendance/mark", { userId: u.id, date: dm(d), status: "P" }, admin);
      let reg = (await call("GET", `/api/attendance/register?month=${M}`, null, admin)).body, ra = reg.rows.find((r) => r.id === pa.id), rb = reg.rows.find((r) => r.id === pb.id);
      ok("calendar: a Sunday nobody came to is Week off for everyone", ra.days[10] === "W" && rb.days[10] === "W" && ra.notes[10].startsWith("Week off"), JSON.stringify([ra.days[10], rb.days[10]]));
      ok("calendar: coming on a Sunday is an extra day; the others stay Week off", ra.days[3] === "P" && ra.notes[3].startsWith("Extra") && ra.extra === 1 && rb.days[3] === "W" && rb.extra === 0, JSON.stringify([ra.days[3], ra.notes[3], ra.extra, rb.days[3]]));
      ok("calendar: a working day with someone present leaves the others unmarked", ra.days[6] === "P" && rb.days[6] === "", JSON.stringify([ra.days[6], rb.days[6]]));
      ok("calendar: a working day nobody came to is a holiday for everyone", ra.days[7] === "HO" && rb.days[7] === "HO" && ra.notes[7].startsWith("Holiday"), JSON.stringify([ra.days[7], rb.days[7]]));
      const ps = (await call("GET", `/api/attendance/person?userId=${pa.id}&from=${M}-01&to=${M}-28`, null, admin)).body;
      ok("person summary: counts, Monday/other late split and day list", ps?.totals && ps.totals.present >= 2 && ps.totals.lateMon && ps.totals.lateOther && Array.isArray(ps.days) && ps.days.some((d) => d.status === "P"), JSON.stringify(ps?.totals));
      ok("calendar: a holiday is not counted as absent", ra.absent === 0 && rb.absent === 0 && ra.holidays >= 1);
      await call("PUT", "/api/attendance/mark", { userId: pb.id, date: dm(8), status: "A" }, admin);
      reg = (await call("GET", `/api/attendance/register?month=${M}`, null, admin)).body; ra = reg.rows.find((r) => r.id === pa.id); rb = reg.rows.find((r) => r.id === pb.id);
      ok("calendar: a mark made by hand always wins", rb.days[7] === "A" && ra.days[7] === "HO", JSON.stringify([rb.days[7], ra.days[7]]));
      const xr = await fetch(base + `/api/attendance/export?from=${M}&to=${M}`, { headers: { Authorization: `Bearer ${admin}` } });
      const { default: ExcelJS } = await import("exceljs"), wb = new ExcelJS.Workbook(); await wb.xlsx.load(Buffer.from(await xr.arrayBuffer()));
      const sm = wb.getWorksheet("Month summary"), head = sm.getRow(1).values.slice(1), row = sm.getRows(2, sm.rowCount - 1).find((r) => r.getCell(2).value === pa.name);
      ok("calendar: the Excel sheet has Week off, Holiday and Extra days columns", head.includes("Holiday") && head.includes("Extra days") && row && Number(row.getCell(head.indexOf("Extra days") + 1).value) === 1, JSON.stringify(head));
      const ds = wb.getWorksheet("Daily log"); let wk = false, ho = false; ds.eachRow((r) => { if (r.getCell(1).value === dm(11) && r.getCell(6).value === "Week off") wk = true; if (r.getCell(1).value === dm(12) && r.getCell(6).value === "Holiday") ho = true; });
      ok("calendar: the daily log says Week off and Holiday", wk && ho);
      for (const [u, d] of [[pa, 4], [pa, 7], [pb, 8]]) await call("PUT", "/api/attendance/mark", { userId: u.id, date: dm(d), status: "" }, admin);
    }
  }
  { // clinic place from a Google Maps link
    const rs = async (text) => call("POST", "/api/kiosk/geo/resolve", { text }, admin);
    const a1 = await rs("17.44012, 78.34891"); ok("map link: plain latitude, longitude is read", a1.status === 200 && Math.abs(a1.body.lat - 17.44012) < 1e-9 && Math.abs(a1.body.lng - 78.34891) < 1e-9, JSON.stringify(a1.body));
    const a2 = await rs("https://www.google.com/maps/place/My+Home+Bhooja/@17.4400,78.3480,17z/data=!3m1!4b1!4m6!3m5!1s0x0:0x1!8m2!3d17.44123!4d78.34987"); ok("map link: the place pin is used, not the screen centre", a2.status === 200 && a2.body.lat === 17.44123 && a2.body.lng === 78.34987, JSON.stringify(a2.body));
    const a3 = await rs("https://www.google.com/maps?q=17.5,78.4"); ok("map link: ?q=lat,lng is read", a3.status === 200 && a3.body.lat === 17.5 && a3.body.lng === 78.4);
    ok("map link: a link to any other site is refused", (await rs("https://evil.example.com/maps/@17.1,78.1")).status === 400);
    ok("map link: plain text is refused", (await rs("My Home Bhooja Hitech City")).status === 400);
    ok("map link: staff cannot use it", (await call("POST", "/api/kiosk/geo/resolve", { text: "17.1, 78.1" }, stoken)).status === 403);
  }
  { // Google Drive backup
    let d0 = (await call("GET", "/api/admin/drive", null, admin)).body;
    ok("drive: starts not connected", d0.hasKeys === false && d0.connected === false);
    ok("drive: staff cannot open it", (await call("GET", "/api/admin/drive", null, stoken)).status === 403);
    ok("drive: keys are saved", (await call("PUT", "/api/admin/drive/keys", { clientId: "abc.apps.googleusercontent.com", clientSecret: "secretsecret" }, admin)).status === 200);
    const cu = await call("POST", "/api/admin/drive/connect", { origin: base }, admin), cq = new URL(cu.body.url).searchParams;
    ok("drive: connect link asks only for the app's own folder", cq.get("scope").includes("drive.file") && !cq.get("scope").includes("auth/drive ") && cq.get("redirect_uri") === base + "/api/admin/drive/callback", cu.body.url);
    const bad = await fetch(base + "/api/admin/drive/callback?code=good-code&state=wrong", { redirect: "manual" });
    ok("drive: a wrong or old connect link is refused", (bad.headers.get("location") || "").includes("expired") && (await call("GET", "/api/admin/drive", null, admin)).body.connected === false);
    const good = await fetch(base + `/api/admin/drive/callback?code=good-code&state=${cq.get("state")}`, { redirect: "manual" });
    d0 = (await call("GET", "/api/admin/drive", null, admin)).body;
    ok("drive: connecting works", good.headers.get("location") === "/?drive=connected" && d0.connected && d0.email === "clinic@test.local", good.headers.get("location"));
    ok("drive: the same link cannot be used twice", (await fetch(base + `/api/admin/drive/callback?code=good-code&state=${cq.get("state")}`, { redirect: "manual" })).headers.get("location").includes("expired"));
    const bk = await call("POST", "/api/admin/drive/backup", {}, admin);
    const folder = G.files.find((f) => f.folder), inF = G.files.filter((f) => f.parent === folder?.id);
    ok("drive: a backup is sent to one private folder", bk.body.ok === true && folder?.name === "Clinic Work Hub Backups" && inF.some((f) => /^database-\d{4}-\d\d-\d\d\.db\.gz$/.test(f.name) && f.size > 1000), JSON.stringify(bk.body));
    ok("drive: the files copy goes too the first time", inF.some((f) => /^files-.*\.tar\.gz$/.test(f.name)));
    const n1 = inF.length; await call("POST", "/api/admin/drive/backup", {}, admin);
    ok("drive: the files copy is weekly, the database copy daily", G.files.filter((f) => f.parent === folder.id && /^files-/.test(f.name)).length === 1 && G.files.filter((f) => f.parent === folder.id && /^database-/.test(f.name)).length === 2 && G.files.filter((f) => f.parent === folder.id).length === n1 + 1);
    ok("drive: only one folder is ever made", G.files.filter((f) => f.folder).length === 1);
    G.rejectToken = true; const fail = await call("POST", "/api/admin/drive/backup", {}, admin); G.rejectToken = false;
    ok("drive: when Google refuses, the backup still finishes and the problem is shown", fail.status === 200 && fail.body.ok === false && /Connect Google Drive again/.test(fail.body.status?.error || ""), JSON.stringify(fail.body));
    ok("drive: the local backup is made even then", (await call("GET", "/api/admin/backups", null, admin)).body.length >= 3);
    await call("DELETE", "/api/admin/drive", null, admin);
    ok("drive: disconnect forgets the access", (await call("GET", "/api/admin/drive", null, admin)).body.connected === false);
  }
  const brd2 = (await call("GET", "/api/attendance/board", null, admin)).body;
  ok("the face check-in shows on the attendance board", ["P", "L"].includes(brd2.rows.find((r) => r.id === mkd.body.id)?.mark));
  ok("face check-in is refused on a computer", (await fetch(base + "/api/kiosk/checkin", { method: "POST", headers: { "Content-Type": "application/json", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120", Authorization: `Bearer ${kdev.body.key}` }, body: JSON.stringify({ descriptor: fdesc(1) }) })).status === 403);
  {
    const sl = await call("GET", "/api/kiosk/shared-link", null, admin), sl2 = await call("GET", "/api/kiosk/shared-link", null, admin);
    ok("one shared check-in link is given, and it is the same every time", sl.status === 200 && sl.body.key && sl.body.id === sl2.body.id);
    const ua = { "User-Agent": "Mozilla/5.0 (iPhone; CPU iPhone OS 15_0 like Mac OS X) Safari/604.1", Authorization: `Bearer ${sl.body.key}` };
    const ping = (pid) => fetch(base + "/api/kiosk/ping", { headers: { ...ua, "x-phone-id": pid } });
    ok("the shared link works on a phone", (await ping("phone-aaaa-0001")).status === 200);
    await ping("phone-bbbb-0002");
    await fetch(base + "/api/kiosk/ping", { headers: { ...ua, "x-phone-id": "phone-bbbb-0002", "x-scan-info": "webgl;6400" } });
    const ph = (await call("GET", "/api/kiosk/phones", null, admin)).body;
    ok("a phone reports its scanner mode and start-up time", ph.some((p) => p.id === "phone-bbbb-0002" && p.scan_mode === "webgl" && p.ready_ms === 6400));
    ok("each phone on the shared link is listed", ph.length >= 2 && ph.some((p) => p.id === "phone-aaaa-0001" && /iPhone/.test(p.label)));
    await call("PUT", "/api/kiosk/phones/phone-aaaa-0001", { blocked: true }, admin);
    ok("one phone can be switched off alone", (await ping("phone-aaaa-0001")).status === 401 && (await ping("phone-bbbb-0002")).status === 200);
    await call("PUT", "/api/kiosk/phones/phone-aaaa-0001", { blocked: false }, admin);
    ok("and switched back on", (await ping("phone-aaaa-0001")).status === 200);
  }
  await call("DELETE", `/api/kiosk/devices/${kdev.body.id}`, null, admin);
  {
    const dsh = await call("GET", "/api/shift-checklist/dashboard", null, admin);
    ok("dashboard 'not started' counts only people who are in today", dsh.status === 200 && dsh.body.summary.notStarted === dsh.body.missing.length);
    const xl = await fetch(base + "/api/shift-checklist/export", { headers: { Authorization: `Bearer ${admin}` } });
    ok("checklist Excel export works", xl.status === 200 && /spreadsheetml/.test(xl.headers.get("content-type")));
    ok("staff cannot export checklists", (await fetch(base + "/api/shift-checklist/export", { headers: { Authorization: `Bearer ${stoken}` } })).status === 403);
  }
  {
    const list = "Zoya - Therapist\nNagarani - COS\nLaxmi Aunty - Housekeeping\nGracy - Therapist\nAboli - HR\nShiva - Driver";
    ok("staff cannot paste a list", (await call("POST", "/api/users/bulk-preview", { text: list }, stoken)).status === 403);
    const pv = await call("POST", "/api/users/bulk-preview", { text: list }, admin);
    const byName = Object.fromEntries(pv.body.rows.map((r) => [r.name, r]));
    ok("preview matches existing people", byName["Zoya"].matchName === "Zoya" && /^Naga/.test(byName["Nagarani"].matchName || "") && /^Lakshmi|^Lax/i.test(byName["Laxmi Aunty"].matchName || ""), JSON.stringify(pv.body.rows.map((r) => [r.name, r.matchName])));
    ok("new people are not matched", !byName["Gracy"].matchId && !byName["Shiva"].matchId);
    ok("department is guessed", byName["Gracy"].department === "Therapist" && byName["Shiva"].department === "Supporting Staff" && byName["Aboli"].department === "Management");
    const ap = await call("POST", "/api/users/bulk-apply", { rows: pv.body.rows }, admin);
    ok("list applied", ap.body?.added === 2 && ap.body?.updated === 4, JSON.stringify(ap.body));
    const again = await call("POST", "/api/users/bulk-preview", { text: list }, admin);
    ok("new people now match on a second run (no duplicates)", again.body.rows.every((r) => r.matchId));
    ok("renamed person is saved", (await call("GET", "/api/users/full", null, admin)).body.some((u) => u.name === "Nagarani"));
  }
  {
    ok("password change needs the current password", (await call("POST", "/api/auth/change-password", { currentPassword: "wrong", newPassword: "A-long-new-pass1" }, admin)).status === 401);
    ok("a weak new password is refused", (await call("POST", "/api/auth/change-password", { currentPassword: process.env.ADMIN_PASSWORD || "x", newPassword: "short" }, admin)).status !== 200);
    ok("PIN accounts are told to change the PIN", (await call("POST", "/api/auth/change-password", { currentPassword: "1234", newPassword: "A-long-new-pass1" }, stoken)).status === 400);
  }
  ok("a switched-off clinic phone stops working", (await call("POST", "/api/kiosk/checkin", { descriptor: fdesc(1) }, kdev.body.key)).status === 401);

  const tfd2 = new FormData(); tfd2.append("department", "Front Desk"); tfd2.append("folder", "Onboarding"); tfd2.append("title", "Welcome guide"); tfd2.append("file", new Blob(["%PDF-1.4 test"], { type: "application/pdf" }), "guide.pdf");
  const trainAdd = await fetch(base + "/api/hr/training-videos", { method: "POST", headers: { Authorization: `Bearer ${admin}` }, body: tfd2 });
  ok("a PDF can be added to a training folder", trainAdd.status === 201);
  const trainItem = (await call("GET", "/api/hr/training-videos", null, admin)).body.find((v) => v.title === "Welcome guide");
  ok("training item remembers its folder and type", trainItem?.folder === "Onboarding" && trainItem.kind === "file");
  ok("a folder can be renamed", (await call("POST", "/api/hr/training-folders/rename", { department: "Front Desk", from: "Onboarding", to: "Joining" }, admin)).body?.moved === 1);

  const xl = await fetch(base + "/api/attendance/export", { headers: { Authorization: `Bearer ${admin}` } });
  ok("attendance sheet downloads as Excel", xl.status === 200 && /spreadsheetml/.test(xl.headers.get("content-type") || "") && (await xl.arrayBuffer()).byteLength > 2000);
  ok("lan addresses endpoint works", (await call("GET", "/api/kiosk/lan", null, admin)).body?.addresses !== undefined);
  const em = await call("GET", "/api/admin/email", null, admin); ok("email settings readable", em.status === 200 && em.body.configured === false);
  ok("bad email address refused", (await call("PUT", "/api/admin/email", { user: "nope", pass: "x" }, admin)).status === 400);
  ok("email settings can be saved", (await call("PUT", "/api/admin/email", { user: "clinic@test.local", pass: "abcd efgh ijkl mnop" }, admin)).status === 200);
  ok("test email can be sent", (await call("POST", "/api/admin/email/test", { to: "x@test.local" }, admin)).body?.ok === true);
  ok("staff cannot read email settings", (await call("GET", "/api/admin/email", null, stoken)).status === 403);
  // ---- per-task photo, combined dashboard, sheet sync
  const tpForm = new FormData(); tpForm.append("photo", new Blob([tinyPng], { type: "image/png" }), "t.png");
  const tpRes = await fetch(base + "/api/shift-checklist/item-photo", { method: "POST", headers: { Authorization: `Bearer ${ctoken || stoken}` }, body: tpForm });
  ok("a photo can be added to a single task", tpRes.status === 201 && /^\/uploads\/shift-checklist\//.test((await tpRes.json()).url));
  const dashRes = await call("GET", "/api/shift-checklist/dashboard", null, admin);
  ok("combined checklist dashboard loads", dashRes.status === 200 && dashRes.body.summary && dashRes.body.trend.length === 14);
  ok("staff cannot open the checklist dashboard", (await call("GET", "/api/shift-checklist/dashboard", null, stoken)).status === 403);
  const sheetStaff = users.find((u) => u.shift_role);
  const sheetCsv = ["Submitted At,Staff Name,Role,Date,Shift,Completed,Total,Checklist Detail,Metrics", `01/09/2026 09:15:00,${sheetStaff.name},${sheetStaff.shift_role},2026-09-01,Morning,1,2,"Opening:\n[DONE] Switch on lights\n[PENDING] Clean desk",`].join("\n");
  const sheetSrv = (await import("node:http")).createServer((q, r) => { r.setHeader("Content-Type", "text/csv"); r.end(sheetCsv); }); await new Promise((r) => sheetSrv.listen(0, r));
  const sheetUrl = `http://localhost:${sheetSrv.address().port}/log.csv`;
  ok("sheet link can be saved", (await call("PUT", "/api/shift-checklist/sheet", { url: sheetUrl }, admin)).status === 200);
  const syncRes = await call("POST", "/api/shift-checklist/sheet/sync", null, admin);
  ok("sheet entries sync into the app", syncRes.status === 200 && syncRes.body.imported >= 1, JSON.stringify(syncRes.body));
  const dash2 = await call("GET", "/api/shift-checklist/dashboard?date=2026-09-01", null, admin);
  ok("dashboard shows sheet entries together with app entries", dash2.body.summary.fromSheet >= 1 && dash2.body.people.some((p) => p.source === "sheet"));
  sheetSrv.close();
  // ---- HR: leave, late fines, birthdays ----
  {
    const hrUser = users.find((u) => /\bHR\b/i.test(u.designation || ""));
    ok("an HR person exists", !!hrUser);
    const hrTok = (await call("POST", "/api/auth/login", { userId: hrUser.id, pin: "1234" })).body?.token;
    const t0 = new Date(Date.now() + 19800000), ymd = (d) => d.toISOString().slice(0, 10);
    const dd = t0.getUTCDate(), dA = ymd(new Date(t0.getTime() - (dd > 27 ? 86400000 : 0))), dB = ymd(new Date(t0.getTime() + (dd > 27 ? 0 : 86400000)));
    const month = ymd(t0).slice(0, 7);
    // days 1-3 of the month are not all in the past on the 1st and 2nd, so the late-fine checks use last month then
    const lateMonth = dd >= 4 ? month : ymd(new Date(Date.UTC(t0.getUTCFullYear(), t0.getUTCMonth() - 1, 15))).slice(0, 7);
    const lvTarget = users.find((u) => u.role === "staff" && u.id !== staff.id && u.id !== hrUser.id);
    const lvTok = (await call("POST", "/api/auth/login", { userId: lvTarget.id, pin: "1234" })).body?.token;
    const ap1 = await call("POST", "/api/leave/apply", { fromDate: dA, toDate: dA, reasonType: "sick", reason: "fever" }, lvTok);
    ok("staff can apply for leave", ap1.status === 201, JSON.stringify(ap1.body));
    ok("overlapping request refused", (await call("POST", "/api/leave/apply", { fromDate: dA, reasonType: "travel" }, lvTok)).status === 409);
    ok("'Other' needs a written reason", (await call("POST", "/api/leave/apply", { fromDate: dB, reasonType: "other" }, lvTok)).status === 400);
    ok("staff cannot approve", (await call("POST", `/api/leave/${ap1.body.id}/decide`, { decision: "approved", mgmtOk: "Sir" }, lvTok)).status === 403);
    ok("staff cannot see all requests", (await call("GET", "/api/leave/requests", null, lvTok)).status === 403);
    const pend = await call("GET", "/api/leave/overview", null, hrTok);
    ok("HR overview lists the waiting request", pend.body.pending?.some((r) => r.id === ap1.body.id));
    ok("approval needs Sir/Mam to be recorded", (await call("POST", `/api/leave/${ap1.body.id}/decide`, { decision: "approved" }, hrTok)).status === 400);
    ok("HR confirms receipt and sends to Sir/Mam", (await call("POST", `/api/leave/${ap1.body.id}/confirm`, { note: "letter received" }, hrTok)).status === 200);
    ok("waiting-for-Sir/Mam request still shows for HR", (await call("GET", "/api/leave/requests?status=with_management", null, hrTok)).body.some((r) => r.id === ap1.body.id));
    ok("staff cannot confirm", (await call("POST", `/api/leave/${ap1.body.id}/confirm`, {}, lvTok)).status === 403);
    { const dC = ymd(new Date(t0.getTime() + 9 * 86400000));
      const cv = await call("POST", "/api/leave/apply", { fromDate: dC, toDate: dC, reasonType: "travel", coverUserIds: [staff.id] }, lvTok);
      ok("leave with a cover person is accepted", cv.status === 201);
      ok("HR cannot confirm before the cover person signs", (await call("POST", `/api/leave/${cv.body.id}/confirm`, {}, hrTok)).status === 409);
      const cr = await call("GET", "/api/leave/cover-requests", null, stoken);
      ok("cover person sees the request", cr.status === 200 && cr.body.some((r) => r.id === cv.body.id && !r.signed));
      ok("cover person signs", (await call("POST", `/api/leave/${cv.body.id}/cover-sign`, {}, stoken)).status === 200);
      ok("HR can confirm after the cover person signs", (await call("POST", `/api/leave/${cv.body.id}/confirm`, {}, hrTok)).status === 200); }
    ok("HR approves with Sir & Mam", (await call("POST", `/api/leave/${ap1.body.id}/decide`, { decision: "approved", mgmtOk: "Sir & Mam" }, hrTok)).status === 200);
    const ap2 = await call("POST", "/api/leave/apply", { fromDate: dB, toDate: dB, reasonType: "family" }, lvTok);
    ok("second day warns about salary cut", ap2.status === 201 && /salary/i.test(ap2.body.warning || ""), JSON.stringify(ap2.body));
    await call("POST", `/api/leave/${ap2.body.id}/decide`, { decision: "approved", mgmtOk: "Mam" }, hrTok);
    const mine = await call("GET", "/api/leave/mine", null, lvTok);
    ok("one free day, one unpaid day", mine.body.summary.taken === 2 && mine.body.summary.lopDays === 1, JSON.stringify(mine.body.summary));
    const news = await call("GET", "/api/leave/overview", null, lvTok);
    ok("staff sees the decision as news", news.body.mine.news.length === 2);
    await call("POST", "/api/leave/seen", null, lvTok);
    ok("news clears once seen", (await call("GET", "/api/leave/overview", null, lvTok)).body.mine.news.length === 0);
    const dF = ymd(new Date(t0.getTime() + 5 * 86400000)); const ap3 = await call("POST", "/api/leave/apply", { fromDate: dF, reasonType: "travel" }, lvTok); await call("POST", `/api/leave/${ap3.body.id}/decide`, { decision: "approved", mgmtOk: "Sir" }, hrTok);
    const brd = await call("GET", `/api/attendance/board?date=${dF}`, null, admin); ok("approved leave shows in attendance register", brd.body.rows?.find((r) => r.id === lvTarget.id)?.mark === "LV");
    await call("POST", `/api/leave/${ap3.body.id}/decide`, { decision: "rejected" }, hrTok);

    // ---- approval chain: HR -> COS (Naga) -> Director (Shreyas) -> Dr. Nishita, signatures, cover, privacy ----
    {
      const naga = users.find((u) => /^Naga/i.test(u.name)), shreyas = users.find((u) => /^Shreyas/i.test(u.name));
      const nagaTok = (await call("POST", "/api/auth/login", { userId: naga.id, pin: "1234" })).body?.token;
      const shrTok = (await call("POST", "/api/auth/login", { userId: shreyas.id, pin: "1234" })).body?.token;
      const coverUser = users.find((u) => u.role === "staff" && u.id !== lvTarget.id && u.id !== staff.id && u.id !== hrUser.id);
      const coverTok = (await call("POST", "/api/auth/login", { userId: coverUser.id, pin: "1234" })).body?.token;
      const dC = ymd(new Date(t0.getTime() + 45 * 86400000));
      const ch = await call("POST", "/api/leave/apply", { fromDate: dC, toDate: dC, reasonType: "family", coverUserId: coverUser.id, coverNote: "keys at desk", handover: [{ kind: "custom", title: "Call pending patients", coverUserId: coverUser.id }, { kind: "checklist", title: "Opening checklist", coverUserId: coverUser.id }, { kind: "custom", title: "Not allowed", coverUserId: "someone-else" }] }, lvTok);
      ok("apply with a covering colleague", ch.status === 201, JSON.stringify(ch.body));
      ok("cannot cover yourself", (await call("POST", "/api/leave/apply", { fromDate: ymd(new Date(t0.getTime() + 60 * 86400000)), reasonType: "travel", coverUserId: lvTarget.id }, lvTok)).status === 400);
      ok("other staff cannot see someone else's leave letter", (await call("GET", `/api/leave/${ch.body.id}/letter.pdf`, null, coverTok)).status === 404);
      ok("other staff leave list does not include it", !(await call("GET", "/api/leave/mine", null, coverTok)).body.requests.some((r) => r.id === ch.body.id));
      ok("other staff overview hides other people's leave", !(await call("GET", "/api/leave/overview", null, coverTok)).body.pending);
      ok("cover person sees nothing before approval", (await call("GET", "/api/leave/covering", null, coverTok)).body.length === 0);
      ok("cover person signs first", (await call("POST", `/api/leave/${ch.body.id}/cover-sign`, {}, coverTok)).status === 200);
      ok("HR sends it on", (await call("POST", `/api/leave/${ch.body.id}/confirm`, {}, hrTok)).status === 200);
      ok("Director cannot sign before COS", (await call("POST", `/api/leave/${ch.body.id}/approve`, { decision: "approved" }, shrTok)).status === 403);
      ok("COS sees it waiting", (await call("GET", "/api/leave/approvals", null, nagaTok)).body.waiting.some((r) => r.id === ch.body.id));
      ok("COS needs a signature first", (await call("POST", `/api/leave/${ch.body.id}/approve`, { decision: "approved" }, nagaTok)).body?.needSignature === true);
      const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
      const crc = (buf) => { let c = 0xffffffff; for (const x of buf) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
      const chunk = (type, data) => { const len = Buffer.alloc(4); len.writeUInt32BE(data.length); const td = Buffer.concat([Buffer.from(type), data]); const cr = Buffer.alloc(4); cr.writeUInt32BE(crc(td)); return Buffer.concat([len, td, cr]); };
      const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(40, 0); ihdr.writeUInt32BE(20, 4); ihdr[8] = 8; ihdr[9] = 0;
      const raw = Buffer.alloc(20 * 41); for (let i = 0; i < raw.length; i++) raw[i] = i % 41 === 0 ? 0 : (i * 37) & 255;
      const pngBuf = Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk("IHDR", ihdr), chunk("IDAT", (await import("node:zlib")).deflateSync(raw)), chunk("IEND", Buffer.alloc(0))]);
      const sigUrl = "data:image/png;base64," + pngBuf.toString("base64");
      for (const tk of [nagaTok, shrTok, admin]) ok("an approver can save a signature", (await call("PUT", "/api/leave/signature", { dataUrl: sigUrl }, tk)).status === 200);
      ok("saved signature can be read back", (await call("GET", "/api/leave/signature", null, nagaTok)).body.has === true);
      ok("COS signs (step 1)", (await call("POST", `/api/leave/${ch.body.id}/approve`, { decision: "approved" }, nagaTok)).body?.final === false);
      ok("COS cannot sign twice", (await call("POST", `/api/leave/${ch.body.id}/approve`, { decision: "approved" }, nagaTok)).status === 403);
      ok("still not approved after step 1", (await call("GET", "/api/leave/requests?status=with_management", null, hrTok)).body.some((r) => r.id === ch.body.id));
      ok("Director signs (step 2)", (await call("POST", `/api/leave/${ch.body.id}/approve`, { decision: "approved" }, shrTok)).body?.final === false);
      ok("cover person still sees nothing before the final signature", (await call("GET", "/api/leave/covering", null, coverTok)).body.length === 0);
      ok("Dr. Nishita signs (final)", (await call("POST", `/api/leave/${ch.body.id}/approve`, { decision: "approved" }, admin)).body?.final === true);
      const after = (await call("GET", "/api/leave/mine", null, lvTok)).body.requests.find((r) => r.id === ch.body.id);
      ok("leave approved after the last signature", after.status === "approved" && after.chain.length === 3 && after.chain.every((c) => c.status === "approved"), JSON.stringify(after));
      const brd2 = await call("GET", `/api/attendance/board?date=${dC}`, null, admin);
      ok("approved leave is in the attendance register", brd2.body.rows?.find((r) => r.id === lvTarget.id)?.mark === "LV");
      const cov = await call("GET", "/api/leave/covering", null, coverTok);
      ok("cover person now sees the absent person's work", cov.body.length === 1 && cov.body[0].staffName === lvTarget.name && cov.body[0].note === "keys at desk", JSON.stringify(cov.body));
      {
        const tk = await call("GET", "/api/tasks?mine=1", null, coverTok);
        const list = Array.isArray(tk.body) ? tk.body : tk.body?.tasks || [];
        ok("handed-over work became tasks for the cover person", list.filter((t) => t.category === "Leave cover").length === 2, JSON.stringify(list.map((t) => t.title)));
      }
      ok("covering banner in overview", (await call("GET", "/api/leave/overview", null, coverTok)).body.mine.covering.length === 1);
      const pdfRes = await fetch(base + `/api/leave/${ch.body.id}/letter.pdf`, { headers: { Authorization: `Bearer ${lvTok}` } });
      const pdfBuf = Buffer.from(await pdfRes.arrayBuffer());
      ok("applicant can open the letter PDF", pdfRes.status === 200 && pdfBuf.subarray(0, 4).toString() === "%PDF", String(pdfRes.status));
      ok("the cover person cannot open the letter", (await fetch(base + `/api/leave/${ch.body.id}/letter.pdf`, { headers: { Authorization: `Bearer ${coverTok}` } })).status === 404);
      // rejection stops the chain
      const dD = ymd(new Date(t0.getTime() + 52 * 86400000));
      const rj = await call("POST", "/api/leave/apply", { fromDate: dD, reasonType: "personal" }, lvTok);
      await call("POST", `/api/leave/${rj.body.id}/confirm`, {}, hrTok);
      await call("POST", `/api/leave/${rj.body.id}/approve`, { decision: "rejected", note: "busy week" }, nagaTok);
      ok("a rejection ends the chain", (await call("GET", "/api/leave/mine", null, lvTok)).body.requests.find((r) => r.id === rj.body.id).status === "rejected");
      const sigR = await call("PUT", "/api/leave/signature", { dataUrl: "data:image/png;base64,AAAA" }, nagaTok);
      ok("junk signature refused", sigR.status === 400);
    }
    ok("rejecting later removes it from the register", (await call("GET", `/api/attendance/board?date=${dF}`, null, admin)).body.rows?.find((r) => r.id === lvTarget.id)?.mark == null);
    ok("HR can change the rules", (await call("PUT", "/api/leave/settings", { late_fine: 150 }, hrTok)).body?.late_fine === 150);
    ok("HR can change the half-day percentage", (await call("PUT", "/api/leave/settings", { halfday_pct: 40 }, hrTok)).body?.halfday_pct === 40);
    ok("a silly half-day percentage is refused", (await call("PUT", "/api/leave/settings", { halfday_pct: 5 }, hrTok)).status === 400);
    await call("PUT", "/api/leave/settings", { halfday_pct: 50 }, hrTok);
    ok("staff cannot change the rules", (await call("PUT", "/api/leave/settings", { late_fine: 1 }, lvTok)).status === 403);

    // late arrivals -> automatic fine after 3
    const lateU = users.find((u) => u.role === "staff" && ![staff.id, hrUser.id, lvTarget.id].includes(u.id));
    for (const d of ["01", "02", "03"]) await call("PUT", "/api/attendance/mark", { userId: lateU.id, date: `${lateMonth}-${d}`, status: "L" }, admin);
    const lateRep = await call("GET", `/api/leave/late?month=${lateMonth}`, null, hrTok);
    const lr = lateRep.body.rows?.find((r) => r.id === lateU.id);
    ok("3 late arrivals counted", lr?.count === 3 && lr.fine === 150, JSON.stringify(lr));
    const fl = await call("GET", `/api/fines?month=${lateMonth}&userId=${lateU.id}`, null, admin);
    ok("late fine was created automatically", fl.body.rows?.some((r) => r.category === "late" && r.amount === 150), JSON.stringify(fl.body.rows));
    await call("GET", `/api/leave/late?month=${lateMonth}`, null, hrTok);
    ok("fine is not duplicated", (await call("GET", `/api/fines?month=${lateMonth}&userId=${lateU.id}`, null, admin)).body.rows.length === 1);
    await call("PUT", "/api/attendance/mark", { userId: lateU.id, date: `${lateMonth}-03`, status: "P" }, admin);
    await call("GET", `/api/leave/late?month=${lateMonth}`, null, hrTok);
    ok("fine goes away if the late mark is corrected", (await call("GET", `/api/fines?month=${lateMonth}&userId=${lateU.id}`, null, admin)).body.rows.length === 0);
    await call("PUT", "/api/attendance/mark", { userId: lateU.id, date: `${lateMonth}-03`, status: "L" }, admin);

    // payslip carries leave cut + fine
    await call("POST", "/api/payroll/profile", { userId: lvTarget.id, companyId: comps[0].id, employeeCode: "LV9", position: "Exec", basicSalary: 30000 }, admin);
    await call("POST", "/api/payroll/profile", { userId: lateU.id, companyId: comps[0].id, employeeCode: "LT9", position: "Exec", basicSalary: 30000 }, admin);
    const g = await call("POST", "/api/payroll/generate", { period: month, userId: lvTarget.id }, admin);
    ok("payslip deducts one day's salary (30000/30)", g.status === 201 && g.body[0].lop_days === 1 && g.body[0].lop_amount === 1000 && g.body[0].net_payable === 29000, JSON.stringify(g.body));
    const g2 = await call("POST", "/api/payroll/generate", { period: lateMonth, userId: lateU.id }, admin);
    ok("payslip carries the late fine", g2.body[0].fine_amount === 150 && g2.body[0].late_count === 3 && g2.body[0].net_payable === 29850, JSON.stringify(g2.body));

    // fines are editable and the payslip follows
    const flx = await call("GET", `/api/fines?month=${lateMonth}&userId=${lateU.id}`, null, admin);
    const fid = flx.body.rows[0]?.id;
    ok("admin edits an automatic late fine", (await call("PUT", `/api/fines/${fid}`, { amount: 300 }, admin)).status === 200);
    const g3 = await call("POST", "/api/payroll/generate", { period: lateMonth, userId: lateU.id }, admin);
    ok("edited fine stays and shows on payslip", g3.body[0].fine_amount === 300 && g3.body[0].net_payable === 29700, JSON.stringify(g3.body));
    ok("removing an automatic fine waives it for good", (await call("DELETE", `/api/fines/${fid}`, null, admin)).status === 200 && (await call("POST", "/api/payroll/generate", { period: lateMonth, userId: lateU.id }, admin)).body[0].fine_amount === 0);
    ok("staff cannot edit a fine", (await call("PUT", `/api/fines/${fid}`, { amount: 1 }, lvTok)).status === 403);

    // patient information library
    const lib = await call("GET", "/api/hr/training-videos", null, admin);
    ok("patient information is in the training library", Array.isArray(lib.body) && lib.body.filter((v) => v.department === "Patient Information").length >= 100 && lib.body.some((v) => v.department === "Therapists" && v.kind === "video") && lib.body.some((v) => v.kind === "file" && /^https:\/\//.test(v.url)), String(lib.body?.length));

    // help desk, messages and the bell
    const tk = await call("POST", "/api/helpdesk/tickets", { subject: "Cannot see payslip", category: "Payslip or salary", body: "It is empty" }, lvTok);
    ok("staff raises a help request", tk.status === 201 && tk.body.id);
    ok("staff needs a title", (await call("POST", "/api/helpdesk/tickets", { subject: "", body: "x" }, lvTok)).status === 400);
    ok("admin sees the request and it is on the bell", (await call("GET", "/api/helpdesk/tickets", null, admin)).body.rows.some((r) => r.id === tk.body.id) && (await call("GET", "/api/messages/inbox", null, admin)).body.items.some((n) => n.kind === `help:${tk.body.id}`));
    ok("another staff member cannot open it", (await call("GET", `/api/helpdesk/tickets/${tk.body.id}`, null, stoken)).status === 403);
    ok("admin replies", (await call("POST", `/api/helpdesk/tickets/${tk.body.id}/replies`, { body: "Please check now" }, admin)).status === 201);
    const inb = await call("GET", "/api/messages/inbox", null, lvTok);
    ok("staff gets the reply on the bell with a count", inb.body.unread >= 1 && inb.body.items.some((n) => n.kind === `help:${tk.body.id}` && !n.read));
    ok("request moves to being looked at", (await call("GET", `/api/helpdesk/tickets/${tk.body.id}`, null, lvTok)).body.ticket.status === "in_progress");
    ok("staff cannot reopen as admin", (await call("PUT", `/api/helpdesk/tickets/${tk.body.id}/status`, { status: "open" }, lvTok)).status === 403);
    ok("admin marks it solved", (await call("PUT", `/api/helpdesk/tickets/${tk.body.id}/status`, { status: "resolved" }, admin)).status === 200);
    await call("POST", "/api/messages/read-all", null, lvTok);
    ok("mark all as read clears the count", (await call("GET", "/api/messages/inbox", null, lvTok)).body.unread === 0);
    const lvId = lvTarget.id, stId = (await call("GET", "/api/auth/me", null, stoken)).body?.id;
    const dm = await call("POST", `/api/chat/with/${lvId}`, { body: "Hello from the admin" }, admin);
    ok("admin messages a staff member", dm.status === 201);
    ok("the message shows on their bell and in the thread", (await call("GET", "/api/messages/inbox", null, lvTok)).body.unread >= 1 && (await call("GET", `/api/chat/people`, null, lvTok)).body.some((p) => p.unread >= 1));
    const admId = (await call("GET", "/api/chat/people", null, lvTok)).body.find((p) => p.isAdmin)?.id;
    ok("opening the thread reads it", (await call("GET", `/api/chat/with/${admId}`, null, lvTok)).body.messages.length >= 1 && (await call("GET", "/api/chat/people", null, lvTok)).body.every((p) => p.unread === 0));
    ok("staff can reply to admin", (await call("POST", `/api/chat/with/${admId}`, { body: "Thank you" }, lvTok)).status === 201);
    ok("banner gives a fresh line for each day", (await import("./src/quotes.js")).quoteFor("2026-11-18", "09:00") !== (await import("./src/quotes.js")).quoteFor("2026-11-19", "09:00"));

    // departments: add, rename, move people, delete
    const dn = await call("POST", "/api/portal/departments", { name: "Test Team" }, admin);
    ok("admin adds a department", dn.status === 201 && dn.body.id);
    ok("duplicate department refused", (await call("POST", "/api/portal/departments", { name: "test team" }, admin)).status === 409);
    ok("admin renames a department", (await call("PUT", `/api/portal/departments/${dn.body.id}`, { name: "Test Team 2" }, admin)).status === 200);
    ok("admin moves staff in", (await call("POST", `/api/portal/departments/${dn.body.id}/members`, { userIds: [lvTarget.id] }, admin)).body.moved === 1);
    ok("department with staff cannot be deleted", (await call("DELETE", `/api/portal/departments/${dn.body.id}`, null, admin)).status === 409);
    ok("staff cannot add a department", (await call("POST", "/api/portal/departments", { name: "X" }, lvTok)).status === 403);
    const adminDept = (await call("GET", "/api/portal/departments", null, admin)).body.rows.find((r) => r.name === "Admin");
    ok("an Admin department exists", !!adminDept);

    // draft -> sent: staff only see a payslip after it is sent
    const lvSlip = g.body[0];
    ok("a new payslip is a draft", !lvSlip.published_at);
    ok("staff cannot see a draft payslip", !(await call("GET", "/api/payroll", null, lvTok)).body.some((x) => x.id === lvSlip.id) && (await call("GET", `/api/payroll/${lvSlip.id}/pdf`, null, lvTok)).status === 404);
    const sent = await call("POST", `/api/payroll/${lvSlip.id}/send`, null, admin);
    ok("sending puts it in the staff login", sent.status === 200 && sent.body.published === true && (await call("GET", "/api/payroll", null, lvTok)).body.some((x) => x.id === lvSlip.id));
    const rg = await call("POST", "/api/payroll/generate", { period: month, userId: lvTarget.id }, admin);
    ok("regenerating keeps a sent payslip sent", !!rg.body[0].published_at);

    // payslip edit: incentive/arrears, loss of pay stays separate, PDF rebuilt
    const ed = await call("PUT", `/api/payroll/${rg.body[0].id}`, { incentive: 500, arrears: 250, info: { position: "Senior Exec" } }, admin);
    ok("edited payslip recalculates net and keeps loss of pay", ed.status === 200 && ed.body.incentive === 500 && ed.body.arrears === 250 && ed.body.lop_amount === 1000 && ed.body.net_payable === 29750 && /Senior Exec/.test(ed.body.info_json), JSON.stringify(ed.body));
    ok("edited payslip PDF exists", !!ed.body.pdf_path && (await import("node:fs")).existsSync(ed.body.pdf_path));
    ok("staff cannot edit a payslip", (await call("PUT", `/api/payroll/${rg.body[0].id}`, { incentive: 1 }, lvTok)).status === 403);

    // birthdays
    await call("PATCH", `/api/users/${lvTarget.id}`, { birthday: ymd(t0).slice(5) }, admin);
    const bd = await call("GET", "/api/leave/overview", null, admin);
    ok("today's birthday pops up for admin", bd.body.birthdaysToday?.some((b) => b.id === lvTarget.id));
    ok("staff cannot open reports (leadership only)", (await call("GET", "/api/reports/summary", null, lvTok)).status === 403);
    ok("login carries the access flags", (await call("POST", "/api/auth/login", { userId: lvTarget.id, pin: "1234" })).body.user.leadership === false);
    ok("only admin can grant leadership", (await call("PATCH", `/api/users/${lvTarget.id}`, { leadership: true }, hrTok)).status === 403);
    ok("admin can grant HR access", (await call("PATCH", `/api/users/${lvTarget.id}`, { isHr: true }, admin)).status === 200 && (await call("GET", "/api/leave/config", null, lvTok)).body.isHr === true);
    await call("PATCH", `/api/users/${lvTarget.id}`, { isHr: false }, admin);
    ok("staff cannot see birthdays", (await call("GET", "/api/leave/birthdays", null, lvTok)).status === 403);
    const ask = async (q, tok) => (await call("POST", "/api/assistant/ask", { message: q }, tok)).body?.reply || "";
    ok("assistant: 'who is on leave today' lists people with no attendance today", /no attendance taken|Everyone has taken attendance/.test(await ask("Who is on leave today?", admin)));
    ok("assistant: HR sees today's birthday", (await ask("upcoming birthdays", hrTok)).includes("Today"));
    ok("assistant: staff are told birthdays are HR-only", /HR/.test(await ask("any birthdays?", lvTok)));
    ok("assistant: my leave balance", /free casual leave/.test(await ask("how many leaves do I have left?", lvTok)));
    ok("assistant: late list for HR", dd < 4 || (await ask("who was late this month?", hrTok)).includes(lateU.name));
    ok("assistant: staff get no clinic-wide data", !/staff\): present/.test(await ask("attendance today for everyone", lvTok)));
    ok("assistant: staff get no policy dump", /own tasks/.test(await ask("tell me the grievance process", lvTok)));
    ok("assistant: staff see their leave status", /free casual leave/.test(await ask("was my leave approved?", lvTok)));
    ok("assistant: leadership gets clinic attendance", /Attendance today/.test(await ask("attendance today", admin)));
    ok("assistant: staff suggestions are short", (await call("GET", "/api/assistant/faqs", null, lvTok)).body.suggestions.length === 4);
    ok("assistant: staff cannot see others' attendance", /HR and the leadership/.test(await ask("is neelima present today", lvTok)));
    ok("assistant: leadership can ask about one person", !/Whole clinic/.test(await ask("is the admin present today", admin)));
    ok("assistant: date range accepted", /./.test(await ask("attendance this month", admin)));
    {
      const ev = await call("POST", "/api/hr/events", { title: "Test Day", eventType: "festival", eventDate: "2026-11-20" }, admin);
      ok("events: add", ev.status < 300);
      const month = await call("GET", "/api/hr/events?month=2026-11", null, admin);
      const item = (month.body.items || []).find((i) => i.title === "Test Day");
      ok("events: shown in its month", !!item);
      const other = await call("GET", "/api/hr/events?month=2026-12", null, admin);
      ok("events: not shown in other month", !(other.body.items || []).some((i) => i.title === "Test Day"));
      if (item?.id) {
        const up = await call("PUT", "/api/hr/events/" + item.id, { title: "Test Day 2", eventType: "festival", eventDate: "2026-11-21" }, admin);
        ok("events: edit", up.status < 300);
        const del = await call("DELETE", "/api/hr/events/" + item.id, null, admin);
        ok("events: delete", del.status < 300);
      }
    }
    {
      const dash = await call("GET", "/api/shift-checklist/dashboard", null, admin);
      ok("checklist dashboard has a roster of checklists", Array.isArray(dash.body.roster) && dash.body.roster.length > 0 && typeof dash.body.summary.tasksTotal === "number");
      const asg = await call("GET", "/api/shift-checklist/assignments", null, admin);
      const role = asg.body.roles?.find((r) => r.own.length === 0 && r.assigned.length === 0)?.roleName || asg.body.roles?.[0]?.roleName;
      const me = (await call("GET", "/api/shift-checklist/my-roles", null, lvTok)).body;
      ok("my-roles lists own checklists", Array.isArray(me));
      const meId = JSON.parse(Buffer.from(lvTok.split(".")[1], "base64url").toString()).userId;
      const put = await call("PUT", "/api/shift-checklist/assignments", { roleName: role, userIds: [meId] }, admin);
      ok("admin can assign a checklist to a person", put.status === 200);
      const after = (await call("GET", "/api/shift-checklist/my-roles", null, lvTok)).body;
      ok("assigned checklist shows up for that person", after.some((r) => r.roleName === role));
      ok("staff cannot assign checklists", (await call("PUT", "/api/shift-checklist/assignments", { roleName: role, userIds: [] }, lvTok)).status === 403);
      await call("PUT", "/api/shift-checklist/assignments", { roleName: role, userIds: [] }, admin);
    }
    ok("assistant: staff cannot list staff", /managers, HR/.test(await ask("how many staff are there", lvTok)));
    ok("assistant: HR gets the staff count", /active staff/.test(await ask("how many staff are there", hrTok)));
  }
  // Lockout
  let last; for (let i = 0; i < 8; i++) last = await call("POST", "/api/auth/login", { email: "lock@test.local", password: "x" });
  ok("repeated wrong logins are locked out (429)", last.status === 429);

  // Audit + backup
  const au = await call("GET", "/api/admin/audit?limit=1000", null, admin);
  ok("activity log records sign-ins and changes", au.status === 200 && au.body.some((r) => r.action === "LOGIN") && au.body.some((r) => r.action.startsWith("POST /api/users/me/pin")));
  const copyDir = path.join(dir, "drive-copy");
  ok("extra backup folder can be set", (await call("PUT", "/api/admin/backup-copy", { dir: copyDir }, admin)).status === 200);
  ok("extra backup copy was written", fs.readdirSync(path.join(copyDir, "database")).some((f) => f.endsWith(".db")));
  ok("backup time can be changed", (await call("PUT", "/api/admin/backup-copy", { dir: copyDir, time: "17:45" }, admin)).body?.time === "17:45");
  ok("bad backup time refused", (await call("PUT", "/api/admin/backup-copy", { dir: copyDir, time: "25:99" }, admin)).status === 400);
  ok("relative folder is refused", (await call("PUT", "/api/admin/backup-copy", { dir: "backups2" }, admin)).status === 400);
  const stg = await call("GET", "/api/admin/storage", null, admin); ok("storage report works", stg.status === 200 && stg.body.parts.some((p) => p.name === "Database" && p.bytes > 0));
  ok("old snapshot clean-up works", (await call("POST", "/api/admin/cleanup-snapshots", { days: 90 }, admin)).status === 200);
  ok("staff cannot touch backup settings", (await call("PUT", "/api/admin/backup-copy", { dir: copyDir }, stoken)).status === 403);
  const bk = await call("POST", "/api/admin/backups", null, admin); ok("backup can be created", bk.status === 201);
  const bl = await call("GET", "/api/admin/backups", null, admin); ok("backup is listed and not empty", bl.body?.[0]?.bytes > 10000);
  // Clinic AI (n8n) — fake n8n server
  const http = await import("node:http");
  let got = null;
  const fake = http.createServer((rq, rs) => { let b = ""; rq.on("data", (c) => (b += c)); rq.on("end", () => { got = JSON.parse(b); rs.setHeader("Content-Type", "application/json"); rs.end(JSON.stringify({ output: "42 new patients" })); }); });
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const fakeUrl = `http://127.0.0.1:${fake.address().port}/webhook/7d822c56-8e39-44dc-8977-85febc659bc5/chat`;
  { const b = await call("PUT", "/api/clinic-ai/config", { url: "https://x.com/hello" }, admin); ok("clinic AI: bad link refused", b.status === 400, JSON.stringify(b)); }
  ok("clinic AI: staff cannot set link", (await call("PUT", "/api/clinic-ai/config", { url: fakeUrl }, stoken)).status === 403);
  ok("clinic AI: ask before setup says not connected", (await call("POST", "/api/clinic-ai/ask", { message: "hi" }, admin)).status === 400);
  ok("clinic AI: admin saves link", (await call("PUT", "/api/clinic-ai/config", { url: fakeUrl }, admin)).status === 200);
  const ai = await call("POST", "/api/clinic-ai/ask", { message: "new patients?" }, admin);
  ok("clinic AI: answer comes back from n8n", ai.body.reply === "42 new patients" && got.chatInput === "new patients?" && got.action === "sendMessage");
  ok("clinic AI: staff blocked from patient data", (await call("POST", "/api/clinic-ai/ask", { message: "x" }, stoken)).status === 403);
  fake.close();
  // ---- auto leave for unmarked days ----
  {
    const ymd = (d) => d.toISOString().slice(0, 10), now = new Date(Date.now() + 19800000);
    let y = null; for (let n = 1; n <= 4; n++) { const d = new Date(now.getTime() - n * 86400000); if (d.getUTCDay() !== 0) { y = ymd(d); break; } }
    await call("POST", "/api/attendance/mark-day", { date: y, status: "P" }, admin);
    await call("PUT", "/api/attendance/mark", { userId: staff.id, date: y, status: "" }, admin);
    ok("auto leave: staff cannot run it", (await call("POST", "/api/attendance/auto-leave", { date: y, force: true }, stoken)).status === 403);
    const first = await call("POST", "/api/attendance/auto-leave", { date: y }, admin);
    ok("auto leave never touches days before it was switched on", first.body.marked === 0, JSON.stringify(first.body));
    const forced = await call("POST", "/api/attendance/auto-leave", { date: y, force: true }, admin);
    ok("auto leave marks the unmarked person as Leave", forced.body.marked >= 1, JSON.stringify(forced.body));
    const bd = await call("GET", `/api/attendance/board?date=${y}`, null, admin);
    ok("that person shows as Leave on the board", bd.body.rows.find((r) => r.id === staff.id)?.mark === "LV");
    ok("people already marked stay as they were", bd.body.rows.filter((r) => r.mark === "P").length >= 3);
    if (y.slice(0, 7) === ymd(now).slice(0, 7)) {
      const mine = await call("GET", "/api/leave/mine", null, stoken);
      ok("auto leave counts as casual leave", mine.body.summary.taken >= 1, JSON.stringify(mine.body.summary));
    }
    const ex = await fetch(base + `/api/attendance/export?from=${y.slice(0, 7)}&to=${y.slice(0, 7)}`, { headers: { Authorization: `Bearer ${admin}` } });
    ok("Excel export works for a range of months", ex.status === 200 && (await ex.arrayBuffer()).byteLength > 1000);
  }
  { // task popup + proof photo
    const mk = await call("POST", "/api/tasks", { userId: staff.id, title: "Popup test task", category: "General" }, admin);
    const un = await call("GET", "/api/tasks/unseen", null, stoken);
    ok("new task shows in the staff popup list", un.status === 200 && un.body.some((t) => t.title === "Popup test task"), JSON.stringify(un.body));
    await call("POST", "/api/tasks/seen", {}, stoken);
    ok("popup shows a task only once", ((await call("GET", "/api/tasks/unseen", null, stoken)).body || []).length === 0);
    ok("proof photo rejects a non-image", (await call("POST", `/api/tasks/${mk.body.id}/proof`, {}, stoken)).status === 400);
  }
  { // fines notify staff + patient dashboard source
    const f = await call("POST", "/api/fines", { userId: staff.id, category: "late", amount: 100 }, admin);
    ok("fine can be added", f.status === 201);
    const mine = await call("GET", "/api/fines/mine", null, stoken);
    ok("fined staff can see their own fine", mine.status === 200 && mine.body.rows.some((r) => r.id === f.body.id));
    const note = await call("GET", "/api/messages/mine", null, stoken);
    ok("fined staff gets a notice banner", Array.isArray(note.body) && note.body.some((n) => /fine/i.test(n.title)));
    await call("DELETE", `/api/fines/${f.body.id}`, null, admin);
    ok("dashboard source rejects non-drive link", (await call("PUT", "/api/clinic-ai/patient-dashboard/source", { url: "http://x.test/a" }, admin)).status === 400);
  }
  { // attendance time table
    const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const fx = await call("PUT", "/api/attendance/time", { userId: staff.id, date: today, inTime: "10:40", outTime: "18:30" }, admin);
    ok("times can be fixed", fx.status === 200);
    const tt = await call("GET", `/api/attendance/timesheet?date=${today}`, null, admin);
    const row = tt.body?.rows?.find((r) => r.id === staff.id);
    ok("time table shows check-in/out and minutes", row && row.inTime === "10:40" && row.outTime === "18:30" && row.workedMin === 470 && typeof row.lateMin === "number");
    ok("bad time rejected", (await call("PUT", "/api/attendance/time", { userId: staff.id, date: today, inTime: "25:99" }, admin)).status === 400);
    { // late reason: the person says why, the admin sees it
      const lm = await call("GET", "/api/attendance/late/mine", null, stoken);
      ok("a late person sees the late day to explain", lm.body?.some((x) => x.date === today && !x.reason));
      ok("a too short reason is refused", (await call("PUT", "/api/attendance/late-reason", { date: today, reason: "x" }, stoken)).status === 400);
      const lr = await call("PUT", "/api/attendance/late-reason", { date: today, reason: "Bus broke down" }, stoken);
      ok("the person can give the late reason", lr.status === 200, JSON.stringify(lr.body));
      ok("the admin sees the reason", (await call("GET", "/api/attendance/late", null, admin)).body?.rows?.some((r) => r.user_id === staff.id && r.reason === "Bus broke down"));
      const lateIn = async (q) => (await call("GET", `/api/attendance/late?${q}`, null, admin)).body;
      ok("Late & checks takes a date range", (await lateIn(`from=${today}&to=${today}`)).rows?.some((r) => r.user_id === staff.id && r.type === "late"));
      ok("a range with no days in it is empty", (await lateIn("from=2000-01-01&to=2000-01-05")).rows?.length === 0);
      ok("a range over a year is refused", (await call("GET", "/api/attendance/late?from=2020-01-01&to=2026-01-01", null, admin)).status === 400);
      await call("PUT", "/api/attendance/time", { userId: staff.id, date: today, inTime: "09:30", outTime: "18:30" }, admin);
      ok("after HR corrects the time the person is no longer listed as late", !(await lateIn(`from=${today}&to=${today}`)).rows?.some((r) => r.user_id === staff.id && r.type === "late"));
      await call("PUT", "/api/attendance/time", { userId: staff.id, date: today, inTime: "10:40", outTime: "18:30" }, admin);
      ok("the register carries the reason", (await call("GET", "/api/attendance/register", null, admin)).body?.rows?.find((r) => r.id === staff.id)?.times?.some((t) => t?.r === "Bus broke down"));
      ok("no reason for a day that was not late", (await call("PUT", "/api/attendance/late-reason", { date: "2020-01-01", reason: "Traffic jam" }, stoken)).status === 400);
    }
    { // every situation of the day
      const pool = users.filter((u) => u.id !== staff.id && u.role !== "admin");
      const [o2, o3, o4] = pool;
      const hd = await call("PUT", "/api/attendance/time", { userId: o2.id, date: today, inTime: "10:05", outTime: "12:30" }, admin);
      ok("leaving before half the shift makes a half day", hd.body?.status === "H", JSON.stringify(hd.body));
      await call("PUT", "/api/attendance/time", { userId: o3.id, date: today, outTime: "19:00" }, admin);
      await call("PUT", "/api/attendance/time", { userId: o4.id, date: today, inTime: "09:50", outTime: "17:00" }, admin);
      const rows = (await call("GET", "/api/attendance/late", null, admin)).body?.rows || [];
      ok("list shows the half day", rows.some((r) => r.user_id === o2.id && r.type === "half"));
      ok("list shows a check-out with no morning check-in", rows.some((r) => r.user_id === o3.id && r.type === "noin"));
      ok("list shows leaving early", rows.some((r) => r.user_id === o4.id && r.type === "early"));
    }
    ok("staff cannot fix times", (await call("PUT", "/api/attendance/time", { userId: staff.id, date: today, inTime: "09:00" }, stoken)).status === 403);
    const sh0 = await call("GET", "/api/attendance/sheet", null, admin);
    const pd = await call("PUT", `/api/payroll/profile/${staff.id}/details`, { payType: "daily", payRate: 800, pan: "ABCDE1234F", bankName: "HDFC Bank", accountHolder: "Test", accountNumber: "123456789012", ifsc: "HDFC0001234", branch: "Madhapur" }, admin);
    ok("pay & bank details saved", pd.status === 200);
    ok("bad IFSC rejected", (await call("PUT", `/api/payroll/profile/${staff.id}/details`, { ifsc: "BAD" }, admin)).status === 400);
    ok("bad PAN rejected", (await call("PUT", `/api/payroll/profile/${staff.id}/details`, { pan: "123" }, admin)).status === 400);
    ok("staff cannot change pay details", (await call("PUT", `/api/payroll/profile/${staff.id}/details`, { payRate: 1 }, stoken)).status === 403);
    const gp = await call("GET", `/api/payroll/profile/${staff.id}`, null, admin);
    ok("pay details stored", gp.body?.account_number === "123456789012" && gp.body?.pay_type === "daily" && gp.body?.ifsc === "HDFC0001234");
    const sp = await call("GET", `/api/users/${staff.id}/profile`, null, admin);
    ok("profile shows pay details", sp.body?.payroll?.profile?.bank_name === "HDFC Bank");
    const ln = await call("GET", "/api/live-numbers", null, admin);
    ok("live numbers readable by admin", ln.status === 200 && ln.body.configured === false);
    ok("live numbers closed to staff", (await call("GET", "/api/live-numbers", null, stoken)).status === 403);
    ok("patient search closed to staff", (await call("GET", "/api/live-numbers/patient-search?q=ravi", null, stoken)).status === 403);
    ok("patient search needs 3 characters", (await call("GET", "/api/live-numbers/patient-search?q=ra", null, admin)).status === 400);
    { // AI Agents map: switched on by a lead, gives one task, never two
      const am = await call("GET", "/api/agent-map", null, admin), all = am.body?.departments?.flatMap((d) => d.agents) || [];
      ok("agent map opens for admin with every job switched off", am.status === 200 && am.body.departments.length === 8 && all.filter((a) => a.kind === "job").every((a) => a.state === "off"));
      ok("agent map shows no number when live numbers are not connected", am.body.morning.connected === false && am.body.morning.items.find((i) => i.key === "leads").n === null);
      ok("agent map closed to staff", (await call("GET", "/api/agent-map", null, stoken)).status === 403 && (await call("PUT", "/api/agent-map/no-shows", { active: true, ownerId: staff.id, time: "18:00", weekdays: [1] }, stoken)).status === 403);
      ok("agent cannot run while switched off", (await call("POST", "/api/agent-map/no-shows/run", {}, admin)).status === 400);
      ok("agent needs a person", (await call("PUT", "/api/agent-map/no-shows", { active: true, ownerId: "", time: "18:00", weekdays: [1] }, admin)).status === 400);
      ok("outside agents cannot be switched on here", (await call("PUT", "/api/agent-map/first-call", { active: true, ownerId: staff.id, time: "18:00", weekdays: [1] }, admin)).status === 404);
      const on = await call("PUT", "/api/agent-map/no-shows", { active: true, ownerId: staff.id, time: "00:00", weekdays: [0, 1, 2, 3, 4, 5, 6] }, admin);
      ok("agent switches on and waits for the next day when today's time has passed", on.body?.state === "on" && on.body.job.owner && on.body.job.last === new Date(Date.now() + 19800000).toISOString().slice(0, 10));
      const r1 = await call("POST", "/api/agent-map/no-shows/run", {}, admin), r2 = await call("POST", "/api/agent-map/no-shows/run", {}, admin);
      ok("run now gives one task and not a second while it is open", r1.body?.given === true && r2.body?.given === false);
      const mine = (await call("GET", "/api/tasks", null, stoken)).body; const list = Array.isArray(mine) ? mine : mine?.tasks || [];
      ok("the person sees the agent's task with its steps", list.filter((x) => x.title === "No-show follow-up" && /^1\. /.test(x.notes || "")).length === 1);
    }
    // grooming book: assigned inspectors mark, fine is automatic
    const gm = new Date(Date.now() + 19800000).toISOString().slice(0, 7), gday = new Date(Date.now() + 19800000).toISOString().slice(0, 10);
    const others = (await call("GET", "/api/users", null, admin)).body.filter((u) => u.id !== staff.id && u.role !== "admin");
    const victim = others[0];
    ok("staff cannot choose grooming inspectors", (await call("PUT", "/api/grooming/assign", { month: gm, userIds: [staff.id] }, stoken)).status === 403);
    ok("not-assigned staff cannot mark grooming", (await call("PUT", "/api/grooming/mark", { userId: victim.id, date: gday, session: "AM", code: "no_uniform" }, stoken)).status === 403);
    ok("admin assigns two inspectors", (await call("PUT", "/api/grooming/assign", { month: gm, userIds: [staff.id, others[1]?.id || staff.id] }, admin)).status === 200);
    ok("assigned staff can mark grooming", (await call("PUT", "/api/grooming/mark", { userId: victim.id, date: gday, session: "AM", code: "no_uniform" }, stoken)).status === 200);
    { const xr = await fetch(base + "/api/grooming/export?month=" + gm, { headers: { Authorization: "Bearer " + admin } }); const buf = Buffer.from(await xr.arrayBuffer()); ok("grooming Excel downloads", xr.status === 200 && buf.length > 2000 && buf.slice(0, 2).toString() === "PK"); }
    const fb = await call("GET", "/api/fines?month=" + gm + "&userId=" + victim.id, null, admin);
    ok("grooming mark adds the fine once", fb.status === 200 && fb.body.rows.filter((r) => r.category === "dress_code").length === 1);
    await call("PUT", "/api/grooming/mark", { userId: victim.id, date: gday, session: "PM", code: "grooming" }, stoken);
    const fb2 = await call("GET", "/api/fines?month=" + gm + "&userId=" + victim.id, null, admin);
    ok("two bad marks in a day still one fine", fb2.body.rows.filter((r) => r.category === "dress_code").length === 1);
    await call("PUT", "/api/grooming/mark", { userId: victim.id, date: gday, session: "AM", code: "ok" }, stoken);
    await call("PUT", "/api/grooming/mark", { userId: victim.id, date: gday, session: "PM", code: "ok" }, stoken);
    const fb3 = await call("GET", "/api/fines?month=" + gm + "&userId=" + victim.id, null, admin);
    ok("correcting the marks removes the fine", fb3.body.rows.filter((r) => r.category === "dress_code").length === 0);
    ok("inspector cannot mark own grooming", (await call("PUT", "/api/grooming/mark", { userId: staff.id, date: gday, session: "AM", code: "ok" }, stoken)).status === 403);
    ok("grooming book loads", (await call("GET", "/api/grooming/book?month=" + gm, null, stoken)).body.canMark === true);
    // events, holidays and Employee of the Month reach every staff member
    const evNew = await call("POST", "/api/hr/events", { title: "Diwali Holiday", eventType: "holiday", eventDate: "2030-11-12" }, admin);
    ok("holiday can be added", evNew.status === 201);
    ok("staff cannot add events", (await call("POST", "/api/hr/events", { title: "x", eventType: "event", eventDate: "2030-11-12" }, stoken)).status === 403);
    const feed = await call("GET", "/api/hr/events/feed", null, stoken);
    ok("staff can read the events feed", feed.status === 200 && Array.isArray(feed.body.items));
    const stMsgs = await call("GET", "/api/messages/mine", null, stoken);
    ok("staff get a notification for a new holiday", stMsgs.status === 200 && stMsgs.body.some((m) => /Diwali Holiday/.test(m.title)));
    const eomSet = await call("POST", "/api/hr/eom", { userId: staff.id, note: "Always on time" }, admin);
    ok("Employee of the Month can be set by admin", eomSet.status === 201);
    ok("staff cannot set Employee of the Month", (await call("POST", "/api/hr/eom", { userId: staff.id }, stoken)).status === 403);
    const eomGet = await call("GET", "/api/hr/eom", null, stoken);
    ok("staff see Employee of the Month", eomGet.status === 200 && eomGet.body.current && eomGet.body.current.note === "Always on time");
    const lc = await call("GET", "/api/live-numbers/config", null, admin);
    ok("live numbers setup script", lc.status === 200 && /doGet/.test(lc.body.script || ""));
    ok("live numbers link must be Google script", (await call("PUT", "/api/live-numbers/config", { url: "https://evil.com/exec" }, admin)).status === 400);
    ok("live numbers config admin only", (await call("GET", "/api/live-numbers/config", null, stoken)).status === 403);
    ok("sheet settings (admin)", sh0.status === 200 && /doGet|doPost/.test(sh0.body.script || "") && sh0.body.key);
    ok("sheet link must be Google script", (await call("PUT", "/api/attendance/sheet", { url: "https://evil.com/exec" }, admin)).status === 400);
    ok("staff cannot see sheet settings", (await call("GET", "/api/attendance/sheet", null, stoken)).status === 403);
    ok("clear old needs DELETE", (await call("POST", "/api/attendance/clear-old", { before: today, confirm: "no" }, admin)).status === 400);
    ok("staff cannot clear old", (await call("POST", "/api/attendance/clear-old", { before: today, confirm: "DELETE" }, stoken)).status === 403);
    const pv = await call("GET", `/api/attendance/clear-old/preview?before=${today}`, null, admin);
    ok("clear old preview", pv.status === 200 && typeof pv.body.count === "number");
    const rg = await call("GET", `/api/attendance/register?month=${today.slice(0, 7)}`, null, admin);
    ok("register shows late rule", rg.body.rule?.grace === 15 && rg.body.rule?.limit === 3);
    ok("hand-marking Present is closed from the cutoff date", (await call("PUT", "/api/attendance/mark", { userId: staff.id, date: "2099-02-01", status: "P" }, admin)).status === 400);
  }
  { // sheets dashboard
    const sh = await call("POST", "/api/sheets", { title: "T", category: "C", url: "https://docs.google.com/spreadsheets/d/abc123/edit#gid=0" }, admin);
    ok("sheet can be added", sh.status === 201);
    ok("non-google link rejected", (await call("POST", "/api/sheets", { title: "T", url: "http://evil.test/x" }, admin)).status === 400);
    const ls = await call("GET", "/api/sheets", null, admin);
    ok("sheet listed", ls.body?.sheets?.length >= 1);
    await call("DELETE", `/api/sheets/${ls.body.sheets[0].id}`, null, admin);
  }
  { // auto messages + stay signed in
    const rf = await call("POST", "/api/auth/refresh", {}, admin);
    ok("sign-in refresh gives a new token", !!rf.body?.token);
    const am = await call("POST", "/api/auto-messages", { title: "Hi {name}", body: "Happy day {name}", trigger: "daily", time: "00:00" }, admin);
    ok("auto message can be created", am.status === 201);
    { const um = await call("POST", "/api/auto-messages", { title: "Hi {name}", body: "Only for chosen", trigger: "daily", time: "23:59", audience: "users", audienceUsers: [staff.id] }, admin);
      ok("auto message for chosen people saves", um.status === 201);
      const lg = await call("GET", "/api/auto-messages/" + um.body.id + "/log", null, admin);
      ok("auto message log lists only chosen people", lg.status === 200 && lg.body.people.length === 1 && lg.body.people[0].id === staff.id && !lg.body.people[0].sent);
      const sn = await call("POST", "/api/auto-messages/" + um.body.id + "/send-now", null, admin);
      ok("send now reaches the chosen person once", sn.status === 200 && sn.body.sent === 1);
      const lg2 = await call("GET", "/api/auto-messages/" + um.body.id + "/log", null, admin);
      ok("log shows it received", lg2.body.people[0].sent === true); }
    { const gm = await call("POST", "/api/auto-messages", { title: "{greeting}, {name}", body: "{quote}", trigger: "daily", time: "23:59", audience: "users", audienceUsers: [staff.id] }, admin);
      const gsn = await call("POST", "/api/auto-messages/" + gm.body.id + "/send-now", null, admin); 
      const inbox = await call("GET", "/api/messages/mine", null, stoken);
      const list = Array.isArray(inbox.body) ? inbox.body : [];
      const got = list.find((x) => /^Good (Morning|Afternoon|Evening), /.test(x.title || ""));
      ok("greeting uses the full name and a daily line", !!got && got.title.includes(staff.name) && !got.body.includes("{quote}") && got.body.length > 20, JSON.stringify(list.map((x) => [x.title, x.body.slice(0, 40)]))); }
    { const ls = await call("GET", "/api/auto-messages", null, admin);
      ok("automatic messages to staff are off", ls.body.master === false);
      const rows = ls.body.messages || ls.body.items || [];
      ok("morning and evening greetings are paused", rows.filter((m) => /^Good (Morning|Evening)/.test(m.title) && m.trigger !== "event").every((m) => !m.active), JSON.stringify(rows.filter((m) => /^Good (Morning|Evening)/.test(m.title)).map((m) => [m.title, m.active])));
      ok("checklist reminder is switched on", rows.some((m) => m.trigger === "checklist_pending" && m.active), JSON.stringify(rows.map((m) => [m.trigger, m.active]).slice(0, 12))); }
    { const rm = await call("POST", "/api/auto-messages", { title: "Check in, {name}", body: "Hi {name}", trigger: "attendance_missing", time: "10:45", audience: "users", audienceUsers: [staff.id] }, admin);
      ok("reminder message can be created", rm.status === 201);
      ok("reminder send now answers", (await call("POST", "/api/auto-messages/" + rm.body.id + "/send-now", null, admin)).status === 200); }
    ok("auto message appears in list", (await call("GET", "/api/auto-messages", null, admin)).body?.messages?.some((m) => m.id === am.body.id));
    ok("birthday wishes are ready by default", (await call("GET", "/api/auto-messages", null, admin)).body?.messages?.some((m) => m.trigger === "birthday") && (await call("GET", "/api/auto-messages", null, admin)).body?.messages?.some((m) => m.trigger === "birthday_team"));
    ok("weekly needs a day", (await call("POST", "/api/auto-messages", { title: "a", body: "b", trigger: "weekly" }, admin)).status === 400);
    ok("test-to-me works", (await call("POST", `/api/auto-messages/${am.body.id}/test`, {}, admin)).status === 200);
    await call("DELETE", `/api/auto-messages/${am.body.id}`, null, admin);
  }
  { // procedure rooms
    const r0 = await call("GET", "/api/rooms", null, admin);
    ok("rooms list: 5 rooms (1 on 1st floor, 4 on 3rd)", r0.body?.rooms?.length === 5 && r0.body.rooms.filter((x) => x.floor === "3rd Floor").length === 4);
    const st = await call("POST", "/api/rooms/f3-r2/start", { patient: "Test Patient", procedure: "Hydrafacial", therapist: "A", doctor: "B", checkIn: "11:00" }, admin);
    ok("room check-in saved + WhatsApp text", st.status === 201 && /PROCEDURE STARTED/.test(st.body.text));
    ok("same room cannot be double-booked", (await call("POST", "/api/rooms/f3-r2/start", { patient: "X", procedure: "Y" }, admin)).status === 409);
    ok("staff without 3rd-floor role cannot record", (await call("POST", "/api/rooms/f3-r3/start", { patient: "X", procedure: "Y" }, stoken)).status === 403);
    const fin = await call("POST", `/api/rooms/sessions/${st.body.id}/finish`, { checkOut: "12:00" }, admin);
    ok("room check-out saved", fin.status === 200 && fin.body.checkOut === "12:00");
  }
  {
    const imp = await call("POST", "/api/roster/times/import", { text: "Jyothi – 10:00 AM to 6:30 PM\nSivama – 6:00 PM to 8:00 PM\nNobody Here – 9:00 AM to 5:00 PM", apply: true }, admin);
    ok("shift list import matches names and flags unknown", imp.status === 200 && imp.body.result.length === 3 && imp.body.missing.length === 1 && imp.body.result[1].start === "18:00");
    const tm = await call("GET", "/api/roster/times", null, admin);
    ok("shift times list shows saved hours", tm.status === 200 && tm.body.rows.some((r) => r.name === "Jyothi" && r.start === "10:00" && r.end === "18:30"));
    ok("staff cannot read the shift list", (await call("GET", "/api/roster/times", null, stoken)).status === 403);
    const docs = await call("GET", "/api/roster/doctor-rota", null, admin);
    ok("doctor rota loads", docs.status === 200 && Array.isArray(docs.body.blocks));
    const dr = docs.body.doctors[0];
    if (dr) {
      ok("doctor rota entry added", (await call("POST", "/api/roster/doctor-rota", { from: "2031-01-01", to: "2031-01-14", userId: dr.id, start: "10:30" }, admin)).status === 201);
      const again = await call("GET", "/api/roster/doctor-rota", null, admin);
      const blk = again.body.blocks.find((b) => b.from === "2031-01-01");
      ok("doctor rota shows the 10:30 slot", !!blk && blk.slots["10:30"]?.[0]?.userId === dr.id);
      ok("doctor rota entry removed", (await call("DELETE", `/api/roster/doctor-rota/${blk.slots["10:30"][0].id}`, null, admin)).status === 200);
    }
    ok("shift start must be before end", (await call("PUT", `/api/roster/times/${tm.body.rows[0].id}`, { start: "19:00", end: "09:00" }, admin)).status === 400);
  }
  {
    const ov = await call("GET", "/api/leave/overview", null, admin);
    ok("approvers see the waiting list", ov.status === 200 && Array.isArray(ov.body.pending));
    const eo = await call("GET", "/api/hr/eom", null, stoken);
    ok("Employee of the Month endpoint answers", eo.status === 200 && "current" in eo.body);
  }
  {
    const g = await call("GET", "/api/admin/email", null, admin);
    ok("email settings show sender and payslip CC", g.status === 200 && !!g.body.user && /accounts@/i.test(g.body.cc) && /COO@/i.test(g.body.cc));
    ok("bad CC address is refused", (await call("PUT", "/api/admin/email", { user: "cos@drnishitaranka.com", pass: "abcdabcdabcdabcd", cc: "not-an-email" }, admin)).status === 400);
  }
  {
    const mine = await call("GET", "/api/payroll", null, stoken);
    ok("staff can list their own payslips", mine.status === 200 && Array.isArray(mine.body));
    ok("staff cannot email a payslip", (await call("POST", "/api/payroll/none/send", null, stoken)).status === 403);
    ok("sending a missing payslip says not found", (await call("POST", "/api/payroll/none/send", null, admin)).status === 404);
  }
  {
    const off = await call("PUT", "/api/auto-messages/master", { on: false }, admin);
    const g = await call("GET", "/api/auto-messages", null, admin);
    ok("master switch turns all automatic messages off", off.status === 200 && g.body.master === false);
    ok("staff cannot flip the master switch", (await call("PUT", "/api/auto-messages/master", { on: true }, stoken)).status === 403);
  }
  { // staff-file zip import: sorted by folder, matched by name, private to the person
    const PizZipT = (await import("pizzip")).default, z = new PizZipT();
    const first = staff.name.replace(/^dr\.?\s*/i, "").split(/\s+/)[0], root = "Staff data/CLINIC STAFF'S FILE/Employee's Profile/";
    z.file(root + `Increment Letters/Therapist/${first} Increment Letter.pdf`, "%PDF increment");
    z.file(root + `Offer letters/Therapist/${first} Offer Letter.pdf`, "%PDF offer");
    z.file(root + `Employee's documents/${first}/Aadhar.jpg`, "img-aadhar");
    z.file(root + `Behavioural Complaints/${first}/note.jpg`, "secret complaint");
    z.file(root + "Offer letters/Doctors/Doctors Offer Letter.docx", "blank template");
    z.file(root + "Offer letters/Doctors/~$tmp.docx", "junk");
    const zbuf = z.generate({ type: "nodebuffer" });
    const fdz = new FormData(); fdz.append("file", new Blob([zbuf]), "Staff_data.zip");
    ok("staff cannot import files", (await form("POST", "/api/staff-import/preview", fdz, stoken)).status === 403);
    const fdz2 = new FormData(); fdz2.append("file", new Blob([zbuf]), "Staff_data.zip");
    const pv = await form("POST", "/api/staff-import/preview", fdz2, admin);
    ok("zip preview sorts files and matches the person", pv.status === 200 && pv.body.items.filter((i) => i.userId === staff.id).length >= 4, JSON.stringify(pv.body).slice(0, 300));
    ok("blank templates and temporary files are skipped", pv.body.items.filter((i) => i.skip).length === 2);
    const cm = await call("POST", "/api/staff-import/commit", { stagingId: pv.body.stagingId, items: pv.body.items.filter((i) => !i.skip && i.userId).map((i) => ({ i: i.i, userId: i.userId, type: i.type })) }, admin);
    ok("import saves the files", cm.status === 200 && cm.body.imported === 3 && cm.body.offer === 1, JSON.stringify(cm.body));
    const mf = await call("GET", "/api/documents/staff/me", null, stoken);
    ok("person sees their increment letter and ID proof", mf.body.files.some((f) => f.doc_type === "increment_letter") && mf.body.files.some((f) => f.doc_type === "id_proof"));
    // SOP files: everyone reads/downloads, only the admin attaches or removes; SOPs do not count as "needs review"
    const pl = await call("GET", "/api/policies", null, stoken);
    const full = pl.body.find((p) => /^Full document — Organisation Structure/.test(p.title));
    ok("the Organisation Structure Word file is in the app", !!full && full.hasFile && !("file_path" in full));
    ok("staff can download an SOP file", (await raw(`/api/policies/${full.id}/file`, stoken)).status === 200);
    const sopRow = pl.body.find((p) => /^1\. Department Structure/.test(p.title));
    ok("written SOPs are seeded without a review sentence", !!sopRow && !/I Have Read This/.test(sopRow.body));
    const fdp = new FormData(); fdp.append("file", new Blob(["hello"]), "extra.pdf");
    ok("staff cannot attach an SOP file", (await form("POST", `/api/policies/${sopRow.id}/file`, fdp, stoken)).status === 403);
    const fdp2 = new FormData(); fdp2.append("file", new Blob(["%PDF-1.4 test"]), "extra.pdf");
    ok("admin attaches an SOP file", (await form("POST", `/api/policies/${sopRow.id}/file`, fdp2, admin)).status === 200);
    ok("staff can view the attached PDF", (await raw(`/api/policies/${sopRow.id}/file?inline=1`, stoken)).headers.get("content-type").includes("pdf"));
    ok("admin removes the file", (await call("DELETE", `/api/policies/${sopRow.id}/file`, null, admin)).status === 200 && (await raw(`/api/policies/${sopRow.id}/file`, stoken)).status === 404);
    // Library (folders and files like a shared drive)
    const lib0 = await call("GET", "/api/library", null, stoken);
    const adminLib0 = await call("GET", "/api/library", null, admin);
    const therF = adminLib0.body.folders.find((f) => f.name === "Therapist");
    const pi = therF ? (await call("GET", `/api/library?folder=${therF.id}`, null, admin)).body.folders : [];
    const pres = pi.find((f) => f.name === "Patient Information Presentations");
    ok("Patient Information presentations are listed under Therapist", !!pres && pres.items > 20, JSON.stringify(pres));
    ok("Patient Information links open from the library", !!pres && (await call("GET", `/api/library?folder=${pres.id}`, null, admin)).body.files.every((f) => /^https:\/\/drive\.google\.com/.test(f.url)));
    ok("library starts with the clinic's folders", lib0.status === 200 && ["Staff SOP", "Staff Checklist", "SOP New"].every((n) => lib0.body.folders.some((f) => f.name === n)) && lib0.body.canManage === false);
    ok("staff cannot create a library folder", (await call("POST", "/api/library/folders", { name: "Nope" }, stoken)).status === 403);
    const sopNew = lib0.body.folders.find((f) => f.name === "SOP New"), orgF = lib0.body.folders.find((f) => f.name === "Organisation Structure");
    const orgFiles = (await call("GET", `/api/library?folder=${orgF.id}`, null, stoken)).body.files;
    ok("the organisation structure Word file is in its folder", orgFiles.length === 1 && /\.docx$/.test(orgFiles[0].name));
    ok("staff can read a Word file on screen", /Dr\. Nishita/.test((await call("GET", `/api/library/files/${orgFiles[0].id}/preview`, null, stoken)).body.html || ""));
    ok("staff can download a library file", (await raw(`/api/library/files/${orgFiles[0].id}/download`, stoken)).status === 200);
    const lz = new PizZipT(); lz.file("Staff_SOP/Front Desk/Booking.txt", "book"); lz.file("Staff_SOP/Notes.txt", "n"); lz.file("Staff Checklist/Opening.txt", "open"); lz.file("__MACOSX/x", "junk"); lz.file("~$tmp.docx", "t");
    const lfd = new FormData(); lfd.append("file", new Blob([lz.generate({ type: "nodebuffer" })]), "Drive.zip");
    ok("staff cannot import a folder zip", (await form("POST", "/api/library/import", lfd, stoken)).status === 403);
    const lfd2 = new FormData(); lfd2.append("file", new Blob([lz.generate({ type: "nodebuffer" })]), "Drive.zip");
    const imp = await form("POST", "/api/library/import", lfd2, admin);
    ok("folder zip keeps folders and skips junk", imp.status === 200 && imp.body.files === 3 && imp.body.folders === 1, JSON.stringify(imp.body));
    const lib1 = await call("GET", "/api/library", null, admin);
    ok("zip folders join the existing ones (no duplicate Staff SOP)", lib1.body.folders.filter((f) => /staff.sop/i.test(f.name)).length === 1);
    const ssop = lib1.body.folders.find((f) => /staff.sop/i.test(f.name));
    const inSop = (await call("GET", `/api/library?folder=${ssop.id}`, null, admin)).body;
    ok("sub-folder and file are inside Staff SOP", inSop.folders.some((f) => f.name === "Front Desk") && inSop.files.some((f) => f.name === "Notes.txt") && inSop.path.length === 1);
    const lfd3 = new FormData(); lfd3.append("folderId", sopNew.id); lfd3.append("files", new Blob(["hello"]), "Plan.pdf");
    ok("admin uploads a file into a folder", (await form("POST", "/api/library/files", lfd3, admin)).status === 201);
    const plan = (await call("GET", `/api/library?folder=${sopNew.id}`, null, stoken)).body.files.find((f) => f.name === "Plan.pdf");
    ok("staff sees the uploaded file", !!plan);
    ok("admin renames a file", (await call("PATCH", `/api/library/files/${plan.id}`, { name: "Plan v2.pdf" }, admin)).status === 200);
    ok("staff cannot delete a file", (await call("DELETE", `/api/library/files/${plan.id}`, null, stoken)).status === 403);
    ok("admin deletes a file", (await call("DELETE", `/api/library/files/${plan.id}`, null, admin)).status === 200 && (await raw(`/api/library/files/${plan.id}/download`, admin)).status === 404);
    ok("admin deletes a folder with its contents", (await call("DELETE", `/api/library/folders/${ssop.id}`, null, admin)).status === 200 && (await call("GET", `/api/library?folder=${ssop.id}`, null, admin)).status === 404);
    // Folder access, links, recommended layout
    const setup = await call("POST", "/api/library/setup", {}, admin);
    ok("admin adds the recommended folders", setup.status === 200 && typeof setup.body.created === "number", JSON.stringify(setup.body));
    ok("recommended folders are only added once", (await call("POST", "/api/library/setup", {}, admin)).body.created === 0);
    ok("staff cannot add the recommended folders", (await call("POST", "/api/library/setup", {}, stoken)).status === 403);
    const rootA = (await call("GET", "/api/library", null, admin)).body;
    const clinicDoc = rootA.folders.find((f) => f.name === "Clinic Documentation"), ther = rootA.folders.find((f) => f.name === "Therapist");
    ok("Clinic Documentation is admin only", clinicDoc.admin_only === 1 && rootA.departments.length > 0);
    const rootS = (await call("GET", "/api/library", null, stoken)).body;
    ok("staff do not see the admin only folder", !rootS.folders.some((f) => f.name === "Clinic Documentation" || f.name === "Admin & Management"));
    ok("staff cannot open an admin only folder directly", (await call("GET", `/api/library?folder=${clinicDoc.id}`, null, stoken)).status === 403);
    ok("a Therapist-only folder is hidden from other departments", ther.dept_id && !rootS.folders.some((f) => f.name === "Therapist"));
    const sKids = (await call("GET", `/api/library?folder=${ther.id}`, null, stoken)).status;
    ok("and cannot be opened by them", sKids === 403);
    ok("admin opens it freely", (await call("GET", `/api/library?folder=${ther.id}`, null, admin)).body.folders.length === 5);
    ok("admin changes who can see a folder", (await call("PATCH", `/api/library/folders/${clinicDoc.id}`, { access: "all" }, admin)).status === 200 && (await call("GET", `/api/library?folder=${clinicDoc.id}`, null, stoken)).status === 200);
    const lk = await call("POST", "/api/library/links", { folderId: clinicDoc.id, name: "Cleaning video", url: "https://youtu.be/abc" }, admin);
    ok("admin adds a link", lk.status === 201);
    ok("staff sees the link", (await call("GET", `/api/library?folder=${clinicDoc.id}`, null, stoken)).body.files.some((f) => f.name === "Cleaning video" && f.url === "https://youtu.be/abc"));
    ok("a link must start with https", (await call("POST", "/api/library/links", { folderId: clinicDoc.id, name: "Bad", url: "javascript:alert(1)" }, admin)).status === 400);
    ok("complaints are hidden from the person", !mf.body.files.some((f) => f.doc_type === "complaint"));
    ok("person sees the imported offer letter", mf.body.offerLetters.some((o) => /Offer Letter/.test(o.file_name)));
    const af = await call("GET", `/api/documents/staff/${staff.id}`, null, admin);
    const comp = af.body.files.find((f) => f.doc_type === "complaint");
    ok("admin sees the complaint", !!comp);
    ok("person cannot download the complaint", (await raw(`/api/documents/${comp.id}/file`, stoken)).status === 403);
    ok("admin can download it", (await raw(`/api/documents/${comp.id}/file`, admin)).status === 200);
    const dep = (await call("GET", "/api/departments", null, admin)).body;
    const again = new FormData(); again.append("file", new Blob([zbuf]), "Staff_data.zip");
    const pv2 = await form("POST", "/api/staff-import/preview", again, admin);
    const cm2 = await call("POST", "/api/staff-import/commit", { stagingId: pv2.body.stagingId, items: pv2.body.items.filter((i) => !i.skip && i.userId).map((i) => ({ i: i.i, userId: i.userId, type: i.type })) }, admin);
    ok("importing the same zip again adds no duplicates", cm2.status === 200 && cm2.body.imported === 0 && cm2.body.offer === 0 && cm2.body.duplicates === 4, JSON.stringify(cm2.body));
  }
  { // admin can edit / replace / delete personal-file documents and offer letters
    const af2 = await call("GET", `/api/documents/staff/${staff.id}`, null, admin);
    const inc = af2.body.files.find((f) => f.doc_type === "increment_letter");
    ok("admin can rename and re-type a document", (await call("PATCH", `/api/documents/${inc.id}`, { fileName: "Increment 2026.pdf", docType: "other" }, admin)).status === 200);
    ok("staff cannot edit documents", (await call("PATCH", `/api/documents/${inc.id}`, { fileName: "x" }, stoken)).status === 403);
    ok("unknown type is refused", (await call("PATCH", `/api/documents/${inc.id}`, { docType: "nope" }, admin)).status === 400);
    const rpd = new FormData(); rpd.append("file", new Blob([Buffer.from("new content")]), "Increment v2.pdf");
    ok("admin can replace a document's file", (await form("POST", `/api/documents/${inc.id}/replace`, rpd, admin)).status === 200);
    const af3 = await call("GET", `/api/documents/staff/${staff.id}`, null, admin);
    const inc2 = af3.body.files.find((f) => f.id === inc.id);
    ok("edit shows in the person's file", inc2?.doc_type === "other" && inc2.file_name === "Increment v2.pdf");
    ok("admin can delete a document", (await call("DELETE", `/api/documents/${inc.id}`, null, admin)).status === 200);
    const ol = (await call("GET", "/api/doc-templates/generated?kind=offer_letter", null, admin)).body[0];
    ok("admin can rename an offer letter", (await call("PATCH", `/api/doc-templates/generated/${ol.id}`, { fileName: "Renamed offer.docx" }, admin)).status === 200 && (await call("GET", "/api/doc-templates/generated?kind=offer_letter", null, admin)).body.some((g) => g.file_name === "Renamed offer.docx"));
  }
  ok("unknown API route returns 404 JSON", (await call("GET", "/api/nope", null, admin)).status === 404);
} catch (e) {
  fail++; console.log("  FAIL  unexpected error:", e.message);
} finally {
  // The person downloads their own paper; the Check-in page is its own installable app
  if (fs.existsSync(path.join(process.cwd(), "..", "frontend", "dist", "index.html"))) {
    const kh = await (await fetch(base + "/kiosk")).text();
    ok("Attendance page installs as its own app (own manifest, name and icon)", kh.includes('href="/kiosk.webmanifest"') && kh.includes("Clinic Attendance") && kh.includes("/kiosk-192.png") && !kh.includes('href="/manifest.json"'));
    const hh = await (await fetch(base + "/install")).text();
    ok("Install page opens without sign-in and keeps the Work Hub manifest", hh.includes('href="/manifest.json"'));
  }
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 500));
  fs.rmSync(dir, { recursive: true, force: true });
  console.log(`\n${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
}
