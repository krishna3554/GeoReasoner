import { BrowserRouter, Routes, Route, useLocation } from "react-router-dom";
import ProtectedRoute from "./components/protectedRoute";
import Sidebar from "./components/Sidebar";
import Login from "./pages/Login";
import Signup from "./pages/Signup";
import Dashboard from "./pages/Dashboard";
import DisasterMap from "./pages/DisasterMap";
import Incidents from "./pages/Incidents";
import DamageAnalysis from "./pages/DamageAnalysis";
import Reports from "./pages/Reports";
import RoutesPage from "./pages/Routes";
import Resources from "./pages/Resources";
import Protocols from "./pages/Protocols";
import UserManagement from "./pages/UserManagement";
import RoleProtectedRoute from "./components/RoleProtectedRoute";

function AppContent() {
  const location = useLocation();
  const isLoginPage = ["/login", "/signup"].includes(location.pathname);

  return (
    <div className={isLoginPage ? "app-shell login-shell" : "app-shell"}>
      {!isLoginPage && <Sidebar />}

      <main className="flex-1">
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/signup" element={<Signup />} />

            <Route element={<ProtectedRoute />}>
              <Route element={<RoleProtectedRoute />}>
                <Route path="/" element={<Dashboard />} />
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
          </Routes>
      </main>
    </div>
  );
}

function App() {
  return <BrowserRouter><AppContent /></BrowserRouter>;
}

export default App;
