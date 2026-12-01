import Joi from "joi";
import {
  objectId,
  safeText,
  optionalSafeText,
  money,
  base64Signature,
  hex64,
  isoTimestamp,
} from "./common.js";

// Blank entries are allowed here: the form keeps empty rows, and
// validateOfferForm (offerController) drops them and reports each rule with
// its own message. This schema guards types and sizes.
const NAME = Joi.string().trim().allow("").max(150);
const SHORT = (max) => Joi.string().trim().allow("").max(max);
const NUMBERISH = Joi.alternatives().try(
  Joi.number().max(100000000000),
  Joi.string().trim().allow("").max(30),
);

const selectedCandidate = Joi.object({
  name: NAME,
  position: SHORT(200),
  salary: NUMBERISH,
  durationValue: NUMBERISH,
  durationUnit: SHORT(10),
  email: SHORT(254),
  contact: SHORT(20),
}).unknown(true);

export const offerForm = Joi.object({
  recruitmentId: objectId.required(),
  projectCode: SHORT(60),
  fundHead: SHORT(100),
  committeeMembers: Joi.array().items(NAME).max(20).required(),
  meetingDate: SHORT(20),
  meetingTimeFrom: SHORT(10),
  meetingTimeTo: SHORT(10),
  meetingVenue: SHORT(300),
  interviewDate: SHORT(20),
  interviewTimeFrom: SHORT(10),
  interviewTimeTo: SHORT(10),
  interviewType: SHORT(100),
  interviewVenue: SHORT(300),
  appliedCandidates: Joi.array().items(NAME).max(1000).required(),
  appearedCandidates: Joi.array().items(NAME).max(1000).required(),
  selectedCandidates: Joi.array().items(selectedCandidate).max(200).required(),
  totalAmount: NUMBERISH,
  projectTitle: SHORT(300),
  fundingAgency: SHORT(200),
  piName: SHORT(120),
  timestamp: SHORT(40),
}).unknown(true);

export const draftBody = Joi.object({
  recruitmentId: objectId.required(),
  form: Joi.object().unknown(true).required(),
});

export const previewParams = Joi.object({
  doc: Joi.string().valid("mom", "letter").required(),
});

export const sourceParams = Joi.object({ recruitmentId: objectId.required() });

export const createOfferBody = Joi.object({
  payload: Joi.string().max(300000).required(),
  signature: base64Signature.required(),
}).unknown(true);

const offerPayload = Joi.object({
  offerRequestId: objectId.required(),
  stage: Joi.string().max(40).required(),
  action: Joi.string().max(40).required(),
  formHash: hex64.required(),
  remarks: Joi.string().allow("").max(2000),
  timestamp: isoTimestamp,
}).unknown(true);

export const offerActionBody = Joi.object({
  action: Joi.string().max(40).required(),
  remarks: Joi.string().allow("").max(2000),
  payload: offerPayload.required(),
  signature: base64Signature.required(),
}).unknown(true);

export const joiningBody = Joi.object({
  candidateIndex: Joi.number().integer().min(0).max(1000).required(),
  action: Joi.string().valid("JOINED", "NOT_JOINED").required(),
  joinedOn: Joi.string().allow("").max(20),
  payload: offerPayload.required(),
  signature: base64Signature.required(),
}).unknown(true);

// R&D fund settlement after the offer letters: whole rupees
const settleAmount = Joi.number().integer().min(1).max(100000000000).required();

export const deductFundBody = Joi.object({
  candidateIndex: Joi.number().integer().min(0).max(1000).required(),
  amount: settleAmount,
  remarks: optionalSafeText(1000),
  payload: offerPayload.required(),
  signature: base64Signature.required(),
});

export const returnFundBody = Joi.object({
  amount: settleAmount,
  remarks: optionalSafeText(1000),
  payload: offerPayload.required(),
  signature: base64Signature.required(),
});

// Candidate left early: same shape as a deduction
export const refundFundBody = deductFundBody;

// Offer letters (R&D)
export const previewLetterBody = Joi.object({
  candidateIndex: Joi.number().integer().min(0).max(1000).required(),
  serial: Joi.number().integer().min(1).max(999999).required(),
  address: Joi.string().trim().min(1).max(400).required(),
});

export const letterParams = Joi.object({
  id: objectId.required(),
  index: Joi.number().integer().min(0).max(1000).required(),
});
