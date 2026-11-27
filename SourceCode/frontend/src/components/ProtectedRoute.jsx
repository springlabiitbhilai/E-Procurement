import { Navigate } from "react-router-dom";

// allowedRole: one role, allowedRoles: several. The server checks the role on
// every request; this only keeps people off screens that are not theirs.
export default function ProtectedRoute({ children, allowedRole, allowedRoles }) {
  const token = localStorage.getItem("token");
  const role = localStorage.getItem("role");

  if (!token) {
    return <Navigate to="/" replace />;
  }

  const allowed = allowedRoles || (allowedRole ? [allowedRole] : null);

  if (allowed && !allowed.includes(role)) {
    return <Navigate to="/" replace />;
  }

  return children;
}
