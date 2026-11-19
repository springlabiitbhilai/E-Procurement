import mongoose from "mongoose";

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

    // Set when R&D issues the offer letters (step 7): the advertisement's
    // booking that was released and the actual amount deducted
    phase1Released: {
      type: Number,
    },
    fundDeducted: {
      type: Number,
    },

    // After the offer letters: one entry per selected candidate (same order
    // as signedPayload.selectedCandidates). R&D marks who joined; a
    // candidate who does not join gets their amount back on the head.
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

const OfferRequest = mongoose.model("OfferRequest", offerRequestSchema);
export default OfferRequest;
