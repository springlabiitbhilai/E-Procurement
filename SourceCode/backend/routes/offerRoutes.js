import express from "express";
const router = express.Router();
import { auth } from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";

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
router.get("/source/:recruitmentId", auth(["PI"]), getOfferSource);

// PI: save the form to continue later (e.g. after the MoM is signed)
router.put("/draft", auth(["PI"]), saveOfferDraft);

// PI: MoM / request letter PDF for printing (the MoM download is recorded
// in the draft so the signed MoM can be matched on submit)
router.post("/preview/:doc", auth(["PI"]), previewOfferPdf);

// PI: submit with the MoM signed by the selection committee
router.post("/", auth(["PI"]), upload.single("mom"), createOfferRequest);

// ---------- DRRD, R&D, DEAN ----------

// All submitted requests with the project's fund position
router.get("/", auth(["DRRD", "RND", "DORD"]), getOfferRequests);

// Signed action of the desk the request is at (the stage decides who)
router.put("/:id/action", auth(["DRRD", "RND", "DORD"]), offerAction);

// R&D: candidate joined / did not join (after the offer letters)
router.put("/:id/joining", auth(["RND"]), markJoining);

// Everyone involved: re-verify every signed step
router.get(
  "/:id/verify-history",
  auth(["PI", "DRRD", "RND", "DORD"]),
  verifyOfferHistoryRoute,
);

export default router;
