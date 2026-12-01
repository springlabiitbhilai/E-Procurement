import express from "express";
const router = express.Router();
import { auth } from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";
import { validate } from "../middleware/validate.js";
import { idParams } from "../validators/common.js";
import {
  draftBody,
  previewParams,
  sourceParams,
  offerForm,
  createOfferBody,
  offerActionBody,
  joiningBody,
  deductFundBody,
  returnFundBody,
  refundFundBody,
  previewLetterBody,
  letterParams,
} from "../validators/offerSchemas.js";

import {
  getOfferSource,
  saveOfferDraft,
  previewOfferPdf,
  createOfferRequest,
  getMyOfferRequests,
} from "../controllers/offerController.js";
import {
  getOfferRequests,
  offerAction,
  markJoining,
  deductCandidateFund,
  returnFundToPI,
  refundCandidateFund,
  getNextLetterNumber,
  previewOfferLetter,
  downloadOfferLetter,
  verifyOfferHistoryRoute,
} from "../controllers/offerDeskController.js";

// ======================================
// OFFER LETTER REQUESTS (PHASE 2)
// PI -> DRRD -> RND -> DRRD -> DORD -> DRRD -> RND
// ======================================

// ---------- PI ----------

// PI: own requests
router.get("/my", auth(["PI"]), getMyOfferRequests);

// PI: advertisement details for the form
router.get(
  "/source/:recruitmentId",
  auth(["PI"]),
  validate({ params: sourceParams }),
  getOfferSource,
);

// PI: save the form to continue later (e.g. after the MoM is signed)
router.put("/draft", auth(["PI"]), validate({ body: draftBody }), saveOfferDraft);

// PI: MoM / request letter PDF for printing (the MoM download is recorded
// in the draft so the signed MoM can be matched on submit)
router.post(
  "/preview/:doc",
  auth(["PI"]),
  validate({ params: previewParams, body: offerForm }),
  previewOfferPdf,
);

// PI: submit with the MoM signed by the selection committee
router.post(
  "/",
  auth(["PI"]),
  upload.single("mom"),
  validate({ body: createOfferBody }),
  createOfferRequest,
);

// ---------- DRRD, R&D, DEAN ----------

// All submitted requests with the project's fund position
router.get("/", auth(["DRRD", "RND", "DORD"]), getOfferRequests);

// Signed action of the desk the request is at (the stage decides who)
router.put(
  "/:id/action",
  auth(["DRRD", "RND", "DORD"]),
  validate({ params: idParams, body: offerActionBody }),
  offerAction,
);

// R&D: candidate joined / did not join (after the offer letters)
router.put(
  "/:id/joining",
  auth(["RND"]),
  validate({ params: idParams, body: joiningBody }),
  markJoining,
);

// R&D fund settlement after the offer letters (Fund Release tab)
// Task 1: deduct the amount a candidate who accepted will use
router.put(
  "/:id/fund/deduct",
  auth(["RND"]),
  validate({ params: idParams, body: deductFundBody }),
  deductCandidateFund,
);

// Task 2: return money nobody needs back to the PI's project head
router.put(
  "/:id/fund/return",
  auth(["RND"]),
  validate({ params: idParams, body: returnFundBody }),
  returnFundToPI,
);

// Task 3: a candidate left early, the unused part of their deduction goes back
router.put(
  "/:id/fund/refund",
  auth(["RND"]),
  validate({ params: idParams, body: refundFundBody }),
  refundCandidateFund,
);

// ---------- Offer letters (R&D) ----------

// Next free letter number of this financial year (R&D may change it)
router.get("/letter-numbers/next", auth(["RND"]), getNextLetterNumber);

// Preview one candidate's letter before issuing
router.post(
  "/:id/offer-letter/preview",
  auth(["RND"]),
  validate({ params: idParams, body: previewLetterBody }),
  previewOfferLetter,
);

// Issued letter of one candidate
router.get(
  "/:id/offer-letter/:index",
  auth(["RND"]),
  validate({ params: letterParams }),
  downloadOfferLetter,
);

// Everyone involved: re-verify every signed step
router.get(
  "/:id/verify-history",
  auth(["PI", "DRRD", "RND", "DORD"]),
  validate({ params: idParams }),
  verifyOfferHistoryRoute,
);

export default router;
