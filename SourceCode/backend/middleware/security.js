import helmet from "helmet";
import cors from "cors";
import multer from "multer";
import { env } from "../config/env.js";
import { HttpError } from "../utils/http.js";

// Security headers (HSTS, nosniff, frame protection, no x-powered-by ...).
// The API only returns JSON and files, so the browser is told to treat
// everything as data and never run it.
export const securityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'none'"],
      formAction: ["'none'"],
    },
  },
  // The frontend is on another origin and reads our responses through CORS
  crossOriginResourcePolicy: { policy: "cross-origin" },
  referrerPolicy: { policy: "no-referrer" },
});

export const corsPolicy = cors({
  origin(origin, callback) {
    // no Origin header = not a browser (curl, health checks)
    if (!origin || env.FRONTEND_ORIGINS.includes(origin)) {
      return callback(null, true);
    }
    callback(new HttpError(403, "Origin not allowed"));
  },
  methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
  allowedHeaders: ["Content-Type", "Authorization"],
  maxAge: 600,
});

// ======================================
// NoSQL operator injection guard
// A key that starts with "$" ({"$ne": null}, {"$gt": ""}) is a MongoDB
// operator. No legitimate field of this application starts with "$", so a
// request that contains one anywhere is refused before it reaches a query.
// (Joi schemas also reject objects where text is expected; this covers free
// form signed payloads.)
// ======================================
const hasOperatorKey = (value, depth = 0) => {
  if (value === null || typeof value !== "object") return false;
  if (depth > 20) return true; // absurdly deep: refuse

  return Object.keys(value).some(
    (key) => key.startsWith("$") || hasOperatorKey(value[key], depth + 1),
  );
};

export const blockOperatorInjection = (req, res, next) => {
  if (hasOperatorKey(req.body) || hasOperatorKey(req.query) || hasOperatorKey(req.params)) {
    return res.status(400).json({
      success: false,
      message: "Invalid request",
      msg: "Invalid request",
    });
  }
  next();
};

export const notFound = (req, res) =>
  res.status(404).json({ success: false, message: "Not found", msg: "Not found" });

// Last stop for every error: always JSON, never a stack trace or a database
// message in production.
// eslint-disable-next-line no-unused-vars
export const errorHandler = (err, req, res, next) => {
  if (res.headersSent) return next(err);

  const reply = (status, message) =>
    res.status(status).json({ success: false, message, msg: message });

  if (err instanceof multer.MulterError) {
    return reply(
      400,
      err.code === "LIMIT_FILE_SIZE"
        ? "File is too large (maximum 5 MB)"
        : "Upload rejected",
    );
  }
  if (err?.type === "entity.too.large") return reply(413, "Request is too large");
  if (err?.type === "entity.parse.failed") return reply(400, "Malformed JSON");
  if (err instanceof HttpError) return reply(err.status, err.message);

  console.error(err);
  return reply(500, "Server error");
};
