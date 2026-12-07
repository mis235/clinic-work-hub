import Icon from "../components/Icon.jsx";
import DateInput from "../components/DateInput.jsx";
import { useEffect, useState } from "react";
import { api } from "../api.js";
import PageShell from "../components/PageShell.jsx";
import SignaturePad from "../components/SignaturePad.jsx";

const todayIST = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const dmy = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
function Chain({ r }) {
  const steps = [{ label: "HR", state: r.status === "pending" ? "wait" : "ok" }, ...(r.chain || []).map((c) => ({ label: `${c.label === "Owner" ? "Dr. Nishita" : c.label}${c.name ? " · " + c.name.split(" ")[0] : ""}`, state: c.status === "approved" ? "ok" : c.status === "rejected" ? "no" : "wait" }))];
  if (r.status === "cancelled") return null;
  const cur = steps.findIndex((x) => x.state === "wait");
  return (
    <div className="leave-chain">
      {steps.map((x, i) => <span key={i} className={`leave-step ${x.state} ${i === cur && r.status !== "rejected" ? "now" : ""}`}>{x.state === "ok" ? "✓ " : x.state === "no" ? "✗ " : ""}{x.label}</span>)}
    </div>
  );
}
const range = (r) => (r.from_date === r.to_date ? dmy(r.from_date) : `${dmy(r.from_date)} – ${dmy(r.to_date)}`);
const STATUS = { pending: ["Waiting for HR", "in_progress"], with_management: ["Waiting for signatures", "accepted"], approved: ["Approved", "done"], rejected: ["Not approved", "overdue"], cancelled: ["Cancelled", ""] };

export default function LeavePage({ user, onLogout, onBack, isStaffLayout }) {
  const [cfg, setCfg] = useState(null);
  const [tab, setTab] = useState("mine");
  useEffect(() => { api.leaveConfig().then(setCfg).catch(() => setCfg({ isHr: false, reasons: [], settings: {} })); }, []);
  if (!cfg) return <PageShell user={user} active="Leave" title="Leave & HR" isStaffLayout={isStaffLayout} onLogout={onLogout} onBack={onBack}><div className="empty">Loading…</div></PageShell>;
  const tabs = [["mine", "My leave"], ["sign", "To sign"], ["cover", "Covering for others"], ["sig", "My signature"], ...(cfg.isHr ? [["approve", "Approvals"], ["all", "All requests"], ["late", "Late & fines"], ["bday", "Birthdays"], ["rules", "HR rules"]] : [])];
  return (
    <PageShell user={user} active="Leave" title="Leave & HR" isStaffLayout={isStaffLayout} onLogout={onLogout} onBack={onBack}>
      {tabs.length > 1 && <div className="pills leave-tabs" style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 16 }}>{tabs.map(([k, l]) => <button key={k} className={`pill ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{l}</button>)}</div>}
      {tab === "mine" && <Mine cfg={cfg} />}
      {tab === "sign" && <ToSign />}
      {tab === "cover" && <Covering />}
      {tab === "sig" && <MySignature />}
      {tab === "approve" && <Requests cfg={cfg} status="open" />}
      {tab === "all" && <Requests cfg={cfg} />}
      {tab === "late" && <Late />}
      {tab === "bday" && <Birthdays />}
      {tab === "rules" && <Rules cfg={cfg} onSaved={(s) => setCfg({ ...cfg, settings: s })} />}
    </PageShell>
  );
}

function Handover({ r }) {
  if (!r.handover?.length) return null;
  return <div className="meta" style={{ marginTop: 4 }}>Handover: {r.handover.map((h) => `${h.title} → ${h.cover_name}`).join(" · ")}</div>;
}
function HoSelect({ covers, value, onChange, noSkip }) {
  return <select className="field ho-sel" value={value} onChange={(e) => onChange(e.target.value)}>{covers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}{!noSkip && <option value="none">Not needed</option>}</select>;
}

function Mine({ cfg }) {
  const [d, setD] = useState(null);
  const [mates, setMates] = useState([]);
  useEffect(() => { api.leaveColleagues().then(setMates).catch(() => {}); }, []);
  const [f, setF] = useState({ fromDate: todayIST(), toDate: todayIST(), halfDay: false, reasonType: "sick", reason: "", coverUserIds: [], coverNote: "" });
  const [work, setWork] = useState(null), [asg, setAsg] = useState({}), [extra, setExtra] = useState([]), [ex, setEx] = useState({ title: "", coverUserId: "" });
  useEffect(() => { api.leaveMyWork().then(setWork).catch(() => setWork({ sections: [], tasks: [] })); }, []);
  const covers = mates.filter((m) => f.coverUserIds.includes(m.id));
  const who = (key) => (covers.some((c) => c.id === asg[key]) ? asg[key] : covers[0]?.id || "");
  const handover = !covers.length ? [] : [
    ...(work?.sections || []).filter((x) => asg["s:" + x.section] !== "none").map((x) => ({ kind: "checklist", title: `${x.section} checklist`, detail: x.items.join("; "), coverUserId: who("s:" + x.section) })),
    ...(work?.tasks || []).filter((x) => asg["t:" + x.id] !== "none").map((x) => ({ kind: "task", title: x.title, ref: x.id, coverUserId: who("t:" + x.id) })),
    ...extra.map((x) => ({ kind: "custom", title: x.title, coverUserId: covers.some((c) => c.id === x.coverUserId) ? x.coverUserId : covers[0].id })),
  ];
  const [msg, setMsg] = useState(null); const [busy, setBusy] = useState(false);
  const load = () => api.myLeave().then(setD).catch((e) => setMsg({ ok: false, t: e.message }));
  useEffect(() => { load(); }, []);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === "checkbox" ? e.target.checked : e.target.value });
  const days = f.halfDay ? 0.5 : Math.max(1, Math.round((new Date(f.toDate) - new Date(f.fromDate)) / 86400000) + 1);
  async function apply() {
    setBusy(true); setMsg(null);
    try { const r = await api.applyLeave({ ...f, handover }); setMsg({ ok: true, t: r.warning || "Sent." }); setF({ ...f, reason: "", coverNote: "" }); load(); }
    catch (e) { setMsg({ ok: false, t: e.message }); }
    setBusy(false);
  }
  async function cancel(id) { try { await api.cancelLeave(id); load(); } catch (e) { setMsg({ ok: false, t: e.message }); } }
  const s = d?.summary;
  return (
    <>
      {s && (
        <div className="dept-grid tile-grid">
          <div className="dept-card"><div className="meta">Free leave this month</div><div className="title" style={{ fontSize: 26 }}>{s.freeLeft} <span className="meta">of {s.allowed}</span></div></div>
          <div className="dept-card"><div className="meta">Taken (approved)</div><div className="title" style={{ fontSize: 26 }}>{s.taken}</div></div>
          <div className="dept-card"><div className="meta">Waiting for approval</div><div className="title" style={{ fontSize: 26 }}>{s.pending}</div></div>
          <div className="dept-card"><div className="meta">Unpaid days (salary cut)</div><div className="title" style={{ fontSize: 26, color: s.lopDays ? "var(--red)" : undefined }}>{s.lopDays}</div></div>
        </div>
      )}
      <div className="card">
        <div className="title" style={{ marginBottom: 4 }}>Apply for Leave</div>
        <div className="form-grid">
          <div><label className="field-label">From</label><DateInput className="field"  value={f.fromDate} onChange={(e) => setF({ ...f, fromDate: e.target.value, toDate: e.target.value > f.toDate ? e.target.value : f.toDate })} /></div>
          <div><label className="field-label">To</label><DateInput className="field"  min={f.fromDate} value={f.toDate} onChange={set("toDate")} disabled={f.halfDay} /></div>
          <div><label className="field-label">Reason</label>
            <select className="field" value={f.reasonType} onChange={set("reasonType")}>{cfg.reasons.map((r) => <option key={r.key} value={r.key}>{r.label}</option>)}</select></div>
        </div>
        <label className="field-label" style={{ marginTop: 10 }}>Details {f.reasonType === "other" ? "(required)" : "(optional)"}</label>
        <input className="field" value={f.reason} onChange={set("reason")} placeholder="Details" />
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 10, fontSize: 13 }}><input type="checkbox" checked={f.halfDay} onChange={(e) => setF({ ...f, halfDay: e.target.checked, toDate: f.fromDate })} /> Half day only</label>
        <div className="form-grid" style={{ marginTop: 10 }}>
          <div><label className="field-label">Cover person(s)</label>
            <div className="cover-pick">{mates.map((m) => (
              <label key={m.id} className="ms-row"><input type="checkbox" checked={f.coverUserIds.includes(m.id)} onChange={() => setF({ ...f, coverUserIds: f.coverUserIds.includes(m.id) ? f.coverUserIds.filter((x) => x !== m.id) : [...f.coverUserIds, m.id] })} /> {m.name}{m.designation ? <span className="meta"> ({m.designation})</span> : null}</label>))}</div></div>
          <div><label className="field-label">Handover note (optional)</label><input className="field" value={f.coverNote} onChange={set("coverNote")} placeholder="Note for your cover" /></div>
        </div>
        {covers.length > 0 && (
          <div className="handover">
            <div className="title" style={{ marginBottom: 6 }}>Work for your cover</div>
            {(work?.sections || []).map((x) => (
              <div key={x.section} className="ho-row"><div><b>{x.section} checklist</b><div className="meta">{x.items.length} items</div></div>
                <HoSelect covers={covers} value={asg["s:" + x.section] === "none" ? "none" : who("s:" + x.section)} onChange={(v) => setAsg({ ...asg, ["s:" + x.section]: v })} /></div>))}
            {(work?.tasks || []).map((x) => (
              <div key={x.id} className="ho-row"><div><b>{x.title}</b>{x.due_date && <div className="meta">Due {dmy(x.due_date)}</div>}</div>
                <HoSelect covers={covers} value={asg["t:" + x.id] === "none" ? "none" : who("t:" + x.id)} onChange={(v) => setAsg({ ...asg, ["t:" + x.id]: v })} /></div>))}
            {extra.map((x, i) => (
              <div key={i} className="ho-row"><div><b>{x.title}</b></div>
                <div style={{ display: "flex", gap: 6 }}><HoSelect covers={covers} value={covers.some((c) => c.id === x.coverUserId) ? x.coverUserId : covers[0].id} onChange={(v) => setExtra(extra.map((y, j) => (j === i ? { ...y, coverUserId: v } : y)))} noSkip /><button type="button" className="btn btn-ghost btn-sm" onClick={() => setExtra(extra.filter((_, j) => j !== i))}>✕</button></div></div>))}
            <div className="ho-add">
              <input className="field" placeholder="Add other work" value={ex.title} onChange={(e) => setEx({ ...ex, title: e.target.value })} />
              <button type="button" className="btn btn-outline btn-sm" disabled={!ex.title.trim()} onClick={() => { setExtra([...extra, { title: ex.title.trim(), coverUserId: covers[0].id }]); setEx({ title: "", coverUserId: "" }); }}>Add</button>
            </div>
          </div>)}
        {s && s.taken + s.pending + days > s.allowed && <div className="note" style={{ marginTop: 10 }}>⚠ This will use more than your {s.allowed} free day{s.allowed === 1 ? "" : "s"}. Extra days are unpaid.</div>}
        {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
        <button className="btn btn-primary" style={{ marginTop: 12 }} disabled={busy} onClick={apply}>{busy ? "Sending…" : `Send to HR (${days} day${days === 1 ? "" : "s"})`}</button>
      </div>
      <div className="card">
        <div className="title" style={{ marginBottom: 6 }}>My Requests</div>
        {d && d.requests.length === 0 && <div className="empty">No requests yet.</div>}
        {d?.requests.map((r) => (
          <div key={r.id} className="task-row">
            <div><div className="title">{range(r)} · {r.days} day{r.days === 1 ? "" : "s"}</div>
              <div className="meta">{cfg.reasons.find((x) => x.key === r.reason_type)?.label}{r.reason ? ` — ${r.reason}` : ""}{r.hr_note ? ` · HR: ${r.hr_note}` : ""}{r.mgmt_ok ? ` · approved by ${r.mgmt_ok}` : ""}{(r.cover_names || r.cover_name) ? ` · work covered by ${r.covers?.length ? r.covers.map((c) => c.name + (c.signed ? " ✓" : " (waiting to sign)")).join(", ") : (r.cover_names || r.cover_name)}` : ""}</div>
              <Chain r={r} /><Handover r={r} /></div>
            <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
              <span className={`badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => api.openLeaveLetter(r.id)}>Open letter (PDF)</button>
              {r.status === "pending" && <button className="btn btn-ghost btn-sm" onClick={() => cancel(r.id)}>Cancel</button>}
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function Requests({ cfg, status }) {
  const [rows, setRows] = useState(null); const [msg, setMsg] = useState(null);
  const [ask, setAsk] = useState(null); // { id, decision }
  const [ok, setOk] = useState("Sir & Mam"); const [note, setNote] = useState("");
  const load = () => api.leaveRequests(status).then(setRows).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, [status]);
  async function confirm(id) { try { await api.confirmLeave(id, {}); load(); } catch (e) { setMsg(e.message); } }
  async function decide() {
    try { await api.decideLeave(ask.id, { decision: ask.decision, mgmtOk: ok, note }); setAsk(null); setNote(""); load(); } catch (e) { setMsg(e.message); }
  }
  return (
    <>
      {msg && <div className="login-error">{msg}</div>}
      {rows?.length === 0 && <div className="empty">{status === "open" ? "No requests are waiting." : "No requests."}</div>}
      {rows?.map((r) => (
        <div key={r.id} className="card">
          <div className="card-head"><div><span className="name">{r.staff_name}</span><span className="dept">{r.department || r.designation}{r.hr_confirmed_at ? " · HR received the letter" : ""}</span></div><span className={`badge ${STATUS[r.status][1]}`}>{STATUS[r.status][0]}</span></div>
          <div className="title">{range(r)} · {r.days} day{r.days === 1 ? "" : "s"}</div>
          <div className="meta">{cfg.reasons.find((x) => x.key === r.reason_type)?.label}{r.reason ? ` — ${r.reason}` : ""}{(r.cover_names || r.cover_name) ? ` · work covered by ${r.covers?.length ? r.covers.map((c) => c.name + (c.signed ? " ✓" : " (waiting to sign)")).join(", ") : (r.cover_names || r.cover_name)}` : ""}</div>
          <Chain r={r} /><Handover r={r} />
          <div className="meta" style={{ marginTop: 4 }}>This month: {r.summary.taken} taken, {r.summary.pending} waiting, {r.summary.freeLeft} free left{r.summary.lopDays ? ` · ${r.summary.lopDays} unpaid` : ""}{["pending", "with_management"].includes(r.status) && r.summary.taken + r.days > r.summary.allowed ? " · ⚠ approving this cuts salary for the extra day(s)" : ""}</div>
          {!["pending", "with_management"].includes(r.status) && <div className="meta">{r.status === "approved" ? `Approved by ${r.mgmt_ok} (recorded by ${r.decided_by_name})` : `Not approved (${r.decided_by_name})`}{r.hr_note ? ` · ${r.hr_note}` : ""}</div>}
          {(r.status === "pending" || r.status === "with_management") && <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            {r.status === "pending" && <button className="btn btn-outline btn-sm" onClick={() => confirm(r.id)}>Letter received → send to COS, Director &amp; Dr. Nishita</button>}
            <button className="btn btn-ghost btn-sm" onClick={() => setAsk({ id: r.id, decision: "approved", name: r.staff_name })}>Paper-signed: approve</button>
            <button className="btn btn-ghost btn-sm" onClick={() => setAsk({ id: r.id, decision: "rejected", name: r.staff_name })}>Reject</button>
            <button className="btn btn-ghost btn-sm" onClick={() => api.openLeaveLetter(r.id)}>Open letter (PDF)</button>
          </div>}
          {(r.status === "approved" || r.status === "rejected") && <div style={{ marginTop: 8 }}><button className="btn btn-ghost btn-sm" onClick={() => api.openLeaveLetter(r.id)}>Open letter (PDF)</button></div>}
        </div>
      ))}
      {ask && (
        <div className="modal-backdrop" onClick={() => setAsk(null)}><div className="modal" onClick={(e) => e.stopPropagation()}>
          <h3>{ask.decision === "approved" ? "Approve" : "Reject"} leave — {ask.name}</h3>
          {ask.decision === "approved" && <><p className="lead">Who gave the OK?</p>
            {["Sir", "Mam", "Sir & Mam"].map((o) => <label key={o} style={{ display: "flex", gap: 8, padding: "6px 0" }}><input type="radio" checked={ok === o} onChange={() => setOk(o)} /> {o}</label>)}</>}
          <label className="field-label">Note to the staff member (optional)</label>
          <input className="field" value={note} onChange={(e) => setNote(e.target.value)} />
          <div className="actions"><button className="btn btn-outline" onClick={() => setAsk(null)}>Back</button><button className={`btn ${ask.decision === "approved" ? "btn-primary" : "btn-danger"}`} onClick={decide}>{ask.decision === "approved" ? "Approve" : "Reject"}</button></div>
        </div></div>
      )}
    </>
  );
}

const MONTH_NAMES = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
function Late() {
  const [month, setMonth] = useState(todayIST().slice(0, 7));
  const [d, setD] = useState(null), [open, setOpen] = useState(null);
  useEffect(() => { setD(null); api.lateReport(month).then(setD).catch(() => setD({ rows: [] })); }, [month]);
  const step = (n) => { const x = new Date(month + "-01T00:00:00Z"); x.setUTCMonth(x.getUTCMonth() + n); const m = x.toISOString().slice(0, 7); if (m <= todayIST().slice(0, 7)) setMonth(m); };
  const rows = d?.rows || [];
  const totalLate = rows.reduce((a, r) => a + r.count, 0), totalFine = rows.reduce((a, r) => a + (r.fine || 0), 0);
  const day = (x) => dmy(x.date).slice(0, 5);
  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", flexWrap: "wrap", gap: 8, marginBottom: 12 }}>
        <div className="row" style={{ gap: 8 }}>
          <button className="btn btn-outline btn-sm" onClick={() => step(-1)}>‹</button>
          <div className="title" style={{ minWidth: 150, textAlign: "center" }}>{MONTH_NAMES[Number(month.slice(5, 7)) - 1]} {month.slice(0, 4)}</div>
          <button className="btn btn-outline btn-sm" disabled={month >= todayIST().slice(0, 7)} onClick={() => step(1)}>›</button>
        </div>
        <div className="meta">Late fines are added to each person's payslip of this month. Other fines: Attendance → Fines.</div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 12 }}>
        {[["People late", rows.length], ["Late arrivals", totalLate], ["Late fines", "₹" + totalFine.toLocaleString("en-IN")]].map(([l, v]) => <div key={l} className="card" style={{ margin: 0 }}><div className="meta">{l}</div><div className="title" style={{ fontSize: 22 }}>{v}</div></div>)}
      </div>
      {!d && <div className="empty">Loading…</div>}
      {d && rows.length === 0 && <div className="empty">No late arrivals in this month.</div>}
      {rows.length > 0 && (
        <div className="card" style={{ padding: 0, overflowX: "auto" }}>
          <table className="reg-table" style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
            <thead><tr><th style={{ padding: "10px 12px" }}>Staff</th><th>Late</th><th>Fine</th><th>Next fine</th><th></th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <>
                  <tr key={r.id} style={{ borderTop: "1px solid rgba(0,0,0,.08)" }}>
                    <td style={{ padding: "10px 12px" }}><b>{r.name}</b></td>
                    <td>{r.count} time{r.count === 1 ? "" : "s"}</td>
                    <td>{r.fine ? <span className="badge overdue">₹{r.fine}</span> : <span className="meta">No fine</span>}</td>
                    <td className="meta">{r.nextFineIn ? `after ${r.nextFineIn} more` : ""}</td>
                    <td style={{ textAlign: "right", paddingRight: 12 }}><button className="btn btn-ghost btn-sm" onClick={() => setOpen(open === r.id ? null : r.id)}>{open === r.id ? "Hide dates" : "Show dates"}</button></td>
                  </tr>
                  {open === r.id && <tr key={r.id + "d"}><td colSpan={5} style={{ padding: "0 12px 12px" }}><div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>{r.dates.map((x) => <span key={x.date} className="badge in_progress">{day(x)}{x.inTime ? ` · ${x.inTime}` : ""}</span>)}</div></td></tr>}
                </>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}

function Birthdays() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.birthdays(366).then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <div className="empty">Loading…</div>;
  if (!rows.length) return <div className="empty">No dates of birth saved yet.</div>;
  const mon = (d) => `${MONTH_NAMES[Number(d.slice(5, 7)) - 1]} ${d.slice(0, 4)}`;
  const today = rows.filter((r) => r.inDays === 0), week = rows.filter((r) => r.inDays > 0 && r.inDays <= 7), month = rows.filter((r) => r.inDays <= 30);
  const groups = []; for (const r of rows) { const m = mon(r.next); (groups.at(-1)?.m === m ? groups.at(-1).r : (groups.push({ m, r: [] }), groups.at(-1).r)).push(r); }
  const when = (r) => (r.inDays === 0 ? "Today" : r.inDays === 1 ? "Tomorrow" : `in ${r.inDays} days`);
  return (
    <>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 10, marginBottom: 12 }}>
        {[["Today", today.length], ["Next 7 days", week.length], ["Next 30 days", month.length]].map(([l, v]) => <div key={l} className="card" style={{ margin: 0 }}><div className="meta">{l}</div><div className="title" style={{ fontSize: 22 }}>{v}</div></div>)}
      </div>
      {today.length > 0 && <div className="note" style={{ marginBottom: 12 }}><span className="icon-h"><Icon name="cake" size={16} /> Today: <b>{today.map((b) => b.name).join(", ")}</b></span></div>}
      {groups.map((g) => (
        <div key={g.m} className="card" style={{ padding: 0, overflowX: "auto" }}>
          <div className="title" style={{ padding: "12px 14px 6px" }}>{g.m}</div>
          <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left" }}>
            <thead><tr className="meta"><th style={{ padding: "6px 14px", width: 90 }}>Date</th><th>Staff</th><th>Department</th><th style={{ textAlign: "right", paddingRight: 14 }}>When</th></tr></thead>
            <tbody>
              {g.r.map((b) => (
                <tr key={b.id} style={{ borderTop: "1px solid rgba(0,0,0,.08)", background: b.inDays === 0 ? "rgba(190,24,93,.08)" : undefined }}>
                  <td style={{ padding: "10px 14px" }}><b>{dmy(b.next).slice(0, 5)}</b></td>
                  <td><b>{b.name}</b></td>
                  <td className="meta">{b.department || b.designation || ""}</td>
                  <td style={{ textAlign: "right", paddingRight: 14 }}><span className={`badge ${b.inDays <= 7 ? "overdue" : "in_progress"}`}>{when(b)}</span></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </>
  );
}

function Rules({ cfg, onSaved }) {
  const [s, setS] = useState(cfg.settings); const [msg, setMsg] = useState(null);
  const F = [["casual_per_month", "Free casual leave days per month", "Beyond this, each day cuts one day's salary"], ["salary_divisor", "Days used for one day's salary", "Basic + allowances ÷ this number (30 = per calendar month)"],
    ["late_grace_min", "Minutes allowed after shift start", "More than this = late"], ["late_limit", "Fine after every … late arrivals", "e.g. 3"], ["late_fine", "Fine amount (₹)", "Added to the payslip automatically"], ["halfday_pct", "Half day when worked less than … % of the shift", "50 = less than half of the shift hours becomes a Half day"]];
  async function save() { try { const r = await api.saveLeaveRules(s); onSaved(r); setMsg({ ok: true, t: "Saved." }); } catch (e) { setMsg({ ok: false, t: e.message }); } }
  return (
    <div className="card">
      <div className="form-grid">{F.map(([k, l, h]) => <div key={k}><label className="field-label">{l}</label><input className="field" type="number" min="0" value={s[k]} onChange={(e) => setS({ ...s, [k]: e.target.value })} /><div className="meta">{h}</div></div>)}</div>
      {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
      <button className="btn btn-primary" style={{ marginTop: 12 }} onClick={save}>Save rules</button>
    </div>
  );
}

function ToSign() {
  const [d, setD] = useState(null); const [msg, setMsg] = useState(null); const [note, setNote] = useState({});
  const load = () => api.leaveApprovals().then(setD).catch((e) => setMsg(e.message));
  useEffect(() => { load(); }, []);
  async function act(id, decision) {
    setMsg(null);
    try { await api.approveLeave(id, { decision, note: note[id] || "" }); load(); } catch (e) { setMsg(e.message); }
  }
  if (!d) return <div className="empty">{msg || "Loading…"}</div>;
  return (
    <>
      {msg && <div className="login-error">{msg}</div>}
      {!d.hasSignature && d.waiting.length > 0 && <div className="note" style={{ marginBottom: 10 }}>Add your signature first (tab <b>My signature</b>) — it is put on the letter when you approve.</div>}
      {d.waiting.length === 0 && <div className="empty">Nothing is waiting for your signature.</div>}
      {d.waiting.map((r) => (
        <div key={r.id} className="card">
          <div className="card-head"><div><span className="name">{r.staff_name}</span><span className="dept">{r.department || r.designation}</span></div></div>
          <div className="title">{range(r)} · {r.days} day{r.days === 1 ? "" : "s"}</div>
          <div className="meta">{r.reason || ""}{(r.cover_names || r.cover_name) ? ` · work covered by ${r.covers?.length ? r.covers.map((c) => c.name + (c.signed ? " ✓" : " (waiting to sign)")).join(", ") : (r.cover_names || r.cover_name)}` : ""}</div>
          <Chain r={r} /><Handover r={r} />
          <input className="field" style={{ marginTop: 8 }} placeholder="Note (optional)" value={note[r.id] || ""} onChange={(e) => setNote({ ...note, [r.id]: e.target.value })} />
          <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap" }}>
            <button className="btn btn-primary btn-sm" onClick={() => act(r.id, "approved")}>Approve &amp; sign</button>
            <button className="btn btn-danger btn-sm" onClick={() => act(r.id, "rejected")}>Not approved</button>
            <button className="btn btn-ghost btn-sm" onClick={() => api.openLeaveLetter(r.id)}>Open letter (PDF)</button>
          </div>
        </div>
      ))}
      {d.done.length > 0 && <div className="card"><div className="title" style={{ marginBottom: 6 }}>Signed by Me</div>
        {d.done.map((r) => <div key={r.id} className="task-row"><div><div className="title">{r.staff_name}</div><div className="meta">{range(r)}</div></div><button className="btn btn-ghost btn-sm" onClick={() => api.openLeaveLetter(r.id)}>Letter</button></div>)}</div>}
    </>
  );
}

function MySignature() {
  const [sig, setSig] = useState(null); const [msg, setMsg] = useState(null); const [editing, setEditing] = useState(false);
  const load = () => api.leaveSignature().then((r) => { setSig(r); setEditing(!r.has); }).catch(() => {});
  useEffect(() => { load(); }, []);
  async function save(dataUrl) { try { await api.saveLeaveSignature(dataUrl); setMsg({ ok: true, t: "Signature saved." }); load(); } catch (e) { setMsg({ ok: false, t: e.message }); } }
  return (
    <div className="card">
      <div className="title" style={{ marginBottom: 4 }}>My Signature</div>
      {sig?.has && !editing && <><img src={sig.dataUrl} alt="My signature" style={{ background: "#fff", border: "1px solid var(--line, #ddd)", borderRadius: 8, maxWidth: 300, width: "100%" }} />
        <div style={{ marginTop: 10 }}><button className="btn btn-outline btn-sm" onClick={() => setEditing(true)}>Draw again</button></div></>}
      {editing && <SignaturePad onSave={save} />}
      {msg && <div className={msg.ok ? "note" : "login-error"} style={{ marginTop: 10 }}>{msg.t}</div>}
    </div>
  );
}

function CoverSign() {
  const [reqs, setReqs] = useState(null), [err, setErr] = useState("");
  const load = () => api.coverRequests().then(setReqs).catch(() => setReqs([]));
  useEffect(() => { load(); }, []);
  if (!reqs || reqs.length === 0) return null;
  return (
    <div className="card" style={{ borderLeft: "4px solid var(--primary)" }}>
      <div className="card-head"><div className="name">Cover requests</div></div>
      {err && <div className="login-error">{err}</div>}
      {reqs.map((r) => (
        <div key={r.id} className="task-row">
          <div><div className="title">{r.staffName}</div><div className="meta">{range({ from_date: r.from_date, to_date: r.to_date })}{r.note ? ` · ${r.note}` : ""}</div></div>
          {r.signed ? <span className="badge done">Signed</span> : <button className="btn btn-primary btn-sm" onClick={async () => { try { await api.coverSign(r.id); load(); } catch (e) { setErr(e.message); } }}>Agree &amp; sign</button>}
        </div>))}
    </div>
  );
}

function Covering() {
  const [rows, setRows] = useState(null);
  useEffect(() => { api.leaveCovering().then(setRows).catch(() => setRows([])); }, []);
  if (!rows) return <div className="empty">Loading…</div>;
  if (!rows.length) return <><CoverSign /><div className="empty">Nobody has asked you to cover their work.</div></>;
  return <><CoverSign />{rows.map((c) => (
    <div key={c.id} className="card">
      <div className="card-head"><div className="name">Covering for {c.staffName}</div><span className={`badge ${c.active ? "in_progress" : ""}`}>{c.active ? "On leave now" : `From ${dmy(c.fromDate)}`}</span></div>
      <div className="meta">{range({ from_date: c.fromDate, to_date: c.toDate })}{c.note ? ` · Note: ${c.note}` : ""}</div>
      <div className="title" style={{ marginTop: 10 }}>Their open tasks ({c.tasks.length})</div>
      {c.tasks.length === 0 && <div className="meta">No open tasks.</div>}
      {c.tasks.map((t) => <div key={t.id} className="task-row"><div><div className="title">{t.title}</div><div className="meta">{t.category}{t.due_date ? ` · due ${dmy(t.due_date)}` : ""}</div></div><span className="badge in_progress">{t.status.replace("_", " ")}</span></div>)}
      {c.sections.length > 0 && <div className="title" style={{ marginTop: 10 }}>Their shift checklist ({c.roleName})</div>}
      {c.sections.map((s) => <div key={s.section} style={{ marginTop: 6 }}><div className="meta"><b>{s.section}</b></div>{s.items.map((i, k) => <div key={k} className="meta">☐ {i}</div>)}</div>)}
    </div>
  ))}</>;
}
