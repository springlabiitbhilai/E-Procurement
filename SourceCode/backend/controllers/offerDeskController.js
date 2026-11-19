import mongoose from "mongoose";
import OfferRequest from "../models/offerRequestModel.js";
import Recruitment from "../models/recruitmentModel.js";
import {
  getSignedPayload,
  findProjectByCode,
  getAvailableFund,
  getProjectFunds,
  deductOfferFund,
  returnOfferFund,
} from "../utils/recruitmentWorkflow.js";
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
        $set: { stage: nextStage, status, ...(fundCheck && { fundCheck }) },
        $push: { history: historyEntry },
      },
      { new: true },
    );

    if (!updated) {
      return sendError(res, 409, "This request was just updated by someone else. Refresh.");
    }

    // ---------- Offer letters issued: move the money ----------
    if (action === "OFFERS_ISSUED") {
      try {
        const project = await findProjectByCode(form.projectCode);
        if (!project) throw new Error("Project not found");

        // Release the advertisement's booking only once
        const released = await Recruitment.findOneAndUpdate(
          { _id: offer.recruitmentId, fundBlocked: true },
          { $set: { fundBlocked: false } },
        ).lean();
        const booked = released ? phase1Booking(released) : 0;

        const ok = await deductOfferFund(project, form.fundHead, booked, total);

        if (!ok) {
          // Put the booking back and the request back at R&D
          if (released) {
            await Recruitment.updateOne(
              { _id: offer.recruitmentId },
              { $set: { fundBlocked: true } },
            );
          }
          throw new Error("Insufficient fund in the head");
        }

        updated.phase1Released = booked;
        updated.fundDeducted = total;
        updated.candidateStatus = form.selectedCandidates.map(() => ({
          status: "OFFERED",
        }));
        await updated.save();
      } catch (fundError) {
        await OfferRequest.updateOne(
          { _id: id },
          {
            $set: { stage, status: "Pending" },
            $pull: { history: { at: historyEntry.at, action } },
          },
        );
        return sendError(res, 400, fundError.message);
      }
    }

    res.json({ success: true, message: "Action recorded", offerRequest: updated });
  } catch (error) {
    console.error("Offer action error:", error);
    res.status(500).json({ success: false, message: error.message || "Server Error" });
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
      { _id: id, [`candidateStatus.${index}.status`]: "OFFERED" },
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

    if (action === "NOT_JOINED") {
      await returnOfferFund(
        offer.signedPayload.projectCode,
        offer.signedPayload.fundHead,
        candidateAmount(candidate),
      );
    }

    res.json({ success: true, message: "Joining status saved", offerRequest: updated });
  } catch (error) {
    console.error("Mark joining error:", error);
    res.status(500).json({ success: false, message: error.message || "Server Error" });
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
