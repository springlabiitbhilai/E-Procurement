import Joi from "joi";
import {
  objectId,
  safeText,
  money,
  hex64,
  isoTimestamp,
  base64Signature,
  optionalSafeText,
  FUND_HEADS,
} from "./common.js";

export const createReleaseBody = Joi.object({
  payload: Joi.object({
    action: Joi.string().valid("FUND_RELEASE_REQUEST").required(),
    recruitmentId: objectId.required(),
    projectCode: safeText(3, 60).required(),
    fundHead: Joi.string()
      .valid(...FUND_HEADS)
      .required(),
    amount: money.required(),
    formHash: hex64.required(),
    reason: safeText(1, 1000).required(),
    timestamp: isoTimestamp.required(),
  }).required(),
  signature: base64Signature.required(),
});

export const decisionBody = Joi.object({
  action: Joi.string().valid("APPROVE", "REJECT").required(),
  remarks: optionalSafeText(1000),
  payload: Joi.object({
    releaseId: objectId.required(),
    action: Joi.string().valid("APPROVE", "REJECT").required(),
    remarks: optionalSafeText(1000),
    piSignatureHash: hex64.required(),
    timestamp: isoTimestamp.required(),
  }).required(),
  signature: base64Signature.required(),
}).unknown(true);
