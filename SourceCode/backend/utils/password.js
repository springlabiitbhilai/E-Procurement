import bcrypt from "bcryptjs";
import crypto from "crypto";

// ======================================
// PASSWORDS
// New accounts store bcrypt(password). Accounts created earlier stored
// bcrypt(SHA-256(password)) because the browser hashed the password first.
// On the first login with the plain password the stored hash is upgraded, so
// nobody has to reset anything.
// ======================================

const sha256Hex = (text) =>
  crypto.createHash("sha256").update(text).digest("hex");

// Settings are read when used (config/env.js has validated them at start-up)
const cost = () => Number(process.env.BCRYPT_COST) || 11;
const allowLegacy = () =>
  String(process.env.ALLOW_LEGACY_PREHASH_LOGIN ?? "true").toLowerCase() !== "false";

export const hashPassword = (password) => bcrypt.hash(password, cost());

// Compared when the account does not exist, so "unknown email" takes as long
// as "wrong password" and cannot be told apart by timing
let dummyHash;
const getDummyHash = () =>
  (dummyHash ??= bcrypt.hash("not-a-real-password", cost()));

const LOOKS_LIKE_DIGEST = /^[a-f0-9]{64}$/;

// -> { ok, upgrade }  upgrade = the plain password to re-hash, if needed
export const checkPassword = async (user, supplied) => {
  if (!user?.password) {
    await bcrypt.compare(String(supplied), await getDummyHash());
    return { ok: false };
  }

  const password = String(supplied);

  if (user.pwFormat === "raw") {
    return { ok: await bcrypt.compare(password, user.password) };
  }

  // Older account, plain password sent by the current frontend
  if (await bcrypt.compare(sha256Hex(password), user.password)) {
    return { ok: true, upgrade: password };
  }

  // Older account, SHA-256 digest sent by a cached copy of the old frontend
  if (
    allowLegacy() &&
    LOOKS_LIKE_DIGEST.test(password) &&
    (await bcrypt.compare(password, user.password))
  ) {
    return { ok: true };
  }

  return { ok: false };
};
