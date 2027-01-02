import { useEffect, useState } from "react";
import { api } from "../api.js";
import PageShell from "../components/PageShell.jsx";
import Icon from "../components/Icon.jsx";
import "./agentMap.css";

const DEPT_ICON = { front: "phone", visits: "calendarCheck", follow: "bell", care: "shield", billing: "wallet", feedback: "star", ops: "clipboard", marketing: "sparkles" };
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
// The centre sits in the middle of a 3 x 3 grid; these are the panel centres its lines run to.
const ENDS = [[16, 16], [50, 16], [84, 16], [16, 50], [84, 50], [16, 84], [50, 84], [84, 84]];
const stateLabel = (a) => (a.state === "on" ? "On" : a.state === "off" ? "Off" : a.state === "setup" ? "Needs setup" : `In ${a.tool}`);
const clock = (t) => { const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "am" : "pm"}`; };
const day = (d) => new Date(d + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short" });

function AgentPanel({ agent: a, staff, canManage, onClose, onSaved, goTo }) {
  const [f, setF] = useState(a.job ? { ownerId: a.job.ownerId, time: a.job.time, weekdays: a.job.weekdays } : null);
  const [busy, setBusy] = useState(false), [err, setErr] = useState(""), [msg, setMsg] = useState("");
  useEffect(() => { const k = (e) => e.key === "Escape" && onClose(); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [onClose]);
  const act = async (fn) => { setBusy(true); setErr(""); setMsg(""); try { setMsg(await fn()); await onSaved(); } catch (e) { setErr(e.message); } setBusy(false); };
  const save = (active) => act(async () => { await api.saveAgent(a.id, { ...f, active }); return active ? "Saved. It is on." : "Switched off."; });
  const run = () => act(async () => { const r = await api.runAgent(a.id); return r.given ? "Task given." : r.note; });
  const toggle = (d) => setF({ ...f, weekdays: f.weekdays.includes(d) ? f.weekdays.filter((x) => x !== d) : [...f.weekdays, d] });
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal am-modal" role="dialog" aria-modal="true" aria-label={a.name} onClick={(e) => e.stopPropagation()}>
        <div className="am-modal-top"><h3>{a.name}</h3><span className={`am-state s-${a.state}`}>{stateLabel(a)}</span></div>
        <p className="lead">{a.does}</p>
        {a.figure && <p className="am-figure"><b>{a.figure.text || a.figure.n.toLocaleString("en-IN")}</b> {a.figure.label}</p>}
        {a.need && <p className="am-need">{a.need}</p>}
        <h4>Workflow</h4>
        <ol className="am-steps">{a.steps.map((s) => <li key={s}>{s}</li>)}</ol>
        {a.human && <p className="am-human"><Icon name="shield" size={15} /> {a.human}</p>}
        {a.kind === "job" && canManage && <>
          <h4>When it runs</h4>
          <p className="lead">At this time the chosen person gets one task with the steps above.</p>
          <div className="am-form">
            <label><span className="field-label">Who does it</span>
              <select className="field" value={f.ownerId} onChange={(e) => setF({ ...f, ownerId: e.target.value })}><option value="">Choose a person</option>{staff.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
            <label><span className="field-label">Time</span><input className="field" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></label>
          </div>
          <div className="am-days" role="group" aria-label="Days">{DAYS.map((d, i) => <button type="button" key={d} aria-pressed={f.weekdays.includes(i)} onClick={() => toggle(i)}>{d}</button>)}</div>
        </>}
        {a.kind === "job" && a.job.last && a.job.note && <p className="am-last">Last run {day(a.job.last)}: {a.job.note}{a.week.given > 0 && ` (${a.week.done} of ${a.week.given} done in 7 days)`}</p>}
        {err && <p className="am-need" role="alert">{err}</p>}{msg && <p className="am-ok" role="status">{msg}</p>}
        <div className="actions">
          {a.kind === "job" && canManage && (a.state === "on"
            ? <><button className="btn btn-outline" disabled={busy} onClick={() => save(false)}>Switch off</button><button className="btn btn-outline" disabled={busy} onClick={run}>Run now</button><button className="btn btn-primary" disabled={busy} onClick={() => save(true)}>Save</button></>
            : <button className="btn btn-primary" disabled={busy} onClick={() => save(true)}>Switch on</button>)}
          {a.view && goTo && <button className="btn btn-outline" onClick={() => goTo(a.view)}>Open {a.view}</button>}
          <button className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

export default function AgentMapPage({ user, isStaffLayout, onLogout, onBack }) {
  const [data, setData] = useState(null), [err, setErr] = useState(""), [openId, setOpenId] = useState("");
  const load = () => api.agentMap().then((d) => { setData(d); setErr(""); }).catch((e) => setErr(e.message));
  useEffect(() => { load(); window.addEventListener("hub-refresh", load); return () => window.removeEventListener("hub-refresh", load); }, []);
  const agents = data?.departments.flatMap((d) => d.agents) || [], on = agents.filter((a) => a.state === "on").length, open = agents.find((a) => a.id === openId);
  return (
    <PageShell user={user} active="AI Agents" isStaffLayout={isStaffLayout} onLogout={onLogout} onBack={onBack}>
      <div className={"am" + (isStaffLayout ? " am-narrow" : "")}>
        {err && <div className="note" role="alert">{err} <button className="btn btn-sm btn-outline" onClick={load}>Try again</button></div>}
        {!data && !err && <p className="empty">Loading the map…</p>}
        {data && <>
          <section className="am-morning" aria-label="Morning page">
            <div className="am-morning-head"><h2>Morning page</h2><span>{new Date(data.morning.date + "T00:00:00").toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long" })}</span></div>
            <dl>{data.morning.items.map((i) => (
              <div key={i.key} className={i.warn && i.n > 0 ? "warn" : i.n === null ? "none" : ""}><dt>{i.label}</dt><dd>{i.n === null ? "Not connected" : i.text || i.n.toLocaleString("en-IN")}</dd></div>))}</dl>
            {!data.morning.connected && <p>Leads, procedures and payments appear once Live Numbers is connected in Dashboards.</p>}
          </section>
          <section className="am-map" aria-label="Agent map">
            <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">{ENDS.map(([x, y], i) => <line key={i} x1="50" y1="50" x2={x} y2={y} vectorEffect="non-scaling-stroke" />)}</svg>
            <div className="am-hub"><img src="/clinic/mark.png" alt="" /><h2>The Clinic Map</h2><p><b>{on}</b> of {agents.length} agents on</p></div>
            {data.departments.map((d) => (
              <div className="am-dept" key={d.id}>
                <h3><Icon name={DEPT_ICON[d.id]} size={17} /> {d.name}</h3>
                {d.agents.map((a) => (
                  <button key={a.id} className="am-agent" onClick={() => setOpenId(a.id)}>
                    <span className="am-name">{a.name}</span><span className={`am-state s-${a.state}`}>{stateLabel(a)}</span>
                    <span className="am-sub">{a.kind === "job" && a.state === "on" ? `${a.job.owner}, ${clock(a.job.time)}` : a.figure ? `${a.figure.text || a.figure.n.toLocaleString("en-IN")} ${a.figure.label}` : a.does}</span>
                  </button>))}
              </div>))}
          </section>
        </>}
        {open && <AgentPanel key={open.id} agent={open} staff={data.staff} canManage={data.canManage} onClose={() => setOpenId("")} onSaved={load} goTo={!isStaffLayout && onBack} />}
      </div>
    </PageShell>
  );
}
