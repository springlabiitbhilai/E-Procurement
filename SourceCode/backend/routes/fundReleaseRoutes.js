import express from "express";
import { auth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import { idParams } from "../validators/common.js";
import { createReleaseBody, decisionBody } from "../validators/fundReleaseSchemas.js";
import {
  getMyBookings,
  getMyReleases,
  createRelease,
  getAllReleases,
  decideRelease,
} from "../controllers/fundReleaseController.js";

const router = express.Router();

// ======================================
// FUND RELEASE
// PI (signed request) -> R&D (signed approve / reject)
// ======================================

// PI: approved advertisements that still hold a booking
router.get("/bookings", auth(["PI"]), getMyBookings);

// PI: own release requests
router.get("/my", auth(["PI"]), getMyReleases);

// PI: signed release request
router.post("/", auth(["PI"]), validate({ body: createReleaseBody }), createRelease);

// R&D: all release requests
router.get("/", auth(["RND"]), getAllReleases);

// R&D: signed approve / reject
router.put(
  "/:id/decision",
  auth(["RND"]),
  validate({ params: idParams, body: decisionBody }),
  decideRelease,
);

export default router;
