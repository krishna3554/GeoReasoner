import { lazy, Suspense } from "react";
import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import ProtectedRoute from "./components/protectedRoute";
import Sidebar from "./components/Sidebar";
const Login = lazy(() => import("./pages/Login"));
const Dashboard = lazy(() => import("./pages/Dashboard"));
const ResponseAssistant = lazy(() => import("./pages/ResponseAssistant"));
const DisasterMap = lazy(() => import("./pages/DisasterMap"));
const Incidents = lazy(() => import("./pages/Incidents"));
const DamageAnalysis = lazy(() => import("./pages/DamageAnalysis"));
const Reports = lazy(() => import("./pages/Reports"));
const RoutesPage = lazy(() => import("./pages/Routes"));
const Resources = lazy(() => import("./pages/Resources"));
const Protocols = lazy(() => import("./pages/Protocols"));
const UserManagement = lazy(() => import("./pages/UserManagement"));
import RoleProtectedRoute from "./components/RoleProtectedRoute";

function AppContent() {
  const location = useLocation();
  const isLoginPage = location.pathname === "/login";

  return (
    <div className={isLoginPage ? "app-shell login-shell" : "app-shell"}>
      {!isLoginPage && <Sidebar />}

      <main className="flex-1">
          <Suspense fallback={<p role="status" style={{ padding: 32 }}>Loading workspace…</p>}><Routes>
            <Route path="/login" element={<Login />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<RoleProtectedRoute />}>
                <Route path="/" element={<Dashboard />} />
                <Route path="/assistant" element={<ResponseAssistant />} />
                <Route path="/map" element={<DisasterMap />} />
                <Route path="/incidents" element={<Incidents />} />
                <Route path="/damage-analysis" element={<DamageAnalysis />} />
                <Route path="/reports" element={<Reports />} />
                <Route path="/routes" element={<RoutesPage />} />
                <Route path="/resources" element={<Resources />} />
                <Route path="/protocols" element={<Protocols />} />
                <Route path="/users" element={<UserManagement />} />
              </Route>
            </Route>
          </Routes></Suspense>
      </main>
    </div>
  );
}

function App() {
  return <BrowserRouter><AppContent /></BrowserRouter>;
}

export default App;
