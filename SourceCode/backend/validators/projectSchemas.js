import Joi from "joi";
import {
  FUND_HEADS,
  objectId,
  safeText,
  text,
  hex64,
  isoTimestamp,
  money,
  base64Signature,
  optionalSafeText,
} from "./common.js";

const divisionHeads = Joi.object(
  Object.fromEntries(FUND_HEADS.map((head) => [head, money.required()])),
);

// Exactly what ProjectRegistrationForm signs. Numbers typed into the form
// arrive as strings, so numeric fields accept numeric strings.
export const projectForm = Joi.object({
  title: safeText(3, 300).required(),
  piName: safeText(2, 120).required(),
  piEmpId: text(1, 40).required(),
  department: safeText(1, 80).required(),
  totalFundReceived: Joi.number().positive().max(100000000000).required(),
  bankTransactionId: safeText(3, 60).required(),
  bifurcationYear: Joi.number().integer().min(2000).max(3000).required(),
  divisionHeads: divisionHeads.required(),
  pdfHash: hex64.required(),
  role: Joi.string().valid("PI").required(),
  timestamp: isoTimestamp.required(),
});

export const createProjectBody = Joi.object({
  formData: Joi.string().max(20000).required(),
  signature: base64Signature.required(),
}).unknown(true);

export const listQuery = Joi.object({
  status: Joi.string().valid("ALL", "PENDING", "APPROVED", "REJECTED"),
});

const approvePayload = Joi.object({
  projectId: objectId.required(),
  action: Joi.string().valid("APPROVED").required(),
  projectCode: text(3, 60).required(),
  year: Joi.number().integer().min(2000).max(3000).required(),
  department: safeText(1, 80).required(),
  sequenceNumber: Joi.number().integer().min(1).required(),
  piSignatureHash: hex64.required(),
  signedBy: Joi.string().valid("RND").required(),
  timestamp: isoTimestamp.required(),
});

const rejectPayload = Joi.object({
  projectId: objectId.required(),
  action: Joi.string().valid("REJECTED").required(),
  reason: optionalSafeText(1000),
  piSignatureHash: hex64.required(),
  signedBy: Joi.string().valid("RND").required(),
  timestamp: isoTimestamp.required(),
});

export const approveBody = Joi.object({
  payload: approvePayload.required(),
  signature: base64Signature.required(),
});

export const rejectBody = Joi.object({
  payload: rejectPayload.required(),
  signature: base64Signature.required(),
});

// PI head-wise transfer (FundBookingPage / ProjectSummary, signHeadTransfer)
const transferPayload = Joi.object({
  action: Joi.string().valid("HEAD_TRANSFER").required(),
  projectId: objectId.required(),
  fromHead: Joi.string().valid(...FUND_HEADS).required(),
  toHead: Joi.string().valid(...FUND_HEADS).required(),
  amount: money.greater(0).required(),
  reason: optionalSafeText(1000),
  timestamp: isoTimestamp.required(),
});

export const transferBody = Joi.object({
  payload: transferPayload.required(),
  signature: base64Signature.required(),
});
