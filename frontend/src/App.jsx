import { useState, useEffect } from "react";
import { api } from "./api.js";
import Login from "./pages/Login.jsx";
import AdminDashboard from "./pages/AdminDashboard.jsx";
import StaffDashboard from "./pages/StaffDashboard.jsx";
import MyDocumentsPage from "./pages/MyDocumentsPage.jsx";
import PoliciesPage from "./pages/PoliciesPage.jsx";
import LibraryPage from "./pages/LibraryPage.jsx";
import ReportsPage from "./pages/ReportsPage.jsx";
import AboutPage from "./pages/AboutPage.jsx";
import LearningPage from "./pages/LearningPage.jsx";
import EventsPage from "./pages/EventsPage.jsx";
import RosterPage from "./pages/RosterPage.jsx";
import AgentMapPage from "./pages/AgentMapPage.jsx";
import AutoMessagesPage from "./pages/AutoMessagesPage.jsx";
import LeavePage from "./pages/LeavePage.jsx";
import OfferLettersPage from "./pages/OfferLettersPage.jsx";
import PayrollPage from "./pages/PayrollPage.jsx";
import StaffAdminPage from "./pages/StaffAdminPage.jsx";
import AssistantPage from "./pages/AssistantPage.jsx";
import TrackerPage from "./pages/TrackerPage.jsx";
import RoomsPage from "./pages/RoomsPage.jsx";
import GroomingPage from "./pages/GroomingPage.jsx";
import ShiftChecklistPage from "./pages/ShiftChecklistPage.jsx";
import StaffProfilePage from "./pages/StaffProfilePage.jsx";
import SystemPage from "./pages/SystemPage.jsx";
import ConnectedToolPage from "./pages/ConnectedToolPage.jsx";
import ClinicAIPage from "./pages/ClinicAIPage.jsx";
import AttendancePage from "./pages/AttendancePage.jsx";
import ExitsPage from "./pages/ExitsPage.jsx";
import OnboardingPage from "./pages/OnboardingPage.jsx";
import ClinicDashboardPage from "./pages/ClinicDashboardPage.jsx";
import DepartmentsPage from "./pages/DepartmentsPage.jsx";
import DocumentsPage from "./pages/DocumentsPage.jsx";
import KioskPage from "./pages/KioskPage.jsx";
import InstallPage from "./pages/InstallPage.jsx";
import LumiFloat from "./components/LumiFloat.jsx";
import { doll } from "./components/Doll.jsx";
import HelpPage from "./pages/HelpPage.jsx";
import TaskPopup from "./components/TaskPopup.jsx";
import ChangePinModal from "./components/ChangePinModal.jsx";

const VIEW_KEY = {
  "Dashboard": "dashboard", "AI Advisors": "assistant", "Policies": "policies", "SOPs": "sops", "Reports": "reports",
  "About": "about", "Learning": "learning", "Events": "events", "Auto Messages": "automessages", "AI Agents": "agentmap", "HR": "hr", "Payroll": "payroll", "Staff": "staff",
  "Assistant": "assistant", "Help": "help", "Tracker": "tracker", "Shift Checklist": "shiftchecklist", "Procedure Rooms": "rooms", "Grooming": "grooming", "Shift Logs": "dashboards", "Onboarding": "onboarding", "System": "system", "Attendance": "attendance", "Clinic Assistant": "clinicassistant", "My Documents": "mydocs", "Dashboards": "dashboards", "Documents": "documents", "Departments": "departments", "Roster": "roster", "Exits": "exits", "Leave": "leave", "My Profile": "myprofile",
};

export default function App() {
  const path = window.location.pathname.replace(/\/+$/, "");
  return path === "/kiosk" ? <KioskPage /> : path === "/install" ? <InstallPage /> : <MainApp />;
}

function MainApp() {
  const [user, setUser] = useState(() => {
    const raw = localStorage.getItem("user");
    return raw ? JSON.parse(raw) : null;
  });
  const [view, setView] = useState(() => { // coming back from Google's "allow access" screen: show the System page with the result
    try { const q = new URLSearchParams(window.location.search).get("drive"); if (q) { sessionStorage.setItem("driveMsg", q); window.history.replaceState(null, "", window.location.pathname); return "system"; } } catch {}
    return "dashboard";
  });
  // Check the saved sign-in as soon as the app opens, so an old login is cleared right away instead of failing mid-task.
  useEffect(() => {
    if (!localStorage.getItem("token")) return;
    api.refreshSession().then((r) => { if (r?.token) localStorage.setItem("token", r.token); }).catch(() => {});
    api.portalMe().then((m) => {   // pick up access changes the admin made since this person last signed in
      const a = m?.access; if (!a) return;
      setUser((u) => {
        if (!u || (u.role === a.role && !!u.isHr === !!a.isHr && !!u.leadership === !!a.leadership)) return u;
        const next = { ...u, role: a.role, isHr: a.isHr, leadership: a.leadership };
        localStorage.setItem("user", JSON.stringify(next)); return next;
      });
    }).catch(() => {});
  }, []);
  const [helpStart, setHelpStart] = useState("help");
  useEffect(() => { // a tap on the bell opens the help desk or the message
    const f = (e) => { if (e.detail?.view === "Help") { setHelpStart(String(e.detail.kind || "").startsWith("dm:") ? "dm" : "help"); setView("help"); } };
    window.addEventListener("hub-goto", f); return () => window.removeEventListener("hub-goto", f);
  }, []);
  const [profile, setProfile] = useState(null); // { id, from } while viewing a staff profile
  useEffect(() => { // the search box and the picture at the top open pages through this
    const f = (e) => { if (e.detail) setView(VIEW_KEY[e.detail] || e.detail); };
    window.addEventListener("hub-nav", f); return () => window.removeEventListener("hub-nav", f);
  }, []);

  function logout() {
    doll("goodbye", 1200);
    setTimeout(() => {
      localStorage.removeItem("token");
      localStorage.removeItem("user");
      setUser(null);
      setView("dashboard");
    }, 800);
  }
  function navigate(item) {
    setView(VIEW_KEY[item] || item);
  }
  function openProfile(id, from) {
    setProfile({ id, from });
    setView("staffprofile");
  }

  if (!user) return <Login onLoggedIn={(u) => { try { sessionStorage.setItem("doll_welcome", "1"); } catch {} setUser(u); }} />;

  function pinChanged() {
    const next = { ...user, mustChangePin: false };
    localStorage.setItem("user", JSON.stringify(next));
    setUser(next);
  }
  const pinGate = user.mustChangePin ? <ChangePinModal forced onDone={pinChanged} /> : null;
  return <>{pinGate}{user && <TaskPopup onOpen={() => navigate(user.role === "staff" ? "My checklist" : "Dashboard")} />}{renderApp()}{user && view !== "clinicassistant" && <LumiFloat user={user} />}</>;

  function renderApp() {
  if (user.role === "admin" || user.role === "manager") {
    if (view === "system" && user.role === "admin") return <SystemPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "clinicassistant") return <ClinicAIPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "dashboards") return <ClinicDashboardPage user={user} onLogout={logout} onBack={navigate} onNavigate={navigate} />;
    if (view === "exits" && (user.role === "admin" || user.isHr)) return <ExitsPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "onboarding" && (user.role === "admin" || user.isHr)) return <OnboardingPage user={user} onLogout={logout} onBack={navigate} onOpenProfile={() => navigate("Staff")} />;
    if (view === "mydocs" && user.role === "manager") return <MyDocumentsPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "leave") return <LeavePage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "attendance") return <AttendancePage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "departments") return <DepartmentsPage user={user} onLogout={logout} onBack={navigate} onOpenProfile={(id) => openProfile(id, "Departments")} />;
    if (view === "documents") return <DocumentsPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "assistant") return <AssistantPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "tracker") return <TrackerPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "rooms") return <RoomsPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "grooming") return <GroomingPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "shiftchecklist") return <ShiftChecklistPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "myprofile") return <StaffProfilePage user={user} staffId="me" onLogout={logout} onBack={navigate} />;
    if (view === "staffprofile" && profile) return <StaffProfilePage user={user} staffId={profile.id} backLabel={profile.from} onLogout={logout} onBack={navigate} />;
    if (view === "policies") return <PoliciesPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "sops") return <LibraryPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "reports") return <ReportsPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "about") return <AboutPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "learning") return <LearningPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "agentmap" && (user.role === "admin" || user.leadership)) return <AgentMapPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "automessages") return <AutoMessagesPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "events") return <EventsPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "help") return <HelpPage user={user} onLogout={logout} onBack={navigate} start={helpStart} />;
    if (view === "roster") return <RosterPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "hr" && user.role === "admin") return <OfferLettersPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "payroll" && user.role === "admin") return <PayrollPage user={user} onLogout={logout} onBack={navigate} />;
    if (view === "staff" && user.role === "admin") return <StaffAdminPage user={user} onLogout={logout} onBack={navigate} onOpenProfile={(id) => openProfile(id, "Staff")} />;
    return <AdminDashboard user={user} onLogout={logout} onNavigate={navigate} onOpenProfile={(id) => openProfile(id, "Dashboard")} />;
  }
  return <StaffDashboard user={user} onLogout={logout} />;
  }
}
