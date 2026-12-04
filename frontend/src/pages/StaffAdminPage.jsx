import { useEffect, useMemo, useState } from "react";
import { api } from "../api.js";
import { navItemsFor } from "../navItems.js";
import Sidebar from "../components/Sidebar.jsx";
import MobileTopBar from "../components/MobileTopBar.jsx";
import StaffEditModal from "../components/StaffEditModal.jsx";
import Icon from "../components/Icon.jsx";
import Avatar from "../components/Avatar.jsx";
import FaceEnrollModal from "../components/FaceEnrollModal.jsx";
import FaceCapture from "../components/FaceCapture.jsx";
import StaffListImport from "../components/StaffListImport.jsx";
import StaffImport from "../components/StaffImport.jsx";

const DEPTS = ["Management", "Front Desk", "Therapist", "MDO", "Doctors", "Pharmacy", "Floor Coordinator", "Finance", "Supporting Staff"];

export default function StaffAdminPage({ user, onLogout, onBack, onOpenProfile }) {
  const [justAdded, setJustAdded] = useState(null); // the person who was just onboarded: offer a ready offer letter
  const offerFor = (id) => { try { sessionStorage.setItem("offerPrefill", JSON.stringify({ id })); } catch {} onBack("HR"); };
  const [roster, setRoster] = useState(null);
  const [adding, setAdding] = useState(false);
  const [showRemoved, setShowRemoved] = useState(false);
  const [shiftRoles, setShiftRoles] = useState([]);
  const [editing, setEditing] = useState(null);
  const [dept, setDept] = useState("All");
  const [q, setQ] = useState(""); const [menu, setMenu] = useState(false);
  const [view, setViewState] = useState(() => { try { return ["list", "groups"].includes(localStorage.getItem("staffView")) ? localStorage.getItem("staffView") : "tiles"; } catch { return "tiles"; } });
  const setView = (v) => { setViewState(v); try { localStorage.setItem("staffView", v); } catch {} };
  const [toast, setToast] = useState(null);
  const [photoVer, setPhotoVer] = useState(0);
  const [faceFor, setFaceFor] = useState(null);
  const [faces, setFaces] = useState({});
  const [mobileOpen, setMobileOpen] = useState(false);
  const [pasting, setPasting] = useState(false);

  const refresh = () => api.listRosterAll().then(setRoster).catch(() => setRoster([]));
  const loadFaces = () => api.enrolledFaces().then((r) => setFaces(Object.fromEntries(r.map((x) => [x.user_id, x])))).catch(() => {});
  useEffect(() => { refresh(); loadFaces(); api.listShiftRoles().then(setShiftRoles).catch(() => setShiftRoles([])); }, []);
  const flash = (msg) => { setToast(msg); setTimeout(() => setToast(null), 3000); };

  async function remove(s) {
    if (!window.confirm(`Remove ${s.name}? They will no longer be able to sign in. Their past records are kept and you can restore them later.`)) return;
    try { await api.removeStaff(s.id); flash(`${s.name} removed.`); } catch (e) { flash(e.message); }
    refresh();
  }

  const depts = useMemo(() => ["All", ...new Set((roster || []).filter((s) => s.active).map((s) => s.department).filter(Boolean))], [roster]);
  const allDepts = useMemo(() => [...new Set([...DEPTS, ...(roster || []).map((s) => s.department).filter(Boolean)])], [roster]);
  const removedCount = (roster || []).filter((s) => !s.active).length;
  const managers = (roster || []).filter((r) => r.active && (r.role === "admin" || r.role === "manager")).map((r) => r.name);
  const [importing, setImporting] = useState(false);
  const shown = (roster || []).filter((s) => (showRemoved ? !s.active : !!s.active) && (dept === "All" || s.department === dept) && (!q || s.name.toLowerCase().includes(q.toLowerCase())));

  return (
    <div className="app-shell">
      <Sidebar items={navItemsFor(user)} active="Staff" onSelect={(item) => item !== "Staff" && onBack(item)}
        who={`${user.name} · Admin`} onLogout={onLogout} mobileOpen={mobileOpen} onCloseMobile={() => setMobileOpen(false)} />
      <main className="main">
        <MobileTopBar title="Staff" onOpenMenu={() => setMobileOpen(true)} />
        <div className="page-head row">
          <div>
            <div className="eyebrow">People</div>
            <h1>Staff Directory</h1>
          </div>
          <div className="sd-actions">
            <div className="sd-menuwrap">
              <button className="btn btn-outline" onClick={() => setMenu((m) => !m)}>Import <i className="cd-caret" style={{ marginLeft: 8, top: -2 }} /></button>
              {menu && <><div className="sd-overlay" onClick={() => setMenu(false)} /><div className="sd-menu"><button onClick={() => { setMenu(false); setPasting(true); }}>Paste staff list</button><button onClick={() => { setMenu(false); setImporting(true); }}>Import staff files</button></div></>}
            </div>
            <button className="btn btn-primary" onClick={() => setAdding(true)}><Icon name="userplus" size={16} /> Onboard Staff</button>
          </div>
        </div>

        {importing && <StaffImport onClose={() => setImporting(false)} onDone={() => refresh()} />}
        {pasting && <StaffListImport onClose={() => setPasting(false)} onDone={(m) => { setPasting(false); flash(m); refresh(); }} />}
        <div className="sd-toolbar">
          <label className="sd-search"><Icon name="search" size={16} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" /></label>
          {!showRemoved && <select className="sd-select" value={dept} onChange={(e) => setDept(e.target.value)} aria-label="Department">{depts.map((d) => <option key={d} value={d}>{d === "All" ? "All departments" : d}</option>)}</select>}
          {removedCount > 0 && <div className="cd-seg"><button className={!showRemoved ? "on" : ""} onClick={() => setShowRemoved(false)}>Active</button><button className={showRemoved ? "on" : ""} onClick={() => setShowRemoved(true)}>Removed<em>{removedCount}</em></button></div>}
          <div className="cd-seg sd-view"><button className={view === "list" ? "on" : ""} onClick={() => setView("list")}>List</button><button className={view === "tiles" ? "on" : ""} onClick={() => setView("tiles")}>Tiles</button><button className={view === "groups" ? "on" : ""} onClick={() => setView("groups")}>By department</button></div>
        </div>

        {roster === null && <div className="empty">Loading…</div>}
        {roster && shown.length === 0 && <div className="empty">No staff found.</div>}
        {shown.length > 0 && view === "groups" && (() => {
          const groups = {}; shown.forEach((p) => { (groups[p.department || "No department"] ||= []).push(p); });
          return Object.entries(groups).sort((x, y) => x[0].localeCompare(y[0])).map(([name, list]) => (
            <section key={name} className="st-group">
              <header><b>{name}</b><span>{list.length} {list.length === 1 ? "person" : "people"}</span><em>{list.filter((p) => p.active && faces[p.id] && !faces[p.id].same_as).length} face enrolled</em></header>
              <div className="st-gl">
                {list.map((p) => {
                  const f = faces[p.id], faceOk = f && !f.same_as && !f.old;
                  return (
                    <div key={p.id} className="st-gi">
                      <Avatar id={p.id} name={p.name} hasPhoto={!!p.has_photo} size={36} v={photoVer} />
                      <div className="st-nm"><div><span className="link" onClick={() => onOpenProfile(p.id)}>{p.name}</span></div><small>{p.designation || "No designation"}</small></div>
                      <span className={`st-dot ${!p.active ? "" : faceOk ? "ok" : "warn"}`} title={!p.active ? "Inactive" : f?.same_as ? `Same as ${f.same_as}` : f?.old ? "Register face again" : f?.old ? "Register face again" : f ? "Face enrolled" : "Face not enrolled"} />
                      <div className="st-act">
                        <button className="st-ic" title="View profile" aria-label="View profile" onClick={() => onOpenProfile(p.id)}><Icon name="eye" size={16} /></button>
                        {p.active
                          ? <>
                              <button className="st-ic" title="Edit details" aria-label="Edit details" onClick={() => setEditing(p)}><Icon name="pencil" size={16} /></button>
                              <button className="st-ic" title={f && !f.old ? "Re-enroll face" : "Enroll face"} aria-label={f ? "Re-enroll face" : "Enroll face"} onClick={() => setFaceFor(p)}><Icon name="fingerprint" size={16} /></button>
                              {p.id !== user.id && <button className="st-rm" onClick={() => remove(p)}>Remove</button>}
                            </>
                          : <button className="btn btn-outline btn-sm" onClick={async () => { await api.restoreStaff(p.id); flash(`${p.name} restored.`); refresh(); }}>Restore</button>}
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ));
        })()}
        {shown.length > 0 && view === "tiles" && (
          <div className="st-tiles">
            {shown.map((s) => {
              const f = faces[s.id], faceOk = f && !f.same_as && !f.old;
              return (
                <div key={s.id} className="st-tile">
                  {(s.role === "admin" || s.role === "manager") && <span className={`badge ${s.role === "admin" ? "accepted" : "sent"} st-tag`}>{s.role}</span>}
                  <Avatar id={s.id} name={s.name} hasPhoto={!!s.has_photo} size={60} v={photoVer} />
                  <span className="link st-tn" onClick={() => onOpenProfile(s.id)}>{s.name}</span>
                  <small className="st-td">{s.designation || "No designation"}</small>
                  <span className="st-tc">{[s.department, s.employee_code].filter(Boolean).join(" · ") || "—"}</span>
                  <span className={`st-tf ${!s.active ? "" : faceOk ? "ok" : "warn"}`}><i />{!s.active ? "Inactive" : f?.same_as ? `Same as ${f.same_as}` : f?.old ? "Register face again" : f ? "Face enrolled" : "Face not enrolled"}</span>
                  <div className="st-act st-tact">
                    <button className="st-ic" title="View profile" aria-label="View profile" onClick={() => onOpenProfile(s.id)}><Icon name="eye" size={16} /></button>
                    {s.active
                      ? <>
                          <button className="st-ic" title="Edit details" aria-label="Edit details" onClick={() => setEditing(s)}><Icon name="pencil" size={16} /></button>
                          <button className="st-ic" title={f && !f.old ? "Re-enroll face" : "Enroll face"} aria-label={f ? "Re-enroll face" : "Enroll face"} onClick={() => setFaceFor(s)}><Icon name="fingerprint" size={16} /></button>
                          {s.id !== user.id && <button className="st-rm" onClick={() => remove(s)}>Remove</button>}
                        </>
                      : <button className="btn btn-outline btn-sm" onClick={async () => { await api.restoreStaff(s.id); flash(`${s.name} restored.`); refresh(); }}>Restore</button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {shown.length > 0 && view === "list" && (
          <div className="st-list">
            <div className="st-row st-head"><span>Staff</span><span>Department</span><span>ID</span><span>Phone</span><span>Reports to</span><span>Face</span><span /></div>
            {shown.map((s) => {
              const realPhone = s.phone && !s.phone.startsWith("+9190000200");
              const f = faces[s.id], faceOk = f && !f.same_as && !f.old;
              return (
                <div key={s.id} className="st-row">
                  <div className="st-who">
                    <Avatar id={s.id} name={s.name} hasPhoto={!!s.has_photo} size={38} v={photoVer} />
                    <div className="st-nm">
                      <div><span className="link" onClick={() => onOpenProfile(s.id)}>{s.name}</span>{(s.role === "admin" || s.role === "manager") && <span className={`badge ${s.role === "admin" ? "accepted" : "sent"} st-role`}>{s.role}</span>}</div>
                      <small>{s.designation || "No designation"}{s.designation && s.designation.includes("confirm") && <span style={{ color: "var(--red)" }}> — needs confirming</span>}</small>
                      <small className="st-mob">{[s.department, s.employee_code, realPhone ? s.phone : null].filter(Boolean).join(" · ")}</small>
                    </div>
                  </div>
                  <span className="st-c">{s.department || "—"}</span>
                  <span className="st-c">{s.employee_code || "—"}</span>
                  <span className={`st-c ${realPhone ? "" : "warn"}`}>{realPhone ? s.phone : "Not added"}</span>
                  <span className="st-c">{s.reporting_to || "—"}</span>
                  <span className={`st-c st-face ${!s.active ? "" : faceOk ? "ok" : "warn"}`}>{!s.active ? "—" : f?.same_as ? `Same as ${f.same_as}` : f?.old ? "Register again" : f ? "Enrolled" : "Not enrolled"}</span>
                  <div className="st-act">
                    <button className="st-ic" title="View profile" aria-label="View profile" onClick={() => onOpenProfile(s.id)}><Icon name="eye" size={16} /></button>
                    {s.active
                      ? <>
                          <button className="st-ic" title="Edit details" aria-label="Edit details" onClick={() => setEditing(s)}><Icon name="pencil" size={16} /></button>
                          <button className="st-ic" title={f && !f.old ? "Re-enroll face" : "Enroll face"} aria-label={f ? "Re-enroll face" : "Enroll face"} onClick={() => setFaceFor(s)}><Icon name="fingerprint" size={16} /></button>
                          {s.id !== user.id && <button className="st-rm" onClick={() => remove(s)}>Remove</button>}
                        </>
                      : <button className="btn btn-outline btn-sm" onClick={async () => { await api.restoreStaff(s.id); flash(`${s.name} restored.`); refresh(); }}>Restore</button>}
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {justAdded && (
          <div className="card" style={{ position: "fixed", right: 24, bottom: 84, zIndex: 3100, maxWidth: 360, borderColor: "var(--primary)" }}>
            <div className="title">{justAdded.name} is added</div>
            <div className="meta">Next step: the offer letter. Role, department and joining date are filled in for you, and you can check and change the letter before it is made.</div>
            <div style={{ display: "flex", gap: 8, marginTop: 10 }}>
              <button className="btn btn-primary btn-sm" onClick={() => offerFor(justAdded.id)}>Create offer letter</button>
              <button className="btn btn-ghost btn-sm" onClick={() => setJustAdded(null)}>Later</button>
            </div>
          </div>)}
        {toast && <div className="toast">{toast}</div>}
        {faceFor && <FaceEnrollModal person={faceFor} onClose={() => setFaceFor(null)} onDone={(m) => { setFaceFor(null); flash(m); loadFaces(); }} />}
        {adding && <AddStaffModal departments={allDepts} shiftRoles={shiftRoles} onClose={() => setAdding(false)}
          onDone={(m, created) => { setAdding(false); flash(m); refresh(); if (created?.id && user.role === "admin") setJustAdded({ id: created.id, name: created.name || m.split(" added")[0] }); }} />}
        {editing && (
          <StaffEditModal showAccess staff={editing} shiftRoles={shiftRoles} managers={managers} departments={allDepts} onClose={() => setEditing(null)} onPhoto={() => { setPhotoVer(Date.now()); refresh(); }}
            onSave={async (payload) => {
              try { await api.updateUser(editing.id, payload); flash(`Updated ${editing.name}.`); setEditing(null); } catch (e) { flash(e.message); }
              refresh();
            }} />
        )}
      </main>
    </div>
  );
}

function AddStaffModal({ departments, shiftRoles, onClose, onDone }) {
  const [f, setF] = useState({ name: "", departmentName: departments[0] || "Front Desk", roleName: "staff", phone: "", altPhone: "", email: "", designation: "", shiftRole: "", joinedAt: "", pin: "1234" });
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const [types, setTypes] = useState([]);
  const [files, setFiles] = useState({}); // docType -> File
  const [photo, setPhoto] = useState(null);
  const [face, setFace] = useState(null);   // { descriptors, photo } taken with the camera
  const [cam, setCam] = useState(false);
  useEffect(() => { api.getOnboarding().then((o) => setTypes(o.docChecklist || [])).catch(() => {}); }, []);
  const set = (k) => (e) => setF((x) => ({ ...x, [k]: e.target.value }));
  async function save() {
    setBusy(true); setErr("");
    let created;
    try {
      created = await api.createStaff({ ...f, name: f.name.trim(), shiftRole: f.shiftRole || undefined, email: f.email || undefined, joinedAt: f.joinedAt || undefined, designation: f.designation || undefined });
    } catch (e) { setErr(e.message); setBusy(false); return; }
    // The person now exists, so a failed upload must not look like a failed "add" -- report it and carry on.
    const failed = [];
    const pic = photo || (face?.photo ? new File([face.photo], "face.jpg", { type: "image/jpeg" }) : null);
    if (face) { try { await api.enrollFace(created.id, face.descriptors); } catch (e) { failed.push(`face (${e.message})`); } }
    if (pic) { try { await api.uploadPhoto(created.id, pic); } catch { failed.push("profile picture"); } }
    for (const [type, file] of Object.entries(files)) {
      try { const fd = new FormData(); fd.append("docType", type); fd.append("file", file); await api.addStaffFile(created.id, fd); }
      catch { failed.push(file.name); }
    }
    onDone(`${f.name} added${Object.keys(files).length - failed.length ? ` with ${Object.keys(files).length - failed.length} document(s)` : ""}. They sign in with their name and PIN ${f.pin}, then choose their own PIN.${failed.length ? ` Could not upload: ${failed.join(", ")} — add from their profile.` : ""}`, created);
  }
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal wide" onClick={(e) => e.stopPropagation()}>
        <h3>Add a Staff Member</h3>
        <div className="form-grid">
          <div><label className="field-label">Full name *</label><input className="field" value={f.name} onChange={set("name")} /></div>
          <div><label className="field-label">Mobile number *</label><input className="field" value={f.phone} onChange={set("phone")} placeholder="+91XXXXXXXXXX" /></div>
          <div><label className="field-label">Alternate Number</label><input className="field" value={f.altPhone} onChange={set("altPhone")} placeholder="Another number to reach them" /></div>
          <div><label className="field-label">Profile Picture</label><input className="field" type="file" accept="image/jpeg,image/png,image/webp" onChange={(e) => setPhoto(e.target.files[0] || null)} />
            {photo && <img alt="" src={URL.createObjectURL(photo)} style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover", marginTop: 8 }} />}</div>
          <div><label className="field-label">Department *</label><select className="field" value={f.departmentName} onChange={set("departmentName")}>{departments.map((d) => <option key={d}>{d}</option>)}</select></div>
          <div><label className="field-label">Access Level</label><select className="field" value={f.roleName} onChange={set("roleName")}><option value="staff">Staff</option><option value="manager">Manager</option></select></div>
          <div><label className="field-label">Designation</label><input className="field" value={f.designation} onChange={set("designation")} /></div>
          <div><label className="field-label">Email</label><input className="field" type="email" value={f.email} onChange={set("email")} /></div>
          <div><label className="field-label">Date of Joining</label><input className="field" type="date" value={f.joinedAt} onChange={set("joinedAt")} /></div>
          <div><label className="field-label">Shift Checklist Role</label><select className="field" value={f.shiftRole} onChange={set("shiftRole")}><option value="">— None —</option>{shiftRoles.map((r) => <option key={r}>{r}</option>)}</select></div>
          <div><label className="field-label">Starting PIN (4 digits)</label><input className="field" maxLength={4} value={f.pin} onChange={set("pin")} /></div>
        </div>
        <div className="step-label" style={{ marginTop: 20 }}>Face for Attendance</div>
        {face ? (
          <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
            {face.photo && <img alt="" src={URL.createObjectURL(face.photo)} style={{ width: 64, height: 64, borderRadius: "50%", objectFit: "cover" }} />}
            <div><div className="title">Face captured ✓</div></div>
            <button className="btn btn-ghost btn-sm" onClick={() => { setFace(null); setCam(true); }}>Retake</button>
          </div>
        ) : cam ? (
          <FaceCapture who={f.name || "the new staff member"} onCaptured={async (r) => {
            const d = await api.checkFaceDuplicate(r.descriptors);
            if (d.duplicate) throw new Error(`This face is already enrolled for ${d.name}. One face can belong to only one person.`);
            setFace(r); setCam(false);
          }} />
        ) : <button className="btn btn-outline btn-sm" onClick={() => setCam(true)}>📷 Take photo with camera</button>}
        <div className="step-label" style={{ marginTop: 20 }}>Documents (optional)</div>
        <div className="form-grid">
          {types.map((t) => (
            <div key={t.key}><label className="field-label">{t.label}</label>
              <input className="field" type="file" onChange={(e) => setFiles((x) => { const n = { ...x }; if (e.target.files[0]) n[t.key] = e.target.files[0]; else delete n[t.key]; return n; })} /></div>
          ))}
        </div>
        {err && <div className="login-error" style={{ marginTop: 12 }}>{err}</div>}
        <div className="actions"><button className="btn btn-ghost" onClick={onClose}>Cancel</button>
          <button className="btn btn-primary" disabled={busy || !f.name.trim() || !f.phone.trim() || !/^\d{4}$/.test(f.pin)} onClick={save}>{busy ? "Onboarding…" : "Onboard Staff"}</button></div>
      </div>
    </div>
  );
}
