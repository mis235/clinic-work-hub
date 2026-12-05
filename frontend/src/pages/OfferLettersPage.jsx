import { useEffect, useMemo, useRef, useState } from "react";
import { navItemsFor } from "../navItems.js";
import { api } from "../api.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";

const today = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const dmy = (d) => { const m = String(d || "").match(/^(\d{4})-(\d{2})-(\d{2})/); return m ? `${m[3]}/${m[2]}/${m[1]}` : ""; };
const parseDmy = (t) => { const m = String(t).trim().match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/); if (!m) return ""; const d = new Date(Date.UTC(+m[3], +m[2] - 1, +m[1])); return d.getUTCDate() === +m[1] && d.getUTCMonth() === +m[2] - 1 ? `${m[3]}-${String(m[2]).padStart(2, "0")}-${String(m[1]).padStart(2, "0")}` : ""; };
// A date box that always reads day/month/year (dd/mm/yyyy), whatever the phone or computer language.
function DateField({ value, onChange, placeholder = "dd/mm/yyyy" }) {
  const [t, setT] = useState(dmy(value));
  useEffect(() => { if (value !== parseDmy(t)) setT(dmy(value)); }, [value]);
  const bad = t && !parseDmy(t);
  return <input className="field" inputMode="numeric" placeholder={placeholder} maxLength={10} value={t} style={bad ? { borderColor: "var(--red, #d33)" } : null}
    onChange={(e) => { let v = e.target.value.replace(/[^\d/]/g, ""); if (/^\d{2}$|^\d{2}\/\d{2}$/.test(v) && v.length > t.length) v += "/"; setT(v); onChange(parseDmy(v)); }} />;
}
const esc = (s) => String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const withLogo = (html) => String(html || "").replace(/__LH__/g, `${window.location.origin}/letterhead.png`);
const fromText = (t) => `<html><body style="font-family:Times New Roman,serif;padding:24px;line-height:1.6"><pre style="white-space:pre-wrap;font-family:inherit">${esc(t)}</pre></body></html>`;
const SAMPLE = { candidateName: "Gracy Thaimei", roleTitle: "Therapist", department: "Therapy", address: "Gangluan-IV, Luwanglong Khullen,\nTamenglong, Manipur - 795126", gross: "22000", retention: "2000", startDate: "2026-09-02", payoutDay: "10", probation: "3", hours: "9:30 AM to 7:00 PM (Monday to Saturday)", duties: "" };

export default function OfferLettersPage({ user, onLogout, onBack }) {
  const [tab, setTab] = useState("create");
  const [letters, setLetters] = useState(null);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [roster, setRoster] = useState([]);
  const [toast, setToast] = useState("");
  const [shown, setShown] = useState(null);      // the letter on screen: { name, html }
  const [tpl, setTpl] = useState("");
  const flash = (m) => { setToast(m); setTimeout(() => setToast(""), 4500); };
  const viewRef = useRef(null);

  const refresh = () => api.listOfferLetters().then(setLetters).catch(() => setLetters([]));
  useEffect(() => { refresh(); api.listRosterFull().then(setRoster).catch(() => {}); }, []);
  useEffect(() => { if (tab === "create") api.offerTemplate().then((t) => setTpl(t.text)).catch(() => {}); }, [tab]);
  const show = (s) => { setShown(s); setTimeout(() => viewRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 60); };
  const open = (l) => show({ name: l.candidate_name, html: l.body_html || fromText(l.body_text), id: l.id, markup: l.body_markup || "" });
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
        </div>

        {tab === "create" && <CreateLetter roster={roster} letters={letters} tpl={tpl} flash={flash} onCreated={(s) => { refresh(); show(s); }} />}
        <div ref={viewRef}>{shown && tab !== "template" && <LetterView letter={shown} onClose={() => setShown(null)} flash={flash} />}</div>

        {tab === "template" && <TemplateEditor flash={flash} />}

        {tab === "list" && <LetterTable letters={letters} onOpen={open} onChanged={() => { refresh(); setShown(null); }} flash={flash} />}

        {toast && <div className="toast">{toast}</div>}
      </div>
    </div>
  );
}

function LetterTable({ letters, onOpen, onChanged, flash }) {
  const [q, setQ] = useState(""), [sel, setSel] = useState(new Set()), [busy, setBusy] = useState(false);
  if (letters === null) return <div className="empty">Loading…</div>;
  const rows = letters.filter((l) => !q.trim() || `${l.candidate_name} ${l.role_title}`.toLowerCase().includes(q.trim().toLowerCase()));
  const toggle = (id) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const allOn = rows.length > 0 && rows.every((l) => sel.has(l.id));
  async function remove(ids, label) {
    if (!window.confirm(`Remove ${label}? This cannot be undone. Letters uploaded in Staff Profiles are not affected.`)) return;
    setBusy(true);
    try { const r = await api.removeOfferLetters(ids); flash(`${r.removed} letter${r.removed === 1 ? "" : "s"} removed.`); setSel(new Set()); onChanged(); } catch (e) { flash(e.message); }
    setBusy(false);
  }
  return (
    <div className="card" style={{ overflowX: "auto" }}>
      <div className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
        <div><span className="name">Created letters</span><div className="meta">{letters.length} letter{letters.length === 1 ? "" : "s"}</div></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {sel.size > 0 && <button className="btn btn-sm" style={{ background: "#fdecec", color: "#b42318" }} disabled={busy} onClick={() => remove([...sel], `${sel.size} selected letter${sel.size === 1 ? "" : "s"}`)}>Remove selected ({sel.size})</button>}
          <input className="field" style={{ maxWidth: 240 }} placeholder="Search name or role" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </div>
      {rows.length === 0 ? <div className="empty">{letters.length ? "No letter matches your search." : 'No offer letters yet. Open "Create letter" to make the first one.'}</div> : (
        <table className="reg-table" style={{ width: "100%" }}>
          <thead><tr><th style={{ width: 34 }}><input type="checkbox" checked={allOn} onChange={() => setSel(allOn ? new Set() : new Set(rows.map((l) => l.id)))} title="Select all" /></th><th style={{ textAlign: "left" }}>Name</th><th style={{ textAlign: "left" }}>Role</th><th>Joining</th><th>Gross / month</th><th>Created</th><th></th></tr></thead>
          <tbody>{rows.map((l) => (
            <tr key={l.id}>
              <td><input type="checkbox" checked={sel.has(l.id)} onChange={() => toggle(l.id)} /></td>
              <td style={{ textAlign: "left", fontWeight: 600 }}>{l.candidate_name}</td>
              <td style={{ textAlign: "left" }}>{l.role_title}</td>
              <td>{dmy(l.start_date) || "–"}</td>
              <td>{Number(String(l.salary_text || "").replace(/[^\d.]/g, "")) ? "₹ " + Number(String(l.salary_text).replace(/[^\d.]/g, "")).toLocaleString("en-IN") : "–"}</td>
              <td>{dmy(l.created_at)}</td>
              <td style={{ whiteSpace: "nowrap", textAlign: "right" }}>
                <button className="btn btn-outline btn-sm" onClick={() => onOpen(l)}>Open</button>{" "}
                <button className="btn btn-ghost btn-sm" style={{ color: "#b42318" }} disabled={busy} onClick={() => remove([l.id], `the letter for ${l.candidate_name}`)}>Remove</button>
              </td>
            </tr>))}</tbody>
        </table>)}
    </div>
  );
}

// (kept outside the form so typing never loses the cursor)
const L = ({ t, children, hint }) => <label style={{ display: "grid", gap: 4, fontSize: 12.5, fontWeight: 600, alignContent: "start" }}>{t}{children}{hint && <span className="meta" style={{ fontWeight: 400 }}>{hint}</span>}</label>;

function CreateLetter({ roster, letters, tpl, flash, onCreated }) {
  const has = (k) => !tpl || tpl.includes(`{{${k}}}`) || (k === "retention" && tpl.includes("[[if retention]]"));  // a box is shown only if the letter template uses it
  const staff = useMemo(() => [...(roster || [])].filter((u) => u.active !== 0 && u.active !== false).sort((a, b) => String(a.name).localeCompare(String(b.name))), [roster]);
  const blank = { who: "", name: "", role: "", department: "", gross: "", retention: "", payoutDay: "10", probation: "3", start: "", letterDate: today(), hours: "9:30 AM to 7:00 PM (Monday to Saturday)", address: "", duties: "" };
  const [f, setF] = useState(blank);
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState(null);   // step 2: { markup, html }
  const set = (k, v) => setF((x) => ({ ...x, [k]: v }));
  function pickWho(id) {
    const u = staff.find((s) => s.id === id);
    setF((x) => ({ ...x, who: id, name: u ? u.name : "", role: u?.designation || x.role, department: u?.department || x.department, start: u?.joined_at && /^\d{4}-\d{2}-\d{2}/.test(u.joined_at) ? u.joined_at.slice(0, 10) : x.start }));
  }
  const num = (v) => Number(String(v).replace(/[^\d.]/g, "")) || 0;
  const net = num(f.gross) - num(f.retention);
  const name = f.name.trim(), ready = name && (!has("role") || f.role.trim()) && (!has("gross") || num(f.gross) > 0) && (!has("joining_date") || f.start) && (!has("date") || f.letterDate);
  const body = () => ({ candidateName: name, roleTitle: f.role.trim() || "Staff", department: f.department.trim(), gross: f.gross, retention: f.retention, payoutDay: f.payoutDay, probation: f.probation, startDate: f.start, letterDate: f.letterDate, hours: f.hours, address: f.address, duties: f.duties, userId: f.who || undefined });
  // the duties from the last letter made for the same job role
  const last = useMemo(() => { const r = f.role.trim().toLowerCase(); if (!r) return null; for (const l of letters || []) { try { const d = JSON.parse(l.data_json || "{}"); if (String(l.role_title).trim().toLowerCase() === r && d.duties) return d.duties; } catch {} } return null; }, [letters, f.role]);
  async function review() {
    setBusy(true);
    try { setDraft(await api.draftOfferLetter(body())); } catch (e) { flash(e.message || "Could not prepare the letter"); }
    setBusy(false);
  }
  useEffect(() => {
    if (!draft) return;
    const h = setTimeout(() => api.draftOfferLetter({ ...body(), editedText: draft.markup }).then((r) => setDraft((d) => (d ? { ...d, html: r.html } : d))).catch(() => {}), 500);
    return () => clearTimeout(h);
  }, [draft?.markup]);
  async function create() {
    setBusy(true);
    try {
      const r = await api.createOfferLetter({ ...body(), editedText: draft.markup });
      flash("Offer letter created."); onCreated({ name, html: r.html || fromText(r.bodyText), id: r.id, markup: r.markup }); setF({ ...blank }); setDraft(null);
    } catch (e) { flash(e.message || "Could not create the letter"); }
    setBusy(false);
  }
  const grid = { display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(230px, 1fr))", gap: 14, alignItems: "start" };

  if (draft) return (
    <div className="card">
      <div className="card-head" style={{ flexWrap: "wrap", gap: 8 }}>
        <div><span className="name">Check the letter for {name}</span><div className="meta">Change anything that is different for this person, such as the job duties. Edits are only for this letter. The standard template stays the same.</div></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-ghost btn-sm" onClick={() => setDraft(null)}>← Back to details</button>
          <button className="btn btn-primary btn-sm" disabled={busy} onClick={create}>{busy ? "Creating…" : "Create letter"}</button>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 14 }}>
        <div>
          <div className="meta" style={{ fontWeight: 700, marginBottom: 4 }}>Edit the letter</div>
          <textarea className="field" value={draft.markup} spellCheck={false} onChange={(e) => setDraft({ ...draft, markup: e.target.value })} style={{ width: "100%", height: "70vh", fontFamily: "ui-monospace, Menlo, Consolas, monospace", fontSize: 12.5, lineHeight: 1.55, resize: "vertical" }} />
          <div className="meta" style={{ marginTop: 4 }}>**text** is bold · - text is a bullet · --- starts a new page</div>
        </div>
        <div>
          <div className="meta" style={{ fontWeight: 700, marginBottom: 4 }}>How it will look</div>
          <Frame html={draft.html} height="70vh" />
        </div>
      </div>
    </div>
  );

  return (
    <div className="card">
      <div className="card-head"><div><span className="name">Create a new offer letter</span><div className="meta">Only needed when a new letter is required. Fill the boxes, then check the letter.</div></div></div>
      <div style={grid}>
        <L t="Staff member"><select className="field" value={f.who} onChange={(e) => pickWho(e.target.value)}>
          <option value="">New person (not in the app yet)</option>
          {staff.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select></L>
        <L t="Name on the letter"><input className="field" value={f.name} disabled={!!f.who} onChange={(e) => set("name", e.target.value)} placeholder="Full name" /></L>
        {has("role") && <L t="Job role"><input className="field" value={f.role} onChange={(e) => set("role", e.target.value)} placeholder="e.g. Therapist" /></L>}
        {has("joining_date") && <L t="Joining date"><DateField value={f.start} onChange={(v) => set("start", v)} /></L>}
        {has("date") && <L t="Letter date"><DateField value={f.letterDate} onChange={(v) => set("letterDate", v)} /></L>}
        {has("gross") && <L t="Gross salary per month (₹)"><input className="field" inputMode="numeric" value={f.gross} onChange={(e) => set("gross", e.target.value)} placeholder="e.g. 22000" /></L>}
        {has("retention") && <L t="Retention bonus per month (₹)" hint="Leave empty if none."><input className="field" inputMode="numeric" value={f.retention} onChange={(e) => set("retention", e.target.value)} placeholder="e.g. 2000" /></L>}
        {has("net") && <L t="Net salary per month (₹)" hint="Worked out for you."><input className="field" value={num(f.gross) ? net.toLocaleString("en-IN") : ""} disabled /></L>}
        {has("payout_day") && <L t="Salary paid on day"><input className="field" inputMode="numeric" value={f.payoutDay} onChange={(e) => set("payoutDay", e.target.value)} /></L>}
        {has("probation") && <L t="Probation (months)"><input className="field" inputMode="numeric" value={f.probation} onChange={(e) => set("probation", e.target.value)} /></L>}
        {has("hours") && <L t="Working hours / shift timings"><input className="field" value={f.hours} onChange={(e) => set("hours", e.target.value)} /></L>}
        {has("address") && <L t="Address (optional)"><textarea className="field" rows={2} value={f.address} onChange={(e) => set("address", e.target.value)} /></L>}
      </div>
      {has("duties") && (<div style={{ marginTop: 14 }}>
        <L t="Job duties (one per line)" hint="Leave empty to use the standard duties.">
          <textarea className="field" rows={4} value={f.duties} onChange={(e) => set("duties", e.target.value)} />
        </L>
        {last && last !== f.duties && <div style={{ marginTop: 6 }}><button type="button" className="btn btn-outline btn-sm" onClick={() => set("duties", last)}>Use the duties from the last {f.role.trim()} letter</button></div>}
      </div>)}
      <div style={{ marginTop: 16, display: "flex", gap: 10, alignItems: "center", flexWrap: "wrap" }}>
        <button className="btn btn-primary" disabled={!ready || busy} onClick={review}>{busy ? "Preparing…" : "Next: check the letter"}</button>
        {!ready && <span className="meta">Fill all the boxes above to continue (dates as dd/mm/yyyy).</span>}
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
  const word = () => api.downloadOfferDocx({ id: letter.id, markup: letter.markup || undefined, name: letter.name }).catch((e) => flash(e.message));
  const pdf = () => api.downloadOfferPdf({ id: letter.id, markup: letter.markup || undefined, name: letter.name }).catch((e) => flash(e.message));
  return (
    <div className="card" style={{ marginTop: 14, borderColor: "var(--primary)" }}>
      <div className="card-head" style={{ gap: 8, flexWrap: "wrap" }}>
        <div><span className="name">Offer letter · {letter.name}</span></div>
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <button className="btn btn-primary btn-sm" onClick={pdf}>Download PDF</button>
          <button className="btn btn-outline btn-sm" onClick={word}>Download Word</button>
          <button className="btn btn-outline btn-sm" onClick={print}>Print</button>
          <button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button>
        </div>
      </div>
      <iframe ref={ref} title="Offer letter" srcDoc={withLogo(letter.html)} style={{ width: "100%", height: "72vh", border: "1px solid var(--line)", borderRadius: 14, background: "#fff" }} />
      <div className="meta" style={{ marginTop: 8 }}>Download Word gives a real Word file with the clinic letterhead and page numbers on every page, and signature lines for you and the employee.</div>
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
      <div className="meta" style={{ marginBottom: 6 }}>Details marked ✓ are already in the letter. Details marked + are not in it yet: click one to add it where your cursor is. Each is replaced by the real details for each person.</div>
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 10 }}>
        {fields.map((p) => { const used = text.includes(`{{${p.key}}}`); return <button key={p.key} type="button" className={`btn btn-sm ${used ? "btn-primary" : "btn-outline"}`} title={used ? "Already in the letter" : "Not in the letter yet. Click to add it"} onClick={() => insert(`{{${p.key}}}`)}>{used ? "✓ " : "+ "}{p.label}</button>; })}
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
