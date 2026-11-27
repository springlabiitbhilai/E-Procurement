import express from "express";
import crypto from "crypto";
import { auth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { idParams } from "../validators/common.js";
import ProjectRegistration from "../models/projectRegistrationModel.js";
import { HttpError, sendCaught } from "../utils/http.js";

const router = express.Router();

// Files are only ever fetched from our own Cloudinary account
const isCloudinaryUrl = (value) => {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && url.hostname === "res.cloudinary.com";
  } catch {
    return false;
  }
};

// Download project file with tamper check
router.get("/:id", auth(["PI", "RND"]), validate({ params: idParams }), async (req, res) => {
  try {
    const project = await ProjectRegistration.findById(req.params.id);
    if (!project) throw new HttpError(404, "Not found");

    // 🔐 ownership check: a PI may only download their own file
    if (
      req.user.role === "PI" &&
      project.piSubmission?.submittedBy !== req.user.email
    ) {
      throw new HttpError(403, "Unauthorized access");
    }

    const attachmentUrl = project.piSubmission?.attachmentUrl;

    if (!attachmentUrl || !isCloudinaryUrl(attachmentUrl)) {
      throw new HttpError(404, "No attachment found");
    }

    const response = await fetch(attachmentUrl, {
      signal: AbortSignal.timeout(20000),
    });

    if (!response.ok) {
      return res.status(404).json({
        tampered: true,
        message: "Unable to retrieve file from cloud storage",
      });
    }

    const fileBuffer = Buffer.from(await response.arrayBuffer());

    const newHash = crypto.createHash("sha256").update(fileBuffer).digest("hex");

    if (newHash !== project.piSubmission?.signedPayload?.pdfHash) {
      return res.status(400).json({
        tampered: true,
        message: "File content tampered",
      });
    }

    res.setHeader("Content-Type", "application/pdf");
    res.setHeader("Content-Disposition", "inline");
    res.send(fileBuffer);
  } catch (err) {
    sendCaught(res, err, "Error reading file");
  }
});

export default router;
