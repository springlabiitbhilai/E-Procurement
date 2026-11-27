// Offer letter workflow (phase 2):
// PI -> DRRD (verify) -> R&D (fund check) -> DRRD (review)
//    -> Dean (approve / reject) -> DRRD (dispatch) -> R&D (offer letters issued)
// Must match backend/utils/offerWorkflow.js

export const OFFER_STEPS = [
  "PI Submitted",
  "DRRD Verification",
  "R&D Fund Check",
  "DRRD Review",
  "Dean Approval",
  "DRRD Dispatch",
  "Offer Letters Issued (R&D)",
];

// Which step is current for each stage (1-based). COMPLETED is 8: all done.
export const OFFER_STAGE_STEP = {
  DRRD_VERIFICATION: 2,
  RND_FUND_CHECK: 3,
  DRRD_REVIEW: 4,
  DORD_APPROVAL: 5,
  DRRD_DISPATCH: 6,
  RND_ISSUE_OFFER: 7,
  COMPLETED: 8,
};

export const OFFER_STAGE_LABELS = {
  DRRD_VERIFICATION: "With DRRD for verification",
  RND_FUND_CHECK: "With R&D for fund check",
  DRRD_REVIEW: "With DRRD for review",
  DORD_APPROVAL: "With the Dean for approval",
  DRRD_DISPATCH: "With DRRD for dispatch",
  RND_ISSUE_OFFER: "With R&D to issue offer letters",
  COMPLETED: "Offer letters issued",
  SENT_TO_PI: "Sent back to PI",
};

export const OFFER_ACTION_LABELS = {
  SUBMITTED: "Submitted",
  FORWARD: "Forwarded",
  REJECT: "Rejected",
  FUND_AVAILABLE: "Fund available",
  FUND_NOT_AVAILABLE: "Fund not available",
  APPROVED: "Approved",
  REJECTED: "Rejected",
  SEND_TO_RND: "Sent to R&D",
  SEND_TO_PI: "Sent back to PI",
  OFFERS_ISSUED: "Offer letters issued",
  JOINED: "Candidate joined",
  NOT_JOINED: "Candidate did not join",
  RELEASE_FUND: "Unused fund released to PI",
  DEDUCT_CANDIDATE: "Candidate amount deducted",
  RETURN_TO_PI: "Fund returned to PI",
  REFUND_CANDIDATE: "Candidate left early, unused amount refunded",
};

// R&D fund settlement after the offer letters (Fund Release tab).
// Must match backend/utils/offerFunds.js
export const FUND_SETTLEMENT_STAGE = "FUND_SETTLEMENT";
export const DEDUCT_ACTION = "DEDUCT_CANDIDATE";
export const RETURN_ACTION = "RETURN_TO_PI";
export const REFUND_ACTION = "REFUND_CANDIDATE";

// Stages each desk acts on
const DESK_STAGES = {
  DRRD: ["DRRD_VERIFICATION", "DRRD_REVIEW", "DRRD_DISPATCH"],
  RND: ["RND_FUND_CHECK", "RND_ISSUE_OFFER"],
  DORD: ["DORD_APPROVAL"],
};

// Candidates whose joining R&D has not marked yet
export const pendingJoining = (offer) =>
  offer.stage === "COMPLETED"
    ? (offer.candidateStatus || []).filter((c) => c.status === "OFFERED").length
    : 0;

// Offer letters issued under the new rule: the fund stays blocked until R&D
// settles it. (Older requests have no fundHeld: their money moved when the
// offers were issued.)
export const holdsFund = (offer) => offer.stage === "COMPLETED" && offer.fundHeld != null;

// The server sends offer.fundPosition (backend/utils/offerFunds.js):
// { held, deducted, returned, remaining, committed, returnable, closed, candidates }
// Something R&D can do now: money to return, or a joined candidate whose
// amount is not deducted yet. Same rule as the server.
export const needsFundSettlement = (offer) => {
  const p = offer.fundPosition;
  return Boolean(
    p &&
      !p.closed &&
      (p.returnable > 0 || p.candidates.some((c) => c.canDeduct && c.status === "JOINED")),
  );
};

// True when the request needs something from this desk on the Offer Letters
// tab. (Fund settlement is counted on the Fund Release tab.)
export const needsOfferAction = (offer, role) =>
  (DESK_STAGES[role] || []).includes(offer.stage) ||
  (role === "RND" && pendingJoining(offer) > 0);

// The Dean's decision: last DORD_APPROVAL entry of the history
export const getOfferDeanDecision = (offer) =>
  [...(offer.history || [])].reverse().find((h) => h.stage === "DORD_APPROVAL");

// Same rule as the form and the server: Days / 30, Years x 12
export const offerDurationInMonths = (c) => {
  const value = Number(c.durationValue);
  if (!(value > 0)) return 0;
  if (c.durationUnit === "Days") return value / 30;
  if (c.durationUnit === "Months") return value;
  if (c.durationUnit === "Years") return value * 12;
  return 0;
};

// Amount of one selected candidate (salary x months)
export const offerCandidateAmount = (c) =>
  Math.round((Number(c.salary) || 0) * offerDurationInMonths(c));
