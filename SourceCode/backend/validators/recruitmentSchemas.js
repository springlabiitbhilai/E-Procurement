import Joi from "joi";
import {
  FUND_HEADS,
  objectId,
  safeText,
  optionalSafeText,
  optionalText,
  text,
  money,
  base64Signature,
  signedAction,
} from "./common.js";

const LIST_ITEM = Joi.string().trim().max(500);

const position = Joi.object({
  positionName: safeText(1, 200).required(),
  numberOfPosts: Joi.number().integer().min(1).max(1000).required(),
  ageLimit: Joi.number().integer().min(18).max(100).required(),
  salaryStart: money.required(),
  salaryEnd: money.required(),
  durationValue: Joi.alternatives().try(Joi.number().min(0).max(1000), Joi.string().allow("").max(10)),
  durationUnit: Joi.string().valid("Days", "Months", "Years"),
  duration: optionalSafeText(100),
  essentialQualifications: Joi.array().items(LIST_ITEM).max(30),
  desirableQualifications: Joi.array().items(LIST_ITEM).max(30),
}).unknown(true);

// The advertisement form a PI signs. Fields the form adds later are kept
// (unknown(true)): the signature covers the whole object, so nothing may be
// stripped. The server-side business rules stay in validateRecruitmentForm.
export const recruitmentForm = Joi.object({
  projectId: objectId.required(),
  projectTitle: safeText(1, 300).required(),
  projectCode: text(3, 60).required(),
  sponsoringAgency: optionalSafeText(200),
  piName: safeText(1, 120).required(),
  piDesignation: optionalSafeText(120),
  piDepartment: optionalSafeText(120),
  officeAddress: optionalSafeText(500),
  piEmail: optionalSafeText(254),
  piWebsite: optionalText(300),
  positions: Joi.array().items(position).min(1).max(30).required(),
  process: optionalSafeText(2000),
  fundHead: Joi.string()
    .valid(...FUND_HEADS)
    .required(),
  fundHeadAmount: Joi.alternatives(money, Joi.string().allow("").max(30)),
  requestedAmount: money.required(),
  submissionEmail: optionalSafeText(300),
  emailSubject: optionalSafeText(300),
  submissionDeadline: optionalText(40),
  interviewDate: optionalText(40),
  interviewMode: optionalSafeText(60),
  venue: optionalSafeText(300),
  reportingTime: optionalSafeText(20),
  committeeMembers: Joi.array().items(Joi.string().trim().max(120)).max(20),
}).unknown(true);

export const createRecruitmentBody = Joi.object({
  payload: Joi.string().max(200000).required(),
  signature: base64Signature.required(),
}).unknown(true);

const workflowPayload = signedAction({ recruitmentId: objectId.required() });

// DRRD, R&D fund check and Media Cell
export const workflowActionBody = Joi.object({
  action: Joi.string().max(40).required(),
  remarks: Joi.string().allow("").max(2000),
  payload: workflowPayload.required(),
  signature: base64Signature.required(),
}).unknown(true);

// Dean approve / reject
export const deanBody = Joi.object({
  payload: workflowPayload.required(),
  signatureDean: base64Signature.required(),
}).unknown(true);
