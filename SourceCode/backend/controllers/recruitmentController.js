import crypto from "crypto";
import Recruitment from "../models/recruitmentModel.js";
import path from "path";
import { isDispatched } from "../utils/recruitmentWorkflow.js";
import ProjectRegistration from "../models/projectRegistrationModel.js";
import User from "../models/user.js";
import uploadPdfToCloudinary from "../utils/uploadPdfToCloudinary.js";
import { loadLogos, launchBrowser, renderPdf } from "../utils/pdfUtils.js";
import { verifyFormSignature } from "../utils/signature.js";
import { requireWord } from "../utils/fileGuards.js";
import { HttpError, sendCaught, parseJsonField } from "../utils/http.js";
import { assertValid } from "../middleware/validate.js";
import { recruitmentForm } from "../validators/recruitmentSchemas.js";
import {
  STAGES,
  getStage,
  getSignedPayload,
  getDeanDecision,
  verifyActionSignature,
  computeFormHash,
  verifyHistory,
  checkPreviousSignatures,
  findProjectByCode,
  getAvailableFund,
  blockFund,
  releaseFund,
  getProjectFunds,
} from "../utils/recruitmentWorkflow.js";

// ======================================
// ATOMIC STAGE CHANGE
// A request may only leave its current stage once. The handlers below change
// the document in memory (as before), then commit() writes those changes with
// one update that matches only while the request is STILL at the stage it was
// loaded at. If someone else acted first (double click, two desks, a replay)
// nothing is written and the caller gets a 409.
//
// `before` = recruitment.toObject() taken just before the in-memory changes.
// Returns the saved document and a rollback() that undoes the commit, for the
// rare case where a follow-up step (releasing money) fails.
// ======================================
const getPath = (object, path) =>
  path.split(".").reduce((value, key) => value?.[key], object);

const commit = async (recruitment, before) => {
  const after = recruitment.toObject();

  const set = {};
  const undoSet = {};
  const undoUnset = {};

  for (const path of recruitment.directModifiedPaths()) {
    if (path === "history" || path.startsWith("history.")) continue;

    set[path] = getPath(after, path);

    const previous = getPath(before, path);
    if (previous === undefined) undoUnset[path] = "";
    else undoSet[path] = previous;
  }

  const entry = after.history[after.history.length - 1];

  // requests created before stages existed have no stored stage
  const stageFilter = before.stage
    ? { stage: before.stage }
    : { stage: { $exists: false } };

  const updated = await Recruitment.findOneAndUpdate(
    { _id: recruitment._id, ...stageFilter },
    { $set: set, $push: { history: entry } },
    { new: true },
  );

  if (!updated) {
    throw new HttpError(
      409,
      "This request was just acted on by someone else. Refresh to see its current status.",
    );
  }

  const rollback = () =>
    Recruitment.findOneAndUpdate(
      { _id: recruitment._id, "history._id": entry._id },
      {
        ...(Object.keys(undoSet).length && { $set: undoSet }),
        ...(Object.keys(undoUnset).length && { $unset: undoUnset }),
        $pull: { history: { _id: entry._id } },
      },
    );

  return { updated, rollback };
};

// ======================================
// FINAL (SIGNED) APPROVAL LETTER
// Generated when DRRD sends an approved request to the PI. Same letter as
// the draft plus the Dean's digital approval and the signed approval trail.
// Shown to the PI and the Media Cell; the draft is kept unchanged.
// ======================================

const TRAIL_LABELS = {
  "PI_SUBMISSION:SUBMITTED": "Submitted by PI",
  "DRRD_VERIFICATION:FORWARD": "Verified by DRRD",
  "RND_FUND_CHECK:FUND_AVAILABLE": "Fund confirmed by R&D",
  "DRRD_REVIEW:FORWARD": "Reviewed by DRRD",
  "DORD_APPROVAL:APPROVED": "Approved by Dean (R&D)",
  "DRRD_DISPATCH:SEND_TO_PI": "Dispatched by DRRD",
};

const formatDateTime = (value) =>
  new Date(value).toLocaleString("en-GB", {
    timeZone: "Asia/Kolkata",
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

// Short, readable fingerprint of a signature, e.g. "3F9A-1C2B-77D0-E415"
const signatureId = (signature) =>
  signature
    ? crypto
        .createHash("sha256")
        .update(signature)
        .digest("hex")
        .slice(0, 16)
        .toUpperCase()
        .match(/.{4}/g)
        .join("-")
    : "-";

const generateFinalApprovalLetter = async (recruitment) => {
  const form = getSignedPayload(recruitment);
  const history = recruitment.history || [];

  // Every step is re-verified against the signer's public key
  const results = await verifyHistory(recruitment);
  const resultById = Object.fromEntries(results.map((r) => [r.entryId, r]));

  const trail = history.map((entry) => ({
    step:
      TRAIL_LABELS[`${entry.stage}:${entry.action}`] ||
      `${entry.role} ${entry.action}`,
    by: entry.by ? `${entry.by} (${entry.role})` : entry.role,
    at: formatDateTime(entry.at),
    signatureId: signatureId(
      entry.stage === "PI_SUBMISSION"
        ? recruitment.signaturePI || entry.signature
        : entry.signature,
    ),
    verified: resultById[String(entry._id)]?.status === "valid",
  }));

  const dean = getDeanDecision(recruitment);
  const fundCheck = [...history]
    .reverse()
    .find((h) => h.stage === "RND_FUND_CHECK" && h.action === "FUND_AVAILABLE");

  const approval = {
    reference: `REC/${form.projectCode}/${String(recruitment._id)
      .slice(-6)
      .toUpperCase()}`,
    deanName: dean?.by || "Dean of Research & Development",
    approvedAt: dean?.at ? formatDateTime(dean.at) : "",
    rndName: fundCheck?.by,
    rndAt: fundCheck?.at ? formatDateTime(fundCheck.at) : "",
    generatedAt: formatDateTime(new Date()),
    trail,
  };

  const logos = loadLogos();
  let browser;
  let pdf;

  try {
    browser = await launchBrowser();

    pdf = await renderPdf(
      browser,
      "approvalLetter.ejs",
      {
        projects: [
          { projectTitle: form.projectTitle, projectCode: form.projectCode },
        ],
        piName: form.piName,
        committeeMembers: form.committeeMembers || [],
        // the letter keeps the date of the PI's request
        currentDate: new Date(recruitment.createdAt).toLocaleDateString(
          "en-GB",
        ),
        approval,
      },
      logos,
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
  }

  const upload = await uploadPdfToCloudinary(
    pdf,
    "e-procura-generated-pdfs",
    `approval-letter-signed-${Date.now()}.pdf`,
  );

  return upload.secure_url;
};

// ======================================
// RECRUITMENT FORM CHECKS
// The browser computes the same values; the server re-checks them so a
// modified request cannot slip through.
// ======================================

// Duration in months: from the number + unit fields, or from the old
// free-text duration ("12 Months", "89 Days (Extendable)", "2 Years")
const getDurationInMonths = (position) => {
  const value = Number(position?.durationValue);
  const unit = String(position?.durationUnit || "").toLowerCase();

  if (value > 0 && unit) {
    if (unit.startsWith("day")) return value / 30;
    if (unit.startsWith("month")) return value;
    if (unit.startsWith("year")) return value * 12;
    return 0;
  }

  const text = String(position?.duration || "").toLowerCase();
  const legacyValue = parseFloat(text) || 0;

  if (text.includes("day")) return legacyValue / 30;
  if (text.includes("month")) return legacyValue;
  if (text.includes("year")) return legacyValue * 12;

  return 0;
};

// posts x maximum salary x duration (months), same as the form
const computeRequestedAmount = (positions = []) =>
  Math.round(
    positions.reduce(
      (total, p) =>
        total +
        (Number(p.numberOfPosts) || 0) *
          (Number(p.salaryEnd) || 0) *
          getDurationInMonths(p),
      0,
    ),
  );

const isWebUrl = (value) => {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

// Returns an error message, or null when the form is valid
const validateRecruitmentForm = (form) => {
  const positions = Array.isArray(form.positions) ? form.positions : [];

  if (!positions.length) return "At least one position is required";

  for (const [i, p] of positions.entries()) {
    const label = `Position ${i + 1}`;
    const posts = Number(p.numberOfPosts);
    const age = Number(p.ageLimit);
    const salaryStart = Number(p.salaryStart);
    const salaryEnd = Number(p.salaryEnd);

    if (!String(p.positionName || "").trim()) {
      return `${label}: position name is required`;
    }
    if (!Number.isInteger(posts) || posts < 1) {
      return `${label}: number of posts must be a whole number of at least 1`;
    }
    if (!Number.isInteger(age) || age < 18 || age > 100) {
      return `${label}: age limit must be a whole number between 18 and 100`;
    }
    if (!(salaryStart >= 0) || !(salaryEnd > 0) || salaryStart > salaryEnd) {
      return `${label}: salary range is invalid`;
    }
    if (!(getDurationInMonths(p) > 0)) {
      return `${label}: duration is invalid`;
    }
  }

  if (!isWebUrl(form.piWebsite)) {
    return "PI website must be a valid link starting with http:// or https://";
  }

  // Interview (date + reporting time) must be after the submission deadline
  const deadline = new Date(form.submissionDeadline);
  const interview = new Date(
    `${form.interviewDate}T${form.reportingTime || "23:59"}`,
  );

  if (Number.isNaN(deadline.getTime()) || Number.isNaN(interview.getTime())) {
    return "Submission deadline and interview date are required";
  }
  if (interview <= deadline) {
    return "Interview must be after the submission deadline";
  }

  if (Number(form.requestedAmount) !== computeRequestedAmount(positions)) {
    return "Requested amount does not match the positions";
  }

  return null;
};

const createRecruitmentAdvertisement = async (req, res) => {
  let browser;

  try {
    // =========================
    // DIGITAL SIGNATURE VERIFY
    // =========================

    // Everything saved and printed comes from the signature-verified payload,
    // so what is stored is exactly what was signed.
    const parsedPayload = parseJsonField(req.body.payload, "payload");
    assertValid(recruitmentForm, parsedPayload, "Form");

    const user = await User.findById(req.user.id);

    if (!user || !user.publicKey) {
      throw new HttpError(404, "Public key not found");
    }

    if (
      !verifyFormSignature(
        user.publicKey,
        req.body.payload,
        parsedPayload,
        req.body.signature,
      )
    ) {
      throw new HttpError(
        400,
        "Invalid private key uploaded. Signature verification failed",
      );
    }

    // ======================================
    // FORM CHECKS (positions, amount, dates, website)
    // ======================================

    const formError = validateRecruitmentForm(parsedPayload);

    if (formError) throw new HttpError(400, formError);

    // ======================================
    // APPLICATION FORM (Word .doc / .docx)
    // ======================================

    if (!req.file) {
      throw new HttpError(400, "Application form must be a Word file (.doc or .docx)");
    }
    requireWord(req.file);

    const applicationExt = path.extname(req.file.originalname).toLowerCase();

    // ======================================
    // FIND PROJECT - must be this PI's own approved project
    // ======================================

    const project = await findProjectByCode(parsedPayload.projectCode);

    if (!project) throw new HttpError(404, "Project not found");

    if (
      project.piSubmission?.submittedBy !== req.user.email ||
      String(project._id) !== String(parsedPayload.projectId)
    ) {
      throw new HttpError(403, "You can only raise requests for your own project");
    }

    if (
      !Object.hasOwn(
        project.piSubmission?.signedPayload?.divisionHeads || {},
        parsedPayload.fundHead,
      )
    ) {
      throw new HttpError(400, "Invalid fund head");
    }

    // ======================================
    // INSUFFICIENT FUND CHECK
    // Available = sanctioned - blocked - utilised. Other pending requests
    // are NOT subtracted: each request is checked on its own and the fund is
    // blocked only at the R&D fund check, so whichever R&D approves first
    // gets the amount (blockFund is atomic, a later one fails if short).
    // ======================================

    const requestedAmount = Number(parsedPayload.requestedAmount) || 0;
    const currentFund = getAvailableFund(project, parsedPayload.fundHead);

    if (requestedAmount > currentFund) {
      throw new HttpError(
        400,
        `Insufficient available fund. Available: ₹${currentFund}`,
      );
    }

    // ======================================
    // GENERATE ADVERTISEMENT + APPROVAL LETTER
    // Both are built from the signed payload, in this one request, before
    // the request is saved: a failure leaves no half-created request.
    // ======================================

    const logos = loadLogos();
    browser = await launchBrowser();

    const adPdf = await renderPdf(
      browser,
      "recruitmentAdvertisement.ejs",
      {
        ...parsedPayload,
        interviewDate: parsedPayload.interviewDate || "To be announced",
        interviewMode: parsedPayload.interviewMode || "Offline",
      },
      logos,
    );

    const letterPdf = await renderPdf(
      browser,
      "approvalLetter.ejs",
      {
        projects: [
          {
            projectTitle: parsedPayload.projectTitle,
            projectCode: parsedPayload.projectCode,
          },
        ],
        piName: parsedPayload.piName,
        committeeMembers: parsedPayload.committeeMembers || [],
        currentDate: new Date().toLocaleDateString("en-GB"),
      },
      logos,
    );

    await browser.close();
    browser = null;

    // ======================================
    // UPLOAD ALL FILES
    // Done together, after the PDFs are ready, one after another: a long
    // pause between uploads lets Cloudinary drop the reused connection
    // (ECONNRESET). Unique names so files never overwrite each other;
    // raw files keep their extension in the public id.
    // ======================================

    const applicationUpload = await uploadPdfToCloudinary(
      req.file.buffer,
      "e-procura-application-forms",
      `application-form${applicationExt}`,
    );

    const adUpload = await uploadPdfToCloudinary(
      adPdf,
      "e-procura-generated-pdfs",
      "recruitment.pdf",
    );

    const letterUpload = await uploadPdfToCloudinary(
      letterPdf,
      "e-procura-generated-pdfs",
      "approval-letter.pdf",
    );

    // ======================================
    // SAVE - START WORKFLOW AT DRRD VERIFICATION
    // All form data is stored once, inside signedPayload (exactly what the
    // PI signed). Only server-side / workflow fields stay outside it.
    // ======================================

    const recruitment = await Recruitment.create({
      requestedBy: req.user.email,
      attachment: applicationUpload.secure_url,
      attachmentPublicId: applicationUpload.public_id,
      attachmentOriginalName: path.basename(req.file.originalname).slice(0, 120),
      signedPayload: parsedPayload,
      signaturePI: req.body.signature,
      recruitmentAdPath: adUpload.secure_url,
      approvalLetterPath: letterUpload.secure_url,
      stage: STAGES.DRRD_VERIFICATION,
      fundBlocked: false,
      history: [
        {
          stage: "PI_SUBMISSION",
          action: "SUBMITTED",
          role: "PI",
          userId: user._id,
          by: user.fullName,
          // signature and signed payload are stored once, in
          // recruitment.signaturePI / recruitment.signedPayload
        },
      ],
    });

    res.status(201).json({
      success: true,
      message: "Recruitment request created",
      advertisementUrl: adUpload.secure_url,
      approvalLetterUrl: letterUpload.secure_url,
      recruitment,
    });
  } catch (error) {
    // validation / business errors are shown as they are; a failure while
    // building or uploading the PDFs gets a generic message (details in the log)
    sendCaught(
      res,
      error,
      "Could not generate or upload the documents. Please try again.",
    );
  } finally {
    // Never leave a Chromium process running after an error
    if (browser) await browser.close().catch(() => {});
  }
};


const getAllRecruitments = async (req, res) => {
  try {
    // ======================================
    // FETCH ALL RECRUITMENTS
    // ======================================

    // newest first, capped so the page cannot grow without bound
    const recruitments = await Recruitment.find().sort({ createdAt: -1 }).limit(500);

    const projectLookups = new Map();

    // ======================================
    // ENRICH WITH LIVE FUND DATA
    // ======================================

    const updatedRecruitments = await Promise.all(
      recruitments.map(async (recruitment) => {
        const form = getSignedPayload(recruitment);

        // Find actual project (looked up once per project code)

        if (!projectLookups.has(form.projectCode)) {
          projectLookups.set(form.projectCode, findProjectByCode(form.projectCode));
        }
        const project = await projectLookups.get(form.projectCode);

        // Live fund balance of the head

        const liveFundAmount = getAvailableFund(project, form.fundHead);

        return {
          ...recruitment.toObject(),

          stage: getStage(recruitment),

          // current balance of the fund head (computed, not stored).
          // signedPayload.fundHeadAmount is only the value at submission.

          liveFundAmount,

          // total fund the PI registered on the project
          totalFundReceived:
            project?.piSubmission?.signedPayload?.totalFundReceived,

          // every head of the project, for the fund table on the cards
          projectFunds: getProjectFunds(project),

          // once blocked, the live balance already excludes the request

          remainingFund: recruitment.fundBlocked
            ? liveFundAmount
            : liveFundAmount - (form.requestedAmount || 0),
        };
      }),
    );

    // ======================================
    // RESPONSE
    // ======================================

    res.status(200).json({
      success: true,
      recruitments: updatedRecruitments,
    });
  } catch (error) {
    console.error("Get recruitments error:", error);

    sendCaught(res, error);
  }
};

const approveRecruitment = async (req, res) => {
  try {
    if (req.user.role !== "DORD") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized",
      });
    }
    const { id } = req.params;

    // Same body shape as reject: the signed payload and the Dean's signature
    const { payload, signatureDean } = req.body;

    // ======================================
    // FIND RECRUITMENT
    // ======================================

    const recruitment = await Recruitment.findById(id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    // ======================================
    // ONLY WHEN FORWARDED BY DRRD
    // ======================================

    if (getStage(recruitment) !== STAGES.DORD_APPROVAL) {
      return res.status(400).json({
        success: false,
        message: "Recruitment is not awaiting Dean approval",
      });
    }

    // ======================================
    // VERIFY PREVIOUS SIGNATURES
    // ======================================

    const chainError = await checkPreviousSignatures(recruitment, "APPROVED");

    if (chainError) {
      return res.status(400).json({
        success: false,
        message: chainError,
      });
    }

    // ======================================
    // VERIFY SIGNATURE
    // Against the logged-in Dean's own public key
    // ======================================

    const check = await verifyActionSignature({
      userId: req.user.id,
      payload,
      signature: signatureDean,
      recruitmentId: id,
      action: "APPROVED",
      formHash: computeFormHash(recruitment),
    });

    if (!check.ok) {
      return res.status(check.status).json({
        success: false,
        message: check.message,
      });
    }

    const deanUser = check.user;

    // ======================================
    // UPDATE STATUS
    // Final status is set when DRRD sends the file to the PI
    // ======================================

    const before = recruitment.toObject();

    recruitment.stage = STAGES.DRRD_DISPATCH;

    recruitment.history.push({
      stage: STAGES.DORD_APPROVAL,
      action: "APPROVED",
      role: "DORD",
      userId: deanUser._id,
      by: deanUser.fullName,
      signature: signatureDean,
      payload,
    });

    const { updated } = await commit(recruitment, before);

    // ======================================
    // RESPONSE
    // ======================================

    res.status(200).json({
      success: true,
      message: "Recruitment Approved",
      recruitment: updated,
    });
  } catch (error) {
    console.error("Approve recruitment error:", error);

    sendCaught(res, error);
  }
};

const rejectRecruitment = async (req, res) => {
  try {
    if (req.user.role !== "DORD") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const { id } = req.params;

    const { payload, signatureDean } = req.body;

    // FIND RECRUITMENT

    const recruitment = await Recruitment.findById(id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    // ======================================
    // ONLY WHEN FORWARDED BY DRRD
    // ======================================

    if (getStage(recruitment) !== STAGES.DORD_APPROVAL) {
      return res.status(400).json({
        success: false,
        message: "Recruitment is not awaiting Dean approval",
      });
    }

    // ======================================
    // VERIFY PREVIOUS SIGNATURES
    // ======================================

    const chainError = await checkPreviousSignatures(recruitment, "REJECTED");

    if (chainError) {
      return res.status(400).json({
        success: false,
        message: chainError,
      });
    }

    // ======================================
    // VERIFY SIGNATURE
    // Against the logged-in Dean's own public key
    // ======================================

    const check = await verifyActionSignature({
      userId: req.user.id,
      payload,
      signature: signatureDean,
      recruitmentId: id,
      action: "REJECTED",
      formHash: computeFormHash(recruitment),
    });

    if (!check.ok) {
      return res.status(check.status).json({
        success: false,
        message: check.message,
      });
    }

    const deanUser = check.user;

    // ======================================
    // REFUND BLOCKED FUND
    // ======================================

    // The request is moved on first (atomically); the money is released only
    // by the one request that really made the move, so it can never be
    // released twice.
    const releasing = recruitment.fundBlocked;
    const before = recruitment.toObject();

    if (releasing) recruitment.fundBlocked = false;

    // ======================================
    // UPDATE STATUS
    // Final status is set when DRRD sends the file to the PI
    // ======================================

    recruitment.stage = STAGES.DRRD_DISPATCH;

    recruitment.history.push({
      stage: STAGES.DORD_APPROVAL,
      action: "REJECTED",
      role: "DORD",
      userId: deanUser._id,
      by: deanUser.fullName,
      remarks: payload.reason,
      signature: signatureDean,
      payload,
    });

    const { updated, rollback } = await commit(recruitment, before);

    if (releasing) {
      const form = getSignedPayload(recruitment);

      try {
        await releaseFund(
          form.projectCode,
          form.fundHead,
          Number(form.requestedAmount) || 0,
        );
      } catch (releaseError) {
        await rollback().catch(() => {});
        throw releaseError;
      }
    }

    // ======================================
    // RESPONSE
    // ======================================

    res.status(200).json({
      success: true,
      message: "Recruitment Rejected & Fund Released",
      recruitment: updated,
    });
  } catch (error) {
    console.error(error);

    sendCaught(res, error);
  }
};
// ======================================
// DRRD ACTIONS
// DRRD_VERIFICATION : FORWARD (to R&D)   | REJECT (back to PI)
// DRRD_REVIEW       : FORWARD (to DORD)  | REJECT (back to PI)
// DRRD_DISPATCH     : SEND_TO_PI (final file to PI)
// ======================================

const DRRD_TRANSITIONS = {
  [STAGES.DRRD_VERIFICATION]: {
    FORWARD: STAGES.RND_FUND_CHECK,
    REJECT: STAGES.SENT_TO_PI,
  },
  [STAGES.DRRD_REVIEW]: {
    FORWARD: STAGES.DORD_APPROVAL,
    REJECT: STAGES.SENT_TO_PI,
  },
  [STAGES.DRRD_DISPATCH]: {
    SEND_TO_PI: STAGES.SENT_TO_PI,
  },
};

const drrdAction = async (req, res) => {
  try {
    if (req.user.role !== "DRRD") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const { id } = req.params;

    const { action, remarks = "", payload, signature } = req.body;

    const recruitment = await Recruitment.findById(id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    // ======================================
    // VALIDATE TRANSITION
    // ======================================

    const stage = getStage(recruitment);

    const nextStage = DRRD_TRANSITIONS[stage]?.[action];

    if (!nextStage) {
      return res.status(400).json({
        success: false,
        message: `Action ${action} is not allowed at stage ${stage}`,
      });
    }

    if (action === "REJECT" && !remarks.trim()) {
      return res.status(400).json({
        success: false,
        message: "Rejection reason is required",
      });
    }

    if (
      stage === STAGES.DRRD_REVIEW &&
      action === "FORWARD" &&
      !(recruitment.fundCheck?.available && recruitment.fundBlocked)
    ) {
      return res.status(400).json({
        success: false,
        message: "R&D has not confirmed fund availability",
      });
    }

    // ======================================
    // VERIFY PREVIOUS SIGNATURES
    // ======================================

    const chainError = await checkPreviousSignatures(recruitment, action);

    if (chainError) {
      return res.status(400).json({
        success: false,
        message: chainError,
      });
    }

    // ======================================
    // VERIFY SIGNATURE
    // ======================================

    const check = await verifyActionSignature({
      userId: req.user.id,
      payload,
      signature,
      recruitmentId: id,
      action,
      formHash: computeFormHash(recruitment),
    });

    if (!check.ok) {
      return res.status(check.status).json({
        success: false,
        message: check.message,
      });
    }

    // ======================================
    // APPLY ACTION
    // ======================================

    // Same order as the Dean's rejection: the request moves on first
    // (atomically), the money is released after, by the winner only.
    const releasing = action === "REJECT" && recruitment.fundBlocked;
    const before = recruitment.toObject();

    if (action === "REJECT") {
      if (releasing) recruitment.fundBlocked = false;

      recruitment.status = "Rejected";
    }

    let finalStage = nextStage;

    if (action === "SEND_TO_PI") {
      const approved = getDeanDecision(recruitment)?.action === "APPROVED";

      recruitment.status = approved ? "Approved" : "Rejected";

      // approved requests go on to the Media Cell for web upload
      finalStage = approved ? STAGES.MEDIA_PUBLISH : STAGES.SENT_TO_PI;
    }

    recruitment.stage = finalStage;

    recruitment.history.push({
      stage,
      action,
      role: "DRRD",
      userId: check.user._id,
      by: check.user.fullName,
      remarks,
      signature,
      payload,
    });

    // Approved and sent out: create the final signed approval letter for the
    // PI and the Media Cell. Done before saving, so if it fails nothing is
    // recorded and DRRD can simply try again.
    if (action === "SEND_TO_PI" && recruitment.status === "Approved") {
      recruitment.finalApprovalLetterPath =
        await generateFinalApprovalLetter(recruitment);
    }

    const { updated, rollback } = await commit(recruitment, before);

    if (releasing) {
      const form = getSignedPayload(recruitment);

      try {
        await releaseFund(
          form.projectCode,
          form.fundHead,
          Number(form.requestedAmount) || 0,
        );
      } catch (releaseError) {
        await rollback().catch(() => {});
        throw releaseError;
      }
    }

    res.status(200).json({
      success: true,
      message: "Action recorded",
      recruitment: updated,
    });
  } catch (error) {
    console.error("DRRD action error:", error);

    sendCaught(res, error);
  }
};

// ======================================
// R&D FUND CHECK
// FUND_AVAILABLE     : blocks the requested amount, back to DRRD
// FUND_NOT_AVAILABLE : back to DRRD with remarks
// ======================================

const rndFundCheck = async (req, res) => {
  try {
    if (req.user.role !== "RND") {
      return res.status(403).json({
        success: false,
        message: "Unauthorized",
      });
    }

    const { id } = req.params;

    const { action, remarks = "", payload, signature } = req.body;

    if (!["FUND_AVAILABLE", "FUND_NOT_AVAILABLE"].includes(action)) {
      return res.status(400).json({
        success: false,
        message: "Invalid action",
      });
    }

    if (action === "FUND_NOT_AVAILABLE" && !remarks.trim()) {
      return res.status(400).json({
        success: false,
        message: "Remarks are required",
      });
    }

    const recruitment = await Recruitment.findById(id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    if (getStage(recruitment) !== STAGES.RND_FUND_CHECK) {
      return res.status(400).json({
        success: false,
        message: "Recruitment is not awaiting R&D fund check",
      });
    }

    // ======================================
    // VERIFY PREVIOUS SIGNATURES (PI, DRRD)
    // ======================================

    const chainError = await checkPreviousSignatures(recruitment, action);

    if (chainError) {
      return res.status(400).json({
        success: false,
        message: chainError,
      });
    }

    // ======================================
    // VERIFY SIGNATURE
    // ======================================

    const check = await verifyActionSignature({
      userId: req.user.id,
      payload,
      signature,
      recruitmentId: id,
      action,
      formHash: computeFormHash(recruitment),
    });

    if (!check.ok) {
      return res.status(check.status).json({
        success: false,
        message: check.message,
      });
    }

    // ======================================
    // CHECK AND BLOCK FUND
    // ======================================

    const form = getSignedPayload(recruitment);

    const project = await findProjectByCode(form.projectCode);

    if (!project) {
      return res.status(404).json({
        success: false,
        message: "Project not found",
      });
    }

    const requestedAmount = Number(form.requestedAmount) || 0;

    const availableAmount = getAvailableFund(project, form.fundHead);

    const before = recruitment.toObject();
    let blockedNow = false;

    if (action === "FUND_AVAILABLE") {
      const blocked = await blockFund(project, form.fundHead, requestedAmount);

      if (!blocked) {
        return res.status(400).json({
          success: false,
          message: `Insufficient fund. Available: ₹${availableAmount}`,
        });
      }

      blockedNow = true;
      recruitment.fundBlocked = true;
    }

    recruitment.fundCheck = {
      available: action === "FUND_AVAILABLE",
      availableAmount,
      remarks,
      checkedBy: check.user.fullName,
      timestamp: new Date(),
    };

    recruitment.stage = STAGES.DRRD_REVIEW;

    recruitment.history.push({
      stage: STAGES.RND_FUND_CHECK,
      action,
      role: "RND",
      userId: check.user._id,
      by: check.user.fullName,
      remarks,
      signature,
      payload,
    });

    let updated;

    try {
      ({ updated } = await commit(recruitment, before));
    } catch (commitError) {
      // Lost a race (or the write failed): give back what was just blocked, so
      // two simultaneous fund checks can never book the same money twice
      if (blockedNow) {
        await releaseFund(form.projectCode, form.fundHead, requestedAmount).catch(
          (e) => console.error("Could not undo fund block:", e),
        );
      }
      throw commitError;
    }

    res.status(200).json({
      success: true,
      message: "Fund check recorded",
      recruitment: updated,
    });
  } catch (error) {
    console.error("R&D fund check error:", error);

    sendCaught(res, error);
  }
};

// get fund request status
const getMyRequests = async (req, res) => {
  try {
    const requests = await Recruitment.find({
      requestedBy: req.user.email,
    }).sort({ createdAt: -1 });

    res.status(200).json(
      requests.map((request) => {
        const stage = getStage(request);
        const data = { ...request.toObject(), stage };

        if (!isDispatched(stage)) {
          delete data.deanDecision;
          data.history = (data.history || []).filter(
            (entry) => entry.role !== "DORD",
          );
        }

        // tells the PI where publishing stands
        data.publishStatus =
          stage === STAGES.MEDIA_PUBLISH
            ? "SENT_FOR_PUBLISH"
            : stage === STAGES.PUBLISHED
              ? "PUBLISHED"
              : null;

        return data;
      }),
    );
  } catch (err) {
    console.error(err);
    res.status(500).json({
      message: "Server error",
    });
  }
};

// ======================================
// VERIFY PI DIGITAL SIGNATURE FOR A RECRUITMENT REQUEST
// Verifies the stored signedPayload against the PI's public key
// ======================================
const verifyRecruitmentPISignature = async (req, res) => {
  try {
    const recruitment = await Recruitment.findById(req.params.id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    if (
      req.user.role === "MEDIA_CELL" &&
      ![STAGES.MEDIA_PUBLISH, STAGES.PUBLISHED].includes(getStage(recruitment))
    ) {
      return res.status(403).json({ success: false, message: "Access denied" });
    }

    // A PI can only verify their own request
    if (req.user.role === "PI" && recruitment.requestedBy !== req.user.email) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    // Records created before signedPayload existed keep the signed
    // object in the first history entry
    const signedPayload =
      recruitment.signedPayload ||
      recruitment.history?.find((h) => h.stage === "PI_SUBMISSION")?.payload;

    if (!signedPayload || !recruitment.signaturePI) {
      return res.status(404).json({
        success: false,
        message: "No signed payload found for this request",
      });
    }

    const pi = await User.findOne({
      email: recruitment.requestedBy,
      role: "PI",
    });

    if (!pi?.publicKey) {
      return res.status(404).json({
        success: false,
        message: "PI public key not found",
      });
    }

    const verify = crypto.createVerify("RSA-SHA256");

    verify.update(JSON.stringify(signedPayload));

    verify.end();

    const verified = verify.verify(
      pi.publicKey,
      Buffer.from(recruitment.signaturePI, "base64"),
    );

    res.json({ success: true, verified, signedBy: pi.fullName });
  } catch (error) {
    console.error("Verify recruitment PI signature error:", error);

    res.status(500).json({
      success: false,
      message: "Verification failed",
    });
  }
};

// ======================================
// VERIFY EVERY SIGNED STEP OF A RECRUITMENT REQUEST
// Re-checks each history entry against its signer's public key
// ======================================
const verifyRecruitmentHistory = async (req, res) => {
  try {
    const recruitment = await Recruitment.findById(req.params.id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    const stage = getStage(recruitment);

    let entries = recruitment.history || [];

    // Media Cell can only verify requests that have reached it
    if (
      req.user.role === "MEDIA_CELL" &&
      ![STAGES.MEDIA_PUBLISH, STAGES.PUBLISHED].includes(stage)
    ) {
      return res.status(403).json({
        success: false,
        message: "Access denied",
      });
    }

    if (req.user.role === "PI") {
      // A PI can only verify their own request
      if (recruitment.requestedBy !== req.user.email) {
        return res.status(403).json({
          success: false,
          message: "Access denied",
        });
      }

      // Dean's decision stays hidden until DRRD sends the file
      if (!isDispatched(stage)) {
        entries = entries.filter((entry) => entry.role !== "DORD");
      }
    }

    res.json({
      success: true,
      results: await verifyHistory(recruitment, entries),
    });
  } catch (error) {
    console.error("Verify recruitment history error:", error);

    res.status(500).json({
      success: false,
      message: "Verification failed",
    });
  }
};

// ======================================
// MEDIA CELL
// Dashboard: approved requests waiting for / already on the web
// Action PUBLISHED: signed confirmation that the web upload is done
// ======================================

const getMediaCellRequests = async (req, res) => {
  try {
    if (req.user.role !== "MEDIA_CELL") {
      return res.status(403).json({ success: false, message: "Unauthorized" });
    }

    const recruitments = await Recruitment.find({
      stage: { $in: [STAGES.MEDIA_PUBLISH, STAGES.PUBLISHED] },
    }).sort({ updatedAt: -1 });

    res.status(200).json({
      success: true,
      recruitments: await Promise.all(
        recruitments.map(async (r) => {
          const data = { ...r.toObject(), stage: getStage(r) };
          data.formHash = computeFormHash(r);

          // Same fund details as the other desks: requested amount,
          // positions and every head of the project
          const project = await findProjectByCode(
            getSignedPayload(r).projectCode,
          );
          data.projectFunds = getProjectFunds(project);

          return data;
        }),
      ),
    });
  } catch (error) {
    console.error("Media cell requests error:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};
const mediaCellAction = async (req, res) => {
  try {
    if (req.user.role !== "MEDIA_CELL") {
      return res.status(403).json({ success: false, message: "Unauthorized" });
    }

    const { id } = req.params;

    const { action, remarks = "", payload, signature } = req.body;

    if (action !== "PUBLISHED") {
      return res.status(400).json({
        success: false,
        message: "Invalid action",
      });
    }

    const recruitment = await Recruitment.findById(id);

    if (!recruitment) {
      return res.status(404).json({
        success: false,
        message: "Recruitment not found",
      });
    }

    if (getStage(recruitment) !== STAGES.MEDIA_PUBLISH) {
      return res.status(400).json({
        success: false,
        message: "Recruitment is not awaiting publication",
      });
    }

    // ======================================
    // VERIFY PREVIOUS SIGNATURES (PI, DRRD, R&D, Dean, DRRD)
    // ======================================

    const chainError = await checkPreviousSignatures(recruitment, action);

    if (chainError) {
      return res.status(400).json({
        success: false,
        message: chainError,
      });
    }

    // ======================================
    // VERIFY SIGNATURE
    // ======================================

    const check = await verifyActionSignature({
      userId: req.user.id,
      payload,
      signature,
      recruitmentId: id,
      action,
      formHash: computeFormHash(recruitment),
    });

    if (!check.ok) {
      return res.status(check.status).json({
        success: false,
        message: check.message,
      });
    }

    const before = recruitment.toObject();

    recruitment.stage = STAGES.PUBLISHED;

    recruitment.history.push({
      stage: STAGES.MEDIA_PUBLISH,
      action,
      role: "MEDIA_CELL",
      userId: check.user._id,
      by: check.user.fullName,
      remarks,
      signature,
      payload,
    });

    const { updated } = await commit(recruitment, before);

    res.status(200).json({
      success: true,
      message: "Marked as published",
      recruitment: updated,
    });
  } catch (error) {
    console.error("Media cell action error:", error);

    sendCaught(res, error);
  }
};

export {
  verifyRecruitmentHistory,
  verifyRecruitmentPISignature,
  createRecruitmentAdvertisement,
  getAllRecruitments,
  approveRecruitment,
  rejectRecruitment,
  drrdAction,
  rndFundCheck,
  getMyRequests,
  getMediaCellRequests,
  mediaCellAction,
};
