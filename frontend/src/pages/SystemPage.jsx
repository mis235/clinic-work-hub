import { useEffect, useState } from "react";
import { navItemsFor } from "../navItems.js";
import { api } from "../api.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";

function ConnectCard({ status, onChanged }) {
  const [wa, setWa] = useState(""), [ai, setAi] = useState(""), [msg, setMsg] = useState(null);
  const run = async (fn, okText, clear) => { try { await fn(); setMsg({ ok: true, t: okText }); clear(""); onChanged(); } catch (e) { setMsg({ ok: false, t: e.message }); } };
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><div><span className="name">Connect WhatsApp and AI</span><span className="dept">Paste once. It stays saved on this server.</span></div></div>
      <div className="form-grid">
        <div><label className="field-label">WhatsApp: TeleCRM link {status?.whatsappConfigured ? "(connected)" : "(not connected)"}</label>
          <input className="field" value={wa} onChange={(e) => setWa(e.target.value)} placeholder="https://… (the TeleCRM webhook link)" />
          <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} disabled={!wa.trim()} onClick={() => run(() => api.setWhatsappLink(wa.trim()), "WhatsApp connected.", setWa)}>Save WhatsApp link</button></div>
        <div><label className="field-label">AI key {status?.aiConfigured ? "(connected)" : "(not connected)"}</label>
          <input className="field" type="password" value={ai} onChange={(e) => setAi(e.target.value)} placeholder="sk-ant-…" />
          <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} disabled={!ai.trim()} onClick={() => run(() => api.saveAiKey(ai.trim()), "AI connected.", setAi)}>Save AI key</button></div>
      </div>
      {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
    </div>
  );
}

function PasswordCard() {
  const [cur, setCur] = useState(""), [pw, setPw] = useState(""), [again, setAgain] = useState(""), [msg, setMsg] = useState(null);
  async function save() {
    if (pw !== again) return setMsg({ ok: false, t: "The two new passwords do not match." });
    try { await api.changeMyPassword(cur, pw); setMsg({ ok: true, t: "Password changed. Use it the next time you sign in." }); setCur(""); setPw(""); setAgain(""); } catch (e) { setMsg({ ok: false, t: e.message }); }
  }
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><div><span className="name">Change my password</span></div></div>
      <div className="form-grid">
        <div><label className="field-label">Current Password</label><input className="field" type="password" value={cur} onChange={(e) => setCur(e.target.value)} autoComplete="current-password" /></div>
        <div><label className="field-label">New password (8+ characters)</label><input className="field" type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" /></div>
        <div><label className="field-label">New Password Again</label><input className="field" type="password" value={again} onChange={(e) => setAgain(e.target.value)} autoComplete="new-password" /></div>
      </div>
      {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
      <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={!cur || !pw} onClick={save}>Save password</button>
    </div>
  );
}

function EmailCard({ onChanged }) {
  const [cur, setCur] = useState(null);
  const [user, setUser] = useState(""); const [pass, setPass] = useState(""); const [to, setTo] = useState(""); const [cc, setCc] = useState("");
  const [msg, setMsg] = useState(null); const [busy, setBusy] = useState(false);
  const load = () => api.emailSettings().then((r) => { setCur(r); setUser(r.user || ""); setCc(r.cc || ""); }).catch(() => {});
  useEffect(() => { load(); }, []);
  async function save() {
    setBusy(true); setMsg(null);
    try { await api.saveEmailSettings({ user, pass, cc }); setPass(""); setMsg({ ok: true, t: "Saved." }); load(); onChanged?.(); } catch (e) { setMsg({ ok: false, t: e.message }); }
    setBusy(false);
  }
  async function test() {
    setBusy(true); setMsg(null);
    try { const r = await api.testEmail(to || user); setMsg({ ok: true, t: `Test email sent to ${r.to}. Check that inbox (and Spam).` }); } catch (e) { setMsg({ ok: false, t: e.message }); }
    setBusy(false);
  }
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><div><span className="name">Email settings</span></div>
        <span className={`badge ${cur?.configured ? "done" : "overdue"}`}>{cur?.configured ? "Set up" : "Not set up"}</span></div>
      <div className="form-grid">
        <div><label className="field-label">Gmail Address</label><input className="field" value={user} onChange={(e) => setUser(e.target.value)} placeholder="cos@drnishitaranka.com" /></div>
        <div><label className="field-label">App password {cur?.hasPassword && "(saved — leave empty to keep)"}</label><input className="field" type="password" value={pass} onChange={(e) => setPass(e.target.value)} placeholder="16 letters" autoComplete="new-password" /></div>
        <div><label className="field-label">Copy payslips to (CC) — separate with commas; clear it and Save to copy no one</label><input className="field" value={cc} onChange={(e) => setCc(e.target.value)} placeholder="Empty = no one is copied" /></div>
        <div><label className="field-label">Send the test to (optional)</label><input className="field" value={to} onChange={(e) => setTo(e.target.value)} placeholder="your own email" /></div>
      </div>
      {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button className="btn btn-primary btn-sm" disabled={busy || !user} onClick={save}>Save</button>
        <button className="btn btn-outline btn-sm" disabled={busy || !cur?.configured} onClick={test}>Send test email</button>
      </div>
    </div>
  );
}

const mb = (b) => (b == null ? "—" : b > 1073741824 ? `${(b / 1073741824).toFixed(1)} GB` : b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);

function DriveBackupCard({ onChanged }) {
  const [d, setD] = useState(null); const [id, setId] = useState(""); const [secret, setSecret] = useState(""); const [time, setTime] = useState("18:30"); const [big, setBig] = useState(false);
  const [msg, setMsg] = useState(() => { const m = sessionStorage.getItem("driveMsg"); sessionStorage.removeItem("driveMsg"); return m ? { ok: m === "connected", t: m === "connected" ? "Google Drive is connected." : m } : null; });
  const [busy, setBusy] = useState("");
  const load = () => api.driveInfo().then((r) => { setD(r); setId(r.clientId || ""); setTime(r.time || "18:30"); setBig(!!r.includeBig); }).catch(() => {});
  useEffect(() => { load(); }, []);
  const run = async (key, fn, ok) => { setBusy(key); setMsg(null); try { const r = await fn(); setMsg({ ok: true, t: typeof ok === "function" ? ok(r) : ok }); load(); onChanged?.(); } catch (e) { setMsg({ ok: false, t: e.message }); } setBusy(""); };
  if (!d) return null;
  const st = d.status, redirect = `${window.location.origin}/api/admin/drive/callback`, mbs = (n) => `${(n / 1048576).toFixed(1)} MB`;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><div><span className="name">Google Drive backup</span></div>
        <span className={`badge ${d.connected ? (st && !st.ok ? "overdue" : "done") : "overdue"}`}>{d.connected ? (st && !st.ok ? "Problem" : "On") : "Not connected"}</span></div>
      {!d.connected && <>
        <label className="field-label">Client ID</label>
        <input className="field" value={id} onChange={(e) => setId(e.target.value)} placeholder="1234-abc.apps.googleusercontent.com" />
        <label className="field-label" style={{ marginTop: 10 }}>Client secret</label>
        <input className="field" type="password" value={secret} onChange={(e) => setSecret(e.target.value)} placeholder={d.hasKeys ? "Saved. Type to replace" : "GOCSPX-…"} />
        <label className="field-label" style={{ marginTop: 10 }}>Redirect address to add in Google</label>
        <div style={{ display: "flex", gap: 8 }}><input className="field" readOnly value={redirect} onFocus={(e) => e.target.select()} /><button className="btn btn-outline btn-sm" onClick={() => { navigator.clipboard?.writeText(redirect); setMsg({ ok: true, t: "Copied." }); }}>Copy</button></div>
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button className="btn btn-outline btn-sm" disabled={busy || !id || (!secret && !d.hasKeys)} onClick={() => run("keys", () => secret ? api.saveDriveKeys(id, secret) : Promise.resolve(), "Saved.")}>Save</button>
          <button className="btn btn-primary btn-sm" disabled={busy || !d.hasKeys} onClick={async () => { setBusy("go"); try { const r = await api.driveConnect(window.location.origin); window.location.href = r.url; } catch (e) { setMsg({ ok: false, t: e.message }); setBusy(""); } }}>{busy === "go" ? "Opening Google…" : "Connect Google Drive"}</button>
        </div>
      </>}
      {d.connected && <>
        <div className="kv"><span className="k">Connected account</span><span className="v">{d.email || "Google account"}</span></div>
        {d.folderUrl && <div className="kv"><span className="k">Drive folder</span><span className="v"><a href={d.folderUrl} target="_blank" rel="noreferrer">Open Clinic Work Hub Backups</a></span></div>}
        <div className="kv"><span className="k">Last backup</span><span className="v">{st ? (st.ok ? `${new Date(st.at).toLocaleString("en-IN")} · database ${mbs(st.dbBytes || 0)}${st.filesBytes ? ` · files ${mbs(st.filesBytes)}` : ""}` : <span style={{ color: "var(--red)" }}>{new Date(st.at).toLocaleString("en-IN")} · {st.error}</span>) : "Not yet"}</span></div>
        {d.filesAt && <div className="kv"><span className="k">Files last sent</span><span className="v">{new Date(d.filesAt).toLocaleString("en-IN")}</span></div>}
        <label className="field-label" style={{ marginTop: 10 }}>Back up every day at (office time)</label>
        <input className="field" type="time" style={{ maxWidth: 160 }} value={time} onChange={(e) => setTime(e.target.value)} />
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, fontSize: 13 }}><input type="checkbox" checked={big} onChange={(e) => setBig(e.target.checked)} />Include training videos and face attendance photos</label>
        <div style={{ display: "flex", gap: 8, marginTop: 12, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" disabled={!!busy} onClick={() => run("now", async () => { await api.saveDriveSettings(time, big); return api.driveBackupNow(); }, (r) => (r.ok ? "Backup sent to Google Drive." : r.status?.error || "The backup did not finish."))}>{busy === "now" ? "Backing up…" : "Back up now"}</button>
          <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => run("files", () => api.driveSendFiles(), (r) => (r.ok ? "Files sent to Google Drive." : r.status?.error || "The files did not send."))}>{busy === "files" ? "Sending files…" : "Send files now"}</button>
          <button className="btn btn-outline btn-sm" disabled={!!busy} onClick={() => run("save", () => api.saveDriveSettings(time, big), "Saved.")}>Save settings</button>
          <button className="btn btn-ghost btn-sm" disabled={!!busy} onClick={() => { if (window.confirm("Stop sending backups to Google Drive? Copies already in Drive stay there.")) run("off", () => api.driveDisconnect(), "Disconnected."); }}>Disconnect</button>
        </div>
      </>}
      {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
    </div>
  );
}

function StorageCard() {
  const [s, setS] = useState(null); const [msg, setMsg] = useState("");
  const load = () => api.storage().then(setS).catch(() => {});
  useEffect(() => { load(); }, []);
  async function clean() { try { const r = await api.cleanSnapshots(90); setMsg(`Removed ${r.removed} old In Time photo${r.removed === 1 ? "" : "s"} (${mb(r.bytes)}).`); load(); } catch (e) { setMsg(e.message); } }
  if (!s) return null;
  const used = s.parts.reduce((t, p) => t + p.bytes, 0);
  const lowDisk = s.free != null && s.free < 5 * 1073741824;
  return (
    <div className="card" style={{ marginTop: 16 }}>
      <div className="card-head"><div><span className="name">Storage</span><span className="dept">What the app is using on this computer</span></div><span className="badge done">{mb(used)}</span></div>
      {s.parts.map((p) => <div className="kv" key={p.name}><span className="k">{p.name}</span><span className="v">{mb(p.bytes)}</span></div>)}
      {s.free != null && <div className="kv"><span className="k">Free space left on the disk</span><span className="v"><span className={`badge ${lowDisk ? "overdue" : "done"}`}>{mb(s.free)}</span></span></div>}
      {lowDisk && <div className="login-error" style={{ marginTop: 10 }}>The disk is nearly full. Free some space or move to the cloud server.</div>}
      {msg && <div className="note" style={{ marginTop: 10 }}>{msg}</div>}
      <button className="btn btn-outline btn-sm" style={{ marginTop: 12 }} onClick={clean}>Delete face attendance photos older than 90 days</button>
    </div>
  );
}

function ImportCard({ onDone }) {
  const [file, setFile] = useState(null);
  const [result, setResult] = useState(null);
  const [mapping, setMapping] = useState({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  async function run(dryRun) {
    setBusy(true); setErr("");
    try {
      const fd = new FormData();
      fd.append("file", file); fd.append("dryRun", String(dryRun)); fd.append("mapping", JSON.stringify(mapping));
      const r = await api.importChecklistHistory(fd);
      setResult(r); if (!dryRun) onDone?.();
    } catch (e) { setErr(e.message); }
    setBusy(false);
  }
  return (
    <div className="card">
      <div className="card-head"><div><span className="name">Import checklist history</span></div></div>
      
      <input className="field" type="file" accept=".csv,text/csv" onChange={(e) => { setFile(e.target.files[0] || null); setResult(null); setMapping({}); }} />
      {err && <div className="login-error" style={{ marginTop: 10 }}>{err}</div>}
      {result && (
        <div className="note" style={{ marginTop: 12 }}>
          {result.dryRun ? "Preview: " : "Done: "}<strong>{result.imported}</strong> checklist{result.imported === 1 ? "" : "s"} {result.dryRun ? "will be imported" : "imported"}
          {result.alreadyInApp ? `, ${result.alreadyInApp} already in the app` : ""} (from {result.rowsInFile} rows, {result.uniqueEntries} unique person-days).
          {result.unmatched.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <strong>Names that don’t match a staff member</strong> — pick who they are, or skip:
              {result.unmatched.map((u) => (
                <div key={u.name} style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 6 }}>
                  <span style={{ minWidth: 150 }}>{u.name} ({u.count})</span>
                  <select className="field" style={{ maxWidth: 220 }} value={mapping[u.name] || ""} onChange={(e) => setMapping((m) => ({ ...m, [u.name]: e.target.value }))}>
                    <option value="">Leave out</option><option value="skip">Skip</option>
                    {result.staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                  </select>
                </div>))}
            </div>)}
        </div>)}
      <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
        <button className="btn btn-outline btn-sm" disabled={!file || busy} onClick={() => run(true)}>{busy ? "Working…" : "Preview"}</button>
        <button className="btn btn-primary btn-sm" disabled={!file || busy || !result || result.dryRun === false} onClick={() => run(false)}>Import now</button>
      </div>
    </div>
  );
}

const fmt = (iso) => (iso ? new Date(iso.includes("T") ? iso : iso.replace(" ", "T") + "Z").toLocaleString() : "—");
const size = (b) => (b > 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`);

export default function SystemPage({ user, onLogout, onBack }) {
  const [status, setStatus] = useState(null);
  const [audit, setAudit] = useState([]);
  const [backups, setBackups] = useState([]);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState("");
  const [mobileOpen, setMobileOpen] = useState(false);

  const load = () => {
    api.getSystemStatus().then(setStatus).catch((e) => setMsg(e.message));
    api.getAuditLog(100).then(setAudit).catch(() => {});
    api.getBackups().then(setBackups).catch(() => {});
  };
  useEffect(load, []);

  async function backupNow() {
    setBusy(true); setMsg("");
    try { await api.createBackup(); setMsg("Backup created."); load(); } catch (e) { setMsg(e.message); }
    setBusy(false);
  }

  const Row = ({ label, ok, note }) => (
    <div className="kv"><span className="k">{label}</span>
      <span className="v"><span className={`badge ${ok ? "done" : "in_progress"}`}>{ok ? "On" : "Not set up"}</span>{note && <span className="meta" style={{ marginLeft: 8 }}>{note}</span>}</span></div>
  );

  return (
    <div className="app-shell">
      <Sidebar items={navItemsFor(user)} active="System" onSelect={(i) => i !== "System" && onBack(i)}
        who={`${user.name} · Admin`} onLogout={onLogout} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <main className="main">
        <MobileTopBar title="System" onOpenMenu={() => setMobileOpen(true)} />
        <div className="page-head">
          <div className="eyebrow">Administration</div>
          <h1>System &amp; Activity</h1>
        </div>
        {msg && <div className="note">{msg}</div>}

        {status && (
          <div className="kpi-grid">
            <div className="kpi"><div className="value">{status.users}</div><div className="label">Staff accounts</div></div>
            <div className="kpi"><div className="value">{status.tasks}</div><div className="label">Tasks recorded</div></div>
            <div className="kpi"><div className="value">{status.shiftSubmissions}</div><div className="label">Shift checklists</div></div>
            <div className="kpi"><div className="value">{Math.floor(status.uptimeSec / 3600)}h</div><div className="label">Running since restart</div></div>
          </div>
        )}

        <div className="grid-2">
          <div className="card">
            <div className="card-head"><div className="name">Connected services</div></div>
            {status && <>
              <Row label="Permanent storage (data survives restarts)" ok={status.persistentDisk} note={status.persistentDisk ? "" : "Data will be lost on redeploy — add the disk"} />
              <Row label="WhatsApp messages" ok={status.whatsappConfigured} />
              <Row label="Email (payslips, digest)" ok={status.emailConfigured} />
              <Row label="AI features" ok={status.aiConfigured} />
            </>}
          </div>
          <div className="card">
            <div className="card-head">
              <div className="name">Backups</div>
              <button className="btn btn-primary btn-sm" disabled={busy} onClick={backupNow}>{busy ? "Working…" : "Back up now"}</button>
            </div>
            {backups.length === 0 && <div className="empty">No backups yet.</div>}
            {backups.slice(0, 6).map((b) => (
              <div className="kv" key={b.name}><span className="k">{fmt(b.at)}</span><span className="v">{size(b.bytes)}</span></div>
            ))}
          </div>
        </div>

        <PasswordCard />
        <DriveBackupCard onChanged={load} />
        <StorageCard />
        <EmailCard onChanged={load} />
        <ConnectCard status={status} onChanged={load} />
        <ImportCard onDone={load} />

        <div className="section-head"><h2>Activity Log</h2><span className="sub">Latest 100 actions</span></div>
        <div className="card" style={{ overflowX: "auto" }}>
          <table style={{ width: "100%", fontSize: 13, borderCollapse: "collapse" }}>
            <thead><tr style={{ textAlign: "left", color: "var(--text-muted, #64748b)" }}><th style={{ padding: "6px 8px" }}>When</th><th>Who</th><th>What</th><th>Result</th></tr></thead>
            <tbody>
              {audit.map((a) => (
                <tr key={a.id} style={{ borderTop: "1px solid var(--border, #e2e8f0)" }}>
                  <td style={{ padding: "7px 8px", whiteSpace: "nowrap" }}>{fmt(a.at)}</td>
                  <td>{a.user_name || a.user_id || "—"}</td>
                  <td>{a.action}</td>
                  <td>{a.status || ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {audit.length === 0 && <div className="empty">Nothing recorded yet.</div>}
        </div>
      </main>
    </div>
  );
}
