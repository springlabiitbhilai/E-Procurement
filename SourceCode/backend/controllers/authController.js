import crypto from "crypto";
import User from "../models/user.js";
import { hashPassword, checkPassword } from "../utils/password.js";
import { assertRsaPublicKey } from "../utils/signature.js";
import { signLoginToken, signSetupToken, verifySetupToken } from "../middleware/auth.js";
import { env } from "../config/env.js";
import { OFFICER_ROLES } from "../validators/common.js";
import { sendCaught, HttpError } from "../utils/http.js";

// Emails were stored as typed before they were lower-cased, so lookups ignore
// case (collation strength 2) and work for old and new accounts alike
const CASE_INSENSITIVE = { locale: "en", strength: 2 };

const findByEmail = (email) =>
  User.findOne({ email }).collation(CASE_INSENSITIVE);

const sameSecret = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && crypto.timingSafeEqual(x, y);
};

// ---------------------------------------------------------------------------
// POST /api/signup
// ---------------------------------------------------------------------------
export const signup = async (req, res) => {
  try {
    const { fullName, email, employeeId, department, role, password, inviteCode } =
      req.valid.body;

    // Officer desks (Dean, DRRD, R&D, Media Cell) are not open to anybody who
    // can type a role into the form: they need the invitation code
    if (OFFICER_ROLES.includes(role) && env.OFFICER_INVITE_CODE) {
      if (!inviteCode || !sameSecret(inviteCode, env.OFFICER_INVITE_CODE)) {
        throw new HttpError(403, "A valid invitation code is required for this role");
      }
    }

    if (await findByEmail(email)) {
      throw new HttpError(409, "Email already registered");
    }

    // The employee ID decides which projects a PI is shown, so two accounts
    // may not share one
    const sameEmployee = await User.findOne({ employeeId }).collation(CASE_INSENSITIVE);
    if (sameEmployee) {
      throw new HttpError(409, "This employee ID is already registered");
    }

    // only one active account for each officer role
    if (OFFICER_ROLES.includes(role)) {
      const holder = await User.findOne({ role, active: { $ne: false } });
      if (holder) {
        throw new HttpError(409, `A ${role} account already exists. Only one is allowed.`);
      }
    }

    const user = await User.create({
      fullName,
      email,
      employeeId,
      department,
      role,
      password: await hashPassword(password),
      pwFormat: "raw",
    });

    // short-lived token that can only be used to save the first public key
    res.json({ success: true, userId: user._id, setupToken: signSetupToken(user._id) });
  } catch (error) {
    // two signups at the same moment: the unique index stops the second one
    if (error.code === 11000) {
      const message = error.keyPattern?.singletonRole
        ? "An account for this office already exists. Only one is allowed."
        : "Email already registered";
      return res.status(409).json({ success: false, message });
    }
    sendCaught(res, error);
  }
};

// ---------------------------------------------------------------------------
// POST /api/save-public-key   (setup token from signup)
// The key can be saved only once and only for the account the token belongs to.
// ---------------------------------------------------------------------------
export const savePublicKey = async (req, res) => {
  try {
    const header = req.headers.authorization || "";
    const token = header.startsWith("Bearer ") ? header.slice(7) : "";

    let userId;
    try {
      userId = verifySetupToken(token).id;
    } catch {
      throw new HttpError(401, "Key setup expired or invalid. Please sign up again.");
    }

    const { publicKey } = req.valid.body;

    if (!assertRsaPublicKey(publicKey)) {
      throw new HttpError(400, "Invalid public key (an RSA key of at least 2048 bits is required)");
    }

    // matches only an account that has no key yet
    const user = await User.findOneAndUpdate(
      { _id: userId, publicKey: { $in: [null, ""] } },
      { publicKey },
      { new: true },
    );

    if (!user) {
      throw new HttpError(
        409,
        "A verification key is already registered for this account. Contact the administrator to replace it.",
      );
    }

    res.json({ message: "Verification key saved successfully" });
  } catch (error) {
    sendCaught(res, error);
  }
};

// ---------------------------------------------------------------------------
// POST /api/login
// One answer for every kind of failure (unknown email, wrong password, wrong
// role, inactive account), so the response cannot be used to find out which
// accounts exist or which role they hold.
// ---------------------------------------------------------------------------
const LOGIN_FAILED =
  "Invalid credentials. Check your email, password and the selected role.";

export const login = async (req, res) => {
  try {
    const { email, password, role } = req.valid.body;

    const user = await findByEmail(email).select("+password");
    const result = await checkPassword(user, password);

    if (!user || !result.ok || user.role !== role || user.active === false) {
      return res.status(401).json({ success: false, message: LOGIN_FAILED });
    }

    // first login after the password change: store the proper hash
    if (result.upgrade) {
      try {
        await User.updateOne(
          { _id: user._id },
          { password: await hashPassword(result.upgrade), pwFormat: "raw" },
        );
      } catch (err) {
        console.error("Password upgrade failed:", err.message);
      }
    }

    res.json({
      success: true,
      token: signLoginToken(user),
      user: {
        fullName: user.fullName,
        role: user.role,
        email: user.email,
        employeeId: user.employeeId,
        department: user.department,
      },
    });
  } catch (error) {
    sendCaught(res, error);
  }
};

// ---------------------------------------------------------------------------
// POST /api/logout
// Ends every session of the account: tokens issued before now stop working.
// ---------------------------------------------------------------------------
export const logout = async (req, res) => {
  try {
    await User.updateOne({ _id: req.user.id }, { $inc: { tokenVersion: 1 } });
    res.json({ success: true });
  } catch (error) {
    sendCaught(res, error);
  }
};

// ---------------------------------------------------------------------------
// GET /api/my-public-key
// Lets the browser check that an uploaded signing key belongs to the logged-in
// account before submitting. Public keys are not secret.
// ---------------------------------------------------------------------------
export const myPublicKey = async (req, res) => {
  try {
    const user = await User.findById(req.user.id).select("publicKey");

    if (!user?.publicKey) {
      throw new HttpError(404, "Public key not found");
    }

    res.json({ publicKey: user.publicKey });
  } catch (error) {
    sendCaught(res, error);
  }
};
