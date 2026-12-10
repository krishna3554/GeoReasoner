import { useEffect, useState } from "react";
import rolePermissions from "../config/rolePermissions";
import { NavLink, useNavigate } from "react-router-dom";
import { Bot, LayoutDashboard, Map, TriangleAlert, Building2, FileText, Route, Truck, Shield, LogOut, Users, Menu } from "lucide-react";
import { getAssistantHealth } from "../api/responseAssistant";

const items = [["Dashboard", "/", LayoutDashboard], ["Response Assistant", "/assistant", Bot], ["Disaster Map", "/map", Map], ["Incidents", "/incidents", TriangleAlert], ["Damage Analysis", "/damage-analysis", Building2], ["Reports", "/reports", FileText], ["Routes", "/routes", Route], ["Resources", "/resources", Truck], ["Protocols", "/protocols", Shield], ["User Management", "/users", Users]];

export default function Sidebar() {
  const [expanded, setExpanded] = useState(false);
  const [health, setHealth] = useState(null);
  const navigate = useNavigate();
  const user = JSON.parse(localStorage.getItem("user") || "null");
  const allowedRoutes = rolePermissions[user?.role] || [];
  useEffect(() => {
    const controller = new AbortController();
    async function checkHealth() {
      try { const data = await getAssistantHealth(controller.signal); if (!controller.signal.aborted) setHealth(data); }
      catch { if (!controller.signal.aborted) setHealth({ status: "unavailable" }); }
    }
    checkHealth();
    const interval = setInterval(checkHealth, 60000);
    return () => { controller.abort(); clearInterval(interval); };
  }, []);
  const logout = () => { localStorage.removeItem("token"); localStorage.removeItem("user"); navigate("/login"); };
  const dependencies = [["Operations API", health?.status], ["Database", health?.dependencies?.database?.status], ["Damage model", health?.dependencies?.ml?.status], ["External providers", health?.dependencies?.providers?.status]];
  return <aside className={`app-sidebar ${expanded ? "sidebar-expanded" : ""}`}>
    <div className="mobile-brand"><div className="brand-mark">G</div><strong>GeoReasoner</strong></div>
    <div className="sidebar-section-title">COMMAND NAVIGATION</div>
    <nav>{items.filter(([, path]) => allowedRoutes.includes(path)).map(([label, path, Icon]) => <NavLink aria-label={label} title={label} onClick={() => setExpanded(false)} key={path} to={path} end={path === "/"} className={({ isActive }) => isActive ? "active" : ""}><Icon size={17} /><span>{label}</span></NavLink>)}</nav>
    <div className="sidebar-spacer" />
    <div className="system-status"><div className="sidebar-section-title">SERVICE HEALTH</div>{dependencies.map(([label, status]) => <div key={label}><span><i className={`health-dot health-${status || "unknown"}`} />{label}</span><b>{String(status || (health ? "unknown" : "checking")).replaceAll("_", " ")}</b></div>)}</div>
    <div className="sidebar-user"><div className="profile">{(user?.name || "RS").slice(0, 2).toUpperCase()}</div><div><strong>{user?.name || "Responder"}</strong><span>{user?.role || "VIEWER"}</span></div><button aria-label="Logout" onClick={logout}><LogOut size={16} /></button></div>
    <button className="sidebar-toggle" aria-label={expanded ? "Collapse navigation" : "Expand navigation"} aria-expanded={expanded} onClick={() => setExpanded(!expanded)}><Menu size={20} /></button>
  </aside>;
}
