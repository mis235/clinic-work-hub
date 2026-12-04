import { useEffect, useMemo, useRef, useState } from "react";
import { navItemsFor } from "../navItems.js";
import { api } from "../api.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";
import TemplateStudio from "../components/TemplateStudio.jsx";

const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const withLogo = (html) => String(html || "").replace(/__LH__/g, `${window.location.origin}/letterhead.png`);
const fromText = (t) => `<html><body style="font-family:Times New Roman,serif;padding:24px;line-height:1.6"><pre style="white-space:pre-wrap;font-family:inherit">${esc(t)}</pre></body></html>`;
const SAMPLE = { candidateName: "Gracy Thaimei", roleTitle: "Therapist", department: "Therapy", address: "Gangluan-IV, Luwanglong Khullen,\nTamenglong, Manipur - 795126", gross: "22000", retention: "2000", startDate: "2026-09-02", payoutDay: "10", probation: "3", hours: "9:30 AM to 7:00 PM (Monday to Saturday)", duties: "" };

export default function OfferLettersPage({ user, onLogout, onBack }) {
  const [tab, setTab] = useState("create");
  const [letters, setLetters] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [companies, setCompanies] = useState([]);
  const [roster, setRoster] = useState([]);
  const [toast, setToast] = useState("");
  const [shown, setShown] = useState(null);      // the letter on screen: { name, html }
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 4500); };
  const viewRef = useRef(null);

  const refresh = () => api.listOfferLetters().then(setLetters).catch(() => setLetters([]));
  useEffect(() => { refresh(); api.listCompanies().then(setCompanies).catch(() => {}); api.listRosterFull().then(setRoster).catch(() => {}); }, []);
  const show = (s) => { setShown(s); setTimeout(() => viewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); };
  const open = (l) => show({ name: l.candidate_name, html: l.body_html || fromText(l.body_text) });
  const Pill = ({ k, children }) => <button className={`pill ${tab === k ? "active" : ""}`} onClick={() => setTab(k)}>{children}</button>;

  return (
    <div className="app-shell">
      <Sidebar items={navItemsFor(user)} active="HR"
        onSelect={(item) => item !== "HR" && onBack(item)}
        who={`${user.name} · Admin`} onLogout={onLogout}
        mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <div className="main">
        <MobileTopBar title="HR — Offer Letters" onOpenMenu={() => setMobileOpen(true)} />
        <div className="page-head"><h1>Offer Letters</h1></div>
        <div className="pill-row">
          <Pill k="create">Create letter</Pill>
          <Pill k="template">Letter template</Pill>
          <Pill k="list">Created letters{letters?.length ? ` (${letters.length})` : ""}</Pill>
          <Pill k="word">Word files</Pill>
        </div>

        {tab === "create" && <CreateLetter roster={roster} flash={flash} onCreated={(s) => { refresh(); show(s); }} />}
        <div ref={viewRef}>{shown && tab !== "template" && <LetterView letter={shown} onClose={() => setShown(null)} flash={flash} />}</div>

        {tab === "template" && <TemplateEditor flash={flash} />}

        {tab === "list" && (<>
          {letters === null && <div className="empty">Loading…</div>}
          {letters?.length === 0 && <div className="empty">No offer letters yet. Open "Create letter" to make the first one.</div>}
          {letters?.map((l) => (
            <div key={l.id} className="card" style={{ padding: "12px 16px" }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", gap: 10 }}>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 14 }}>{l.candidate_name}</div>
                  <div className="meta">{l.role_title}{l.department ? ` · ${l.department}` : ""}{l.created_at ? ` · ${String(l.created_at).slice(0, 10)}` : ""}</div>
                </div>
                <button className="btn btn-outline btn-sm" onClick={() => open(l)}>Open</button>
              </div>
            </div>))}
        </>)}

        {tab === "word" && (<>
          <div className="meta" style={{ margin: "4px 0 10px" }}>Use this only if you have your own Word design with {"{{placeholders}}"} and want letters for many people at once.</div>
          <TemplateStudio kind="offer_letter" companies={companies} roster={roster} flash={flash} />
        </>)}
        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}

function CreateLetter({ roster, flash, onCreated }) {
  const staff = useMemo(() => [...(roster || [])].filter((u) => u.active !== 0 && u.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))), [roster]);
  const blank = { who: "", name: "", role: "", department: "", gross: "", retention: "", payoutDay: "10", probation: "3", start: "", letterDate: today(), hours: "9:30 AM to 7:00 PM (Monday to Saturday)", address: "", duties: "" };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  function pickWho(id) {
    const u = staff.find((s) => s.id === id);
    setF((x) => ({ ...x, who: id, name: u ? u.name : "", role: u?.designation || x.role, department: u?.department || x.department }));
  }
  const num = (v) => Number(String(v).replace(/[^\d.]/g, "")) || 0;
  const net = num(f.gross) - num(f.retention);
  const name = f.name.trim(), ready = name && f.role.trim() && num(f.gross) > 0;
  async function create() {
    setBusy(true);
    try {
      const r = await api.createOfferLetter({ candidateName: name, roleTitle: f.role.trim(), department: f.department.trim(), gross: f.gross, retention: f.retention, payoutDay: f.payoutDay, probation: f.probation, startDate: f.start, letterDate: f.letterDate, hours: f.hours, address: f.address, duties: f.duties, userId: f.who || undefined });
      flash("Offer letter created."); onCreated({ name, html: r.html || fromText(r.bodyText) }); setF({ ...blank });
    } catch (e) { flash(e.message || "Could not create the letter"); }
    setBusy(false);
  }
  const L = ({ t, children, hint }) => <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, alignContent: "start" }}>{t}{children}{hint && <span className="meta" style={{ fontWeight: 400 }}>{hint}</span>}</label>;
  const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 14, alignItems: "start" };
  return (
    <div className="card">
      <div className="card-head"><div><span className="name">Create a new offer letter</span><div className="meta">The letter is made from your Letter template. Fill the boxes and press Create letter.</div></div></div>
      <div className="meta" style={{ fontWeight: 700, margin: "2px 0 8px" }}>Person</div>
      <div style={grid}>
        <L t="Staff member"><select className="field" value={f.who} onChange={(e) => pickWho(e.target.value)}>
          <option value="">New person (not in the app yet)</option>
          {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select></L>
        <L t="Name on the letter"><input className="field" value={f.name} disabled={!!f.who} onChange={(e) => set("name", e.target.value)} placeholder="Full name" /></L>
        <L t="Job role"><input className="field" value={f.role} onChange={(e) => set("role", e.target.value)} placeholder="e.g. Therapist" /></L>
        <L t="Department"><input className="field" value={f.department} onChange={(e) => set("department", e.target.value)} placeholder="e.g. Therapy" /></L>
        <L t="Address (optional)"><textarea className="field" rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} /></L>
      </div>
      <div className="meta" style={{ fontWeight: 700, margin: "16px 0 8px" }}>Salary and dates</div>
      <div style={grid}>
        <L t="Gross salary per month (₹)"><input className="field" inputMode="numeric" value={f.gross} onChange={(e) => set("gross", e.target.value)} placeholder="e.g. 22000" /></L>
        <L t="Retention bonus per month (₹)" hint="Leave empty if none. The bonus lines are then left out of the letter."><input className="field" inputMode="numeric" value={f.retention} onChange={(e) => set("retention", e.target.value)} placeholder="e.g. 2000" /></L>
        <L t="Net salary per month (₹)" hint="Gross minus retention bonus. Worked out for you."><input className="field" value={num(f.gross) ? net.toLocaleString("en-IN") : ""} disabled /></L>
        <L t="Joining date"><input className="field" type="date" value={f.start} onChange={(e) => set("start", e.target.value)} /></L>
        <L t="Letter date"><input className="field" type="date" value={f.letterDate} onChange={(e) => set("letterDate", e.target.value)} /></L>
        <L t="Salary paid on day"><input className="field" inputMode="numeric" value={f.payoutDay} onChange={(e) => set("payoutDay", e.target.value)} /></L>
        <L t="Probation (months)"><input className="field" inputMode="numeric" value={f.probation} onChange={(e) => set("probation", e.target.value)} /></L>
        <L t="Working hours"><input className="field" value={f.hours} onChange={(e) => set("hours", e.target.value)} /></L>
      </div>
      <div className="meta" style={{ fontWeight: 700, margin: "16px 0 8px" }}>Job duties</div>
      <L t="One duty per line" hint="Leave empty to use the standard duties."><textarea className="field" rows={4} value={f.duties} onChange={(e) => set("duties", e.target.value)} placeholder={"Perform skin, hair, and aesthetic treatments according to clinic protocols\nAssist with patient consultations"} /></L>
      <div style={{ marginTop: 16, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-primary" disabled={!ready || busy} onClick={create}>{busy ? "Creating…" : "Create letter"}</button>
        {!ready && <span className="meta">Fill the name, job role and gross salary to continue.</span>}
        {f.who && <span className="meta">The person will also see it in their own app.</span>}
      </div>
    </div>
  );
}

function Frame({ html, height }) {
  return <iframe title="Offer letter" srcDoc={withLogo(html)} style={{ width: "100%", height, border: "1px solid var(--line)", borderRadius: 14, background: "#fff" }} />;
}

function LetterView({ letter, onClose, flash }) {
  const ref = useRef(null);
  const file = (letter.name || "offer-letter").replace(/[^\w]+/g, "-");
  const print = () => { try { ref.current.contentWindow.focus(); ref.current.contentWindow.print(); } catch { flash("Could not open the print window."); } };
  function word() {
    const doc = withLogo(letter.html).replace("<html>", '<html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:w="urn:schemas-microsoft-com:office:word">');
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿", doc], { type: "application/msword" }));
    a.download = `Offer-letter-${file}.doc`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }
  return (
    <div className="card" style={{ marginTop: 14, borderColor: "var(--primary)" }}>
      <div className="card-head" style={{ gap: 8, flexWrap: "wrap" }}>
        <div><span className="name">Offer letter · {letter.name}</span></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" onClick={print}>Print / Save as PDF</button>
          <button className="btn btn-outline btn-sm" onClick={word}>Download Word</button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        </div>
      </div>
      <iframe ref={ref} title="Offer letter" srcDoc={withLogo(letter.html)} style={{ width: "100%", height: "72vh", border: "1px solid var(--line)", borderRadius: 14, background: "#fff" }} />
      <div className="meta" style={{ marginTop: 8 }}>To get a PDF: press Print / Save as PDF, then choose "Save as PDF" as the printer.</div>
    </div>
  );
}

function TemplateEditor({ flash }) {
  const [text, setText] = useState(null), [orig, setOrig] = useState(""), [isDefault, setIsDefault] = useState(true), [fields, setFields] = useState([]);
  const [html, setHtml] = useState(""), [busy, setBusy] = useState(false), [help, setHelp] = useState(false);
  const area = useRef(null), fileRef = useRef(null);
  useEffect(() => { api.offerTemplate().then((t) => { setText(t.text); setOrig(t.text); setIsDefault(t.isDefault); setFields(t.placeholders); }).catch((e) => flash(e.message)); }, []);
  useEffect(() => {
    if (text === null) return;
    const h = setTimeout(() => api.previewOfferTemplate(text, SAMPLE).then((r) => setHtml(r.html)).catch(() => {}), 500);
    return () => clearTimeout(h);
  }, [text]);
  const dirty = text !== null && text !== orig;
  function insert(tok) {
    const el = area.current; if (!el) return;
    const a = el.selectionStart ?? text.length, b = el.selectionEnd ?? text.length;
    setText(text.slice(0, a) + tok + text.slice(b));
    setTimeout(() => { el.focus(); el.selectionStart = el.selectionEnd = a + tok.length; }, 0);
  }
  async function save() { setBusy(true); try { await api.saveOfferTemplate(text); setOrig(text); setIsDefault(false); flash("Template saved. New letters will use it."); } catch (e) { flash(e.message); } setBusy(false); }
  async function reset() {
    if (!window.confirm("Go back to the standard letter? Your edited template will be removed. Letters already created are not changed.")) return;
    try { const r = await api.resetOfferTemplate(); setText(r.text); setOrig(r.text); setIsDefault(true); flash("Standard letter restored."); } catch (e) { flash(e.message); }
  }
  async function importFile(e) {
    const file = e.target.files?.[0]; e.target.value = ""; if (!file) return;
    if (!window.confirm("Replace the whole template on screen with this file? Nothing is saved until you press Save template.")) return;
    try { const fd = new FormData(); fd.append("file", file); const r = await api.importOfferTemplate(fd); setText(r.text); flash("File loaded. Check it, add the {{placeholders}}, then press Save template."); } catch (e2) { flash(e2.message); }
  }
  if (text === null) return <div className="empty">Loading…</div>;
  return (
    <div className="card">
      <div className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
        <div><span className="name">Letter template</span><div className="meta">{isDefault ? "This is the clinic's standard letter." : "You are using your own edited template."} Every new letter is made from it.</div></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" disabled={!dirty || busy} onClick={save}>{busy ? "Saving…" : dirty ? "Save template" : "Saved"}</button>
          <button className="btn btn-outline btn-sm" onClick={() => fileRef.current?.click()}>Replace with a file…</button>
          <input ref={fileRef} type="file" accept=".docx,.txt,.md" style={{ display: "none" }} onChange={importFile} />
          {!isDefault && <button className="btn btn-ghost btn-sm" onClick={reset}>Back to standard</button>}
        </div>
      </div>
      <div className="meta" style={{ marginBottom: 6 }}>Click a name to put it into the letter where your cursor is. It is replaced by the real details for each person.</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {fields.map((p) => <button key={p.key} type="button" className="btn btn-outline btn-sm" onClick={() => insert(`{{${p.key}}}`)}>{p.label}</button>)}
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => insert("\n---\n")}>New page</button>
        <button type="button" className="btn btn-ghost btn-sm" onClick={() => insert("\n## ")}>Numbered heading</button>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 14 }}>
        <div>
          <div className="meta" style={{ fontWeight: 700, marginBottom: 4 }}>Edit the letter</div>
          <textarea ref={area} className="field" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} style={{ width: "100%", height: "70vh", fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 12.5, lineHeight: 1.55, resize: "vertical" }} />
        </div>
        <div>
          <div className="meta" style={{ fontWeight: 700, marginBottom: 4 }}>How it will look (with sample details)</div>
          <Frame html={html || "<html><body style='font-family:sans-serif;color:#888;padding:20px'>Loading…</body></html>"} height="70vh" />
        </div>
      </div>
      <div style={{ marginTop: 10 }}><span className="link" style={{ cursor: "pointer" }} onClick={() => setHelp((x) => !x)}>{help ? "Hide" : "Show"} how to write the letter</span></div>
      {help && (
        <div className="meta" style={{ marginTop: 6, lineHeight: 1.8 }}>
          <div><b>{"{{name}}"}</b> is replaced by the real detail (see the buttons above).</div>
          <div><b># Heading</b> makes a centred heading. <b>## Heading</b> makes a numbered heading (1, 2, 3…).</div>
          <div><b>- text</b> makes a bullet. Two spaces then <b>- text</b> makes a smaller bullet under it.</div>
          <div><b>**text**</b> makes bold text. <b>__text__</b> makes underlined text.</div>
          <div><b>---</b> on its own line starts a new page. <b>[[gap]]</b> leaves a blank space for the signature.</div>
          <div><b>[[if retention]]</b> … <b>[[/if]]</b> keeps those lines only when a retention bonus is filled in.</div>
          <div>The clinic letterhead is added at the top of every page by itself.</div>
        </div>)}
    </div>
  );
}
