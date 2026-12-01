import mongoose from "mongoose";
import { protectPaths } from "../utils/immutable.js";

// ======================================
// OFFER LETTER REQUEST (PHASE 2)
// After the advertisement (phase 1) is published and the interviews are
// held offline, the PI submits the selected candidates with the MoM signed
// by the selection committee. Kept separate from the Recruitment collection;
// linked to the published advertisement through recruitmentId.
// PI -> DRRD -> RND -> DRRD -> DORD -> DRRD -> RND (offer letters issued)
// ======================================

const offerRequestSchema = new mongoose.Schema(
  {
    // The published advertisement this selection belongs to (positions and
    // number of posts come from it)
    recruitmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Recruitment",
      required: true,
    },

    projectCode: {
      type: String,
    },

    // Email of the PI who submitted the request
    requestedBy: {
      type: String,
    },

    // All form data (committee, meeting, interview, applied / appeared /
    // selected candidates, total amount) exactly as the PI signed it.
    // Empty while the request is a draft.
    signedPayload: {
      type: mongoose.Schema.Types.Mixed,
      required: function () {
        return this.status !== "Draft";
      },
    },

    signaturePI: {
      type: String,
      required: function () {
        return this.status !== "Draft";
      },
    },

    // DRAFT: the form as the PI left it, so they can come back later (e.g.
    // after getting the MoM signed). Not signed, not part of the workflow.
    draftForm: {
      type: mongoose.Schema.Types.Mixed,
    },

    // The details printed in the MoM the PI last downloaded. On submit the
    // MoM details must still be the same, so the uploaded signed MoM matches
    // the submitted data.
    momSnapshot: {
      type: mongoose.Schema.Types.Mixed,
    },
    momDownloadedAt: {
      type: Date,
    },

    // MoM signed on paper by the selection committee (scanned PDF)
    momPath: {
      type: String,
    },
    momPublicId: {
      type: String,
    },
    momOriginalName: {
      type: String,
    },

    // "Request for issuing offer letters" to the DORD, generated on submit
    requestLetterPath: {
      type: String,
    },

    // Total of salary x duration of the selected candidates (server computed)
    totalAmount: {
      type: Number,
    },

    // R&D fund check (step 3)
    fundCheck: {
      available: Boolean,
      availableAmount: Number,
      remarks: String,
      checkedBy: String,
      timestamp: Date,
    },

    // Set when R&D issues the offer letters (step 7): amount kept blocked
    // until the candidates join (the advertisement's booking, or the offers
    // total if that is higher). R&D releases the unused part afterwards.
    fundHeld: {
      type: Number,
    },

    // Set when R&D releases the fund after joining: the joined candidates'
    // amount becomes utilised, the rest goes back to the PI's fund head
    fundSettlement: {
      heldAmount: Number,
      joinedAmount: Number,
      releasedAmount: Number,
      releasedBy: String,
      releasedAt: Date,
    },

    // Offer letters issued by R&D (step 7), one per selected candidate.
    // The number and address are part of R&D's signed OFFERS_ISSUED payload;
    // the PDF is rendered from this data (templates/offerLetter.ejs).
    offerLetters: [
      {
        _id: false,
        candidateIndex: Number,
        financialYear: String, // "2026-27"
        serial: Number, // 195
        letterNo: String, // "IITBH/R&D/2026-27/195"
        address: String,
        issuedOn: Date,
      },
    ],

    // R&D fund settlement after the offer letters (Fund Release tab).
    // Every entry moves money out of fundHeld:
    //   DEDUCT  amount used by one candidate: blocked -> utilised
    //   RETURN  amount given back to the PI's head: blocked -> available
    //   REFUND  candidate left early, unused part of their deduction goes
    //           back to the PI's head: utilised -> available
    // The signed payload of each entry is in `history` (stage FUND_SETTLEMENT).
    fundLedger: [
      {
        _id: false,
        type: { type: String, enum: ["DEDUCT", "RETURN", "REFUND"] },
        amount: Number,
        candidateIndex: Number, // DEDUCT and REFUND
        remarks: String,
        by: String,
        userId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
        at: Date,
      },
    ],

    // OLDER REQUESTS ONLY (before fundHeld existed): the booking was released
    // and the actual amount deducted as soon as the offer letters were issued
    phase1Released: {
      type: Number,
    },
    fundDeducted: {
      type: Number,
    },

    // After the offer letters: one entry per selected candidate (same order
    // as signedPayload.selectedCandidates). R&D marks who joined; nothing
    // moves until R&D releases the fund (fundSettlement). Older requests:
    // a candidate who did not join got their amount back immediately.
    candidateStatus: [
      {
        _id: false,
        status: {
          type: String,
          enum: ["OFFERED", "JOINED", "NOT_JOINED"],
        },
        joinedOn: String,
        markedBy: String,
        markedAt: Date,
      },
    ],

    // Draft: being filled by the PI (not submitted yet)
    status: {
      type: String,
      enum: ["Draft", "Pending", "Completed", "Rejected"],
      default: "Pending",
    },

    // Current desk of the request (not set while it is a draft)
    stage: {
      type: String,
      enum: [
        "DRRD_VERIFICATION",
        "RND_FUND_CHECK",
        "DRRD_REVIEW",
        "DORD_APPROVAL",
        "DRRD_DISPATCH",
        "RND_ISSUE_OFFER",
        "COMPLETED",
        "SENT_TO_PI",
      ],
    },

    // Signed audit trail of every action taken on the request
    history: [
      {
        stage: String,
        action: String,
        role: String,
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        by: String,
        remarks: String,
        signature: String,
        payload: Object,
        at: {
          type: Date,
          default: Date.now,
        },
      },
    ],
  },
  {
    timestamps: true,
  },
);

offerRequestSchema.index({ recruitmentId: 1 });
offerRequestSchema.index({ requestedBy: 1, createdAt: -1 });

// Once submitted, the signed request can never be edited. (A draft becomes a
// request through one atomic update in offerController, which is not blocked.)
protectPaths(offerRequestSchema, ["signedPayload", "signaturePI", "requestedBy"], {
  skipWhen: (doc) => doc.status === "Draft",
  queries: false,
});

const OfferRequest = mongoose.model("OfferRequest", offerRequestSchema);
export default OfferRequest;
