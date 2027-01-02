import { useEffect, useState } from "react";
import Icon from "../components/Icon.jsx";
import { api } from "../api.js";
import { navItemsFor } from "../navItems.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";
import TemplateStudio from "../components/TemplateStudio.jsx";
import DateInput, { fmtDate } from "../components/DateInput.jsx";
import { catLabel } from "../components/FinesPanel.jsx";

export default function PayrollPage({ user, onLogout, onBack }) {
  const [profiles, setProfiles] = useState(null);
  const [companies, setCompanies] = useState([]);
  const [roster, setRoster] = useState([]);
  const [showForm, setShowForm] = useState(false);
  const [toast, setToast] = useState(null);
  const [company, setCompany] = useState("all");
  const [editing, setEditing] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);

  const refresh = () => api.listPayProfiles().then(setProfiles).catch(() => setProfiles([]));
  useEffect(() => {
    refresh();
    api.listCompanies().then(setCompanies).catch(() => setCompanies([]));
    api.listRosterFull().then(setRoster).catch(() => setRoster([]));
  }, []);

  const thisMonth = new Date(Date.now() + 19800000).toISOString().slice(0, 7), [period, setPeriod] = useState(thisMonth), [sendOn, setSendOn] = useState(null), [slips, setSlips] = useState(null), [slipEdit, setSlipEdit] = useState(null), [tab, setTab] = useState("draft");
  const inCo = (slips || []).filter((x) => company === "all" || x.company_id === company);
  const shown = inCo.filter((x) => tab === "all" || (tab === "draft" ? !x.published_at : !!x.published_at));
  const monthName = (p) => new Date(p + "-01T00:00:00Z").toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
  const loadSlips = () => api.listPayslips().then(setSlips).catch(() => setSlips([]));
  useEffect(() => { loadSlips(); api.payslipSwitch().then((r) => setSendOn(r.on)).catch(() => {}); }, []);
  async function toggleSend() {
    const on = !sendOn;
    if (on && !confirm("Turn payslip sending ON?\n\nAfter this, pressing Send puts the payslip in the staff login and emails it to them (copy to accounts and COO).")) return;
    try { const r = await api.setPayslipSwitch(on); setSendOn(r.on); flash(r.on ? "Payslip sending is ON. Turn it OFF again when you finish." : "Payslip sending is OFF. Nothing can be sent."); } catch (e) { flash(e.message); }
  }
  function flash(msg) { setToast(msg); setTimeout(() => setToast(null), 3500); }

  async function generateFor(userId) {
    const who = profiles?.find((p) => p.user_id === userId)?.name || "staff";
    try {
      await api.generatePayroll({ period, userId });
      loadSlips();
      flash(`Payslip for ${who} for ${monthName(period)} is ready as a draft. Nothing has been sent. Check it under "Generated payslips" below (View PDF), then press Send to staff.`);
    } catch (e) { flash(e.message); }
  }
  async function sendSlip(s) {
    if (!sendOn) return flash("Payslip sending is OFF. Turn it ON at the top of this page first.");
    try {
      const r = await api.sendPayslip(s.id); loadSlips();
      flash(r.emailed ? `Sent. In ${s.user_name}'s login and emailed to ${r.to}, copy to accounts and COO.` : r.warning);
    } catch (e) { flash(e.message); }
  }
  async function sendAllDrafts() {
    const drafts = (slips || []).filter((s) => !s.published_at);
    if (!sendOn) return flash("Payslip sending is OFF. Turn it ON at the top of this page first.");
    if (!drafts.length) return flash("No drafts waiting.");
    if (!confirm(`Send ${drafts.length} draft payslip(s) to staff now?`)) return;
    let ok = 0; for (const s of drafts) { try { await api.sendPayslip(s.id); ok++; } catch { /* keep going */ } }
    loadSlips(); flash(`Sent ${ok} of ${drafts.length} payslip(s).`);
  }

  const months = Array.from({ length: 12 }, (_, i) => { const d = new Date(Date.UTC(+thisMonth.slice(0, 4), +thisMonth.slice(5) - 1 - i, 1)); return d.toISOString().slice(0, 7); });
  async function runMonthlyNow() {
    if (!confirm(`Prepare ${monthName(period)} payslips for everyone as DRAFTS?\n\nNothing is emailed or shown to staff until you press Send.`)) return;
    try {
      const r = await api.runMonthlyPayrollNow(period);
      loadSlips(); setTab("draft");
      flash(`${monthName(period)}: ${r.generated} draft payslip(s) prepared${r.skipped ? `, ${r.skipped} already existed and were left as they are` : ""}. Nothing has been sent.`);
    } catch (e) { flash(e.message); }
  }

  return (
    <div className="app-shell">
      <Sidebar items={navItemsFor(user)} active="Payroll"
        onSelect={(item) => item !== "Payroll" && onBack(item)}
        who={`${user.name} · Admin`} onLogout={onLogout}
        mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="main">
        <MobileTopBar title="Payroll" onOpenMenu={() => setMobileOpen(true)} />
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
          <div className="page-head">
            <h1>Payroll</h1>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <select className="field" style={{ width: "auto" }} value={period} onChange={(e) => setPeriod(e.target.value)} title="Payslip month">{months.map((m) => <option key={m} value={m}>{monthName(m)}</option>)}</select>
            <button className="btn btn-ghost btn-sm" onClick={runMonthlyNow}>Prepare {monthName(period)} payslips (drafts)</button>
            <button className="btn btn-primary btn-sm" onClick={() => setShowForm(true)}>+ Set up an employee's pay</button>
          </div>
        </div>

        {sendOn !== null && (
          <div className="card" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12, flexWrap: "wrap", margin: "10px 0", border: sendOn ? "1px solid #86d6a8" : "1px solid #f0b4b4" }}>
            <div><div className="title">{sendOn ? "Payslip sending is ON" : "Payslip sending is OFF"}</div>
              <div className="meta">{sendOn ? "Pressing Send will email the payslip to staff and show it in their login. Turn it OFF when you finish." : "Nothing can be sent to staff or their email. You can still prepare and edit drafts. Turn it ON only when you are ready to send."}</div></div>
            <button className={sendOn ? "btn btn-outline btn-sm" : "btn btn-primary btn-sm"} onClick={toggleSend}>{sendOn ? "Turn OFF" : "Turn ON"}</button>
          </div>)}

        {profiles === null && <div className="empty">Loading…</div>}
        {profiles?.length === 0 && (
          <div className="note">
            Only Neelima has a real pay profile right now (from her actual payslip). Every other employee needs
            their salary structure entered before payroll can run for them — click "+ Set up an employee's pay" above.
          </div>
        )}

        <div className="pay-stats">
          <div className="pay-stat"><span className="pay-stat-ico"><Icon name="users" size={18} /></span><div><b>{(profiles || []).filter((p) => company === "all" || p.company_id === company).length}</b><span>Staff with pay set up</span></div></div>
          <div className="pay-stat warn"><span className="pay-stat-ico"><Icon name="pencil" size={18} /></span><div><b>{inCo.filter((x) => !x.published_at).length}</b><span>Drafts waiting to be sent</span></div></div>
          <div className="pay-stat ok"><span className="pay-stat-ico"><Icon name="send" size={18} /></span><div><b>{inCo.filter((x) => x.published_at).length}</b><span>Sent to staff</span></div></div>
        </div>

        <div className="pill-row">
          <button className={`pill ${company === "all" ? "active" : ""}`} onClick={() => setCompany("all")}>All companies</button>
          {companies.map((c) => <button key={c.id} className={`pill ${company === c.id ? "active" : ""}`} onClick={() => setCompany(c.id)}>{c.name} <span className="n">{(profiles || []).filter((p) => p.company_id === c.id).length}</span></button>)}
        </div>

        <div className="card pay-panel">
          <div className="pay-panel-head">
            <div><h2>Payslips</h2></div>
            <button className="btn btn-primary btn-sm" onClick={sendAllDrafts}><Icon name="send" size={15} /> Send all drafts</button>
          </div>
          <div className="seg">{[["draft", "Drafts", inCo.filter((x) => !x.published_at).length], ["sent", "Sent", inCo.filter((x) => x.published_at).length], ["all", "All", inCo.length]].map(([k, l, n]) => <button key={k} className={tab === k ? "on" : ""} onClick={() => setTab(k)}>{l} <span>{n}</span></button>)}</div>
          {slips === null && <div className="empty">Loading…</div>}
          {slips && shown.length === 0 && <div className="empty">{tab === "draft" ? "No drafts waiting. Press Prepare payslip on a staff member below." : "Nothing here yet."}</div>}
          {shown.length > 0 && (
            <div className="pay-table-wrap"><table className="pay-table">
              <thead><tr><th>Employee</th><th>Month</th><th className="r">Net pay</th><th>Status</th><th className="r">Actions</th></tr></thead>
              <tbody>{shown.map((x) => (
                <tr key={x.id}>
                  <td><div className="pt-name">{x.user_name}</div><div className="pt-sub">{x.company_name}</div></td>
                  <td>{monthName(x.pay_period)}</td>
                  <td className="r pt-net">₹{Number(x.net_payable || 0).toLocaleString("en-IN")}</td>
                  <td>{x.published_at ? <span className="st st-sent">Sent</span> : <span className="st st-draft">Draft</span>}{x.published_at && <div className="pt-sub">{x.emailed_at ? "In login and emailed" : "In login, not emailed"}</div>}</td>
                  <td className="r"><div className="pt-actions">
                    <button className="btn btn-ghost btn-sm" onClick={() => api.openPayslip(x.id).catch((e) => flash(e.message))}><Icon name="eye" size={14} /> View</button>
                    <button className="btn btn-ghost btn-sm" onClick={() => setSlipEdit(x)}><Icon name="pencil" size={14} /> Edit</button>
                    <button className={x.published_at ? "btn btn-ghost btn-sm" : "btn btn-primary btn-sm"} onClick={() => sendSlip(x)}><Icon name="send" size={14} /> {x.published_at ? "Send again" : "Send"}</button>
                  </div></td>
                </tr>))}</tbody>
            </table></div>)}
        </div>

        <div className="card pay-panel">
          <div className="pay-panel-head"><div><h2>Salary set-up</h2></div></div>
          {profiles?.length === 0 && <div className="empty">No salary details yet.</div>}
          <div className="pay-table-wrap"><table className="pay-table">
            <thead><tr><th>Employee</th><th>Company</th><th className="r">Basic</th><th className="r">Retention</th><th className="r">Actions</th></tr></thead>
            <tbody>{(profiles || []).filter((p) => company === "all" || p.company_id === company).map((p) => (
              <tr key={p.user_id}>
                <td><div className="pt-name">{p.name}</div><div className="pt-sub">{p.employee_code || "No employee code"}{p.email ? "" : " · no email on file"}</div></td>
                <td>{companies.find((c) => c.id === p.company_id)?.name || "-"}</td>
                <td className="r">₹{Number(p.basic_salary || 0).toLocaleString("en-IN")}</td>
                <td className="r">₹{Number(p.retention || 0).toLocaleString("en-IN")}</td>
                <td className="r"><div className="pt-actions">
                  <button className="btn btn-ghost btn-sm" onClick={() => setEditing(p)}><Icon name="pencil" size={14} /> Edit</button>
                  <button className="btn btn-primary btn-sm" onClick={() => generateFor(p.user_id)}>Prepare payslip</button>
                </div></td>
              </tr>))}</tbody>
          </table></div>
        </div>

        <TemplateStudio kind="payslip" companies={companies} roster={roster} flash={flash} />

        {slipEdit && <SlipEditor key={`${slipEdit.id}`} slip={slipEdit} onReload={async () => { const all = await api.listPayslips(); setSlips(all); const n = all.find((x) => x.user_id === slipEdit.user_id && x.pay_period === slipEdit.pay_period); if (n) setSlipEdit(n); }} onClose={() => setSlipEdit(null)} onSaved={() => { setSlipEdit(null); loadSlips(); flash("Payslip saved and PDF rebuilt. Check it with View PDF, then press Send to staff."); }} />}

        {toast && <div className="toast">{toast}</div>}
        {(showForm || editing) && (
          <ProfileForm
            initial={editing}
            key={editing?.user_id || "new"}
            roster={roster.filter((r) => r.role !== "admin")}
            companies={companies}
            onClose={() => { setShowForm(false); setEditing(null); }}
            onSave={async (p) => { await api.setPayProfile(p); refresh(); flash("Pay profile saved."); }}
          />
        )}
      </div>
    </div>
  );
}

function ProfileForm({ roster, companies, initial, onClose, onSave }) {
  const i = initial || {};
  const [userId, setUserId] = useState(i.user_id || roster[0]?.id || "");
  const [companyId, setCompanyId] = useState(i.company_id || companies[0]?.id || "");
  useEffect(() => { if (!userId && roster[0]) setUserId(roster[0].id); }, [roster]);
  useEffect(() => { if (!companyId && companies[0]) setCompanyId(companies[0].id); }, [companies]);
  const [f, setF] = useState({
    employeeCode: i.employee_code || "", position: i.position || "", pan: i.pan || "",
    basicSalary: i.basic_salary ?? "", leaveBonus: i.leave_bonus ?? 0, overtime: i.overtime ?? 0, otherAllowances: i.other_allowances ?? 0, incentive: i.incentive ?? 0, arrears: i.arrears ?? 0,
    pf: i.pf ?? 0, tds: i.tds ?? 0, otherDeductions: i.other_deductions ?? 0, retention: i.retention ?? 0,
  });
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  const num = (k, label) => (<div><label className="field-label">{label}</label><input className="field" type="number" value={f[k]} onChange={set(k)} /></div>);
  const gross = ["basicSalary", "leaveBonus", "overtime", "otherAllowances", "incentive", "arrears"].reduce((a, k) => a + Number(f[k] || 0), 0);
  const ded = ["pf", "tds", "otherDeductions", "retention"].reduce((a, k) => a + Number(f[k] || 0), 0);

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h3>{initial ? `Salary details — ${i.name}` : "Set up salary details"}</h3>
        <div className="form-grid">
          {!initial && <div><label className="field-label">Employee</label>
            <select className="field" value={userId} onChange={(e) => setUserId(e.target.value)}>{roster.length === 0 && <option value="">Loading staff…</option>}{roster.map((r) => <option key={r.id} value={r.id}>{r.name} — {r.department}</option>)}</select></div>}
          <div><label className="field-label">Company (who pays this person)</label>
            <select className="field" value={companyId} onChange={(e) => setCompanyId(e.target.value)}>{companies.length === 0 && <option value="">Loading…</option>}{companies.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></div>
          <div><label className="field-label">Employee Code</label><input className="field" value={f.employeeCode} onChange={set("employeeCode")} /></div>
          <div><label className="field-label">Position on Payslip</label><input className="field" value={f.position} onChange={set("position")} /></div>
          <div><label className="field-label">PAN</label><input className="field" value={f.pan} onChange={set("pan")} /></div>
        </div>
        <div className="step-label" style={{ marginTop: 16 }}>Monthly Earnings</div>
        <div className="form-grid">{num("basicSalary", "Basic salary")}{num("leaveBonus", "Leave bonus")}{num("overtime", "Overtime")}{num("otherAllowances", "Other allowances")}{num("incentive", "Incentive")}{num("arrears", "Arrears")}</div>
        <div className="step-label" style={{ marginTop: 16 }}>Monthly Deductions</div>
        <div className="form-grid">{num("pf", "PF")}{num("tds", "TDS")}{num("otherDeductions", "Other deductions")}{num("retention", "Retention")}</div>
        <p className="lead" style={{ marginTop: 12 }}>Net payable: <strong>₹{(gross - ded).toLocaleString("en-IN")}</strong></p>
        <div className="actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!f.basicSalary || !userId || !companyId} onClick={() => {
            onSave({ userId, companyId, ...Object.fromEntries(Object.entries(f).map(([k, v]) => [k, ["employeeCode", "position", "pan"].includes(k) ? v : Number(v || 0)])) });
            onClose();
          }}>Save</button>
        </div>
      </div>
    </div>
  );
}

const RUPEE = (n) => "₹" + Number(n || 0).toLocaleString("en-IN");
// All the fines of this person in this payslip's month. Change, add or remove here; the payslip is rebuilt from them.
function SlipFines({ slip, onReload }) {
  const month = slip.pay_period;
  const [rows, setRows] = useState(null), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const first = month + "-01", last = (() => { const d = new Date(month + "-01T00:00:00Z"); d.setUTCMonth(d.getUTCMonth() + 1, 0); return d.toISOString().slice(0, 10); })();
  const blank = { category: "late", amount: 100, date: first, note: "" };
  const [nf, setNf] = useState(blank), [edit, setEdit] = useState({});
  const load = () => api.fines(month, slip.user_id).then((d) => setRows(d.rows)).catch(() => setRows([]));
  useEffect(() => { load(); }, [month, slip.user_id]);
  async function run(fn, ok) {
    setBusy(true); setMsg("");
    try { await fn(); await onReload(); await load(); setMsg(ok); } catch (e) { setMsg(e.message); }
    setBusy(false);
  }
  const total = (rows || []).reduce((a, r) => a + Number(r.amount || 0), 0);
  return (
    <div className="card" style={{ marginTop: 12, background: "rgba(255,255,255,.6)" }}>
      <div className="row" style={{ justifyContent: "space-between" }}><div className="title">Fines in this month</div><span className="badge overdue">Total {RUPEE(total)}</span></div>
      <div className="meta">These come off the payslip automatically. Change an amount, remove a fine or add one here. The payslip is rebuilt each time, so do this before the other edits below.</div>
      {rows && rows.length === 0 && <div className="empty">No fines for {slip.user_name} in this month.</div>}
      {(rows || []).map((r) => (
        <div key={r.id} className="task-row" style={{ gap: 8, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 180 }}><div className="title">{fmtDate(r.fine_date)} · {catLabel(r.category)}</div><div className="meta">{r.note || ""}</div></div>
          <input className="field" type="number" min="1" style={{ width: 100 }} value={edit[r.id] ?? r.amount} onChange={(e) => setEdit((x) => ({ ...x, [r.id]: e.target.value }))} />
          <button className="btn btn-outline btn-sm" disabled={busy || edit[r.id] === undefined || Number(edit[r.id]) === Number(r.amount)} onClick={() => run(() => api.editFine(r.id, { amount: Number(edit[r.id]) }).then(() => setEdit((x) => { const n = { ...x }; delete n[r.id]; return n; })), "Amount changed.")}>Change</button>
          <button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => confirm("Remove this fine?") && run(() => api.deleteFine(r.id), "Fine removed.")}>Remove</button>
        </div>
      ))}
      <div style={{ display: "grid", gridTemplateColumns: "1.2fr 90px 130px 1.4fr auto", gap: 8, marginTop: 10, alignItems: "center" }}>
        <select className="field" value={nf.category} onChange={(e) => setNf({ ...nf, category: e.target.value, amount: ({ late: 100, dress_code: 200, misbehaviour: 500, absent: 500 })[e.target.value] ?? nf.amount })}>
          {["late", "dress_code", "misbehaviour", "absent", "other"].map((k) => <option key={k} value={k}>{catLabel(k)}</option>)}
        </select>
        <input className="field" type="number" min="1" value={nf.amount} onChange={(e) => setNf({ ...nf, amount: e.target.value })} />
        <DateInput className="field" value={nf.date} min={first} max={last} onChange={(e) => setNf({ ...nf, date: e.target.value })} />
        <input className="field" placeholder="Note (optional)" value={nf.note} onChange={(e) => setNf({ ...nf, note: e.target.value })} />
        <button className="btn btn-primary btn-sm" disabled={busy || !nf.date || !Number(nf.amount)} onClick={() => run(() => api.addFine({ userId: slip.user_id, category: nf.category, amount: Number(nf.amount), date: nf.date, note: nf.note }).then(() => setNf(blank)), "Fine added.")}>Add fine</button>
      </div>
      {msg && <div className="meta" style={{ marginTop: 6 }}>{msg}</div>}
    </div>
  );
}

function SlipEditor({ slip, onClose, onSaved, onReload }) {
  const pharm = /shanta|pharmacy/i.test(slip.company_name || "");
  let info = {}; try { info = JSON.parse(slip.info_json || "{}"); } catch { /* ignore */ }
  const lop = Number(slip.lop_amount || 0);
  const [f, setF] = useState({
    basic_salary: slip.basic_salary || 0, leave_bonus: slip.leave_bonus || 0, overtime: slip.overtime || 0,
    ...(pharm ? { other_allowances: slip.other_allowances || 0 } : { incentive: slip.incentive || 0, arrears: slip.arrears || 0 }),
    pf: slip.pf || 0, tds: slip.tds || 0, other_deductions: Math.max(0, (slip.other_deductions || 0) - lop - Number(slip.fines_amount || 0)), lop_amount: lop, retention: slip.retention || 0,
  });
  const [d, setD] = useState({ position: info.position || "", pan: info.pan || "", employeeCode: info.employeeCode || "", payDate: info.payDate || "" });
  const [err, setErr] = useState(""), [busy, setBusy] = useState(false);
  const L = { basic_salary: "Basic Salary", leave_bonus: "Leave Bonus", overtime: "Over Time", other_allowances: "Other Allowances", incentive: "Incentive", arrears: "Arrears", pf: "PF", tds: "TDS", other_deductions: "Other deductions", lop_amount: "Loss of pay", retention: "Retention" };
  const earn = Object.keys(f).filter((k) => !["pf", "tds", "other_deductions", "lop_amount", "retention"].includes(k));
  const net = earn.reduce((a, k) => a + Number(f[k] || 0), 0) - ["pf", "tds", "other_deductions", "lop_amount", "retention"].reduce((a, k) => a + Number(f[k] || 0), 0);
  async function save() {
    setBusy(true); setErr("");
    try { const info = {}; for (const [k, v] of Object.entries(d)) if (v) info[k] = v; await api.editPayslip(slip.id, { ...f, info }); onSaved(); } catch (e) { setErr(e.message); setBusy(false); }
  }
  const box = (k) => (<div key={k}><label className="field-label">{L[k]}</label><input className="field" type="number" min="0" value={f[k]} onChange={(e) => setF((x) => ({ ...x, [k]: e.target.value }))} /></div>);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h3>Edit payslip — {slip.user_name} — {slip.pay_period}</h3>
        <div className="form-grid">
          {[["position", "Position"], ["pan", "PAN"], ["employeeCode", "Employee ID"], ["payDate", "Pay Date (DD.MM.YYYY)"]].map(([k, l]) => <div key={k}><label className="field-label">{l}</label><input className="field" value={d[k]} placeholder="leave blank to keep" onChange={(e) => setD((x) => ({ ...x, [k]: e.target.value }))} /></div>)}
        </div>
        <SlipFines slip={slip} onReload={onReload} />
        <label className="field-label" style={{ marginTop: 10 }}>Earnings</label>
        <div className="form-grid">{earn.map(box)}</div>
        <label className="field-label" style={{ marginTop: 10 }}>Deductions</label>
        <div className="form-grid">{["pf", "tds", "other_deductions", "lop_amount", "retention"].map(box)}</div>
        <p className="meta">Other deductions: the fixed amount saved in this person's pay profile (Payroll → Pay profile). Fines and Loss of pay are separate and are not inside it. Retention is held back and paid later.</p>
        <p className="meta">Fines taken in this payslip: <b>{RUPEE(slip.fines_amount)}</b> (shown on their own line in the PDF)</p>
        <p><b>Net Payable: ₹{(net - Number(slip.fines_amount || 0)).toLocaleString("en-IN")}</b></p>
        {err && <div className="error">{err}</div>}
        <div className="modal-actions"><button className="btn btn-ghost" onClick={onClose}>Cancel</button><button className="btn btn-primary" disabled={busy} onClick={save}>Save and rebuild PDF</button></div>
      </div>
    </div>
  );
}
