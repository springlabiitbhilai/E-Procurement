import path from "path";
import cloudinary from "../config/cloudinary.js";
import streamifier from "streamifier";
import { uniqueFileName } from "./fileGuards.js";

// Network errors worth one more try: the connection to Cloudinary was
// dropped (e.g. a reused keep-alive connection the server had already closed)
const RETRYABLE = ["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNABORTED"];
const MAX_ATTEMPTS = 3;

const uploadOnce = (buffer, folderName, publicId) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        resource_type: "raw",
        folder: folderName,
        public_id: publicId,
        // never replace a file that already exists under this name
        overwrite: false,
        unique_filename: false,
        use_filename: false,
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      },
    );

    streamifier.createReadStream(buffer).pipe(stream);
  });

// `fileName` only supplies a readable prefix and the extension. The stored
// name always gets a random suffix: names built from the user's file name (or
// from the clock) can be guessed or collide, and one user's upload must never
// overwrite another's.
const uploadPdfToCloudinary = async (buffer, folderName, fileName) => {
  const { name, ext } = path.parse(String(fileName || "file"));
  const publicId = uniqueFileName(name, ext.toLowerCase());

  for (let attempt = 1; ; attempt++) {
    try {
      return await uploadOnce(buffer, folderName, publicId);
    } catch (error) {
      const code = error?.code || error?.error?.code;

      if (!RETRYABLE.includes(code) || attempt >= MAX_ATTEMPTS) throw error;

      console.warn(
        `Cloudinary upload failed (${code}), retrying (${attempt}/${MAX_ATTEMPTS - 1})`,
      );
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
};

export default uploadPdfToCloudinary;
