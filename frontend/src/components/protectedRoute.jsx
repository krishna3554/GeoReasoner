import { Navigate, Outlet } from "react-router-dom";
import { clearSession, isTokenExpired } from "../api/session";

function ProtectedRoute() {
  const token = localStorage.getItem("token");

  if (!token) {
    return <Navigate to="/login" replace />;
  }

  if (isTokenExpired(token)) {
    clearSession();
    return <Navigate to="/login?expired=1" replace />;
  }

  return <Outlet />;
}

export default ProtectedRoute;