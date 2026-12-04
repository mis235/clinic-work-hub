import { useEffect, useMemo, useRef, useState } from "react";
import { navItemsFor } from "../navItems.js";
import { api } from "../api.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";
import TemplateStudio from "../components/TemplateStudio.jsx";

const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const page = (title, text) => `<html><head><meta charset="utf-8"><title>${esc(title)}</title><style>body{font-family:Arial,sans-serif;font-size:13px;line-height:1.7;margin:40px}pre{white-space:pre-wrap;font-family:inherit}</style></head><body><pre>${esc(text)}</pre></body></html>`;

export default function OfferLettersPage({ user, onLogout, onBack }) {
  const [letters, setLetters] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [roster, setRoster] = useState([]);
  const [toast, setToast] = useState("");
  const [shown, setShown] = useState(null);      // the letter on screen: { name, text }
  const [advanced, setAdvanced] = useState(false);
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 4500); };
  const viewRef = useRef(null);

  const refresh = () => api.listOfferLetters().then(setLetters).catch(() => setLetters([]));
  useEffect(() => { refresh(); api.listCompanies().then(setCompanies).catch(() => {}); api.listRosterFull().then(setRoster).catch(() => {}); }, []);
  const show = (s) => { setShown(s); setTimeout(() => viewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };

  return (
    <div className="app-shell">
      <Sidebar items={navItemsFor(user)} active="HR"
        onSelect={(item) => item !== "HR" && onBack(item)}
        who={`${user.name} · Admin`} onLogout={onLogout}
        mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="main">
        <MobileTopBar title="HR — Offer Letters" onOpenMenu={() => setMobileOpen(true)} />
        <div className="page-head"><h1>Offer Letters</h1></div>

        <CreateLetter roster={roster} flash={flash} onCreated={(s) => { refresh(); show(s); }} />

        <div ref={viewRef}>{shown && <LetterView letter={shown} onClose={() => setShown(null)} flash={flash} />}</div>

        <div className="section-head" style={{ marginTop: 24 }}><h2 style={{ fontSize: 15 }}>Letters created{letters?.length ? ` (${letters.length})` : ""}</h2></div>
        {letters === null && <div className="empty">Loading…</div>}
        {letters?.length === 0 && <div className="empty">No offer letters yet. Fill the form above and press Create letter.</div>}
        {letters?.map((l) => (
          <div key={l.id} className="card" style={{ padding: "12px 16px" }}>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
              <div>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{l.candidate_name}</div>
                <div className="meta">{l.role_title}{l.department ? ` · ${l.department}` : ""}{l.created_at ? ` · ${String(l.created_at).slice(0, 10)}` : ""}</div>
              </div>
              <button className="btn btn-outline btn-sm" onClick={() => show({ name: l.candidate_name, text: l.body_text })}>Open</button>
            </div>
          </div>
        ))}

        <div className="card" style={{ marginTop: 18 }}>
          <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", cursor: "pointer" }} onClick={() => setAdvanced((x) => !x)}>
            <div><b>Word templates</b><div className="meta">Only if you want letters in your own Word design, for many people at once.</div></div>
            <span className="btn btn-ghost btn-sm">{advanced ? "Hide" : "Open"}</span>
          </div>
        </div>
        {advanced && <TemplateStudio kind="offer_letter" companies={companies} roster={roster} flash={flash} />}
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}

function CreateLetter({ roster, flash, onCreated }) {
  const staff = useMemo(() => [...(roster || [])].filter((u) => u.active !== 0 && u.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))), [roster]);
  const blank = { who: "", name: "", role: "", department: "", salary: "", retained: "", start: "", hours: "9:00 AM to 6:30 PM (Monday to Saturday)", address: "", duties: "" };
  const [f, setF] = useState(blank);
  const [more, setMore] = useState(false), [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  function pickWho(id) {
    const u = staff.find((s) => s.id === id);
    setF((x) => ({ ...x, who: id, name: u ? u.name : x.who ? "" : x.name, role: u?.designation || x.role, department: u?.department || x.department }));
  }
  const name = f.name.trim(), ready = name && f.role.trim();
  async function create() {
    setBusy(true);
    try {
      const body = { candidateName: name, roleTitle: f.role.trim(), department: f.department.trim(), salaryText: f.salary, startDate: f.start, address: f.address, retained: f.retained, hours: f.hours, duties: f.duties, userId: f.who || undefined };
      const r = await api.createOfferLetter(body);
      flash("Offer letter created."); onCreated({ name, text: r.bodyText }); setF(blank);
    } catch (e) { flash(e.message || "Could not create the letter"); }
    setBusy(false);
  }
  const L = ({ t, children }) => <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600 }}>{t}{children}</label>;
  return (
    <div className="card">
      <div className="card-head"><div><span className="name">Create a new offer letter</span><div className="meta">Fill the boxes and press Create letter. You can print it or download it right after.</div></div></div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14 }}>
        <L t="1. Who is it for?">
          <select className="field" value={f.who} onChange={(e) => pickWho(e.target.value)}>
            <option value="">New person (not in the app yet)</option>
            {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>
        </L>
        <L t="Name on the letter"><input className="field" value={f.name} disabled={!!f.who} onChange={(e) => set("name", e.target.value)} placeholder="Full name" /></L>
        <L t="2. Job role"><input className="field" value={f.role} onChange={(e) => set("role", e.target.value)} placeholder="e.g. Therapist" /></L>
        <L t="Department"><input className="field" value={f.department} onChange={(e) => set("department", e.target.value)} placeholder="e.g. Skin" /></L>
        <L t="3. Salary per month (₹)"><input className="field" inputMode="numeric" value={f.salary} onChange={(e) => set("salary", e.target.value)} placeholder="e.g. 20000" /></L>
        <L t="Joining date"><input className="field" type="date" value={f.start} onChange={(e) => set("start", e.target.value)} /></L>
      </div>
      <div style={{ margin: "12px 0 4px" }}><span className="link" style={{ cursor: "pointer" }} onClick={() => setMore((x) => !x)}>{more ? "Hide extra details" : "Extra details (hours, retained amount, duties, address)"}</span></div>
      {more && (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(240px, 1fr))", gap: 14, marginTop: 8 }}>
          <L t="Working hours"><input className="field" value={f.hours} onChange={(e) => set("hours", e.target.value)} /></L>
          <L t="Amount kept back each month (₹)"><input className="field" inputMode="numeric" value={f.retained} onChange={(e) => set("retained", e.target.value)} placeholder="optional" /></L>
          <L t="Person's address"><textarea className="field" rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} placeholder="optional" /></L>
          <L t="Job duties (one per line)"><textarea className="field" rows={3} value={f.duties} onChange={(e) => set("duties", e.target.value)} placeholder="Leave empty to use the standard duties" /></L>
        </div>)}
      <div style={{ marginTop: 16, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-primary" disabled={!ready || busy} onClick={create}>{busy ? "Creating…" : "Create letter"}</button>
        {!ready && <span className="meta">Fill the name and the job role to continue.</span>}
        {f.who && <span className="meta">The person will also see it in their own app.</span>}
      </div>
    </div>
  );
}

function LetterView({ letter, onClose, flash }) {
  const file = (letter.name || "offer-letter").replace(/[^\w]+/g, "-");
  function print() {
    const w = window.open("", "_blank");
    if (!w) return flash("Allow pop-ups for this site to print.");
    w.document.write(page(`Offer letter - ${letter.name}`, letter.text)); w.document.close(); w.focus(); setTimeout(() => w.print(), 300);
  }
  function word() {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿", page(`Offer letter - ${letter.name}`, letter.text)], { type: "application/msword" }));
    a.download = `Offer-letter-${file}.doc`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  async function copy() { try { await navigator.clipboard.writeText(letter.text); flash("Copied."); } catch { flash("Could not copy."); } }
  return (
    <div className="card" style={{ marginTop: 14, borderColor: "var(--primary)" }}>
      <div className="card-head" style={{ gap: 8, flexWrap: "wrap" }}>
        <div><span className="name">Offer letter · {letter.name}</span></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" onClick={print}>Print / Save as PDF</button>
          <button className="btn btn-outline btn-sm" onClick={word}>Download Word</button>
          <button className="btn btn-outline btn-sm" onClick={copy}>Copy</button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        </div>
      </div>
      <pre style={{ whiteSpace: "pre-wrap", fontFamily: "inherit", fontSize: 13, lineHeight: 1.7, background: "#fff", border: "1px solid var(--line)", borderRadius: 14, padding: 22, margin: 0, maxHeight: 520, overflowY: "auto" }}>{letter.text}</pre>
    </div>
  );
}
