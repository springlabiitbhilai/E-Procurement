import express from "express";
const router = express.Router();
import { upload } from "../middleware/upload.js";
import { auth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { idParams } from "../validators/common.js";
import {
  createRecruitmentBody,
  workflowActionBody,
  deanBody,
} from "../validators/recruitmentSchemas.js";

import {
  createRecruitmentAdvertisement,
  getAllRecruitments,
  approveRecruitment,
  rejectRecruitment,
  drrdAction,
  rndFundCheck,
  getMyRequests,
  verifyRecruitmentPISignature,
  verifyRecruitmentHistory,
  getMediaCellRequests,
  mediaCellAction,
} from "../controllers/recruitmentController.js";

// ======================================
// PI ROUTES
// ======================================

// Creates the request and generates both the advertisement and the
// approval letter from the signed payload
router.post(
  "/create-advertisement",
  auth(["PI"]),
  upload.single("attachment"),
  validate({ body: createRecruitmentBody }),
  createRecruitmentAdvertisement,
);
// PI can view own requests

router.get("/my-requests", auth(["PI"]), getMyRequests);

// ======================================
// WORKFLOW ROUTES
// PI -> DRRD -> RND -> DRRD -> DORD -> DRRD -> PI
// ======================================

// Fetch all recruitments

router.get("/", auth(["DRRD", "RND", "DORD"]), getAllRecruitments);

// DRRD: verify / review / send final file to PI

router.put(
  "/:id/drrd-action",
  auth(["DRRD"]),
  validate({ params: idParams, body: workflowActionBody }),
  drrdAction,
);

// R&D: fund availability check

router.put(
  "/:id/fund-check",
  auth(["RND"]),
  validate({ params: idParams, body: workflowActionBody }),
  rndFundCheck,
);

// ======================================
// DEAN DASHBOARD ROUTES
// ======================================

// Approve recruitment

router.put(
  "/:id/approve",
  auth(["DORD"]),
  validate({ params: idParams, body: deanBody }),
  approveRecruitment,
);

// Reject recruitment

router.put(
  "/:id/reject",
  auth(["DORD"]),
  validate({ params: idParams, body: deanBody }),
  rejectRecruitment,
);

// Verify the PI's digital signature on a recruitment request
router.get(
  "/:id/verify-pi",
  auth(["PI", "DRRD", "RND", "DORD", "MEDIA_CELL"]),
  validate({ params: idParams }),
  verifyRecruitmentPISignature,
);

// ======================================
// MEDIA CELL ROUTES
// ======================================

router.get("/media/requests", auth(["MEDIA_CELL"]), getMediaCellRequests);

router.put(
  "/:id/media-action",
  auth(["MEDIA_CELL"]),
  validate({ params: idParams, body: workflowActionBody }),
  mediaCellAction,
);

// let the Media Cell re-verify the trail
router.get(
  "/:id/verify-history",
  auth(["PI", "DRRD", "RND", "DORD", "MEDIA_CELL"]),
  validate({ params: idParams }),
  verifyRecruitmentHistory,
);

export default router;
