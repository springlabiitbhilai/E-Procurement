// JWT authentication and role check
import jwt from "jsonwebtoken";
import crypto from "crypto";
import User from "../models/user.js";
import { env } from "../config/env.js";

const ALGORITHM = "HS256";

// Login token. It carries the account's tokenVersion so it can be revoked.
export const signLoginToken = (user) =>
  jwt.sign(
    {
      id: user._id,
      fullName: user.fullName,
      role: String(user.role).toUpperCase(),
      email: user.email,
      employeeId: user.employeeId,
      department: user.department,
      tv: user.tokenVersion || 0,
    },
    env.JWT_SECRET,
    { algorithm: ALGORITHM, expiresIn: env.JWT_EXPIRES_IN },
  );

// Key-setup tokens use a different secret, derived from the login secret, so a
// setup token can never be used to log in (and vice versa).
const setupSecret = () =>
  crypto.createHmac("sha256", env.JWT_SECRET).update("key-setup").digest("hex");

export const signSetupToken = (userId) =>
  jwt.sign({ id: userId, purpose: "key-setup" }, setupSecret(), {
    algorithm: ALGORITHM,
    expiresIn: "30m",
  });

export const verifySetupToken = (token) => {
  const decoded = jwt.verify(token, setupSecret(), { algorithms: [ALGORITHM] });
  if (decoded.purpose !== "key-setup") throw new Error("wrong token purpose");
  return decoded;
};

// `code` lets the frontend tell "your session is over" apart from other 401s
// (for example a wrong signing key, which must NOT log the user out)
const deny = (res, status, message, code) =>
  res.status(status).json({ success: false, message, msg: message, ...(code && { code }) });

export const auth =
  (roles = []) =>
  async (req, res, next) => {
    try {
      const [scheme, token] = (req.headers.authorization || "").split(" ");

      if (scheme !== "Bearer" || !token) return deny(res, 401, "No token", "SESSION_INVALID");

      let decoded;
      try {
        decoded = jwt.verify(token, env.JWT_SECRET, { algorithms: [ALGORITHM] });
      } catch {
        return deny(res, 401, "Invalid or expired token", "SESSION_INVALID");
      }

      // The account is checked on every request, so deactivating it, changing
      // its role or logging out takes effect at once (not when the token expires)
      const user = await User.findById(decoded.id).select(
        "fullName email employeeId department role active tokenVersion",
      );

      if (
        !user ||
        user.active === false ||
        (user.tokenVersion || 0) !== (decoded.tv || 0) ||
        String(user.role).toUpperCase() !== String(decoded.role).toUpperCase()
      ) {
        return deny(res, 401, "Session expired. Please log in again.", "SESSION_INVALID");
      }

      // From the database, not from the token
      req.user = {
        id: String(user._id),
        fullName: user.fullName,
        email: user.email,
        employeeId: user.employeeId,
        department: user.department,
        role: String(user.role).toUpperCase(),
      };

      if (roles.length && !roles.includes(req.user.role)) {
        return deny(res, 403, "Forbidden");
      }

      next();
    } catch (err) {
      console.error("Auth error:", err);
      return deny(res, 500, "Server error");
    }
  };
