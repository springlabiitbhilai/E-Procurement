import express from "express";
const router = express.Router();
import { auth } from "../middleware/auth.js";
import { upload } from "../middleware/upload.js";
import { validate } from "../middleware/validate.js";
import {
  idParams,
} from "../validators/common.js";
import {
  createProjectBody,
  listQuery,
  approveBody,
  rejectBody,
  transferBody,
} from "../validators/projectSchemas.js";
import {
  getNextSequenceForProject,
  createProject,
  getPIList,
  getProjectsById,
  getApprovedRegistrationProjects,
  getRegistrationStatus,
  getProjectRegistrations,
  rejectProjectRegistration,
  approveProjectRegistration,
  verifyPISignature,
  verifyRNDSignature,
  transferHeadFund,
} from "../controllers/projectRoutesController.js";

// PI list for the R&D project-code form (names and employee IDs: R&D only)
router.get("/pi-list", auth(["RND"]), getPIList);

router.get(
  "/:id/next-sequence",
  auth(["RND"]),
  validate({ params: idParams }),
  getNextSequenceForProject,
);

// PROJECT FORM CREATED BY PI
// (multer first: it reads the multipart body that validate then checks)
router.post(
  "/",
  auth(["PI"]),
  upload.single("attachment"),
  validate({ body: createProjectBody }),
  createProject,
);

// GET FILTER BASED PROJECT REGISTRATION - ALL, PENDING, APPROVED, REJECTED
// Only the R&D dashboard uses this. (A PI is scoped to their own projects.)
router.get(
  "/",
  auth(["PI", "RND"]),
  validate({ query: listQuery }),
  getProjectRegistrations,
);

// PI: GET ALL APPROVED PROJECTS REGISTRATION
router.get("/approved", auth(["PI"]), getApprovedRegistrationProjects);

// PI: GET ALL PENDING AND REJECT PROJECTS REGISTRATION
router.get("/registration-status", auth(["PI"]), getRegistrationStatus);

router.patch(
  "/:id/approve",
  auth(["RND"]),
  validate({ params: idParams, body: approveBody }),
  approveProjectRegistration,
);

router.patch(
  "/:id/reject",
  auth(["RND"]),
  validate({ params: idParams, body: rejectBody }),
  rejectProjectRegistration,
);

// PI: head-wise fund transfer (signed, immediate)
router.post(
  "/:id/transfer",
  auth(["PI"]),
  validate({ params: idParams, body: transferBody }),
  transferHeadFund,
);

// PI / RND: GET SINGLE PROJECT BY ID (FOR SUMMARY)
router.get(
  "/:id",
  auth(["PI", "RND"]),
  validate({ params: idParams }),
  getProjectsById,
);

router.get(
  "/:id/verify-pi",
  auth(["PI", "RND", "DRRD"]),
  validate({ params: idParams }),
  verifyPISignature,
);
router.get(
  "/:id/verify-rnd",
  auth(["PI", "RND", "DRRD"]),
  validate({ params: idParams }),
  verifyRNDSignature,
);

export default router;
