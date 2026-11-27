import path from "path";
import crypto from "crypto";
import { HttpError } from "./http.js";

// ======================================
// UPLOAD CHECKS
// The file extension and the MIME type come from the browser and can be
// anything, so the first bytes of the file are checked as well.
// ======================================

const startsWith = (buffer, bytes) =>
  buffer.length >= bytes.length && bytes.every((b, i) => buffer[i] === b);

const PDF = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP = [0x50, 0x4b, 0x03, 0x04]; // docx is a zip
const OLE = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // legacy .doc

export const isPdf = (file) =>
  !!file?.buffer &&
  path.extname(file.originalname || "").toLowerCase() === ".pdf" &&
  startsWith(file.buffer, PDF);

export const isWord = (file) => {
  if (!file?.buffer) return false;
  const ext = path.extname(file.originalname || "").toLowerCase();

  if (ext === ".docx") {
    // a zip that holds a word/ folder (not any other Office or zip file)
    return startsWith(file.buffer, ZIP) && file.buffer.includes("word/");
  }
  if (ext === ".doc") return startsWith(file.buffer, OLE);
  return false;
};

export const requirePdf = (file, message = "Upload a PDF file") => {
  if (!isPdf(file)) throw new HttpError(400, message);
};

export const requireWord = (
  file,
  message = "Application form must be a Word file (.doc or .docx)",
) => {
  if (!isWord(file)) throw new HttpError(400, message);
};

// "Sanction Order (final).pdf" -> "sanction-order-final"
export const safeBaseName = (name) =>
  path
    .parse(String(name || "file"))
    .name.normalize("NFKD")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40) || "file";

// Unique, unguessable storage name that keeps the extension
export const uniqueFileName = (name, ext) =>
  `${safeBaseName(name)}-${crypto.randomBytes(16).toString("hex")}${ext}`;
