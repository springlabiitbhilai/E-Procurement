import multer from "multer";

const storage = multer.memoryStorage();

// One file of at most 5 MB, and a bounded number of small text fields.
// (The content of the file is checked in utils/fileGuards.js.)
export const upload = multer({
  storage,
  limits: {
    fileSize: 5 * 1024 * 1024,
    files: 1,
    fields: 20,
    fieldSize: 512 * 1024,
  },
});
