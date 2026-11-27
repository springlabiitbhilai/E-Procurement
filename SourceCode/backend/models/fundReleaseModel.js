import mongoose from "mongoose";
import { protectPaths } from "../utils/immutable.js";

// ======================================
// FUND RELEASE REQUEST
// PI asks to give back the amount R&D booked for an approved advertisement
// (phase 1) that will not be used. R&D approves or rejects with its own
// signature; the booking is released only on approval.
//
// Everything the PI asked for lives in piPayload (exactly what the PI
// signed) and the R&D decision in rndPayload. Neither is ever edited.
// ======================================

const fundReleaseSchema = new mongoose.Schema(
  {
    recruitmentId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "Recruitment",
      required: true,
    },

    // PI request: recruitmentId, projectCode, fundHead, amount, reason,
    // formHash, action, timestamp
    piPayload: { type: mongoose.Schema.Types.Mixed, required: true },
    signaturePI: { type: String, required: true },
    piUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    requestedBy: String, // PI email
    piName: String,

    // R&D decision: releaseId, action, remarks, piSignatureHash, timestamp
    rndPayload: mongoose.Schema.Types.Mixed,
    signatureRND: String,
    rndUserId: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
    rndBy: String,
    decidedAt: Date,

    status: {
      type: String,
      enum: ["PENDING", "APPROVED", "REJECTED"],
      default: "PENDING",
    },
  },
  { timestamps: true },
);

// Only one pending request per advertisement
fundReleaseSchema.index(
  { recruitmentId: 1 },
  { unique: true, partialFilterExpression: { status: "PENDING" } },
);

fundReleaseSchema.index({ requestedBy: 1, createdAt: -1 });

// The PI's signed request can never be edited
protectPaths(fundReleaseSchema, ["piPayload", "signaturePI", "requestedBy"]);

const FundRelease = mongoose.model("FundRelease", fundReleaseSchema);
export default FundRelease;
