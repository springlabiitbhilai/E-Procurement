import mongoose from "mongoose";

// Offices that must have exactly one active holder
const SINGLE_ROLES = ["DRRD", "DORD", "RND", "MEDIA_CELL"];

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PUBLIC_KEY = /^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----\s*$/;

const userSchema = new mongoose.Schema({
  fullName: {
    type: String,
    required: [true, "Full name is required"],
    trim: true,
    minlength: 2,
    maxlength: 120,
  },
  email: {
    type: String,
    required: [true, "Email is required"],
    unique: true,
    trim: true,
    lowercase: true,
    maxlength: 254,
    match: [EMAIL, "Email is not valid"],
  },
  employeeId: {
    type: String,
    required: [true, "Employee ID is required"],
    trim: true,
    maxlength: 40,
    index: true,
  },
  department: {
    type: String,
    required: [true, "Department is required"],
    trim: true,
    maxlength: 80,
  },
  role: {
    type: String,
    enum: ["PI", "DORD", "RND", "DRRD", "MEDIA_CELL"],
    required: true,
  },

  // bcrypt hash. Never returned by a query unless asked for with
  // .select("+password"), so it cannot leak through a careless response.
  password: { type: String, required: true, select: false },

  // "legacy-sha256": the hash is bcrypt(SHA-256(password)), made when the
  // browser hashed the password first. "raw": bcrypt(password). Legacy hashes
  // are upgraded on the next login (utils/password.js).
  pwFormat: {
    type: String,
    enum: ["legacy-sha256", "raw"],
    default: "legacy-sha256",
  },

  publicKey: {
    type: String,
    validate: {
      validator: (value) => !value || PUBLIC_KEY.test(value),
      message: "Public key must be a PEM public key",
    },
  },

  // Raised on logout (and by an administrator to end every session of an
  // account). Tokens carry the value they were issued with and stop working
  // when it no longer matches.
  tokenVersion: { type: Number, default: 0 },

  // Inactive accounts cannot log in. They are kept (never deleted) so old
  // signatures made with their key can still be verified.
  active: { type: Boolean, default: true },

  // Set automatically by the hook below. The unique index allows only ONE
  // active user per officer role. PIs leave it empty, so any number of PIs
  // is fine.
  singletonRole: { type: String, unique: true, sparse: true },
});

userSchema.pre("validate", function (next) {
  this.singletonRole =
    SINGLE_ROLES.includes(this.role) && this.active !== false
      ? this.role
      : undefined;
  next();
});

export default mongoose.model("User", userSchema);
