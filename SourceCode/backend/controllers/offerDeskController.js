import mongoose from "mongoose";
import OfferRequest from "../models/offerRequestModel.js";
import Recruitment from "../models/recruitmentModel.js";
import {
  getSignedPayload,
  findProjectByCode,
  getAvailableFund,
  getProjectFunds,
  holdOfferFund,
  settleOfferFund,
  returnOfferFund,
  releaseFund,
} from "../utils/recruitmentWorkflow.js";
import {
  offerFundPosition,
  FUND_SETTLEMENT_STAGE,
  DEDUCT_ACTION,
  RETURN_ACTION,
  REFUND_ACTION,
} from "../utils/offerFunds.js";
import OfferLetterNumber from "../models/offerLetterNumberModel.js";
import {
  LETTER_PREFIX,
  financialYearOf,
  letterNumber,
  nextSerial,
  validateLetterDetails,
  usedNumbers,
  offerLetterData,
} from "../utils/offerLetter.js";
import { launchBrowser, renderPdf, loadLogos } from "../utils/pdfUtils.js";
import {
  OFFER_STAGES as S,
  OFFER_TRANSITIONS,
  REMARKS_REQUIRED,
  getOfferDeanDecision,
  computeOfferFormHash,
  verifyOfferActionSignature,
  verifyOfferHistory,
  checkPreviousOfferSignatures,
  candidateAmount,
} from "../utils/offerWorkflow.js";

// ======================================
// OFFER LETTER REQUESTS (PHASE 2) - DRRD, R&D AND DEAN DESKS
// ======================================

const sendError = (res, status, message) =>
  res.status(status).json({ success: false, message });

// Gives back the offer letter numbers reserved for a request that did not
// move on (another desk acted first, or the fund could not be held)
const releaseLetterNumbers = (offerRequestId) =>
  OfferLetterNumber.deleteMany({ offerRequestId }).catch((error) =>
    console.error("Release letter numbers error:", error),
  );

// Amount of the advertisement still booked from phase 1 (released when the
// offer letters are issued)
const phase1Booking = (recruitment) =>
  recruitment?.fundBlocked
    ? Number(getSignedPayload(recruitment).requestedAmount) || 0
    : 0;

// ======================================
// GET /api/offers   (DRRD, RND, DORD)
// All submitted requests with the project's fund position
// ======================================
export const getOfferRequests = async (req, res) => {
  try {
    const offers = await OfferRequest.find({ status: { $ne: "Draft" } })
      .select("-draftForm -momSnapshot")
      .sort({ createdAt: -1 })
      .lean();

    const enriched = await Promise.all(
      offers.map(async (offer) => {
        const form = offer.signedPayload || {};
        const [project, recruitment] = await Promise.all([
          findProjectByCode(form.projectCode),
          Recruitment.findById(offer.recruitmentId).lean(),
        ]);

        return {
          ...offer,
          projectFunds: getProjectFunds(project),
          // what the head can still give + this advertisement's booking
          // (which is released when the offers are issued)
          headAvailable: getAvailableFund(project, form.fundHead),
          phase1Booked: phase1Booking(recruitment),
          approvedAmount:
            Number(getSignedPayload(recruitment || {}).requestedAmount) || 0,
          formHash: computeOfferFormHash(offer),
          // money still blocked after the offer letters and what R&D can do
          fundPosition: offerFundPosition(offer),
          // Phase 1 documents: Dean's prior approval and the advertisement
          deanPriorApprovalPath:
            recruitment?.finalApprovalLetterPath ||
            recruitment?.approvalLetterPath ||
            null,
          advertisementPath: recruitment?.recruitmentAdPath || null,
        };
      }),
    );

    res.json({ success: true, offers: enriched });
  } catch (error) {
    console.error("Offer requests error:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

// ======================================
// PUT /api/offers/:id/action   body: { action, remarks, payload, signature }
// One endpoint for every desk; the stage decides who may act and how
// ======================================
export const offerAction = async (req, res) => {
  try {
    const { id } = req.params;
    const { action, remarks = "", payload, signature } = req.body;

    if (!mongoose.isValidObjectId(id)) return sendError(res, 404, "Request not found");

    const offer = await OfferRequest.findById(id);

    if (!offer || offer.status === "Draft") {
      return sendError(res, 404, "Request not found");
    }

    // ---------- Who and what ----------
    const stage = offer.stage;
    const transition = OFFER_TRANSITIONS[stage];

    if (!transition) {
      return sendError(res, 400, "This request is not waiting for any action");
    }

    if (req.user.role !== transition.role) {
      return sendError(res, 403, "This request is not at your desk");
    }

    const nextStage = transition.actions[action];

    if (!nextStage) {
      return sendError(res, 400, `Action ${action} is not allowed at this step`);
    }

    if (REMARKS_REQUIRED.includes(action) && !String(remarks).trim()) {
      return sendError(res, 400, "Remarks are required");
    }

    // DRRD forwards to the Dean only when R&D confirmed the fund
    if (stage === S.DRRD_REVIEW && action === "FORWARD" && !offer.fundCheck?.available) {
      return sendError(res, 400, "R&D has not confirmed fund availability");
    }

    // DRRD dispatch follows the Dean's decision
    if (stage === S.DRRD_DISPATCH) {
      const decision = getOfferDeanDecision(offer)?.action;

      if (action === "SEND_TO_RND" && decision !== "APPROVED") {
        return sendError(res, 400, "The Dean has not approved this request");
      }
      if (action === "SEND_TO_PI" && decision !== "REJECTED") {
        return sendError(res, 400, "The Dean approved this request: send it to R&D");
      }
    }

    // ---------- Signatures ----------
    const chainError = await checkPreviousOfferSignatures(offer, action);
    if (chainError) return sendError(res, 400, chainError);

    const check = await verifyOfferActionSignature({
      userId: req.user.id,
      payload,
      signature,
      offerRequestId: id,
      stage,
      action,
      formHash: computeOfferFormHash(offer),
    });

    if (!check.ok) return sendError(res, check.status, check.message);

    const form = offer.signedPayload;
    const total = Number(offer.totalAmount) || 0;

    // ---------- R&D fund check ----------
    let fundCheck;

    if (stage === S.RND_FUND_CHECK) {
      const [project, recruitment] = await Promise.all([
        findProjectByCode(form.projectCode),
        Recruitment.findById(offer.recruitmentId).lean(),
      ]);

      if (!project) return sendError(res, 404, "Project not found");

      // The advertisement's booking is released when the offers are
      // issued, so it counts as available for these offers
      const availableAmount =
        getAvailableFund(project, form.fundHead) + phase1Booking(recruitment);

      if (action === "FUND_AVAILABLE" && total > availableAmount) {
        return sendError(
          res,
          400,
          `Insufficient fund. Available: Rs. ${availableAmount.toLocaleString("en-IN")}`,
        );
      }

      fundCheck = {
        available: action === "FUND_AVAILABLE",
        availableAmount,
        remarks,
        checkedBy: check.user.fullName,
        timestamp: new Date(),
      };
    }

    // ---------- Offer letters: number + address per candidate ----------
    // Signed by R&D in the payload. The numbers are reserved here (unique per
    // financial year) and given back if the request does not move on.
    let offerLetters;

    if (action === "OFFERS_ISSUED") {
      const financialYear = financialYearOf();

      if (payload.financialYear !== financialYear) {
        return sendError(res, 400, "The financial year has changed. Refresh and enter the letter numbers again.");
      }

      const details = validateLetterDetails(
        payload.letters,
        (form.selectedCandidates || []).length,
      );
      if (details.error) return sendError(res, 400, details.error);

      const taken = await usedNumbers(financialYear, details.letters.map((l) => l.serial));
      if (taken.length) {
        return sendError(res, 409, `Letter number already used: ${taken.join(", ")}. Choose another number.`);
      }

      const issuedOn = new Date();
      offerLetters = details.letters.map((l) => ({
        candidateIndex: l.candidateIndex,
        financialYear,
        serial: l.serial,
        letterNo: letterNumber(financialYear, l.serial),
        address: l.address,
        issuedOn,
      }));

      try {
        await OfferLetterNumber.insertMany(
          offerLetters.map((l) => ({
            financialYear,
            serial: l.serial,
            letterNo: l.letterNo,
            offerRequestId: offer._id,
            candidateIndex: l.candidateIndex,
          })),
        );
      } catch (numberError) {
        await releaseLetterNumbers(offer._id);
        if (numberError.code === 11000) {
          return sendError(res, 409, "A letter number was just used by another letter. Refresh and choose another number.");
        }
        throw numberError;
      }
    }

    // ---------- Move to the next stage (atomically) ----------
    const status =
      nextStage === S.SENT_TO_PI
        ? "Rejected"
        : nextStage === S.COMPLETED
          ? "Completed"
          : "Pending";

    const historyEntry = {
      stage,
      action,
      role: transition.role,
      userId: check.user._id,
      by: check.user.fullName,
      remarks,
      signature,
      payload,
      at: new Date(),
    };

    // Only if nobody moved it meanwhile (no double action)
    const updated = await OfferRequest.findOneAndUpdate(
      { _id: id, stage },
      {
        $set: {
          stage: nextStage,
          status,
          ...(fundCheck && { fundCheck }),
          ...(offerLetters && { offerLetters }),
        },
        $push: { history: historyEntry },
      },
      { new: true },
    );

    if (!updated) {
      if (offerLetters) await releaseLetterNumbers(offer._id);
      return sendError(res, 409, "This request was just updated by someone else. Refresh.");
    }

    // ---------- Offer letters issued: keep the money blocked ----------
    // Nothing goes back yet: the booking stays blocked until R&D settles it
    // in the Fund Release tab (deduct per candidate, return the rest).
    if (action === "OFFERS_ISSUED") {
      try {
        const project = await findProjectByCode(form.projectCode);
        if (!project) throw new Error("Project not found");

        // The advertisement's booking now belongs to these offers. Taking the
        // flag (only once) stops it from being released twice.
        const handedOver = await Recruitment.findOneAndUpdate(
          { _id: offer.recruitmentId, fundBlocked: true },
          { $set: { fundBlocked: false } },
        ).lean();
        const booked = handedOver ? phase1Booking(handedOver) : 0;

        // Offers costing more than the booking: block the extra as well
        const ok = await holdOfferFund(project, form.fundHead, booked, total);

        if (!ok) {
          // Put the booking back and the request back at R&D
          if (handedOver) {
            await Recruitment.updateOne(
              { _id: offer.recruitmentId },
              { $set: { fundBlocked: true } },
            );
          }
          throw new Error("Insufficient fund in the head");
        }

        updated.fundHeld = Math.max(booked, total);
        updated.candidateStatus = form.selectedCandidates.map(() => ({
          status: "OFFERED",
        }));
        await updated.save();
      } catch (fundError) {
        await OfferRequest.updateOne(
          { _id: id },
          {
            $set: { stage, status: "Pending" },
            $unset: { offerLetters: 1 },
            $pull: { history: { at: historyEntry.at, action } },
          },
        );
        // the letter numbers were not used after all
        await releaseLetterNumbers(offer._id);
        // only our own message is shown; anything else (database, network) stays in the log
        console.error("Offer fund hold error:", fundError);
        return sendError(
          res,
          400,
          fundError.message === "Insufficient fund in the head"
            ? fundError.message
            : "Could not hold the fund. Please try again.",
        );
      }
    }

    res.json({ success: true, message: "Action recorded", offerRequest: updated });
  } catch (error) {
    console.error("Offer action error:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

// ======================================
// PUT /api/offers/:id/joining   (RND)
// body: { candidateIndex, action: JOINED | NOT_JOINED, joinedOn, payload, signature }
// After the offer letters: who joined. Not joined -> amount back to the head.
// ======================================
export const markJoining = async (req, res) => {
  try {
    const { id } = req.params;
    const { candidateIndex, action, joinedOn = "", payload, signature } = req.body;

    if (!mongoose.isValidObjectId(id)) return sendError(res, 404, "Request not found");

    const offer = await OfferRequest.findById(id);

    if (!offer || offer.stage !== S.COMPLETED) {
      return sendError(res, 400, "Offer letters have not been issued for this request");
    }

    if (!["JOINED", "NOT_JOINED"].includes(action)) {
      return sendError(res, 400, "Invalid action");
    }

    const index = Number(candidateIndex);
    const candidate = offer.signedPayload.selectedCandidates?.[index];

    if (!candidate || offer.candidateStatus?.[index]?.status !== "OFFERED") {
      return sendError(res, 400, "This candidate has already been marked");
    }

    // Money already deducted for this candidate cannot be "not joined" any more
    if (
      action === "NOT_JOINED" &&
      (offer.fundLedger || []).some((e) => e.type === "DEDUCT" && e.candidateIndex === index)
    ) {
      return sendError(
        res,
        400,
        "This candidate's amount has already been deducted, so they cannot be marked as not joined",
      );
    }

    if (action === "JOINED" && !/^\d{4}-\d{2}-\d{2}$/.test(joinedOn)) {
      return sendError(res, 400, "Enter the joining date");
    }

    // Signed by R&D like every other step
    const check = await verifyOfferActionSignature({
      userId: req.user.id,
      payload,
      signature,
      offerRequestId: id,
      stage: "JOINING",
      action,
      formHash: computeOfferFormHash(offer),
    });

    if (!check.ok) return sendError(res, check.status, check.message);

    if (
      payload.candidateIndex !== index ||
      (action === "JOINED" && payload.joinedOn !== joinedOn)
    ) {
      return sendError(res, 400, "Signed payload does not match the candidate");
    }

    const marked = {
      status: action,
      joinedOn: action === "JOINED" ? joinedOn : undefined,
      markedBy: check.user.fullName,
      markedAt: new Date(),
    };

    // Only if still "offered" (no double marking, no double refund)
    const updated = await OfferRequest.findOneAndUpdate(
      {
        _id: id,
        [`candidateStatus.${index}.status`]: "OFFERED",
        // same rule as above, checked atomically (a deduction at the same moment)
        ...(action === "NOT_JOINED" && {
          fundLedger: { $not: { $elemMatch: { type: "DEDUCT", candidateIndex: index } } },
        }),
      },
      {
        $set: { [`candidateStatus.${index}`]: marked },
        $push: {
          history: {
            stage: "JOINING",
            action,
            role: "RND",
            userId: check.user._id,
            by: check.user.fullName,
            remarks: `${candidate.name}${action === "JOINED" ? `, joined on ${joinedOn}` : ", did not join"}`,
            signature,
            payload,
            at: new Date(),
          },
        },
      },
      { new: true },
    );

    if (!updated) {
      return sendError(res, 409, "This candidate has already been marked");
    }

    // Older requests only: the amount went back as soon as a candidate did
    // not join. Now it is part of the final release by R&D.
    if (action === "NOT_JOINED" && offer.fundHeld == null) {
      await returnOfferFund(
        offer.signedPayload.projectCode,
        offer.signedPayload.fundHead,
        candidateAmount(candidate),
      );
    }

    res.json({ success: true, message: "Joining status saved", offerRequest: updated });
  } catch (error) {
    console.error("Mark joining error:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};

// ======================================
// FUND SETTLEMENT AFTER THE OFFER LETTERS   (RND, Fund Release tab)
// PUT /api/offers/:id/fund/deduct   body: { candidateIndex, amount, remarks, payload, signature }
// PUT /api/offers/:id/fund/return   body: { amount, remarks, payload, signature }
// PUT /api/offers/:id/fund/refund   body: { candidateIndex, amount, remarks, payload, signature }
// Rules and amounts: utils/offerFunds.js. Each task is signed by R&D, kept in
// fundLedger + history, and checked against the latest state atomically.
// ======================================

const formatRs = (n) => `Rs. ${Number(n || 0).toLocaleString("en-IN")}`;

// Loads the request and makes sure its fund can still be settled
// allowClosed: a refund (candidate left early) works after the blocked amount
// is fully settled
const loadForSettlement = async (id, { allowClosed = false } = {}) => {
  if (!mongoose.isValidObjectId(id)) return { error: [404, "Request not found"] };

  const offer = await OfferRequest.findById(id);

  if (!offer || offer.stage !== S.COMPLETED) {
    return { error: [400, "Offer letters have not been issued for this request"] };
  }

  const position = offerFundPosition(offer);

  if (!position) {
    return { error: [400, "This request was settled when the offer letters were issued"] };
  }
  if (position.closed && !allowClosed) {
    return { error: [409, "The fund of this request is already fully settled. Refresh."] };
  }

  return { offer, position };
};

// Records one ledger entry, only if nobody changed the ledger meanwhile, then
// moves the money on the project. Undoes the record if the money cannot move.
const recordSettlement = async ({ offer, entry, historyEntry, moveMoney, extraFilter = {} }) => {
  const ledgerSize = (offer.fundLedger || []).length;

  const updated = await OfferRequest.findOneAndUpdate(
    {
      _id: offer._id,
      $expr: { $eq: [{ $size: { $ifNull: ["$fundLedger", []] } }, ledgerSize] },
      ...extraFilter,
    },
    { $push: { fundLedger: entry, history: historyEntry } },
    { new: true },
  );

  if (!updated) {
    return {
      error: [409, "This request was just updated by someone else. Refresh and try again."],
    };
  }

  const ok = await moveMoney();

  if (!ok) {
    await OfferRequest.updateOne(
      { _id: offer._id },
      {
        $pull: {
          fundLedger: { at: entry.at, type: entry.type },
          history: { at: historyEntry.at, action: historyEntry.action },
        },
      },
    );
    return { error: [400, "Project not found. Nothing was moved."] };
  }

  return { updated };
};

const sendSettlementResult = (res, result, message) =>
  result.error
    ? sendError(res, ...result.error)
    : res.json({
        success: true,
        message,
        offerRequest: result.updated,
        fundPosition: offerFundPosition(result.updated),
      });

// Task 1: deduct the amount a candidate who accepted the offer will use
export const deductCandidateFund = async (req, res) => {
  try {
    const { id } = req.params;
    const { candidateIndex, amount, remarks = "", payload, signature } = req.body;

    const loaded = await loadForSettlement(id);
    if (loaded.error) return sendError(res, ...loaded.error);
    const { offer, position } = loaded;

    const index = Number(candidateIndex);
    const candidate = position.candidates[index];
    const value = Number(amount);

    if (!candidate) return sendError(res, 400, "Candidate not found");
    if (candidate.status === "NOT_JOINED") {
      return sendError(
        res,
        400,
        `${candidate.name} did not join. Return their amount to the PI instead.`,
      );
    }
    if (candidate.deducted !== null) {
      return sendError(res, 409, `${candidate.name}'s amount has already been deducted. Refresh.`);
    }
    if (!Number.isInteger(value) || value <= 0) {
      return sendError(res, 400, "Enter a whole amount greater than 0");
    }
    if (value > candidate.amount) {
      return sendError(
        res,
        400,
        `At most ${formatRs(candidate.amount)} can be deducted for ${candidate.name}`,
      );
    }
    if (value > position.remaining) {
      return sendError(res, 400, `Only ${formatRs(position.remaining)} is still blocked on this request`);
    }

    const check = await verifyOfferActionSignature({
      userId: req.user.id,
      payload,
      signature,
      offerRequestId: id,
      stage: FUND_SETTLEMENT_STAGE,
      action: DEDUCT_ACTION,
      formHash: computeOfferFormHash(offer),
    });
    if (!check.ok) return sendError(res, check.status, check.message);

    if (
      payload.candidateIndex !== index ||
      Number(payload.amount) !== value ||
      String(payload.remarks || "") !== String(remarks)
    ) {
      return sendError(res, 400, "Signed amount does not match. Refresh and try again.");
    }

    const at = new Date();
    const result = await recordSettlement({
      offer,
      entry: {
        type: "DEDUCT",
        amount: value,
        candidateIndex: index,
        remarks,
        by: check.user.fullName,
        userId: check.user._id,
        at,
      },
      historyEntry: {
        stage: FUND_SETTLEMENT_STAGE,
        action: DEDUCT_ACTION,
        role: "RND",
        userId: check.user._id,
        by: check.user.fullName,
        remarks: `Deducted ${formatRs(value)} for ${candidate.name}${remarks ? ` (${remarks})` : ""}`,
        signature,
        payload,
        at,
      },
      // the candidate must not have been marked "did not join" meanwhile
      extraFilter: { [`candidateStatus.${index}.status`]: { $ne: "NOT_JOINED" } },
      // blocked -> utilised
      moveMoney: () =>
        settleOfferFund(offer.signedPayload.projectCode, offer.signedPayload.fundHead, value, value),
    });

    sendSettlementResult(res, result, `${formatRs(value)} deducted for ${candidate.name}`);
  } catch (error) {
    console.error("Deduct candidate fund error:", error);
    sendError(res, 500, "Server Error");
  }
};

// Task 2: return money nobody needs back to the PI's project head
export const returnFundToPI = async (req, res) => {
  try {
    const { id } = req.params;
    const { amount, remarks = "", payload, signature } = req.body;

    const loaded = await loadForSettlement(id);
    if (loaded.error) return sendError(res, ...loaded.error);
    const { offer, position } = loaded;

    const value = Number(amount);

    if (!Number.isInteger(value) || value <= 0) {
      return sendError(res, 400, "Enter a whole amount greater than 0");
    }
    if (value > position.returnable) {
      return sendError(
        res,
        400,
        position.returnable > 0
          ? `At most ${formatRs(position.returnable)} can be returned now. The rest is kept for candidates whose amount is not deducted yet.`
          : "Nothing can be returned now: the blocked amount is kept for the candidates",
      );
    }

    const check = await verifyOfferActionSignature({
      userId: req.user.id,
      payload,
      signature,
      offerRequestId: id,
      stage: FUND_SETTLEMENT_STAGE,
      action: RETURN_ACTION,
      formHash: computeOfferFormHash(offer),
    });
    if (!check.ok) return sendError(res, check.status, check.message);

    if (Number(payload.amount) !== value || String(payload.remarks || "") !== String(remarks)) {
      return sendError(res, 400, "Signed amount does not match. Refresh and try again.");
    }

    const at = new Date();
    const result = await recordSettlement({
      offer,
      entry: {
        type: "RETURN",
        amount: value,
        remarks,
        by: check.user.fullName,
        userId: check.user._id,
        at,
      },
      historyEntry: {
        stage: FUND_SETTLEMENT_STAGE,
        action: RETURN_ACTION,
        role: "RND",
        userId: check.user._id,
        by: check.user.fullName,
        remarks: `Returned ${formatRs(value)} to the PI's project${remarks ? ` (${remarks})` : ""}`,
        signature,
        payload,
        at,
      },
      // blocked -> available on the head
      moveMoney: () =>
        releaseFund(offer.signedPayload.projectCode, offer.signedPayload.fundHead, value),
    });

    sendSettlementResult(
      res,
      result,
      `${formatRs(value)} returned to ${offer.signedPayload.projectCode} (${offer.signedPayload.fundHead})`,
    );
  } catch (error) {
    console.error("Return fund to PI error:", error);
    sendError(res, 500, "Server Error");
  }
};

// Task 3: a deducted candidate left early (resigned / contract ended sooner).
// The part they did not use goes back to the PI's head: utilised -> available.
// Works on settled requests too (it does not touch the blocked amount).
export const refundCandidateFund = async (req, res) => {
  try {
    const { id } = req.params;
    const { candidateIndex, amount, remarks = "", payload, signature } = req.body;

    const loaded = await loadForSettlement(id, { allowClosed: true });
    if (loaded.error) return sendError(res, ...loaded.error);
    const { offer, position } = loaded;

    const index = Number(candidateIndex);
    const candidate = position.candidates[index];
    const value = Number(amount);

    if (!candidate) return sendError(res, 400, "Candidate not found");
    if (candidate.deducted === null) {
      return sendError(
        res,
        400,
        `Nothing was deducted for ${candidate.name} yet. Deduct only what they used, then return the rest.`,
      );
    }
    if (candidate.refunded !== null) {
      return sendError(res, 409, `${candidate.name}'s unused amount has already been refunded. Refresh.`);
    }
    if (!Number.isInteger(value) || value <= 0) {
      return sendError(res, 400, "Enter a whole amount greater than 0");
    }
    if (value > candidate.deducted) {
      return sendError(
        res,
        400,
        `At most ${formatRs(candidate.deducted)} (what was deducted for ${candidate.name}) can be refunded`,
      );
    }

    const check = await verifyOfferActionSignature({
      userId: req.user.id,
      payload,
      signature,
      offerRequestId: id,
      stage: FUND_SETTLEMENT_STAGE,
      action: REFUND_ACTION,
      formHash: computeOfferFormHash(offer),
    });
    if (!check.ok) return sendError(res, check.status, check.message);

    if (
      payload.candidateIndex !== index ||
      Number(payload.amount) !== value ||
      String(payload.remarks || "") !== String(remarks)
    ) {
      return sendError(res, 400, "Signed amount does not match. Refresh and try again.");
    }

    const at = new Date();
    const result = await recordSettlement({
      offer,
      entry: {
        type: "REFUND",
        amount: value,
        candidateIndex: index,
        remarks,
        by: check.user.fullName,
        userId: check.user._id,
        at,
      },
      historyEntry: {
        stage: FUND_SETTLEMENT_STAGE,
        action: REFUND_ACTION,
        role: "RND",
        userId: check.user._id,
        by: check.user.fullName,
        remarks: `${candidate.name} left early: refunded ${formatRs(value)} to the PI's project${remarks ? ` (${remarks})` : ""}`,
        signature,
        payload,
        at,
      },
      // utilised -> available on the head
      moveMoney: () =>
        returnOfferFund(offer.signedPayload.projectCode, offer.signedPayload.fundHead, value),
    });

    sendSettlementResult(
      res,
      result,
      `${formatRs(value)} of ${candidate.name}'s amount refunded to ${offer.signedPayload.projectCode}`,
    );
  } catch (error) {
    console.error("Refund candidate fund error:", error);
    sendError(res, 500, "Server Error");
  }
};

// ======================================
// OFFER LETTERS (R&D)
// GET  /api/offers/letter-numbers/next        next free number of the year
// POST /api/offers/:id/offer-letter/preview   body: { candidateIndex, serial, address }
// GET  /api/offers/:id/offer-letter/:index    the issued letter of one candidate
// Format: templates/offerLetter.ejs (same as the institute's letter)
// ======================================

const sendPdf = (res, pdf, fileName) => {
  res.set({
    "Content-Type": "application/pdf",
    "Content-Disposition": `inline; filename="${fileName}"`,
  });
  res.send(Buffer.from(pdf));
};

const renderOfferLetter = async (offer, candidateIndex, letter) => {
  const recruitment = await Recruitment.findById(offer.recruitmentId).lean();

  let browser;
  try {
    browser = await launchBrowser();
    return await renderPdf(
      browser,
      "offerLetter.ejs",
      offerLetterData({
        offer,
        ad: recruitment ? getSignedPayload(recruitment) : {},
        candidateIndex,
        letter,
      }),
      loadLogos(),
    );
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
};

// File name like "Offer-Letter-IITBH-R&D-2026-27-195-Renu-Bakshi.pdf"
const letterFileName = (letterNo, name) =>
  `Offer-Letter-${letterNo}-${name || "candidate"}`.replace(/[^A-Za-z0-9&-]+/g, "-") + ".pdf";

export const getNextLetterNumber = async (req, res) => {
  try {
    const financialYear = financialYearOf();
    res.json({
      success: true,
      financialYear,
      prefix: `${LETTER_PREFIX}/${financialYear}/`,
      nextSerial: await nextSerial(financialYear),
    });
  } catch (error) {
    console.error("Next letter number error:", error);
    sendError(res, 500, "Server Error");
  }
};

export const previewOfferLetter = async (req, res) => {
  try {
    const { id } = req.params;
    const { candidateIndex, serial, address } = req.body;

    const offer = await OfferRequest.findById(id).lean();

    if (!offer || offer.stage !== S.RND_ISSUE_OFFER) {
      return sendError(res, 400, "This request is not waiting for the offer letters");
    }

    const candidates = offer.signedPayload?.selectedCandidates || [];
    const index = Number(candidateIndex);
    if (!candidates[index]) return sendError(res, 400, "Candidate not found");

    // same checks as on issue, for this one candidate
    const single = validateLetterDetails(
      [{ candidateIndex: 0, serial, address }],
      1,
    );
    if (single.error) return sendError(res, 400, single.error.replace("Candidate 1", candidates[index].name));

    const financialYear = financialYearOf();
    const taken = await usedNumbers(financialYear, [single.letters[0].serial]);
    if (taken.length) {
      return sendError(res, 409, `Letter number already used: ${taken[0]}. Choose another number.`);
    }

    const letterNo = letterNumber(financialYear, single.letters[0].serial);
    const pdf = await renderOfferLetter(offer, index, {
      letterNo,
      address: single.letters[0].address,
      issuedOn: new Date(),
    });

    sendPdf(res, pdf, letterFileName(`PREVIEW-${letterNo}`, candidates[index].name));
  } catch (error) {
    console.error("Offer letter preview error:", error);
    sendError(res, error.status || 500, error.expose ? error.message : "Could not create the letter");
  }
};

export const downloadOfferLetter = async (req, res) => {
  try {
    const { id, index } = req.params;
    const offer = await OfferRequest.findById(id).lean();
    const letter = offer?.offerLetters?.find((l) => l.candidateIndex === Number(index));

    if (!offer || offer.stage !== S.COMPLETED || !letter) {
      return sendError(res, 404, "Offer letter not found");
    }

    const name = offer.signedPayload?.selectedCandidates?.[letter.candidateIndex]?.name;
    const pdf = await renderOfferLetter(offer, letter.candidateIndex, letter);

    sendPdf(res, pdf, letterFileName(letter.letterNo, name));
  } catch (error) {
    console.error("Offer letter download error:", error);
    sendError(res, error.status || 500, error.expose ? error.message : "Could not create the letter");
  }
};

// ======================================
// GET /api/offers/:id/verify-history
// Re-checks every signed step (the PI only for their own request)
// ======================================
export const verifyOfferHistoryRoute = async (req, res) => {
  try {
    const { id } = req.params;

    if (!mongoose.isValidObjectId(id)) return sendError(res, 404, "Request not found");

    const offer = await OfferRequest.findById(id);

    if (!offer || offer.status === "Draft") return sendError(res, 404, "Request not found");

    if (req.user.role === "PI" && offer.requestedBy !== req.user.email) {
      return sendError(res, 403, "Access denied");
    }

    res.json({ success: true, results: await verifyOfferHistory(offer) });
  } catch (error) {
    console.error("Verify offer history error:", error);
    res.status(500).json({ success: false, message: "Verification failed" });
  }
};
