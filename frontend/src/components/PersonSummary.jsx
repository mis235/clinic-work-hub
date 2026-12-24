import { useEffect, useState } from "react";
import { api } from "../api.js";
import DateInput, { fmtDate } from "./DateInput.jsx";

const hm = (m) => (m ? `${Math.floor(m / 60)} h ${String(m % 60).padStart(2, "0")} min` : "–");
const NAMES = { P: "Present", L: "Late", H: "Half day", LV: "Leave", A: "Absent", W: "Week off", HO: "Holiday" };
const iso = (d) => d.toISOString().slice(0, 10);

/** One person's attendance over any date range: counts, late arrivals (Mondays kept apart), extra time, and every day. */
export default function PersonSummary({ person, month, today, onClose }) {
  const first = month + "-01", last = iso(new Date(Date.UTC(+month.slice(0, 4), +month.slice(5, 7), 0)));
  const [from, setFrom] = useState(first), [to, setTo] = useState(last > today ? today : last), [d, setD] = useState(null), [err, setErr] = useState("");
  useEffect(() => { if (!from || !to) return; setD(null); setErr(""); api.attendancePerson(person.id, from, to).then(setD).catch((e) => setErr(e.message)); }, [person.id, from, to]);
  const pick = (a, b) => { setFrom(a); setTo(b > today ? today : b); };
  const thisMonth = () => pick(today.slice(0, 8) + "01", today);
  const lastMonth = () => { const x = new Date(today.slice(0, 8) + "01T00:00:00Z"); const e = new Date(x - 864e5); pick(iso(new Date(Date.UTC(e.getUTCFullYear(), e.getUTCMonth(), 1))), iso(e)); };
  const t = d?.totals;
  const box = (label, value, sub, tone) => <div className="card" style={{ margin: 0, padding: 12 }}><div className="meta">{label}</div><div className="title" style={{ fontSize: 22, color: tone }}>{value}</div>{sub && <div className="meta">{sub}</div>}</div>;
  const late = (k) => (k.days ? `${k.days} day${k.days === 1 ? "" : "s"} · ${hm(k.minutes)} in total` : "None");
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" style={{ maxWidth: 860, width: "96vw", maxHeight: "92vh", overflow: "auto" }} onClick={(e) => e.stopPropagation()}>
        <div className="row" style={{ justifyContent: "space-between" }}>
          <div><div className="title" style={{ fontSize: 18 }}>{person.name}</div><div className="meta">{[person.designation, person.department].filter(Boolean).join(" · ")}</div></div>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        </div>
        <div className="row" style={{ gap: 8, flexWrap: "wrap", margin: "12px 0" }}>
          <span className="meta">From</span><DateInput className="field" style={{ width: 130 }} value={from} max={today} onChange={(e) => e.target.value && setFrom(e.target.value)} />
          <span className="meta">To</span><DateInput className="field" style={{ width: 130 }} value={to} max={today} onChange={(e) => e.target.value && setTo(e.target.value)} />
          <button className="btn btn-outline btn-sm" onClick={thisMonth}>This month</button>
          <button className="btn btn-outline btn-sm" onClick={lastMonth}>Last month</button>
        </div>
        {err && <div className="alert">{err}</div>}
        {!d && !err && <div className="empty">Loading…</div>}
        {t && (
          <>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(130px,1fr))", gap: 10 }}>
              {box("Present", t.present, t.late ? `of which ${t.late} late` : "", "#15803d")}
              {box("Late arrivals", t.lateMon.days + t.lateOther.days, "", "#b45309")}
              {box("Half days", t.half)}
              {box("Leave", t.leave)}
              {box("Absent", t.absent, "", t.absent ? "#b91c1c" : undefined)}
              {box("Week off / holiday", t.weekoff + t.holiday)}
            </div>
            <div className="card" style={{ marginTop: 12 }}>
              <div className="title">Late arrivals</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 10, marginTop: 6 }}>
                <div><div className="meta">Mondays</div><b>{late(t.lateMon)}</b></div>
                <div><div className="meta">Other days (Tue – Sat)</div><b>{late(t.lateOther)}</b></div>
                <div><div className="meta">Late, but completed the full shift</div><b>{t.lateButCompleted ? `${t.lateButCompleted} day${t.lateButCompleted === 1 ? "" : "s"}` : "None"}</b></div>
              </div>
            </div>
            <div className="card" style={{ marginTop: 12 }}>
              <div className="title">Extra time</div>
              <div className="meta">Time worked beyond the shift length (shown when it is 15 minutes or more).</div>
              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(240px,1fr))", gap: 10, marginTop: 6 }}>
                <div><div className="meta">Total extra time</div><b>{hm(t.extraMinutes)}</b></div>
                <div><div className="meta">Total hours worked</div><b>{hm(t.workedMinutes)}</b></div>
                <div><div className="meta">Extra days (week off / holiday)</div><b>{t.extraDays || "None"}</b></div>
              </div>
            </div>
            <div className="card" style={{ marginTop: 12, padding: 0, overflowX: "auto" }}>
              <table style={{ width: "100%", borderCollapse: "collapse", textAlign: "left", fontSize: 13 }}>
                <thead><tr className="meta"><th style={{ padding: "8px 10px" }}>Date</th><th>Status</th><th>Shift</th><th>In</th><th>Out</th><th>Worked</th><th>Remark</th></tr></thead>
                <tbody>
                  {d.days.map((x) => (
                    <tr key={x.date} style={{ borderTop: "1px solid rgba(0,0,0,.07)", background: x.monday && x.lateMin ? "rgba(180,83,9,.07)" : undefined }}>
                      <td style={{ padding: "7px 10px", whiteSpace: "nowrap" }}>{fmtDate(x.date)} <span className="meta">{x.weekday}</span></td>
                      <td>{NAMES[x.status] || x.status}</td>
                      <td className="meta">{x.shift}</td><td>{x.inTime || "–"}</td><td>{x.outTime || "–"}</td><td>{hm(x.workedMin)}</td>
                      <td>{[x.lateMin ? `Late ${x.lateMin} min${x.monday ? " (Monday)" : ""}` : "", x.completed ? "completed the full shift" : "", x.extraMin ? `Extra ${hm(x.extraMin)}` : "", x.note, x.reason ? `Reason: ${x.reason}` : ""].filter(Boolean).join(" · ")}</td>
                    </tr>
                  ))}
                  {!d.days.length && <tr><td colSpan={7} className="empty">No attendance in this range.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
