import test from "node:test";
import assert from "node:assert/strict";
import { offerFundPosition, needsFundSettlement } from "../utils/offerFunds.js";

// Two candidates: 30,000 x 12 = 3,60,000 and 25,000 x 12 = 3,00,000 (6,60,000)
const offer = (extra = {}) => ({
  stage: "COMPLETED",
  fundHeld: 800000, // phase-1 booking was larger than the offers
  signedPayload: {
    selectedCandidates: [
      { name: "A", salary: 30000, durationValue: 12, durationUnit: "Months" },
      { name: "B", salary: 25000, durationValue: 12, durationUnit: "Months" },
    ],
  },
  candidateStatus: [{ status: "OFFERED" }, { status: "OFFERED" }],
  fundLedger: [],
  ...extra,
});

test("fund settlement: nothing to settle before the offer letters", () => {
  assert.equal(offerFundPosition(offer({ stage: "RND_ISSUE_OFFER" })), null);
  assert.equal(offerFundPosition(offer({ fundHeld: undefined })), null);
});

test("fund settlement: what is left after phase 2 can be returned at once", () => {
  const p = offerFundPosition(offer());
  assert.equal(p.remaining, 800000);
  assert.equal(p.committed, 660000);
  assert.equal(p.returnable, 140000);
  assert.equal(p.closed, false);
  assert.equal(needsFundSettlement(p), true);
});

test("fund settlement: a candidate who did not join frees their amount", () => {
  const p = offerFundPosition(
    offer({ candidateStatus: [{ status: "OFFERED" }, { status: "NOT_JOINED" }] }),
  );
  assert.equal(p.committed, 360000);
  assert.equal(p.returnable, 440000);
  assert.equal(p.candidates[1].canDeduct, false);
});

test("fund settlement: a smaller deduction frees the difference", () => {
  const p = offerFundPosition(
    offer({
      fundHeld: 660000,
      candidateStatus: [{ status: "JOINED" }, { status: "OFFERED" }],
      fundLedger: [{ type: "DEDUCT", candidateIndex: 0, amount: 300000 }],
    }),
  );
  assert.equal(p.deducted, 300000);
  assert.equal(p.candidates[0].deducted, 300000);
  assert.equal(p.candidates[0].canDeduct, false);
  assert.equal(p.remaining, 360000);
  assert.equal(p.committed, 300000); // B still expected
  assert.equal(p.returnable, 60000); // A's unused part
});

test("fund settlement: returns reduce what can still be returned", () => {
  const p = offerFundPosition(offer({ fundLedger: [{ type: "RETURN", amount: 100000 }] }));
  assert.equal(p.returned, 100000);
  assert.equal(p.returnable, 40000);
});

test("fund settlement: closed once everything is deducted or returned", () => {
  const p = offerFundPosition(
    offer({
      candidateStatus: [{ status: "JOINED" }, { status: "NOT_JOINED" }],
      fundLedger: [
        { type: "RETURN", amount: 140000 },
        { type: "DEDUCT", candidateIndex: 0, amount: 360000 },
        { type: "RETURN", amount: 300000 },
      ],
    }),
  );
  assert.equal(p.remaining, 0);
  assert.equal(p.returnable, 0);
  assert.equal(p.closed, true);
  assert.equal(needsFundSettlement(p), false);
});

test("fund settlement: a joined candidate not deducted yet needs R&D", () => {
  const p = offerFundPosition(
    offer({
      fundHeld: 660000,
      candidateStatus: [{ status: "JOINED" }, { status: "OFFERED" }],
    }),
  );
  assert.equal(p.returnable, 0);
  assert.equal(needsFundSettlement(p), true);
});

test("fund settlement: requests settled by the earlier one-shot release stay closed", () => {
  const p = offerFundPosition(
    offer({
      fundSettlement: { heldAmount: 800000, joinedAmount: 360000, releasedAmount: 440000, releasedAt: new Date() },
    }),
  );
  assert.equal(p.closed, true);
  assert.equal(p.deducted, 360000);
  assert.equal(p.returned, 440000);
});

// Hired for 3 months at Rs. 20 = Rs. 60, resigned after 1 month
const shortHire = (ledger, status = "JOINED") => ({
  stage: "COMPLETED",
  fundHeld: 60,
  signedPayload: {
    selectedCandidates: [{ name: "C", salary: 20, durationValue: 3, durationUnit: "Months" }],
  },
  candidateStatus: [{ status }],
  fundLedger: ledger,
});

test("fund settlement: left early after the full deduction - Rs. 40 goes back", () => {
  const before = offerFundPosition(shortHire([{ type: "DEDUCT", candidateIndex: 0, amount: 60 }]));
  assert.equal(before.closed, true); // nothing blocked any more
  assert.equal(before.candidates[0].canRefund, true); // ... but a refund is still possible

  const after = offerFundPosition(
    shortHire([
      { type: "DEDUCT", candidateIndex: 0, amount: 60 },
      { type: "REFUND", candidateIndex: 0, amount: 40 },
    ]),
  );
  assert.equal(after.refunded, 40);
  assert.equal(after.candidates[0].used, 20);
  assert.equal(after.candidates[0].canRefund, false); // once per candidate
  assert.equal(after.remaining, 0); // blocked amount untouched by the refund
});

test("fund settlement: left early before any deduction - deduct 20, return 40", () => {
  const p = offerFundPosition(shortHire([{ type: "DEDUCT", candidateIndex: 0, amount: 20 }]));
  assert.equal(p.returnable, 40);
  assert.equal(p.candidates[0].used, 20);
});

test("fund settlement: no refund before anything was deducted", () => {
  const p = offerFundPosition(shortHire([]));
  assert.equal(p.candidates[0].canRefund, false);
  assert.equal(p.candidates[0].monthlySalary, 20);
});
