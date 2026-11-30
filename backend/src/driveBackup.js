// Google Drive backup: every day the server sends a copy of the database to a private Drive folder, and every week a copy of the
// uploaded files (documents, payslips, photos). Old copies are removed (last 30 database copies, last 4 file copies).
// Safe by design: the app only gets the "drive.file" permission, which lets it see ONLY the folder and files it made itself,
// never the rest of the Drive.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import zlib from "node:zlib";
import crypto from "node:crypto";
import { spawn } from "node:child_process";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import db from "./db.js";
import { dataDir, includeBig } from "./backup.js";

const AUTH_URL = process.env.GDRIVE_AUTH_URL || "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = process.env.GDRIVE_TOKEN_URL || "https://oauth2.googleapis.com/token";
const API = process.env.GDRIVE_API || "https://www.googleapis.com/drive/v3";
const UPLOAD = process.env.GDRIVE_UPLOAD || "https://www.googleapis.com/upload/drive/v3";
const USERINFO = process.env.GDRIVE_USERINFO || "https://www.googleapis.com/oauth2/v2/userinfo";
const SCOPE = "https://www.googleapis.com/auth/drive.file https://www.googleapis.com/auth/userinfo.email";
const FOLDER_NAME = "Clinic Work Hub Backups";
const KEEP_DB = 30, KEEP_FILES = 4;
const BIG = ["private/videos", "private/checkin-snaps", "private/certs"];

db.exec("CREATE TABLE IF NOT EXISTS app_settings (key TEXT PRIMARY KEY, value TEXT)");
const get = (k) => db.prepare("SELECT value FROM app_settings WHERE key = ?").get(k)?.value || "";
const put = (k, v) => db.prepare("INSERT INTO app_settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(k, v);
const del = (k) => db.prepare("DELETE FROM app_settings WHERE key = ?").run(k);

export const driveStatus = () => { try { return JSON.parse(get("gdrive_status") || "null"); } catch { return null; } };
export function driveInfo() {
  return { hasKeys: !!(get("gdrive_client_id") && get("gdrive_client_secret")), clientId: get("gdrive_client_id"), connected: !!get("gdrive_refresh_token"), email: get("gdrive_email") || null,
    folderUrl: get("gdrive_folder_id") ? `https://drive.google.com/drive/folders/${get("gdrive_folder_id")}` : null, status: driveStatus(), filesAt: get("gdrive_files_at") || null };
}
export function saveKeys(clientId, clientSecret) {
  clientId = String(clientId || "").trim(); clientSecret = String(clientSecret || "").trim();
  if (!/^[\w.-]+\.apps\.googleusercontent\.com$/.test(clientId) && !process.env.GDRIVE_TOKEN_URL) throw new Error("The Client ID should end with .apps.googleusercontent.com");
  if (clientSecret.length < 10) throw new Error("Paste the Client secret too");
  put("gdrive_client_id", clientId); put("gdrive_client_secret", clientSecret);
  del("gdrive_refresh_token"); del("gdrive_folder_id"); del("gdrive_email");
}

// ---- connect (Google's "allow access" screen) ----
export function connectUrl(origin) {
  if (!get("gdrive_client_id")) throw new Error("Save the Client ID and Client secret first");
  const redirect = origin.replace(/\/$/, "") + "/api/admin/drive/callback", state = crypto.randomBytes(18).toString("hex");
  put("gdrive_state", JSON.stringify({ state, redirect, at: Date.now() }));
  const q = new URLSearchParams({ client_id: get("gdrive_client_id"), redirect_uri: redirect, response_type: "code", scope: SCOPE, access_type: "offline", prompt: "consent", state });
  return { url: `${AUTH_URL}?${q}`, redirect };
}
export async function finishConnect(code, state) {
  let st = null; try { st = JSON.parse(get("gdrive_state") || "null"); } catch {}
  if (!st || st.state !== state || Date.now() - st.at > 15 * 60000) throw new Error("This connect link expired. Please press Connect again.");
  del("gdrive_state");
  const r = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ code, client_id: get("gdrive_client_id"), client_secret: get("gdrive_client_secret"), redirect_uri: st.redirect, grant_type: "authorization_code" }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error_description || j.error || "Google did not accept the connection");
  if (!j.refresh_token) throw new Error("Google did not give long-term access. Press Connect again and tick every box.");
  put("gdrive_refresh_token", j.refresh_token);
  try { const u = await (await fetch(USERINFO, { headers: { Authorization: `Bearer ${j.access_token}` } })).json(); if (u.email) put("gdrive_email", u.email); } catch {}
  del("gdrive_folder_id");
  return { email: get("gdrive_email") };
}
export async function disconnect() {
  const t = get("gdrive_refresh_token");
  if (t && !process.env.GDRIVE_TOKEN_URL) fetch("https://oauth2.googleapis.com/revoke?token=" + encodeURIComponent(t), { method: "POST" }).catch(() => {});
  for (const k of ["gdrive_refresh_token", "gdrive_folder_id", "gdrive_email", "gdrive_status", "gdrive_files_at"]) del(k);
}

// ---- talking to Drive ----
async function accessToken() {
  const rt = get("gdrive_refresh_token");
  if (!rt) throw new Error("Google Drive is not connected");
  const r = await fetch(TOKEN_URL, { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ client_id: get("gdrive_client_id"), client_secret: get("gdrive_client_secret"), refresh_token: rt, grant_type: "refresh_token" }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error(j.error === "invalid_grant" ? "Google Drive access ran out. Press Connect Google Drive again." : (j.error_description || j.error || "Could not sign in to Google Drive"));
  return j.access_token;
}
const api = async (tok, url, opt = {}) => {
  const r = await fetch(url, { ...opt, headers: { Authorization: `Bearer ${tok}`, ...(opt.headers || {}) } });
  if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(j.error?.message || `Google Drive said ${r.status}`); }
  return r;
};
async function folderId(tok) {
  const id = get("gdrive_folder_id");
  if (id) { try { const f = await (await api(tok, `${API}/files/${id}?fields=id,trashed`)).json(); if (!f.trashed) return id; } catch {} }
  const q = encodeURIComponent(`name='${FOLDER_NAME}' and mimeType='application/vnd.google-apps.folder' and trashed=false`);
  const found = (await (await api(tok, `${API}/files?q=${q}&fields=files(id)`)).json()).files?.[0];
  const fid = found?.id || (await (await api(tok, `${API}/files?fields=id`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: FOLDER_NAME, mimeType: "application/vnd.google-apps.folder" }) })).json()).id;
  put("gdrive_folder_id", fid); return fid;
}
async function upload(tok, parent, name, file, mime) {
  const size = fs.statSync(file).size;
  const init = await api(tok, `${UPLOAD}/files?uploadType=resumable&fields=id`, { method: "POST", headers: { "Content-Type": "application/json; charset=UTF-8", "X-Upload-Content-Type": mime, "X-Upload-Content-Length": String(size) }, body: JSON.stringify({ name, parents: [parent] }) });
  const loc = init.headers.get("location");
  if (!loc) throw new Error("Google Drive did not accept the upload");
  const r = await fetch(loc, { method: "PUT", headers: { "Content-Length": String(size), "Content-Type": mime }, body: Readable.toWeb(fs.createReadStream(file)), duplex: "half" });
  if (!r.ok) throw new Error(`Upload failed (${r.status})`);
  return size;
}
async function prune(tok, parent, prefix, keep) { // keep only the newest copies of one kind
  const q = encodeURIComponent(`'${parent}' in parents and trashed=false and name contains '${prefix}'`);
  const files = (await (await api(tok, `${API}/files?q=${q}&orderBy=createdTime desc&pageSize=100&fields=files(id,name)`)).json()).files || [];
  for (const f of files.filter((x) => x.name.startsWith(prefix)).slice(keep)) await api(tok, `${API}/files/${f.id}`, { method: "DELETE" }).catch(() => {});
}
function tarFiles(out) {
  const dirs = ["uploads", "private", "payslips"].filter((d) => fs.existsSync(path.join(dataDir, d)));
  if (!dirs.length) return Promise.resolve(false);
  const ex = includeBig() ? [] : BIG.map((b) => `--exclude=${b}`);
  return new Promise((ok, no) => { const p = spawn("tar", ["-czf", out, "-C", dataDir, ...ex, ...dirs], { stdio: "ignore" }); p.on("error", no); p.on("close", (c) => (c === 0 || c === 1 ? ok(true) : no(new Error("Could not pack the files (tar " + c + ")")))); }); // 1 = a file changed while packing: fine
}

/** Sends today's database copy (and the weekly files copy when due). Never throws: the result is saved as the status. */
export async function backupToDrive(dbFile, { forceFiles = false } = {}) {
  if (!get("gdrive_refresh_token")) return null;
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "gdrive-"));
  try {
    const tok = await accessToken(), parent = await folderId(tok), day = new Date(Date.now() + 19800000).toISOString().slice(0, 10), st = { ok: true, at: new Date().toISOString() };
    const gz = path.join(tmp, `database-${day}.db.gz`);
    await pipeline(fs.createReadStream(dbFile), zlib.createGzip({ level: 6 }), fs.createWriteStream(gz));
    st.dbBytes = await upload(tok, parent, path.basename(gz), gz, "application/gzip");
    await prune(tok, parent, "database-", KEEP_DB);
    const last = Number(get("gdrive_files_at_ms") || 0);
    if (forceFiles || Date.now() - last > 7 * 86400e3 - 3600e3) { // the uploaded files are sent about once a week
      const tgz = path.join(tmp, `files-${day}.tar.gz`);
      if (await tarFiles(tgz)) { st.filesBytes = await upload(tok, parent, path.basename(tgz), tgz, "application/gzip"); await prune(tok, parent, "files-", KEEP_FILES); }
      put("gdrive_files_at_ms", String(Date.now())); put("gdrive_files_at", st.at);
    }
    put("gdrive_status", JSON.stringify(st)); return st;
  } catch (e) {
    const st = { ok: false, at: new Date().toISOString(), error: e.message };
    put("gdrive_status", JSON.stringify(st)); return st;
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}
