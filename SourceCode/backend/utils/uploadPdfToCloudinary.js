import cloudinary from "../config/cloudinary.js";
import streamifier from "streamifier";

// Network errors worth one more try: the connection to Cloudinary was
// dropped (e.g. a reused keep-alive connection the server had already closed)
const RETRYABLE = ["ECONNRESET", "EPIPE", "ETIMEDOUT", "ECONNABORTED"];
const MAX_ATTEMPTS = 3;

const uploadOnce = (pdfBuffer, folderName, fileName) =>
  new Promise((resolve, reject) => {
    const stream = cloudinary.uploader.upload_stream(
      {
        resource_type: "raw",
        folder: folderName,
        public_id: fileName,
      },
      (error, result) => {
        if (error) reject(error);
        else resolve(result);
      },
    );

    streamifier.createReadStream(pdfBuffer).pipe(stream);
  });

const uploadPdfToCloudinary = async (pdfBuffer, folderName, fileName) => {
  for (let attempt = 1; ; attempt++) {
    try {
      return await uploadOnce(pdfBuffer, folderName, fileName);
    } catch (error) {
      const code = error?.code || error?.error?.code;

      if (!RETRYABLE.includes(code) || attempt >= MAX_ATTEMPTS) throw error;

      console.warn(
        `Cloudinary upload ${fileName} failed (${code}), retrying (${attempt}/${MAX_ATTEMPTS - 1})`,
      );
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
};

export default uploadPdfToCloudinary;
