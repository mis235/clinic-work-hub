import Icon from "../components/Icon.jsx";
import DateInput from "../components/DateInput.jsx";
import { useEffect, useState } from "react";
import { navItemsFor } from "../navItems.js";
import { api } from "../api.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";

const istMonth = () => new Date(Date.now() + 19800000).toISOString().slice(0, 7);
const shift = (month, n) => { const [y, m] = month.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return d.toISOString().slice(0, 7); };
const KIND = { birthday: ["Birthday", "accepted", "cake"], anniversary: ["Work anniversary", "done", "star"], event: ["", "in_progress", "flag"] };
const TYPE_LABEL = { holiday: "Holiday", festival: "Festival", important_date: "Important date", event: "Event" };

const prevLabel = (() => { const d = new Date(); d.setMonth(d.getMonth() - 1, 1); return d.toLocaleDateString("en-IN", { month: "long", year: "numeric" }); })();
function EomCard() {
  const [people, setPeople] = useState([]), [cur, setCur] = useState(null), [uid, setUid] = useState(""), [note, setNote] = useState(""), [msg, setMsg] = useState(""), [busy, setBusy] = useState(false);
  const load = () => api.eom().then((d) => setCur(d.current)).catch(() => {});
  useEffect(() => { load(); api.listRosterAll().then((l) => setPeople((l || []).filter((u) => u.active !== 0 && u.active !== false).sort((a, b) => a.name.localeCompare(b.name)))).catch(() => {}); }, []);
  async function save() {
    setBusy(true); setMsg("");
    try { await api.setEom({ userId: uid, note }); setMsg("Announced. Every staff dashboard now shows it, and everyone got a notification."); setUid(""); setNote(""); load(); } catch (e) { setMsg(e.message); }
    setBusy(false);
  }
  return (
    <div className="card" style={{ marginBottom: 16 }}>
      <div className="card-head"><div className="name icon-h"><Icon name="trophy" size={18} /> Employee of the Month · {prevLabel}</div>{cur && <span className="badge done">{cur.name} · {cur.label}</span>}</div>
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
        <select className="field" style={{ maxWidth: 260 }} value={uid} onChange={(e) => setUid(e.target.value)}>
          <option value="">Choose staff member</option>
          {people.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
        <input className="field" style={{ flex: "1 1 220px" }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A line about why (optional)" />
        <button className="btn btn-primary btn-sm" disabled={!uid || busy} onClick={save}>{busy ? "Announcing…" : "Announce"}</button>
      </div>
      {msg && <div className="meta" style={{ marginTop: 8 }}>{msg}</div>}
    </div>);
}

export default function EventsPage({ user, onLogout, onBack }) {
  const [month, setMonth] = useState(istMonth());
  const [data, setData] = useState(null);
  const [form, setForm] = useState(null); // null | {} (new) | item (edit)
  const [mobileOpen, setMobileOpen] = useState(false);
  const [err, setErr] = useState("");
  const [view, setView] = useState(null); // photo / video being viewed
  const [busyId, setBusyId] = useState("");
  const canManage = user.role === "admin" || !!user.isHr;

  const refresh = () => api.getEvents(month).then((d) => { setData(d); setErr(""); }).catch((e) => setErr(e.message));
  useEffect(() => { setData(null); refresh(); }, [month]);

  async function remove(it) {
    if (!window.confirm(`Delete "${it.title}"?`)) return;
    try { await api.deleteEvent(it.id); refresh(); } catch (e) { setErr(e.message); }
  }
  async function addMedia(it, files) {
    if (!files?.length) return; setBusyId(it.id); setErr("");
    try { await api.uploadEventMedia(it.id, files); await refresh(); } catch (e) { setErr(e.message); } finally { setBusyId(""); }
  }
  async function removeMedia(it, m) {
    if (!window.confirm("Remove this " + m.kind + "?")) return;
    try { await api.deleteEventMedia(it.id, m.id); refresh(); } catch (e) { setErr(e.message); }
  }
  const today = new Date(Date.now() + 19800000).toISOString().slice(0, 10);

  return (
    <div className="app-shell">
      <Sidebar items={navItemsFor(user)} active="Events"
        onSelect={(item) => item !== "Events" && onBack(item)}
        who={`${user.name} · ${user.role === "admin" ? "Admin" : "Manager"}`} onLogout={onLogout}
        mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="main">
        <MobileTopBar title="Events" onOpenMenu={() => setMobileOpen(true)} />
        <div className="page-head row">
          <div><h1>Events &amp; Culture</h1></div>
          {canManage && <button className="btn btn-primary btn-sm" onClick={() => setForm({})}>+ Add event</button>}
        </div>

        {canManage && <EomCard />}

        <div className="month-bar">
          <button className="btn btn-outline btn-sm" onClick={() => setMonth(shift(month, -1))} aria-label="Previous month">‹</button>
          <div className="month-name">{data?.label || "…"}</div>
          <button className="btn btn-outline btn-sm" onClick={() => setMonth(shift(month, 1))} aria-label="Next month">›</button>
          {month !== istMonth() && <button className="btn btn-ghost btn-sm" onClick={() => setMonth(istMonth())}>This month</button>}
        </div>

        {data && month === istMonth() && (() => {
          const soon = data.items.filter((it) => { const d = Math.round((new Date(`${month}-${String(it.day).padStart(2, "0")}T00:00:00Z`) - new Date(today + "T00:00:00Z")) / 86400000); return d >= 0 && d <= 7; });
          return soon.length ? <div className="card" style={{ borderLeft: "4px solid #be185d" }}><b>Today and the next 7 days</b>{soon.map((it, i) => <div key={i} className="meta" style={{ marginTop: 4 }}>{it.day} {new Date(`${month}-01T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })} · {it.title}</div>)}</div> : null;
        })()}
        {err && <div className="login-error" style={{ marginBottom: 10 }}>{err}</div>}
        {!data && !err && <div className="empty">Loading…</div>}
        {data && data.items.length === 0 && <div className="empty">Nothing in {data.label}.{canManage && " Use + Add event to add a festival or an important date."}</div>}

        {data && data.items.length > 0 && (
          <div className="card">
            {data.items.map((it, i) => {
              const [tag, tone, icon] = KIND[it.kind] || KIND.event;
              const date = `${month}-${String(it.day).padStart(2, "0")}`;
              const dateObj = new Date(date + "T00:00:00Z");
              const when = dateObj.toLocaleDateString("en-IN", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
              const diff = Math.round((dateObj - new Date(today + "T00:00:00Z")) / 86400000);
              const state = diff === 0 ? "Today" : diff === 1 ? "Tomorrow" : diff > 1 ? `In ${diff} days` : "Held";
              return (
                <div key={i} className="task-row event-row">
                  <div className={`event-day ${date === today ? "today" : ""}`} style={{ flexDirection: "column", lineHeight: 1.1 }}><b>{it.day}</b><span style={{ fontSize: 10 }}>{dateObj.toLocaleDateString("en-IN", { month: "short", timeZone: "UTC" })}</span></div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div className="title icon-h"><Icon name={icon} size={15} /> {it.title}</div>
                    <div className="meta">📅 {when} · <b style={{ color: diff === 0 ? "#be185d" : undefined }}>{state}</b></div>
                    <div className="meta">{it.kind === "event" ? TYPE_LABEL[it.eventType] + (it.yearly ? " · every year" : "") : tag}</div>
                  </div>
                  {it.kind === "event" && canManage && (
                    <div style={{ display: "flex", gap: 6, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      <label className="btn btn-outline btn-sm" style={{ cursor: "pointer" }}>{busyId === it.id ? "Uploading…" : "+ Photos / Videos"}
                        <input type="file" multiple accept="image/*,video/mp4,video/webm,video/quicktime" style={{ display: "none" }} disabled={busyId === it.id}
                          onChange={(e) => { addMedia(it, e.target.files); e.target.value = ""; }} /></label>
                      <button className="btn btn-ghost btn-sm" onClick={() => setForm(it)}>Edit</button>
                      <button className="btn btn-ghost btn-sm" onClick={() => remove(it)}>Delete</button>
                    </div>
                  )}
                  {it.kind === "event" && it.media?.length > 0 && (
                    <div style={{ flexBasis: "100%", display: "flex", gap: 8, flexWrap: "wrap", paddingLeft: 56, marginTop: 8 }}>
                      {it.media.map((m) => (
                        <div key={m.id} style={{ position: "relative", width: 96, height: 96, borderRadius: 12, overflow: "hidden", background: "#0f172a", cursor: "pointer", flexShrink: 0 }} onClick={() => setView(m)}>
                          {m.kind === "image" ? <img src={m.url} alt={m.name || ""} loading="lazy" style={{ width: "100%", height: "100%", objectFit: "cover" }} />
                            : <><video src={m.url + "#t=0.1"} preload="metadata" muted playsInline style={{ width: "100%", height: "100%", objectFit: "cover" }} /><span style={{ position: "absolute", inset: 0, display: "flex", alignItems: "center", justifyContent: "center", color: "#fff", fontSize: 26, textShadow: "0 1px 6px #000" }}>▶</span></>}
                          {canManage && <button aria-label="Remove" onClick={(e) => { e.stopPropagation(); removeMedia(it, m); }} style={{ position: "absolute", top: 4, right: 4, border: 0, borderRadius: 999, width: 22, height: 22, background: "rgba(0,0,0,.6)", color: "#fff", cursor: "pointer", lineHeight: "22px", padding: 0 }}>×</button>}
                        </div>))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {view && (
          <div className="modal-backdrop" onClick={() => setView(null)} style={{ background: "rgba(0,0,0,.85)" }}>
            <div onClick={(e) => e.stopPropagation()} style={{ maxWidth: "94vw", maxHeight: "90vh", display: "flex", flexDirection: "column", alignItems: "center", gap: 10 }}>
              {view.kind === "image" ? <img src={view.url} alt="" style={{ maxWidth: "94vw", maxHeight: "82vh", borderRadius: 12 }} />
                : <video src={view.url} controls autoPlay playsInline style={{ maxWidth: "94vw", maxHeight: "82vh", borderRadius: 12 }} />}
              <button className="btn btn-light" onClick={() => setView(null)}>Close</button>
            </div>
          </div>)}
        {form && <EventForm item={form} month={month} onClose={() => setForm(null)}
          onSave={async (p) => { try { form.id ? await api.updateEvent(form.id, p) : await api.addEvent(p); setForm(null); refresh(); } catch (e) { setErr(e.message); setForm(null); } }} />}
      </div>
    </div>
  );
}

function EventForm({ item, month, onClose, onSave }) {
  const edit = !!item.id;
  const [title, setTitle] = useState(item.title || "");
  const [eventType, setEventType] = useState(item.eventType || "festival");
  const [date, setDate] = useState(item.eventDate ? (item.eventDate.length === 5 ? `${month.slice(0, 4)}-${item.eventDate}` : item.eventDate) : `${month}-01`);
  const [yearly, setYearly] = useState(edit ? !!item.yearly : true);
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()}>
        <h3>{edit ? "Edit event" : "Add an event"}</h3>
        <label className="field-label">Title</label>
        <input className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. Diwali" />
        <label className="field-label">Type</label>
        <select className="field" value={eventType} onChange={(e) => setEventType(e.target.value)}>
          <option value="holiday">Holiday</option>
          <option value="festival">Festival</option>
          <option value="important_date">Important date</option>
          <option value="event">Clinic event</option>
        </select>
        <label className="field-label">Date</label>
        <DateInput className="field"  value={date} onChange={(e) => setDate(e.target.value)} />
        <label style={{ display: "flex", gap: 8, alignItems: "center", marginTop: 12, fontSize: 13.5 }}>
          <input type="checkbox" checked={yearly} onChange={(e) => setYearly(e.target.checked)} /> Repeat every year
        </label>
        <div className="actions">
          <button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={!title.trim() || !date} onClick={() => onSave({ title, eventType, eventDate: yearly ? date.slice(5) : date })}>{edit ? "Save" : "Add"}</button>
        </div>
      </div>
    </div>
  );
}
