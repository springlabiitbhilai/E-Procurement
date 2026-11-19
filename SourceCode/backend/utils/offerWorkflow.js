import crypto from "crypto";
import User from "../models/user.js";
import { computeFormHash } from "./recruitmentWorkflow.js";

// ======================================
// OFFER LETTER WORKFLOW (PHASE 2)
// PI -> DRRD (verify) -> RND (fund check) -> DRRD (review)
//    -> DORD (approve / reject) -> DRRD (dispatch) -> RND (offer letters
//    issued: phase-1 booking released, actual amount deducted) -> COMPLETED
// Rejections end at SENT_TO_PI.
// After completion R&D marks every candidate as joined / not joined.
// ======================================

export const OFFER_STAGES = {
  DRRD_VERIFICATION: "DRRD_VERIFICATION",
  RND_FUND_CHECK: "RND_FUND_CHECK",
  DRRD_REVIEW: "DRRD_REVIEW",
  DORD_APPROVAL: "DORD_APPROVAL",
  DRRD_DISPATCH: "DRRD_DISPATCH",
  RND_ISSUE_OFFER: "RND_ISSUE_OFFER",
  COMPLETED: "COMPLETED",
  SENT_TO_PI: "SENT_TO_PI",
};

const S = OFFER_STAGES;

// Who acts at each stage and where each action leads
export const OFFER_TRANSITIONS = {
  [S.DRRD_VERIFICATION]: {
    role: "DRRD",
    actions: { FORWARD: S.RND_FUND_CHECK, REJECT: S.SENT_TO_PI },
  },
  [S.RND_FUND_CHECK]: {
    role: "RND",
    actions: { FUND_AVAILABLE: S.DRRD_REVIEW, FUND_NOT_AVAILABLE: S.DRRD_REVIEW },
  },
  [S.DRRD_REVIEW]: {
    role: "DRRD",
    actions: { FORWARD: S.DORD_APPROVAL, REJECT: S.SENT_TO_PI },
  },
  [S.DORD_APPROVAL]: {
    role: "DORD",
    actions: { APPROVED: S.DRRD_DISPATCH, REJECTED: S.DRRD_DISPATCH },
  },
  [S.DRRD_DISPATCH]: {
    role: "DRRD",
    actions: { SEND_TO_RND: S.RND_ISSUE_OFFER, SEND_TO_PI: S.SENT_TO_PI },
  },
  [S.RND_ISSUE_OFFER]: {
    role: "RND",
    actions: { OFFERS_ISSUED: S.COMPLETED },
  },
};

// Actions that need a reason
export const REMARKS_REQUIRED = ["REJECT", "FUND_NOT_AVAILABLE", "REJECTED"];

// Sending back is allowed even when an earlier signature fails, so a
// tampered request can still be returned
const RETURN_ACTIONS = ["REJECT", "FUND_NOT_AVAILABLE", "REJECTED", "SEND_TO_PI"];

// The Dean's decision is the DORD_APPROVAL entry of the history
export const getOfferDeanDecision = (offer) =>
  [...(offer.history || [])].reverse().find((h) => h.stage === S.DORD_APPROVAL);

// Same hash as phase 1: SHA-256 of the PI's signed payload (sorted keys)
export const computeOfferFormHash = (offer) => computeFormHash(offer);

const verifyRsa = (publicKey, data, signature) => {
  try {
    const verify = crypto.createVerify("RSA-SHA256");
    verify.update(data);
    verify.end();
    return verify.verify(publicKey, Buffer.from(signature, "base64"));
  } catch {
    return false;
  }
};

// Verifies an action signed with the acting user's private key and makes
// sure the signed payload belongs to this request, stage, action and form.
// The stage is part of the payload, so a signature cannot be reused at
// another step.
export const verifyOfferActionSignature = async ({
  userId,
  payload,
  signature,
  offerRequestId,
  stage,
  action,
  formHash,
}) => {
  if (!payload || !signature) {
    return { ok: false, status: 400, message: "Payload or signature missing" };
  }

  if (
    payload.offerRequestId !== offerRequestId ||
    payload.stage !== stage ||
    payload.action !== action
  ) {
    return { ok: false, status: 400, message: "Signed payload does not match request" };
  }

  if (payload.formHash !== formHash) {
    return {
      ok: false,
      status: 400,
      message: "Signed payload does not match the request form",
    };
  }

  const user = await User.findById(userId);

  if (!user?.publicKey) {
    return { ok: false, status: 404, message: "Public key not found" };
  }

  if (!verifyRsa(user.publicKey, JSON.stringify(payload), signature)) {
    return {
      ok: false,
      status: 401,
      message: "Invalid private key uploaded. Signature verification failed",
    };
  }

  return { ok: true, user };
};

// ======================================
// HISTORY VERIFICATION
// Same result format as phase 1: valid | invalid | unverifiable
// ======================================

export const verifyOfferHistoryEntry = async (offer, entry) => {
  const result = (status, message, extra = {}) => ({
    entryId: String(entry._id),
    stage: entry.stage,
    action: entry.action,
    role: entry.role,
    by: entry.by,
    status,
    message,
    ...extra,
  });

  const isPI = entry.stage === "PI_SUBMISSION";
  const payload = isPI ? offer.signedPayload : entry.payload;
  const signature = isPI ? offer.signaturePI : entry.signature;

  if (!signature || !payload || !Object.keys(payload).length) {
    return result("unverifiable", "No signature recorded");
  }

  const user = isPI
    ? await User.findOne({ email: offer.requestedBy, role: "PI" })
    : entry.userId
      ? await User.findById(entry.userId)
      : null;

  if (!user?.publicKey) {
    return result("unverifiable", "Signer public key not found");
  }

  if (!isPI && user.role !== entry.role) {
    return result("invalid", "Signer role does not match");
  }

  if (!verifyRsa(user.publicKey, JSON.stringify(payload), signature)) {
    return result("invalid", "Signature verification failed");
  }

  if (isPI) {
    return result("valid", `Signed by ${user.fullName}`, { formBound: true });
  }

  if (
    payload.offerRequestId !== String(offer._id) ||
    payload.stage !== entry.stage ||
    payload.action !== entry.action
  ) {
    return result("invalid", "Signed payload does not match this step");
  }

  if (payload.formHash !== computeOfferFormHash(offer)) {
    return result("invalid", "Form changed after this signature");
  }

  return result("valid", `Signed by ${user.fullName}`, { formBound: true });
};

export const verifyOfferHistory = (offer, entries = offer.history) =>
  Promise.all((entries || []).map((entry) => verifyOfferHistoryEntry(offer, entry)));

// Returns null when the action may proceed, or the reason it may not
export const checkPreviousOfferSignatures = async (offer, action) => {
  if (RETURN_ACTIONS.includes(action)) return null;

  const failed = (await verifyOfferHistory(offer)).find(
    (result) => result.status !== "valid",
  );

  return failed
    ? `Previous signature not verified (${failed.role} ${failed.action}): ${failed.message}`
    : null;
};

// ---------- Amounts ----------

// Same rule as the form: Days / 30, Years x 12
const durationInMonths = (c) => {
  const value = Number(c.durationValue);
  if (!(value > 0)) return 0;
  if (c.durationUnit === "Days") return value / 30;
  if (c.durationUnit === "Months") return value;
  if (c.durationUnit === "Years") return value * 12;
  return 0;
};

// Amount of one selected candidate (salary x months)
export const candidateAmount = (c) =>
  Math.round((Number(c.salary) || 0) * durationInMonths(c));
