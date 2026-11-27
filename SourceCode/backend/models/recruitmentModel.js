import mongoose from "mongoose";
import { protectPaths } from "../utils/immutable.js";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

// ======================================
// MAIN RECRUITMENT SCHEMA
// ======================================

const recruitmentSchema = new mongoose.Schema(
  {
    // ======================================
    // PI SUBMISSION
    // All form data (project, PI, positions, fund, interview, committee)
    // is stored once, in signedPayload: the exact object the PI signed.
    // Not `required` at schema level so older records still validate on
    // save(); the create controller enforces it for new requests.
    // ======================================

    signedPayload: {
      type: mongoose.Schema.Types.Mixed,
    },

    signaturePI: {
      type: String,
      maxlength: 2048,
      match: BASE64,
    },

    // Email of the PI who submitted the request
    requestedBy: {
      type: String,
    },

    // Uploaded application form (Word .doc / .docx), Cloudinary URL
    attachment: {
      type: String,
    },

    attachmentPublicId: {
      type: String,
    },

    attachmentOriginalName: {
      type: String,
    },

    // ======================================
    // PDF DETAILS
    // ======================================

    recruitmentAdPath: {
      type: String,
    },

    approvalLetterPath: {
      type: String,
    },

    // Final approval letter with the Dean's digital approval and the signed
    // approval trail; created when DRRD sends an approved request to the PI.
    // Shown to the PI and the Media Cell. The draft above is kept unchanged.
    finalApprovalLetterPath: {
      type: String,
    },

    // ======================================
    // APPROVAL WORKFLOW
    // ======================================

    status: {
      type: String,

      enum: ["Pending", "Approved", "Rejected"],

      default: "Pending",
    },

    // Current desk of the request:
    // PI -> DRRD -> RND -> DRRD -> DORD -> DRRD -> PI + MEDIA_PUBLISH,PUBLISHED
    // No default: older records without a stage are derived in
    // utils/recruitmentWorkflow.js (getStage)
    stage: {
      type: String,

      enum: [
        "DRRD_VERIFICATION",
        "RND_FUND_CHECK",
        "DRRD_REVIEW",
        "DORD_APPROVAL",
        "DRRD_DISPATCH",
        "SENT_TO_PI",
        "MEDIA_PUBLISH",
        "PUBLISHED",
      ],
    },

    // True once R&D has blocked the requested amount on the fund head
    fundBlocked: {
      type: Boolean,
    },

    fundCheck: {
      available: Boolean,
      availableAmount: Number,
      remarks: String,
      checkedBy: String,
      timestamp: Date,
    },

    // Signed audit trail of every action taken on the request
    history: [
      {
        stage: String,
        action: String,
        role: String,
        // Signer's user id, used to re-verify the signature later.
        // Missing on entries recorded before it was stored.
        userId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "User",
        },
        by: String,
        remarks: { type: String, maxlength: 2000 },
        signature: { type: String, maxlength: 2048 },
        payload: Object,
        at: {
          type: Date,
          default: Date.now,
        },
      },
    ],

    deanRemarks: {
      type: String,
    },
  },
  {
    timestamps: true,
  },
);

recruitmentSchema.index({ requestedBy: 1, createdAt: -1 });
recruitmentSchema.index({ stage: 1 });
recruitmentSchema.index({
  "signedPayload.projectCode": 1,
  "signedPayload.fundHead": 1,
  status: 1,
});

// What the PI signed can never be edited
protectPaths(recruitmentSchema, ["signedPayload", "signaturePI", "requestedBy"]);

const Recruitment = mongoose.model("Recruitment", recruitmentSchema);
export default Recruitment;
