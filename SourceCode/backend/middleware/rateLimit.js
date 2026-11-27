import rateLimit from "express-rate-limit";

const tooMany = (message) => (req, res) =>
  res.status(429).json({ success: false, message });

const base = {
  standardHeaders: "draft-7",
  legacyHeaders: false,
};

// Whole API, per visitor IP
export const apiLimiter = rateLimit({
  ...base,
  windowMs: 60 * 1000,
  limit: 300,
  skip: (req) => req.path === "/",
  handler: tooMany("Too many requests. Please slow down."),
});

// Login: a visitor IP may try 30 times in 15 minutes ...
export const loginIpLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 30,
  handler: tooMany("Too many login attempts. Try again in 15 minutes."),
});

// ... and a single account only 10 times, wherever the attempts come from
// (blocks credential stuffing against one person from many addresses)
export const loginAccountLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 10,
  keyGenerator: (req) =>
    `acct:${String(req.body?.email || "").trim().toLowerCase().slice(0, 254)}`,
  // only failed attempts count, so a user who logs in properly is never locked
  skipSuccessfulRequests: true,
  handler: tooMany("Too many failed attempts for this account. Try again in 15 minutes."),
});

export const signupLimiter = rateLimit({
  ...base,
  windowMs: 60 * 60 * 1000,
  limit: 10,
  handler: tooMany("Too many sign-up attempts. Try again later."),
});

// Setup-token key registration
export const keyLimiter = rateLimit({
  ...base,
  windowMs: 15 * 60 * 1000,
  limit: 20,
  handler: tooMany("Too many requests. Try again later."),
});
