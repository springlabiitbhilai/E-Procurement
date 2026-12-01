import mongoose from "mongoose";

// ======================================
// OFFER LETTER NUMBERS   e.g. IITBH/R&D/2026-27/195
// One entry per issued offer letter. The unique index makes sure a number is
// never given to two letters in the same financial year (April - March).
// ======================================

const offerLetterNumberSchema = new mongoose.Schema(
  {
    financialYear: { type: String, required: true }, // "2026-27"
    serial: { type: Number, required: true }, // 195
    letterNo: { type: String, required: true }, // "IITBH/R&D/2026-27/195"
    offerRequestId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "OfferRequest",
      required: true,
    },
    candidateIndex: { type: Number, required: true },
  },
  { timestamps: true },
);

offerLetterNumberSchema.index({ financialYear: 1, serial: 1 }, { unique: true });

const OfferLetterNumber = mongoose.model("OfferLetterNumber", offerLetterNumberSchema);
export default OfferLetterNumber;
