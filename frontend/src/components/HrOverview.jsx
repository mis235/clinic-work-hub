import Icon from "./Icon.jsx";
import { useEffect, useState } from "react";
import { api } from "../api.js";
import Avatar from "./Avatar.jsx";

const dmy = (d) => new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
const range = (r) => (r.from_date === r.to_date ? dmy(r.from_date) : `${dmy(r.from_date)} – ${dmy(r.to_date)}`);

// Overview cards + pop-ups: leave approvals, who is on leave, birthdays, late arrivals. Staff just see the answer to their own requests.
export default function HrOverview({ user, onNavigate }) {
  const [d, setD] = useState(null);
  const [pop, setPop] = useState(null);
  const load = () => api.leaveOverview().then(setD).catch(() => {});
  useEffect(() => { load(); const t = setInterval(load, 30000); window.addEventListener("hub-refresh", load); return () => { clearInterval(t); window.removeEventListener("hub-refresh", load); }; }, []);
  useEffect(() => {
    if (!d) return;
    const key = "hrpop-" + new Date().toDateString();
    if (sessionStorage.getItem(key)) return;
    const news = d.mine?.news || [], bd = d.birthdaysToday || [];
    if (news.length || bd.length || d.pending?.length) { setPop({ news, bd, pending: d.pending || [] }); try { sessionStorage.setItem(key, "1"); } catch {} }
  }, [d]);
  if (!d) return null;
  const lead = !!d.pending || !!d.recent;
  const close = () => { setPop(null); if (pop?.news.length) api.leaveSeen().then(load).catch(() => {}); };
  const go = () => { close(); onNavigate?.("Leave"); };

  const cov = d.mine?.covering || [], sign = d.toSign || [];
  const banner = (cov.length > 0 || sign.length > 0) && (
    <div className="card" style={{ borderLeft: "4px solid var(--primary)" }}>
      {sign.length > 0 && <div className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap" }}><div><b>{sign.length} leave request{sign.length === 1 ? "" : "s"} waiting for your signature</b><div className="meta">{sign.map((r) => r.staff_name).join(", ")}</div></div><button className="btn btn-primary btn-sm" onClick={() => onNavigate?.("Leave")}>Open</button></div>}
      {cov.map((c) => <div key={c.id} className="row" style={{ justifyContent: "space-between", gap: 8, flexWrap: "wrap", marginTop: sign.length ? 10 : 0 }}><div><b>{c.active ? "You are covering for" : "You will cover for"} {c.staffName}</b><div className="meta">{range(c)} — their tasks and checklist are in Leave → Covering for others</div></div><button className="btn btn-outline btn-sm" onClick={() => onNavigate?.("Leave")}>See their work</button></div>)}
    </div>
  );
  return (
    <>
      {banner}
      {pop && (
        <div className="modal-backdrop" onClick={close}><div className="modal" onClick={(e) => e.stopPropagation()}>
          {pop.bd.length > 0 && <><h3 className="icon-h"><Icon name="cake" size={20} /> Birthday today</h3><p className="lead">{pop.bd.map((b) => b.name).join(", ")} — don't forget to wish {pop.bd.length > 1 ? "them" : "them"}!</p></>}
          {pop.news.length > 0 && <><h3 style={{ marginTop: pop.bd.length ? 14 : 0 }}>Your leave</h3>
            {pop.news.map((r) => <div key={r.id} className="task-row"><div><div className="title">{range(r)}</div><div className="meta">{r.hr_note || (r.status === "approved" ? `Approved by ${r.mgmt_ok}` : "")}</div></div><span className={`badge ${r.status === "approved" ? "done" : "overdue"}`}>{r.status === "approved" ? "Approved" : "Not approved"}</span></div>)}</>}
          {pop.pending.length > 0 && <><h3 style={{ marginTop: 14 }}>Leave waiting for you</h3><p className="lead">{pop.pending.length} request{pop.pending.length === 1 ? "" : "s"}: {pop.pending.slice(0, 4).map((r) => r.staff_name).join(", ")}</p></>}
          <div className="actions"><button className="btn btn-outline" onClick={close}>Close</button>{(pop.pending.length > 0 || pop.news.length > 0) && <button className="btn btn-primary" onClick={go}>Open Leave</button>}</div>
        </div></div>
      )}
      {lead ? (
        <div className="hr-grid">
          <div className="card hr-card">
            <div className="card-head"><div className="name icon-h"><Icon name="calendarCheck" size={18} /> Leave</div><button className="btn btn-ghost btn-sm" onClick={() => onNavigate?.("Leave")}>Open</button></div>
            <div className="hr-body">
              <Section title={`Waiting for approval (${d.pending.length})`} empty="Nothing waiting.">{d.pending.slice(0, 6).map((r) => <Line key={r.id} a={r.staff_name} b={range(r)} badge={r.withName ? `With ${r.withName}` : "Waiting"} cls="in_progress" />)}</Section>
              <Section title="Recently decided" empty="No decisions in the last 7 days.">{d.recent.slice(0, 6).map((r) => <Line key={r.id} a={r.staff_name} b={range(r)} badge={r.status === "approved" ? "Approved" : "Not approved"} cls={r.status === "approved" ? "done" : "overdue"} />)}</Section>
              <Section title={`On leave today (${d.onLeaveToday.length})`} empty="Everyone is in.">{d.onLeaveToday.map((r) => <Line key={r.id} a={r.staff_name} b={`until ${dmy(r.to_date)}`} />)}</Section>
              {d.upcoming.length > 0 && <Section title="Coming up (14 days)">{d.upcoming.map((r) => <Line key={r.id} a={r.staff_name} b={range(r)} />)}</Section>}
            </div>
          </div>
          <div className="card hr-card"><div className="hr-body"><BirthdayCard d={d} /></div></div>
          <div className="card hr-card">
            <div className="card-head"><div className="name icon-h"><Icon name="clock" size={18} /> Late arrivals</div><span className="meta">This month</span></div>
            <div className="hr-body">
              {d.late.length === 0 ? <div className="meta" style={{ padding: "6px 0" }}>No late arrivals this month.</div>
                : d.late.map((l) => <Line key={l.id} a={l.name} b={`${l.count} late`} badge={l.count >= d.lateRules.late_limit ? "Fine" : null} cls="overdue" />)}
            </div>
          </div>
        </div>
      ) : (
        <div className="card">
          <div className="card-head"><div className="name">My leave</div><button className="btn btn-ghost btn-sm" onClick={() => onNavigate?.("Leave")}>Apply</button></div>
          <div className="meta">Free leave left this month: <b>{d.mine.summary.freeLeft}</b> of {d.mine.summary.allowed}{d.mine.waiting ? ` · ${d.mine.waiting} request${d.mine.waiting === 1 ? "" : "s"} waiting for HR` : ""}{d.mine.summary.lopDays ? ` · ${d.mine.summary.lopDays} unpaid day(s) this month` : ""}</div>
        </div>
      )}
      {!lead && <div className="card"><BirthdayCard d={d} /></div>}
    </>
  );
}
function BirthdayCard({ d }) {
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10), list = (d.birthdaysNext || d.birthdaysMonth || []).filter((b) => (b.thisYear || b.next) >= today);
  const row = (b, k) => { const t = b.thisYear || b.next, cls = t === today ? "today" : t < today ? "past" : ""; return (
    <div key={b.id + k} className={`bday-row ${cls}`}><Avatar id={b.id} name={b.name} hasPhoto={b.hasPhoto} size={34} /><div style={{ flex: 1 }}><div className="title" style={{ fontSize: 13 }}>{b.name} {t === today ? <Icon name="cake" size={14} className="bd-ic" /> : t > today ? <Icon name="gift" size={14} className="bd-ic" /> : null}</div><div className="meta">{b.designation || b.department || ""}</div></div><div className="meta">{t === today ? "Today" : dmy(t)}</div></div>); };
  return (<>
    <div className="card-head"><div className="name icon-h"><Icon name="cake" size={18} /> Birthdays</div></div>
    <Section title={`Upcoming 31 days (${list.length})`} empty="No birthdays in the next 31 days.">{list.map((b) => row(b, "m"))}</Section>
  </>);
}
const Section = ({ title, empty, children }) => { const arr = [].concat(children).flat().filter(Boolean); return <div style={{ marginTop: 10 }}><div className="meta" style={{ fontWeight: 700, fontSize: 11, letterSpacing: ".04em" }}>{title}</div>{arr.length ? arr : empty && <div className="meta" style={{ padding: "6px 0" }}>{empty}</div>}</div>; };
const Line = ({ a, b, badge, cls }) => <div className="task-row" style={{ padding: "7px 0" }}><div><div className="title" style={{ fontSize: 13 }}>{a}</div><div className="meta">{b}</div></div>{badge && <span className={`badge ${cls || ""}`}>{badge}</span>}</div>;
