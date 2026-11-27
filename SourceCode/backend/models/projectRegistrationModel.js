import mongoose from "mongoose";
import { protectPaths } from "../utils/immutable.js";

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;
const HTTPS_URL = /^https:\/\/[^\s]+$/;

const projectRegistrationSchema = new mongoose.Schema(
  {
    piSubmission: {
      signedPayload: {
        type: mongoose.Schema.Types.Mixed,
        required: true,
      },
      signaturePI: {
        type: String,
        required: true,
        maxlength: 2048,
        match: BASE64,
      },
      // Uploaded PDF
      attachmentUrl: {
        type: String,
        match: HTTPS_URL,
      },

      attachmentPublicId: {
        type: String,
      },

      attachmentOriginalName: {
        type: String,
      },

      // Email of the PI, taken from the login token (never from the form)
      submittedBy: {
        type: String,
        required: true,
        trim: true,
        maxlength: 254,
      },
      status: {
        type: String,
        enum: ["PENDING", "APPROVED", "REJECTED"],
        default: "PENDING",
      },
      timestamp: {
        type: Date,
        default: Date.now,
      },
    },
    // R&D DECISION: everything lives inside the signed payload
rndDecision: {
  signedPayload: mongoose.Schema.Types.Mixed, // action, projectCode, sequenceNumber, reason, signedById, ...
  signatureRND: { type: String, maxlength: 2048, match: BASE64 },
  signedById: { type: mongoose.Schema.Types.ObjectId, ref: "User" },
  year:Number,
  department:String,
  sequenceNumber: Number,
   // Amount blocked per fund head by approved recruitment requests, e.g.
   // { "Manpower (including Interns)": 480000 }. Kept outside
   // piSubmission.signedPayload so the PI's signed data never changes.
  blockedFunds: mongoose.Schema.Types.Mixed,
  actionAt: Date,
},
    // Amounts per fund head, kept outside the signed payload so the PI's
    // signed data never changes. Changed only by atomic $inc updates in
    // utils/recruitmentWorkflow.js.
    //   blockedFunds   booked by approved advertisements
    //   utilisedFunds  amount of candidates who joined
    blockedFunds: mongoose.Schema.Types.Mixed,
    utilisedFunds: mongoose.Schema.Types.Mixed,
  },
  {
    timestamps: true,
  },
);

// Lookups used by every dashboard
projectRegistrationSchema.index({
  "piSubmission.submittedBy": 1,
  "piSubmission.timestamp": -1,
});
projectRegistrationSchema.index({ "piSubmission.status": 1 });
projectRegistrationSchema.index({ "rndDecision.signedPayload.projectCode": 1 });

// What the PI signed (and the file it covers) can never be edited
protectPaths(projectRegistrationSchema, [
  "piSubmission.signedPayload",
  "piSubmission.signaturePI",
  "piSubmission.attachmentUrl",
  "piSubmission.submittedBy",
]);

// to block duplicate sequence in same year and department
projectRegistrationSchema.index(
  { "rndDecision.year": 1, "rndDecision.department": 1, "rndDecision.sequenceNumber": 1 },
  { unique: true, partialFilterExpression: { "rndDecision.sequenceNumber": { $exists: true } } }
);

const ProjectRegistration = mongoose.model(
  "ProjectRegistration",
  projectRegistrationSchema,
);

export default ProjectRegistration;
