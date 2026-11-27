import ProjectRegistration from "../models/projectRegistrationModel.js";
import crypto from "crypto";
import path from "path";
import User from "../models/user.js";
import uploadPdfToCloudinary from "../utils/uploadPdfToCloudinary.js";
import {
  NON_DEBITABLE_HEADS,
  getAvailableFund,
  isSignedHead,
  transferFund,
} from "../utils/recruitmentWorkflow.js";
import { verifySignature, verifyFormSignature, sha256Hex } from "../utils/signature.js";
import { requirePdf } from "../utils/fileGuards.js";
import { HttpError, sendCaught, parseJsonField } from "../utils/http.js";
import { assertValid } from "../middleware/validate.js";
import { projectForm } from "../validators/projectSchemas.js";
import { FUND_HEADS } from "../validators/common.js";

const padSeq = (n) => String(n).padStart(4, "0");

// A sequence number is valid only if it is a whole number >= 1
const isValidSeq = (n) => Number.isInteger(n) && n >= 1;

// A PI owns the projects they submitted. Ownership comes from the email the
// server recorded from the login token, never from a field the PI typed.
const ownedBy = (email) => ({ "piSubmission.submittedBy": email });

const isOwner = (project, user) => project.piSubmission?.submittedBy === user.email;

// ======================================
// CREATE PROJECT BY PI
// ======================================
export const createProject = async (req, res) => {
  try {
    if (!req.file) throw new HttpError(400, "attachment missing");
    requirePdf(req.file, "Attachment must be a PDF file");

    const parsedForm = parseJsonField(req.body.formData, "formData");
    assertValid(projectForm, parsedForm, "Form");

    const user = await User.findById(req.user.id).select("publicKey");

    if (!user?.publicKey) throw new HttpError(404, "Public key not found");

    // The name, employee ID and department in the signed form must be the
    // PI's own. Everything that decides who owns the project's money is bound
    // to the login, so a PI cannot sign a form on someone else's behalf.
    if (
      String(parsedForm.piEmpId) !== String(req.user.employeeId) ||
      parsedForm.piName !== req.user.fullName ||
      parsedForm.department !== req.user.department
    ) {
      throw new HttpError(
        403,
        "The form must carry your own name, employee ID and department",
      );
    }

    // 🔐 Verify PI signature
    if (
      !verifyFormSignature(
        user.publicKey,
        req.body.formData,
        parsedForm,
        req.body.signature,
      )
    ) {
      throw new HttpError(
        400,
        "Invalid private key uploaded. Signature verification failed",
      );
    }

    // 📄 Hash uploaded PDF
    const backendPdfHash = crypto
      .createHash("sha256")
      .update(req.file.buffer)
      .digest("hex");

    if (parsedForm.pdfHash !== backendPdfHash) {
      throw new HttpError(400, "PDF tampered or mismatch");
    }

    // The sum of the heads must not exceed the money received
    const total = FUND_HEADS.reduce(
      (sum, head) => sum + Number(parsedForm.divisionHeads[head]),
      0,
    );

    if (total > Number(parsedForm.totalFundReceived)) {
      throw new HttpError(400, "Exceeds available funds");
    }

    // stored under a random name: one PI's file can never replace another's
    const uploadResult = await uploadPdfToCloudinary(
      req.file.buffer,
      "e-procura-uploads",
      "sanction-order.pdf",
    );

    const projectRegistration = await ProjectRegistration.create({
      piSubmission: {
        signedPayload: parsedForm,
        signaturePI: req.body.signature,
        attachmentUrl: uploadResult.secure_url,
        attachmentPublicId: uploadResult.public_id,
        attachmentOriginalName: path.basename(req.file.originalname || "").slice(0, 120),
        submittedBy: req.user.email,
        status: "PENDING",
        timestamp: new Date(),
      },
    });

    res.status(201).json({ success: true, projectRegistration });
  } catch (err) {
    sendCaught(res, err);
  }
};

// ======================================
// Generate Empld - PI List for the R&D project-code form
// ======================================
export const getPIList = async (req, res) => {
  try {
    const piList = await User.find({ role: "PI", active: { $ne: false } }).select(
      "fullName employeeId",
    );
    res.json(piList);
  } catch (err) {
    sendCaught(res, err);
  }
};

// ======================================
// RND: GENERATE PROJECT CODE (separate step, before approve)
// ======================================

// Next sequence for this year + department (max of approved + 1)
const getNextSequence = async (year, department) => {
  const last = await ProjectRegistration.findOne({
    "rndDecision.year": year,
    "rndDecision.department": department,
    "rndDecision.sequenceNumber": { $type: "number", $gte: 1 },
  })
    .sort({ "rndDecision.sequenceNumber": -1 })
    .select("rndDecision.sequenceNumber")
    .lean();

  const lastSeq = Number(last?.rndDecision?.sequenceNumber);
  return isValidSeq(lastSeq) ? lastSeq + 1 : 1;
};

export const getNextSequenceForProject = async (req, res) => {
  try {
    const project = await ProjectRegistration.findById(req.params.id);
    if (!project) throw new HttpError(404, "Project not found");

    if (project.piSubmission.status !== "PENDING") {
      throw new HttpError(400, "Project already decided");
    }

    const department = project.piSubmission.signedPayload?.department;
    if (!department) throw new HttpError(400, "Department missing");

    const year = new Date().getFullYear();
    const sequenceNumber = await getNextSequence(year, department);

    res.json({ success: true, year, department, sequenceNumber });
  } catch (err) {
    sendCaught(res, err, "Error fetching sequence");
  }
};

// ======================================
// PI - lists. Each PI sees only their own projects.
// ======================================
export const getApprovedRegistrationProjects = async (req, res) => {
  try {
    const projects = await ProjectRegistration.find({
      ...ownedBy(req.user.email),
      "piSubmission.status": "APPROVED",
    }).sort({ "piSubmission.timestamp": -1 });

    res.status(200).json(projects);
  } catch (error) {
    sendCaught(res, error);
  }
};

export const getRegistrationStatus = async (req, res) => {
  try {
    const projects = await ProjectRegistration.find({
      ...ownedBy(req.user.email),
      "piSubmission.status": { $in: ["PENDING", "REJECTED", "APPROVED"] },
    }).sort({ "piSubmission.timestamp": -1 });

    res.status(200).json(projects);
  } catch (error) {
    sendCaught(res, error);
  }
};

// PI / RND: GET SINGLE PROJECT BY ID (FOR SUMMARY)
export const getProjectsById = async (req, res) => {
  try {
    const project = await ProjectRegistration.findById(req.params.id);

    if (!project) throw new HttpError(404, "Project not found");

    if (req.user.role === "PI" && !isOwner(project, req.user)) {
      throw new HttpError(403, "Access denied");
    }

    res.json(project);
  } catch (err) {
    sendCaught(res, err);
  }
};

// GET FILTER BASED PROJECT REGISTRATION - ALL, PENDING, APPROVED, REJECTED
// R&D sees every project; a PI (if they ever call this) only their own
export const getProjectRegistrations = async (req, res) => {
  try {
    const { status } = req.valid.query;

    const filter = {};

    if (status && status !== "ALL") filter["piSubmission.status"] = status;

    if (req.user.role === "PI") Object.assign(filter, ownedBy(req.user.email));

    const projects = await ProjectRegistration.find(filter).sort({
      "piSubmission.timestamp": -1,
    });

    res.status(200).json(projects);
  } catch (error) {
    sendCaught(res, error);
  }
};

// ======================================
// RND: approve / reject
// Shared checks, then ONE atomic update that succeeds only while the project
// is still PENDING, so two clicks (or two requests) cannot both decide it.
// ======================================
const loadForDecision = async (req, action, verb) => {
  const { id } = req.params;
  const { payload, signature } = req.valid.body;
  // exactly as sent: the signature covers this object
  const rawPayload = req.body.payload;

  const rndUser = await User.findById(req.user.id).select("publicKey");
  if (!rndUser?.publicKey) throw new HttpError(404, "RND user not found");

  const project = await ProjectRegistration.findById(id);
  if (!project) throw new HttpError(404, "Project not found");

  if (project.piSubmission.status !== "PENDING") {
    throw new HttpError(400, "Project already decided");
  }

  // 1) Re-verify the PI signature on the server
  const pi = await User.findOne({
    email: project.piSubmission.submittedBy,
    role: "PI",
  }).collation({ locale: "en", strength: 2 });

  if (
    !pi?.publicKey ||
    !verifySignature(
      pi.publicKey,
      project.piSubmission.signedPayload,
      project.piSubmission.signaturePI,
    )
  ) {
    throw new HttpError(400, `PI signature is invalid. Cannot ${verb}.`);
  }

  // 2) Verify R&D's own signature
  if (!verifySignature(rndUser.publicKey, rawPayload, signature)) {
    throw new HttpError(
      401,
      "Invalid private key uploaded. Signature verification failed",
    );
  }

  // 3) R&D must have signed this exact project and PI submission
  if (
    payload.projectId !== String(project._id) ||
    payload.action !== action ||
    payload.piSignatureHash !== sha256Hex(project.piSubmission.signaturePI)
  ) {
    throw new HttpError(400, "Signed data does not match the PI submission");
  }

  return { project, rndUser, rawPayload, signature, data: payload };
};

// Moves PENDING -> newStatus in one step. Returns null if someone else got
// there first.
const decide = (id, newStatus, rndDecision) =>
  ProjectRegistration.findOneAndUpdate(
    { _id: id, "piSubmission.status": "PENDING" },
    { $set: { "piSubmission.status": newStatus, rndDecision } },
    { new: true },
  );

export const approveProjectRegistration = async (req, res) => {
  try {
    const { project, rndUser, rawPayload, signature, data } =
      await loadForDecision(req, "APPROVED", "approve");

    const department = project.piSubmission.signedPayload?.department;
    if (!department) throw new HttpError(400, "Department missing");

    // generate the code on the server too and compare
    const year = new Date().getFullYear();
    const expectedSeq = await getNextSequence(year, department);
    const expectedCode = `${year}/${department}/${padSeq(expectedSeq)}`;

    if (
      Number(data.year) !== year ||
      data.department !== department ||
      Number(data.sequenceNumber) !== expectedSeq ||
      data.projectCode !== expectedCode
    ) {
      throw new HttpError(409, "Project code is outdated. Generate the code again.");
    }

    let updated;
    try {
      updated = await decide(project._id, "APPROVED", {
        signedPayload: rawPayload,
        signatureRND: signature,
        signedById: rndUser._id,
        year,
        department,
        sequenceNumber: expectedSeq,
        actionAt: new Date(),
      });
    } catch (e) {
      // the unique index on (year, department, sequence) stopped a duplicate
      if (e.code === 11000) {
        throw new HttpError(409, "Project code was just taken. Generate the code again.");
      }
      throw e;
    }

    if (!updated) throw new HttpError(409, "Project was already decided");

    res.json({ success: true, message: "Project Approved Successfully", project: updated });
  } catch (err) {
    sendCaught(res, err);
  }
};

// REJECTED BY RND
export const rejectProjectRegistration = async (req, res) => {
  try {
    const { project, rndUser, rawPayload, signature } = await loadForDecision(
      req,
      "REJECTED",
      "reject",
    );

    // Replaces rndDecision, so any pre-generated project code is released
    const updated = await decide(project._id, "REJECTED", {
      signedPayload: rawPayload,
      signatureRND: signature,
      signedById: rndUser._id,
      actionAt: new Date(),
    });

    if (!updated) throw new HttpError(409, "Project was already decided");

    res.json({ success: true, message: "Project Rejected Successfully", project: updated });
  } catch (err) {
    sendCaught(res, err);
  }
};

// ======================================
// VERIFY PI DIGITAL SIGNATURE FOR PROJECT REGISTRATION
// ======================================
export const verifyPISignature = async (req, res) => {
  try {
    const project = await ProjectRegistration.findById(req.params.id);
    if (!project) throw new HttpError(404, "Project not found");

    const sub = project.piSubmission;

    // A PI can only verify their own project
    if (req.user.role === "PI" && !isOwner(project, req.user)) {
      throw new HttpError(403, "Access denied");
    }

    const pi = await User.findOne({ email: sub.submittedBy, role: "PI" }).collation({
      locale: "en",
      strength: 2,
    });
    if (!pi?.publicKey) throw new HttpError(404, "PI public key not found");

    // Exactly what the PI signed: the stored signedPayload
    const verified = verifySignature(pi.publicKey, sub.signedPayload, sub.signaturePI);

    res.json({ success: true, verified, signedBy: pi.fullName });
  } catch (err) {
    sendCaught(res, err, "Verification failed");
  }
};

// VERIFY RND SIGNATURE FOR PROJECT REGISTRATION
export const verifyRNDSignature = async (req, res) => {
  try {
    const project = await ProjectRegistration.findById(req.params.id);
    if (!project) throw new HttpError(404, "Project not found");

    const piSub = project.piSubmission;
    const rndDecision = project.rndDecision;

    if (req.user.role === "PI" && !isOwner(project, req.user)) {
      throw new HttpError(403, "Access denied");
    }

    if (!rndDecision?.signatureRND) throw new HttpError(404, "No R&D decision yet");

    const rnd = await User.findById(rndDecision.signedById);
    if (!rnd?.publicKey) throw new HttpError(404, "R&D public key not found");

    const data =
      typeof rndDecision.signedPayload === "string"
        ? JSON.parse(rndDecision.signedPayload)
        : rndDecision.signedPayload;

    const signatureValid = verifySignature(
      rnd.publicKey,
      data,
      rndDecision.signatureRND,
    );

    // R&D must have signed THIS project, THIS action, THIS PI submission
    const sameProject = data?.projectId === String(project._id);
    const sameAction = data?.action === piSub.status; // APPROVED / REJECTED
    const samePISubmission = data?.piSignatureHash === sha256Hex(piSub.signaturePI);
    const sameSequence =
      piSub.status !== "APPROVED" ||
      (Number(data?.year) === rndDecision.year &&
        data?.department === rndDecision.department &&
        Number(data?.sequenceNumber) === rndDecision.sequenceNumber &&
        data?.projectCode ===
          `${rndDecision.year}/${rndDecision.department}/${padSeq(rndDecision.sequenceNumber)}`);

    res.json({
      success: true,
      verified:
        signatureValid && sameProject && sameAction && samePISubmission && sameSequence,
      details: { signatureValid, sameProject, sameAction, samePISubmission, sameSequence },
      signedBy: rnd.fullName,
    });
  } catch (err) {
    sendCaught(res, err, "Verification failed");
  }
};

// ======================================
// POST /api/projects/:id/transfer   (PI)
// Head-wise transfer: the PI moves free balance from one head to another,
// signed with their own key. Takes effect immediately (no approval step).
// Manpower and Equipment can receive money but can never give it.
// The signed amounts in piSubmission are never changed; the transfer is
// kept in project.transferredFunds (+ in / - out) and project.fundTransfers.
// ======================================
export const transferHeadFund = async (req, res) => {
  try {
    // Shape already checked by validate({ body: transferBody }) in the route
    const { payload, signature } = req.body;

    const project = await ProjectRegistration.findById(req.params.id).lean();

    if (!project) throw new HttpError(404, "Project not found");

    if (!isOwner(project, req.user)) throw new HttpError(403, "Access denied");

    if (project.piSubmission?.status !== "APPROVED") {
      throw new HttpError(400, "Project is not approved yet");
    }

    const { fromHead, toHead } = payload;
    const amount = Number(payload.amount);

    if (String(payload.projectId) !== String(project._id)) {
      throw new HttpError(400, "Signed payload is for another project");
    }

    if (!isSignedHead(project, fromHead) || !isSignedHead(project, toHead)) {
      throw new HttpError(400, "Invalid fund head");
    }

    if (fromHead === toHead) throw new HttpError(400, "Choose two different heads");

    if (NON_DEBITABLE_HEADS.includes(fromHead)) {
      throw new HttpError(
        400,
        `Money cannot be moved out of "${fromHead}". It can only receive transfers.`,
      );
    }

    if (!Number.isFinite(amount) || amount <= 0) {
      throw new HttpError(400, "Enter an amount greater than 0");
    }

    // Signed with the logged-in PI's own key
    const user = await User.findById(req.user.id).select("publicKey fullName");

    if (!user?.publicKey) throw new HttpError(404, "Public key not found");

    if (!verifySignature(user.publicKey, payload, signature)) {
      throw new HttpError(
        401,
        "Invalid private key uploaded. Signature verification failed",
      );
    }

    const moved = await transferFund(project, fromHead, toHead, amount, {
      fromHead,
      toHead,
      amount,
      reason: String(payload.reason || ""),
      payload,
      signature,
      byUserId: user._id,
      byName: user.fullName,
      at: new Date(),
    });

    if (!moved) {
      throw new HttpError(
        400,
        `Not enough free balance in "${fromHead}". Available: ₹${getAvailableFund(project, fromHead)}`,
      );
    }

    res.json({
      success: true,
      message: `₹${amount} moved from "${fromHead}" to "${toHead}"`,
    });
  } catch (err) {
    sendCaught(res, err, "Transfer failed");
  }
};
