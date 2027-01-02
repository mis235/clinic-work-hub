// Hosted build: the backend serves this app, so API calls go to the same address ("").
// Local dev (npm run dev): backend is on port 4000.
const BASE = import.meta.env.VITE_API_URL ?? (import.meta.env.PROD ? "" : "http://localhost:4000");

function authHeaders() {
  const token = localStorage.getItem("token");
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function sessionExpired() {
  try { sessionStorage.setItem("sessionMsg", "Your sign-in ended (for safety it lasts about 3 months). Please sign in again."); } catch {}
  localStorage.removeItem("token"); localStorage.removeItem("user");
  window.location.reload();
}
const checkAuth = (res, path) => { if (res.status === 401 && path !== "/api/auth/login" && localStorage.getItem("token")) sessionExpired(); };

const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// While the server is restarting after an update it answers 404/502/503/504 (no JSON) or not at all.
// Reads are retried a few times so lists do not stay empty; a clear message is shown if it still fails.
async function req(path, { method = "GET", body } = {}) {
  const tries = method === "GET" ? 4 : 1;
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(`${BASE}${path}`, {
        method,
        headers: { "Content-Type": "application/json", ...authHeaders() },
        body: body ? JSON.stringify(body) : undefined,
      });
      const data = await res.json().catch(() => null);
      if (res.status === 401 && path !== "/api/auth/login" && localStorage.getItem("token")) { sessionExpired(); }
      const restarting = data === null && [404, 502, 503, 504].includes(res.status);
      if (restarting && i < tries - 1) { await wait(1500 * (i + 1)); continue; }
      if (!res.ok && method !== "GET" && res.status !== 401 && !path.startsWith("/api/auth/")) { try { window.dispatchEvent(new CustomEvent("doll", { detail: { state: "error", ms: 2600 } })); } catch {} }
      if (!res.ok) throw Object.assign(new Error(restarting ? "The app is updating. Please wait a minute and refresh." : (data?.error || `Request failed (${res.status})`)), { similar: data?.similar });
      return data ?? {};
    } catch (e) {
      lastErr = e;
      if (e instanceof TypeError && i < tries - 1) { await wait(1500 * (i + 1)); continue; }
      if (e instanceof TypeError) throw new Error("No connection to the server. Check the internet and refresh.");
      throw e;
    }
  }
  throw lastErr;
}

// For multipart/form-data uploads (photo evidence) — no Content-Type header,
// the browser sets it (with the right boundary) when the body is a FormData.
async function reqForm(path, formData) {
  const res = await fetch(`${BASE}${path}`, { method: "POST", headers: { ...authHeaders() }, body: formData });
  checkAuth(res, path);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}


// Download a protected file: fetch with the login token, then hand the browser a blob to save.
export async function downloadFile(path, fallbackName = "download", { method = "GET", body } = {}) {
  const res = await fetch(`${BASE}${path}`, {
    method, headers: { ...(body ? { "Content-Type": "application/json" } : {}), ...authHeaders() }, body: body ? JSON.stringify(body) : undefined,
  });
  checkAuth(res, path);
  if (!res.ok) { const d = await res.json().catch(() => ({})); throw new Error(d.error || "Download failed"); }
  const cd = res.headers.get("Content-Disposition") || "";
  const m = cd.match(/filename\*?=(?:UTF-8'')?"?([^";]+)"?/i);
  const name = m ? decodeURIComponent(m[1]) : fallbackName;
  const url = URL.createObjectURL(await res.blob());
  const a = document.createElement("a");
  a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

export function videoStreamUrl(id) {
  return `${BASE}/api/hr/training-videos/${id}/stream?token=${encodeURIComponent(localStorage.getItem("token") || "")}`;
}

export function assetUrl(path) {
  if (!path) return path;
  return path.startsWith("http") ? path : `${BASE}${path}`;
}

export const api = {
  listStaffFiles: (userId) => req(`/api/documents/staff/${userId}`),
  updateDocument: (id, body) => req(`/api/documents/${id}`, { method: "PATCH", body }),
  replaceDocument: (id, fd) => reqForm(`/api/documents/${id}/replace`, fd),
  updateGenerated: (id, body) => req(`/api/doc-templates/generated/${id}`, { method: "PATCH", body }),
  importPreview: (fd) => reqForm("/api/staff-import/preview", fd),
  importCommit: (b) => req("/api/staff-import/commit", { method: "POST", body: b }),
  importCancel: (id) => req(`/api/staff-import/${id}`, { method: "DELETE" }),
  listDeptStaffFiles: (deptId) => req(`/api/documents/by-department/${deptId}`),
  addStaffFile: (userId, formData) => reqForm(`/api/documents/staff/${userId}`, formData),
  listLinks: () => req("/api/links"),
  setLink: (key, payload) => req(`/api/links/${key}`, { method: "PUT", body: payload }),
  // Documents hub
  listDocuments: () => req("/api/documents"),
  addDocument: (formData) => reqForm("/api/documents", formData),
  deleteDocument: (id) => req(`/api/documents/${id}`, { method: "DELETE" }),
  downloadDocument: (id, name) => downloadFile(`/api/documents/${id}/file`, name),

  // Word templates + bulk generation
  templateFields: () => req("/api/doc-templates/fields"),
  listDocTemplates: (kind) => req(`/api/doc-templates${kind ? `?kind=${kind}` : ""}`),
  uploadDocTemplate: (formData) => reqForm("/api/doc-templates", formData),
  deleteDocTemplate: (id) => req(`/api/doc-templates/${id}`, { method: "DELETE" }),
  uploadExistingOfferLetter: (formData) => reqForm("/api/doc-templates/upload-existing", formData),
  replaceGenerated: (id, formData) => reqForm(`/api/doc-templates/generated/${id}/replace`, formData),
  myOfferLetters: () => req("/api/doc-templates/mine"),
  downloadMyOfferLetter: (id, name) => downloadFile(`/api/doc-templates/mine/${id}/file`, name),
  downloadSampleTemplate: (kind) => downloadFile(`/api/doc-templates/sample/${kind}`, `sample-${kind}.docx`),
  downloadTemplate: (id, name) => downloadFile(`/api/doc-templates/${id}/file`, name),
  prefillDocs: (payload) => req("/api/doc-templates/prefill", { method: "POST", body: payload }),
  generateDocs: (payload) => req("/api/doc-templates/generate", { method: "POST", body: payload }),
  listGeneratedDocs: (kind) => req(`/api/doc-templates/generated${kind ? `?kind=${kind}` : ""}`),
  downloadGenerated: (id, name) => downloadFile(`/api/doc-templates/generated/${id}/file`, name),
  downloadGeneratedZip: (ids) => downloadFile("/api/doc-templates/generated/zip", "documents.zip", { method: "POST", body: { ids } }),
  emailGenerated: (ids) => req("/api/doc-templates/generated/email", { method: "POST", body: { ids } }),
  saveAiKey: (key) => req("/api/admin/ai-key", { method: "PUT", body: { key } }),
  emailSettings: () => req("/api/admin/email"),
  saveEmailSettings: (body) => req("/api/admin/email", { method: "PUT", body }),
  testEmail: (to) => req("/api/admin/email/test", { method: "POST", body: { to } }),
  shiftItemPhoto: (file) => { const fd = new FormData(); fd.append("photo", file); return reqForm("/api/shift-checklist/item-photo", fd); },
  checklistDashboard: (date, days) => req(`/api/shift-checklist/dashboard?date=${date}&days=${days || 14}`),
  checklistSheet: () => req("/api/shift-checklist/sheet"),
  saveChecklistSheet: (url) => req("/api/shift-checklist/sheet", { method: "PUT", body: { url } }),
  checklistPush: () => req("/api/shift-checklist/push"),
  saveChecklistPush: (url, key) => req("/api/shift-checklist/push", { method: "PUT", body: { url, key } }),
  testChecklistPush: () => req("/api/shift-checklist/push/test", { method: "POST" }),
  syncChecklistSheet: () => req("/api/shift-checklist/sheet/sync", { method: "POST" }),
  deleteGenerated: (id) => req(`/api/doc-templates/generated/${id}`, { method: "DELETE" }),

  // Staff exits
  exitsMeta: () => req("/api/exits/meta"),
  exitsList: () => req("/api/exits"),
  exitGet: (id) => req(`/api/exits/${id}`),
  exitStart: (b) => req("/api/exits", { method: "POST", body: b }),
  exitUpdate: (id, b) => req(`/api/exits/${id}`, { method: "PATCH", body: b }),
  exitAdvance: (id) => req(`/api/exits/${id}/advance`, { method: "POST" }),
  exitBack: (id) => req(`/api/exits/${id}/back`, { method: "POST" }),
  exitWithdraw: (id) => req(`/api/exits/${id}/withdraw`, { method: "POST" }),
  exitLetter: (id, kind) => req(`/api/exits/${id}/letters`, { method: "POST", body: { kind } }),

  // One-tap attendance
  attendanceToday: () => req("/api/attendance/today"),
  attendancePunch: (payload) => req("/api/attendance/punch", { method: "POST", body: payload }),
  bulkAddTrainingVideos: (items) => req("/api/hr/training-videos/bulk", { method: "POST", body: { items } }),
  bulkAddPolicies: (items) => req("/api/policies/bulk", { method: "POST", body: { items } }),
  inbox: () => req("/api/messages/inbox"),
  readAllMessages: () => req("/api/messages/read-all", { method: "POST" }),
  helpCategories: () => req("/api/helpdesk/categories"),
  tickets: (status) => req(`/api/helpdesk/tickets${status ? `?status=${status}` : ""}`),
  ticket: (id) => req(`/api/helpdesk/tickets/${id}`),
  raiseTicket: (body) => req("/api/helpdesk/tickets", { method: "POST", body }),
  replyTicket: (id, body) => req(`/api/helpdesk/tickets/${id}/replies`, { method: "POST", body: { body } }),
  setTicketStatus: (id, status) => req(`/api/helpdesk/tickets/${id}/status`, { method: "PUT", body: { status } }),
  chatPeople: () => req("/api/chat/people"),
  chatWith: (id) => req(`/api/chat/with/${id}`),
  chatSend: (id, body) => req(`/api/chat/with/${id}`, { method: "POST", body: { body } }),
  myMessages: () => req("/api/messages/mine"),
  unseenTasks: () => req("/api/tasks/unseen"),
  markTasksSeen: () => req("/api/tasks/seen", { method: "POST" }),
  taskProof: (id, file) => { const fd = new FormData(); fd.append("photo", file); return reqForm(`/api/tasks/${id}/proof`, fd); },
  listRooms: (date) => req(`/api/rooms${date ? `?date=${date}` : ""}`),
  startRoom: (room, body) => req(`/api/rooms/${room}/start`, { method: "POST", body }),
  finishRoom: (id, body) => req(`/api/rooms/sessions/${id}/finish`, { method: "POST", body }),
  readMessage: (id) => req(`/api/messages/${id}/read`, { method: "POST" }),
  sendAnnouncement: (title, body) => req("/api/messages/announce", { method: "POST", body: { title, body } }),
  staffContacts: () => req("/api/messages/contacts"),
  listMessages: () => req("/api/messages"),
  setMessagesOn: (enabled) => req("/api/messages/settings", { method: "PUT", body: { enabled } }),
  attendanceBoard: (date) => req(`/api/attendance/board${date ? `?date=${date}` : ""}`),
  attendanceMonth: (month) => req(`/api/attendance/month${month ? `?month=${month}` : ""}`),
  attendanceTimesheet: (date) => req(`/api/attendance/timesheet${date ? `?date=${date}` : ""}`),
  liveNumbers: () => req("/api/live-numbers"),
  patientSearch: (q) => req(`/api/live-numbers/patient-search?q=${encodeURIComponent(q)}`),
  liveConfig: () => req("/api/live-numbers/config"),
  saveLiveConfig: (url) => req("/api/live-numbers/config", { method: "PUT", body: { url } }),
  refreshLive: () => req("/api/live-numbers/refresh", { method: "POST", body: {} }),
  attSheet: () => req("/api/attendance/sheet"),
  saveAttSheet: (body) => req("/api/attendance/sheet", { method: "PUT", body }),
  sendAttSheet: () => req("/api/attendance/sheet/send", { method: "POST", body: {} }),
  clearOldPreview: (before) => req(`/api/attendance/clear-old/preview?before=${before}`),
  clearOldAttendance: (before, confirm) => req("/api/attendance/clear-old", { method: "POST", body: { before, confirm } }),
  fixAttendanceTime: (payload) => req("/api/attendance/time", { method: "PUT", body: payload }),
  markAttendance: (userId, date, status) => req("/api/attendance/mark", { method: "PUT", body: { userId, date, status } }),
  markAttendanceDay: (date, status) => req("/api/attendance/mark-day", { method: "POST", body: { date, status } }),
  myAttendanceMonth: (month) => req(`/api/attendance/mine${month ? `?month=${month}` : ""}`),
  myLateDays: () => req("/api/attendance/late/mine"),
  saveLateReason: (date, reason) => req("/api/attendance/late-reason", { method: "PUT", body: { date, reason } }),
  lateReasons: (from, to) => req(`/api/attendance/late?from=${from}&to=${to}`),
  attendancePerson: (userId, from, to) => req(`/api/attendance/person?userId=${encodeURIComponent(userId)}&from=${from}&to=${to}`),
  attendanceRegister: (month) => req(`/api/attendance/register${month ? `?month=${month}` : ""}`),
  fines: (month, userId) => req(`/api/fines?month=${month || ""}${userId ? `&userId=${userId}` : ""}`),
  finesSummary: (month) => req(`/api/fines/summary?month=${month || ""}`),
  addFine: (body) => req("/api/fines", { method: "POST", body }),
  editFine: (id, body) => req(`/api/fines/${id}`, { method: "PUT", body }),
  deleteFine: (id) => req(`/api/fines/${id}`, { method: "DELETE" }),
  workspace: (deptId) => req("/api/workspace/" + deptId),
  addWorkspaceItem: (deptId, body) => req("/api/workspace/" + deptId, { method: "POST", body }),
  editWorkspaceItem: (id, body) => req("/api/workspace/item/" + id, { method: "PATCH", body }),
  deleteWorkspaceItem: (id) => req("/api/workspace/item/" + id, { method: "DELETE" }),
  addDepartment: (name) => req("/api/portal/departments", { method: "POST", body: { name } }),
  renameDepartment: (id, name) => req(`/api/portal/departments/${id}`, { method: "PUT", body: { name } }),
  deleteDepartment: (id) => req(`/api/portal/departments/${id}`, { method: "DELETE" }),
  moveToDepartment: (id, userIds) => req(`/api/portal/departments/${id}/members`, { method: "POST", body: { userIds } }),
  portalDepartments: () => req("/api/portal/departments"),
  portalDepartment: (id) => req(`/api/portal/departments/${id}`),
  checkLink: (key) => req(`/api/links/${key}/check`),
  shiftTimes: () => req("/api/roster/times"),
  saveShiftTime: (id, start, end) => req(`/api/roster/times/${id}`, { method: "PUT", body: { start, end } }),
  importShiftTimes: (text, apply) => req("/api/roster/times/import", { method: "POST", body: { text, apply } }),
  doctorRota: () => req("/api/roster/doctor-rota"),
  addDoctorRota: (b) => req("/api/roster/doctor-rota", { method: "POST", body: b }),
  delDoctorRota: (id) => req(`/api/roster/doctor-rota/${id}`, { method: "DELETE" }),
  rosterWeek: (start) => req(`/api/roster/week${start ? `?start=${start}` : ""}`),
  setShift: (userId, date, shift) => req("/api/roster", { method: "PUT", body: { userId, date, shift } }),
  copyWeek: (from, to) => req("/api/roster/copy-week", { method: "POST", body: { from, to } }),
  addShiftType: (b) => req("/api/roster/types", { method: "POST", body: b }),
  editShiftType: (k, b) => req(`/api/roster/types/${k}`, { method: "PATCH", body: b }),
  deleteShiftType: (k) => req(`/api/roster/types/${k}`, { method: "DELETE" }),
  setShiftBulk: (userId, dates, shift) => req("/api/roster/bulk", { method: "PUT", body: { userId, dates, shift } }),
  rosterMe: () => req("/api/roster/me"),
  portalMe: () => req("/api/portal/me"),
  refreshSession: () => req("/api/auth/refresh", { method: "POST" }),
  manualAttendance: (userId, type) => req("/api/attendance/manual", { method: "POST", body: { userId, type } }),

  // Staff management
  uploadPhoto: (id, file) => { const fd = new FormData(); fd.append("photo", file); return reqForm(`/api/users/${id}/photo`, fd); },
  removePhoto: (id) => req(`/api/users/${id}/photo`, { method: "DELETE" }),
  checkFaceDuplicate: (descriptors, exceptUserId) => req("/api/kiosk/check-duplicate", { method: "POST", body: { images: descriptors, exceptUserId } }),
  kioskLan: () => req("/api/kiosk/lan"),
  downloadAttendanceXlsx: (from, to) => downloadFile(`/api/attendance/export?from=${from}&to=${to || from}`, `attendance-${from === (to || from) ? from : from + "_to_" + to}.xlsx`),
  downloadChecklistXlsx: (from, to) => downloadFile(`/api/shift-checklist/export?from=${from}&to=${to}`, `checklists-${from}_to_${to}.xlsx`),
  enrolledFaces: () => req("/api/kiosk/enrolled"),
  enrollFace: (id, descriptors, force = false, add = false) => req(`/api/kiosk/enroll/${id}`, { method: "POST", body: { images: descriptors, force, add } }),
  removeFace: (id) => req(`/api/kiosk/enroll/${id}`, { method: "DELETE" }),
  kioskDevices: () => req("/api/kiosk/devices"),
  createKioskDevice: (label) => req("/api/kiosk/devices", { method: "POST", body: { label } }),
  kioskSharedLink: () => req("/api/kiosk/shared-link"),
  kioskPhones: () => req("/api/kiosk/phones"),
  saveKioskPhone: (id, body) => req(`/api/kiosk/phones/${id}`, { method: "PUT", body }),
  revokeKioskDevice: (id) => req(`/api/kiosk/devices/${id}`, { method: "DELETE" }),
  kioskGeo: () => req("/api/kiosk/geo"),
  resolveMapPoint: (text) => req("/api/kiosk/geo/resolve", { method: "POST", body: { text } }),
  saveKioskGeo: (body) => req("/api/kiosk/geo", { method: "PUT", body }),
  undoKioskCheckin: (id) => req(`/api/kiosk/log/${id}/undo`, { method: "POST" }),
  kioskLog: (date) => req(`/api/kiosk/log?date=${date}`),
  renameFolder: (body) => req("/api/hr/training-folders/rename", { method: "POST", body }),
  listRosterAll: () => req("/api/users/full?includeInactive=1"),
  removeStaff: (id) => req(`/api/users/${id}/deactivate`, { method: "PATCH" }),
  restoreStaff: (id) => req(`/api/users/${id}/reactivate`, { method: "PATCH" }),

  // Training library (upload or link, edit, delete)
  addTrainingVideoForm: (formData) => reqForm("/api/hr/training-videos", formData),
  updateTrainingVideo: (id, payload) => req(`/api/hr/training-videos/${id}`, { method: "PATCH", body: payload }),
  deleteTrainingVideo: (id) => req(`/api/hr/training-videos/${id}`, { method: "DELETE" }),
  trainingProgress: () => req("/api/hr/training-videos/progress"),

  // History import (old Google Sheet export)
  importChecklistHistory: (formData) => reqForm("/api/shift-checklist/import", formData),

  login: (credentials) => req("/api/auth/login", { method: "POST", body: credentials }),
  listRoster: () => req("/api/users"),
  listRosterFull: () => req("/api/users/full"),
  listShiftRoles: () => req("/api/users/shift-roles"),
  getStaffProfile: (id) => req(`/api/users/${id}/profile`),
  listTasks: () => req("/api/tasks"),
  createTask: (payload) => req("/api/tasks", { method: "POST", body: payload }),
  sendTask: (id) => req(`/api/tasks/${id}/send`, { method: "POST" }),
  setStatus: (id, status) => req(`/api/tasks/${id}/status`, { method: "PATCH", body: { status, channel: "web" } }),

  // Biometric attendance (WebAuthn — the phone's own fingerprint/Face ID)
  registeredDevices: () => req("/api/attendance/registered"),
  registrationOptions: () => req("/api/attendance/register/options"),
  registrationVerify: (body) => req("/api/attendance/register/verify", { method: "POST", body }),
  checkinOptions: () => req("/api/attendance/checkin/options"),
  checkinVerify: (body) => req("/api/attendance/checkin/verify", { method: "POST", body }),
  listAttendance: () => req("/api/attendance"),
  listTemplates: () => req("/api/templates"),
  listAdvisors: () => req("/api/advisors"),
  chatWithAdvisor: (id, messages) => req(`/api/advisors/${id}/chat`, { method: "POST", body: { messages } }),
  listPolicies: () => req("/api/policies"),
  libraryList: (folder) => req(`/api/library${folder ? `?folder=${folder}` : ""}`),
  libraryNewFolder: (parentId, name) => req("/api/library/folders", { method: "POST", body: { parentId, name } }),
  libraryRenameFolder: (id, name) => req(`/api/library/folders/${id}`, { method: "PATCH", body: { name } }),
  libraryAccess: (id, access) => req(`/api/library/folders/${id}`, { method: "PATCH", body: { access } }),
  libraryNewLink: (body) => req("/api/library/links", { method: "POST", body }),
  librarySetup: () => req("/api/library/setup", { method: "POST", body: {} }),
  libraryDeleteFolder: (id) => req(`/api/library/folders/${id}`, { method: "DELETE" }),
  libraryUpload: (fd) => reqForm("/api/library/files", fd),
  libraryImport: (fd) => reqForm("/api/library/import", fd),
  libraryRenameFile: (id, body) => req(`/api/library/files/${id}`, { method: "PATCH", body }),
  libraryReplaceFile: (id, fd) => reqForm(`/api/library/files/${id}/replace`, fd),
  libraryDeleteFile: (id) => req(`/api/library/files/${id}`, { method: "DELETE" }),
  libraryPreview: (id) => req(`/api/library/files/${id}/preview`),
  downloadLibraryFile: (id, name) => downloadFile(`/api/library/files/${id}/download`, name),
  async libraryBlobUrl(id) {
    const res = await fetch(`${BASE}/api/library/files/${id}/download?inline=1`, { headers: authHeaders() });
    if (!res.ok) throw new Error("Could not open the file");
    return URL.createObjectURL(await res.blob());
  },
  downloadPolicyFile: (id, name) => downloadFile(`/api/policies/${id}/file`, name),
  async openPolicyFile(id) {
    const w = window.open("", "_blank");
    try {
      const res = await fetch(`${BASE}/api/policies/${id}/file?inline=1`, { headers: authHeaders() });
      if (!res.ok) throw new Error("Could not open the file");
      const url = URL.createObjectURL(await res.blob());
      if (w) w.location.href = url; else window.location.href = url;
    } catch (e) { if (w) w.close(); alert(e.message); }
  },
  attachPolicyFile: (id, fd) => reqForm(`/api/policies/${id}/file`, fd),
  removePolicyFile: (id) => req(`/api/policies/${id}/file`, { method: "DELETE" }),
  deletePolicy: (id) => req(`/api/policies/${id}`, { method: "DELETE" }),
  acknowledgePolicy: (id) => req(`/api/policies/${id}/acknowledge`, { method: "POST" }),
  getReports: (days = 30) => req(`/api/reports/summary?days=${days}`),
  getAbout: () => req("/api/hr/about"),
  listTeam: () => req("/api/hr/team"),
  addTeamProfile: (payload) => req("/api/hr/team", { method: "POST", body: payload }),
  listOfferLetters: () => req("/api/hr/offer-letters"),
  draftOfferLetter: (payload) => req("/api/hr/offer-letters/draft", { method: "POST", body: payload }),
  offerCoverage: () => req("/api/hr/offer-letters/coverage"),
  removeOfferLetters: (ids) => req("/api/hr/offer-letters/remove", { method: "POST", body: { ids } }),
  downloadOfferDocx: (payload) => downloadFile("/api/hr/offer-letters/docx", "Offer-letter.docx", { method: "POST", body: payload }),
  downloadOfferPdf: (payload) => downloadFile("/api/hr/offer-letters/pdf", "Offer-letter.pdf", { method: "POST", body: payload }),
  offerTemplate: () => req("/api/hr/offer-template"),
  saveOfferTemplate: (text) => req("/api/hr/offer-template", { method: "PUT", body: { text } }),
  resetOfferTemplate: () => req("/api/hr/offer-template/reset", { method: "POST", body: {} }),
  previewOfferTemplate: (text, data) => req("/api/hr/offer-template/preview", { method: "POST", body: { text, data } }),
  importOfferTemplate: (formData) => reqForm("/api/hr/offer-template/import", formData),
  createOfferLetter: (payload) => req("/api/hr/offer-letters", { method: "POST", body: payload }),
  listTrainingVideos: () => req("/api/hr/training-videos"),
  addTrainingVideo: (payload) => req("/api/hr/training-videos", { method: "POST", body: payload }),
  markVideoWatched: (id) => req(`/api/hr/training-videos/${id}/watched`, { method: "POST" }),
  groomingBook: (m) => req("/api/grooming/book?month=" + m),
  groomingMark: (b) => req("/api/grooming/mark", { method: "PUT", body: b }),
  groomingAssign: (b) => req("/api/grooming/assign", { method: "PUT", body: b }),
  banner: () => req("/api/hr/banner"),
  eventsFeed: () => req("/api/hr/events/feed"),
  eom: () => req("/api/hr/eom"),
  setEom: (b) => req("/api/hr/eom", { method: "POST", body: b }),
  deleteEom: (id) => req("/api/hr/eom/" + id, { method: "DELETE" }),
  getEvents: (month) => req("/api/hr/events" + (month ? `?month=${month}` : "")),
  updateEvent: (id, payload) => req(`/api/hr/events/${id}`, { method: "PUT", body: payload }),
  deleteEvent: (id) => req(`/api/hr/events/${id}`, { method: "DELETE" }),
  uploadEventMedia: (id, files) => { const f = new FormData(); [...files].forEach((x) => f.append("files", x)); return reqForm(`/api/hr/events/${id}/media`, f); },
  deleteEventMedia: (id, mid) => req(`/api/hr/events/${id}/media/${mid}`, { method: "DELETE" }),
  myFines: () => req("/api/fines/mine"),
  patientDashSource: () => req("/api/clinic-ai/patient-dashboard/source"),
  savePatientDashSource: (url) => req("/api/clinic-ai/patient-dashboard/source", { method: "PUT", body: { url } }),
  pullPatientDash: () => req("/api/clinic-ai/patient-dashboard/pull", { method: "POST" }),
  listSheets: () => req("/api/sheets"),
  addSheets: (payload) => req("/api/sheets", { method: "POST", body: payload }),
  updateSheet: (id, payload) => req(`/api/sheets/${id}`, { method: "PUT", body: payload }),
  deleteSheet: (id) => req(`/api/sheets/${id}`, { method: "DELETE" }),
  sheetData: (id, fresh) => req(`/api/sheets/${id}/data${fresh ? "?fresh=1" : ""}`),
  listAutoMessages: () => req("/api/auto-messages"),
  saveAutoMessage: (id, payload) => req(id ? `/api/auto-messages/${id}` : "/api/auto-messages", { method: id ? "PUT" : "POST", body: payload }),
  deleteAutoMessage: (id) => req(`/api/auto-messages/${id}`, { method: "DELETE" }),
  autoMessageLog: (id) => req(`/api/auto-messages/${id}/log`),
  sendAutoMessageNow: (id) => req(`/api/auto-messages/${id}/send-now`, { method: "POST" }),
  setAutoMaster: (on) => req("/api/auto-messages/master", { method: "PUT", body: { on } }),
  setWhatsappLink: (url) => req("/api/auto-messages/whatsapp-link", { method: "PUT", body: { url } }),
  testWhatsapp: (phone) => req("/api/auto-messages/whatsapp-test", { method: "POST", body: { phone } }),
  testAutoMessage: (id) => req(`/api/auto-messages/${id}/test`, { method: "POST" }),
  addEvent: (payload) => req("/api/hr/events", { method: "POST", body: payload }),
  getSystemStatus: () => req("/api/admin/status"),
  getAuditLog: (limit = 100) => req(`/api/admin/audit?limit=${limit}`),
  driveInfo: () => req("/api/admin/drive"),
  saveDriveKeys: (clientId, clientSecret) => req("/api/admin/drive/keys", { method: "PUT", body: { clientId, clientSecret } }),
  saveDriveSettings: (time, includeBig) => req("/api/admin/drive/settings", { method: "PUT", body: { time, includeBig } }),
  driveConnect: (origin) => req("/api/admin/drive/connect", { method: "POST", body: { origin } }),
  driveBackupNow: () => req("/api/admin/drive/backup", { method: "POST", body: {} }),
  driveSendFiles: () => req("/api/admin/drive/backup-files", { method: "POST", body: {} }),
  driveDisconnect: () => req("/api/admin/drive", { method: "DELETE" }),
  backupCopy: () => req("/api/admin/backup-copy"),
  saveBackupCopy: (dir, includeBig, time) => req("/api/admin/backup-copy", { method: "PUT", body: { dir, includeBig, time } }),
  storage: () => req("/api/admin/storage"),
  cleanSnapshots: (days) => req("/api/admin/cleanup-snapshots", { method: "POST", body: { days } }),
  getBackups: () => req("/api/admin/backups"),
  createBackup: () => req("/api/admin/backups", { method: "POST", body: {} }),
  getOnboarding: () => req("/api/users/onboarding"),
  previewStaffList: (text) => req("/api/users/bulk-preview", { method: "POST", body: { text } }),
  applyStaffList: (rows) => req("/api/users/bulk-apply", { method: "POST", body: { rows } }),
  createStaff: (payload) => req("/api/users", { method: "POST", body: payload }),
  setOnboardingDocs: (id, docs) => req(`/api/users/${id}/onboarding-docs`, { method: "PATCH", body: { docs } }),
  changeMyPassword: (currentPassword, newPassword) => req("/api/auth/change-password", { method: "POST", body: { currentPassword, newPassword } }),
  changeMyPin: (currentPin, newPin) => req("/api/users/me/pin", { method: "POST", body: { currentPin, newPin } }),
  resetStaffPin: (id, newPin) => req(`/api/users/${id}/reset-pin`, { method: "POST", body: { newPin } }),
  saveShiftProgress: (payload) => req("/api/shift-checklist/progress", { method: "POST", body: payload }),
  updateUser: (id, payload) => req(`/api/users/${id}`, { method: "PATCH", body: payload }),
  listCompanies: () => req("/api/companies"),
  getPayProfile: (userId) => req(`/api/payroll/profile/${userId}`),
  savePayDetails: (userId, body) => req(`/api/payroll/profile/${userId}/details`, { method: "PUT", body }),
  listPayProfiles: () => req("/api/payroll/profiles"),
  setPayProfile: (payload) => req("/api/payroll/profile", { method: "POST", body: payload }),
  generatePayroll: (payload) => req("/api/payroll/generate", { method: "POST", body: payload }),
  listPayslips: () => req("/api/payroll"),
  editPayslip: (id, body) => req(`/api/payroll/${id}`, { method: "PUT", body }),
  payslipSwitch: () => req("/api/payroll/send-switch"),
  setPayslipSwitch: (on) => req("/api/payroll/send-switch", { method: "POST", body: { on } }),
  sendPayslip: (id) => req(`/api/payroll/${id}/send`, { method: "POST" }),
  deletePayslip: (id) => req(`/api/payroll/${id}`, { method: "DELETE" }),
  downloadPayslip: (id, name) => downloadFile(`/api/payroll/${id}/pdf`, name),
  async openPayslip(id) {
    const w = window.open("", "_blank");
    try {
      const res = await fetch(`${BASE}/api/payroll/${id}/pdf`, { headers: authHeaders() });
      if (!res.ok) throw new Error("Could not open the payslip");
      const url = URL.createObjectURL(await res.blob());
      if (w) w.location.href = url; else window.location.href = url;
    } catch (e) { if (w) w.close(); alert(e.message); }
  },
  runMonthlyPayrollNow: (period) => req("/api/jobs/run-monthly-payroll", { method: "POST", body: { period } }),
  runChecklistDigestNow: () => req("/api/jobs/run-checklist-digest", { method: "POST" }),

  // Staff Assistant chatbot + personal Tracker (available to every role)
  leaveConfig: () => req("/api/leave/config"),
  leaveOverview: () => req("/api/leave/overview"),
  leaveSeen: () => req("/api/leave/seen", { method: "POST" }),
  myLeave: () => req("/api/leave/mine"),
  applyLeave: (body) => req("/api/leave/apply", { method: "POST", body }),
  cancelLeave: (id) => req(`/api/leave/${id}`, { method: "DELETE" }),
  leaveRequests: (status) => req(`/api/leave/requests${status ? `?status=${status}` : ""}`),
  confirmLeave: (id, body) => req(`/api/leave/${id}/confirm`, { method: "POST", body }),
  decideLeave: (id, body) => req(`/api/leave/${id}/decide`, { method: "POST", body }),
  leaveSignature: () => req("/api/leave/signature"),
  saveLeaveSignature: (dataUrl) => req("/api/leave/signature", { method: "PUT", body: { dataUrl } }),
  deleteLeaveSignature: () => req("/api/leave/signature", { method: "DELETE" }),
  leaveMyWork: () => req("/api/leave/my-work"),
  leaveColleagues: () => req("/api/leave/colleagues"),
  leaveApprovals: () => req("/api/leave/approvals"),
  approveLeave: (id, body) => req(`/api/leave/${id}/approve`, { method: "POST", body }),
  coverRequests: () => req("/api/leave/cover-requests"),
  coverSign: (id) => req(`/api/leave/${id}/cover-sign`, { method: "POST" }),
  leaveCovering: () => req("/api/leave/covering"),
  leaveChain: () => req("/api/leave/chain"),
  // The letter is a PDF behind sign-in, so fetch it with the token and open it in a new tab.
  async openLeaveLetter(id) {
    const w = window.open("", "_blank");
    try {
      const res = await fetch(`${BASE}/api/leave/${id}/letter.pdf`, { headers: authHeaders() });
      if (!res.ok) throw new Error("Could not open the letter");
      const url = URL.createObjectURL(await res.blob());
      if (w) w.location.href = url; else window.location.href = url;
    } catch (e) { if (w) w.close(); alert(e.message); }
  },
  lateReport: (month) => req(`/api/leave/late?month=${month || ""}`),
  birthdays: (days) => req(`/api/leave/birthdays?days=${days || 60}`),
  saveLeaveRules: (body) => req("/api/leave/settings", { method: "PUT", body }),
  getAssistantFaqs: () => req("/api/assistant/faqs"),
  clinicAiConfig: () => req("/api/clinic-ai/config"),
  setClinicAiUrl: (url) => req("/api/clinic-ai/config", { method: "PUT", body: { url } }),
  askClinicAi: (message) => req("/api/clinic-ai/ask", { method: "POST", body: { message } }),
  askAssistant: (message) => req("/api/assistant/ask", { method: "POST", body: { message } }),
  getMySummary: () => req("/api/reports/my-summary"),

  // Shift checklist (the real recurring Opening/During-the-day/End-of-day
  // checklist per role, ported from the Apps Script system) — distinct from
  // the ad-hoc "tasks" above.
  getShiftChecklistTemplate: (role) => req("/api/shift-checklist/template" + (role ? `?role=${encodeURIComponent(role)}` : "")),
  myChecklistRoles: () => req("/api/shift-checklist/my-roles"),
  checklistAssignments: () => req("/api/shift-checklist/assignments"),
  saveChecklistAssignment: (roleName, userIds) => req("/api/shift-checklist/assignments", { method: "PUT", body: { roleName, userIds } }),
  getShiftChecklistToday: () => req("/api/shift-checklist/today"),
  submitShiftChecklist: (formData) => reqForm("/api/shift-checklist/submit", formData),
  getShiftChecklistSubmissions: (params = {}) => {
    const qs = new URLSearchParams(params).toString();
    return req(`/api/shift-checklist/submissions${qs ? `?${qs}` : ""}`);
  },
};

// Pictures are private: <img> tags cannot send headers, so the sign-in token goes in the address.
export const photoUrl = (id, v = "") => `${BASE}/api/users/${id}/photo?token=${encodeURIComponent(localStorage.getItem("token") || "")}&v=${v}`;
export const snapUrl = (id) => `${BASE}/api/kiosk/snap/${id}?token=${encodeURIComponent(localStorage.getItem("token") || "")}`;

// The clinic phone talks to the server with its own limited key (it never signs in as a person).
export const kioskApi = {
  key: () => { // the key lives in localStorage, and also in the address (?key= or #key=) so an iPhone home-screen icon, which has separate storage, still has it
    let k = ""; try { k = localStorage.getItem("kioskKey") || ""; } catch {}
    const m = /[?#&]key=([^&#]+)/.exec(window.location.search + window.location.hash);
    if (m) { try { const f = decodeURIComponent(m[1]).replace(/[^\w.-]/g, ""); if (f) { k = f; localStorage.setItem("kioskKey", f); } } catch {} }
    return k;
  },
  phoneId: () => { // one id per phone, so a single shared link can still be tracked phone by phone
    try { let id = localStorage.getItem("kioskPhoneId"); if (!id) { id = (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(36).slice(2)).replace(/[^\w-]/g, ""); localStorage.setItem("kioskPhoneId", id); } return id; } catch { return ""; }
  },
  async call(path, body) {
    const ctl = new AbortController(), timer = setTimeout(() => ctl.abort(), 15000); // a stuck weak connection must fail, not hang
    let res; try { res = await fetch(`${BASE}/api/kiosk/${path}`, { method: body ? "POST" : "GET", headers: { "Content-Type": "application/json", Authorization: `Bearer ${kioskApi.key()}`, "x-phone-id": kioskApi.phoneId(), "x-scan-info": window.__scan ? `${window.__scan.b};${window.__scan.ms}` : "" }, body: body ? JSON.stringify(body) : undefined, signal: ctl.signal }); } finally { clearTimeout(timer); }
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
    return data;
  },
};
