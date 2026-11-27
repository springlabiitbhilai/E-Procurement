import { candidateAmount } from "./offerWorkflow.js";

// ======================================
// OFFER FUND SETTLEMENT (after the offer letters are issued)
// When R&D issues the offer letters, fundHeld stays blocked on the project
// head. R&D then settles it in the Fund Release tab with two signed tasks:
//
//   DEDUCT  the amount a candidate who accepted the offer will use
//           (blocked -> utilised), once per candidate, up to their amount
//   RETURN  money nobody needs back to the PI's head (blocked -> available)
//
// Only money not promised to a candidate can be returned:
//   remaining   = held - deducted - returned
//   committed   = amount of every candidate still expected (offered or
//                 joined) whose amount is not deducted yet
//   returnable  = remaining - committed
// So what is left after phase 2 (booking larger than the offers) can go back
// at once, a candidate who did not join frees their amount, and a deduction
// smaller than the candidate's amount frees the difference.
//
//   REFUND  a deducted candidate left early (e.g. hired for 3 months, resigned
//           after 1): the part they did not use goes back to the PI's head
//           (utilised -> available). Once per candidate, up to what was
//           deducted for them. Allowed even after the request is settled,
//           because it does not touch the blocked amount.
//
// The server sends this as offer.fundPosition; the frontend only displays it.
// ======================================

export const FUND_SETTLEMENT_STAGE = "FUND_SETTLEMENT";
export const DEDUCT_ACTION = "DEDUCT_CANDIDATE";
export const RETURN_ACTION = "RETURN_TO_PI";
export const REFUND_ACTION = "REFUND_CANDIDATE";

const sum = (list) => list.reduce((total, n) => total + (Number(n) || 0), 0);

// null when the request does not hold money (not issued yet, or an older
// request whose money moved when the offers were issued)
export const offerFundPosition = (offer) => {
  if (!offer || offer.stage !== "COMPLETED" || offer.fundHeld == null) return null;

  const held = Number(offer.fundHeld) || 0;
  const ledger = offer.fundLedger || [];

  // Settled in one go by the earlier "release after joining" step
  if (offer.fundSettlement?.releasedAt && ledger.length === 0) {
    const s = offer.fundSettlement;
    return {
      held,
      deducted: Number(s.joinedAmount) || 0,
      refunded: 0,
      returned: Number(s.releasedAmount) || 0,
      remaining: 0,
      committed: 0,
      returnable: 0,
      closed: true,
      candidates: [],
    };
  }

  const deductedFor = new Map();
  const refundedFor = new Map();
  for (const e of ledger) {
    if (e.type === "DEDUCT") deductedFor.set(e.candidateIndex, Number(e.amount) || 0);
    if (e.type === "REFUND") refundedFor.set(e.candidateIndex, Number(e.amount) || 0);
  }

  const candidates = (offer.signedPayload?.selectedCandidates || []).map((c, index) => {
    const status = offer.candidateStatus?.[index]?.status || "OFFERED";
    const deducted = deductedFor.has(index) ? deductedFor.get(index) : null;
    const refunded = refundedFor.has(index) ? refundedFor.get(index) : null;
    return {
      index,
      name: c.name,
      position: c.position || "",
      monthlySalary: Number(c.salary) || 0,
      amount: candidateAmount(c),
      status,
      deducted,
      refunded,
      // what the candidate really used: deducted - refunded when they left early
      used: deducted === null ? null : deducted - (refunded || 0),
      // can be deducted: accepted (not "did not join") and not deducted yet
      canDeduct: status !== "NOT_JOINED" && deducted === null,
      // left early: the unused part of the deduction can go back, once
      canRefund: deducted !== null && deducted > 0 && refunded === null,
    };
  });

  const deducted = sum(ledger.filter((e) => e.type === "DEDUCT").map((e) => e.amount));
  const refunded = sum(ledger.filter((e) => e.type === "REFUND").map((e) => e.amount));
  const returned = sum(ledger.filter((e) => e.type === "RETURN").map((e) => e.amount));
  const remaining = held - deducted - returned;
  const committed = sum(candidates.filter((c) => c.canDeduct).map((c) => c.amount));
  const returnable = Math.max(0, remaining - committed);

  return {
    held,
    deducted,
    refunded,
    returned,
    remaining,
    committed,
    returnable,
    closed: remaining <= 0,
    candidates,
  };
};

// Something R&D can do now: money to return, or a joined candidate whose
// amount is not deducted yet
export const needsFundSettlement = (position) =>
  Boolean(
    position &&
      !position.closed &&
      (position.returnable > 0 ||
        position.candidates.some((c) => c.canDeduct && c.status === "JOINED")),
  );
