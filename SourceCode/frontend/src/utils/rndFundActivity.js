// What R&D did with the money of a PI's offer letter requests (phase 2),
// read from each request's fundLedger:
//   DEDUCT  candidate's amount recorded as used       (blocked  -> utilised)
//   RETURN  unused amount given back to the PI's head (blocked  -> available)
//   REFUND  candidate left early, unused part back    (utilised -> available)
// The project's head balances already include these moves; this is only the
// list that explains them to the PI.

export const ACTIVITY_TEXT = {
  DEDUCT: { label: "Deducted for candidate", color: "text-purple-700", sign: "−" },
  RETURN: { label: "Returned to your project by R&D", color: "text-green-700", sign: "+" },
  REFUND: { label: "Refunded – candidate left early", color: "text-green-700", sign: "+" },
};

// Money that came back to the PI's head
export const isMoneyBack = (entry) => entry.type === "RETURN" || entry.type === "REFUND";

// offers: offer letter requests (with signedPayload and fundLedger)
// projectCode: the ONE project whose activity is wanted. A project's money
// must never show up on another project, so with no code nothing is returned
// (not everything). Newest first.
export const fundActivityFromOffers = (offers = [], projectCode) =>
  projectCode
    ? activityOf(offers.filter((o) => o.signedPayload?.projectCode === projectCode))
    : [];

// Activity of all the PI's projects, each entry tagged with its projectCode
// (only for the dashboard notice, which lists every project separately).
export const fundActivityAllProjects = (offers = []) => activityOf(offers);

const activityOf = (offers) =>
  offers
    .filter((o) => o.signedPayload?.projectCode)
    .flatMap((o) =>
      (o.fundLedger || []).map((e) => ({
        key: `${o._id}:${e.type}:${e.at}`,
        offerId: o._id,
        projectCode: o.signedPayload?.projectCode,
        fundHead: o.signedPayload?.fundHead,
        candidateName:
          e.candidateIndex != null
            ? o.signedPayload?.selectedCandidates?.[e.candidateIndex]?.name
            : null,
        type: e.type,
        amount: Number(e.amount) || 0,
        remarks: e.remarks,
        by: e.by,
        at: e.at,
      })),
    )
    .sort((a, b) => new Date(b.at) - new Date(a.at));

// Total that came back to each head: { [fundHead]: amount }
export const moneyBackByHead = (activity) =>
  activity.filter(isMoneyBack).reduce((totals, e) => {
    totals[e.fundHead] = (totals[e.fundHead] || 0) + e.amount;
    return totals;
  }, {});
