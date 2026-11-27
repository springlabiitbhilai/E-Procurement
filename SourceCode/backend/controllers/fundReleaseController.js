import crypto from "crypto";
import FundRelease from "../models/fundReleaseModel.js";
import Recruitment from "../models/recruitmentModel.js";
import OfferRequest from "../models/offerRequestModel.js";
import User from "../models/user.js";
import { verifySignature } from "../utils/signature.js";
import {
  getSignedPayload,
  computeFormHash,
  findProjectByCode,
  getProjectFunds,
  releaseFund,
} from "../utils/recruitmentWorkflow.js";

// ======================================
// FUND RELEASE
// PI (signed request) -> R&D (signed approve / reject)
// On approval the advertisement's phase-1 booking goes back to the head.
//
// Only the whole booking can be released: the booking is a single flag on
// the advertisement (fundBlocked) worth its signed requestedAmount, and the
// offer-letter step relies on that.
// ======================================

const REQUEST_ACTION = "FUND_RELEASE_REQUEST";
const DECISIONS = ["APPROVE", "REJECT"];

const sendError = (res, status, message) =>
  res.status(status).json({ success: false, message });

const sha256 = (text) =>
  crypto.createHash("sha256").update(text).digest("hex");

const verifyRsa = verifySignature;

// Amount R&D booked for the advertisement
const bookedAmount = (recruitment) =>
  Number(getSignedPayload(recruitment).requestedAmount) || 0;

// An offer letter request in progress (or done) will use the booking, so
// it cannot be released any more
const activeOffer = (recruitmentId) =>
  OfferRequest.exists({
    recruitmentId,
    status: { $in: ["Pending", "Completed"] },
  });

// Why this advertisement's booking cannot be released, or null
const releaseBlocker = async (recruitment) => {
  if (!recruitment) return "Advertisement not found";
  if (recruitment.status !== "Approved")
    return "Only approved advertisements can be released";
  if (!recruitment.fundBlocked || bookedAmount(recruitment) <= 0)
    return "No fund is booked for this advertisement";
  if (await activeOffer(recruitment._id))
    return "An offer letter request already uses this booking";
  return null;
};

// Re-checks the stored signatures.
//   pi / rnd: "valid" | "invalid" | "unverifiable" | null (not signed yet)
const verifyRelease = async (release) => {
  const [piUser, rndUser] = await Promise.all([
    User.findById(release.piUserId).select("publicKey"),
    release.rndUserId
      ? User.findById(release.rndUserId).select("publicKey role")
      : null,
  ]);

  const pi = !piUser?.publicKey
    ? "unverifiable"
    : verifyRsa(piUser.publicKey, release.piPayload, release.signaturePI) &&
        String(release.piPayload?.recruitmentId) === String(release.recruitmentId)
      ? "valid"
      : "invalid";

  let rnd = null;
  if (release.signatureRND) {
    rnd = !rndUser?.publicKey
      ? "unverifiable"
      : rndUser.role === "RND" &&
          verifyRsa(rndUser.publicKey, release.rndPayload, release.signatureRND) &&
          release.rndPayload?.releaseId === String(release._id) &&
          release.rndPayload?.piSignatureHash === sha256(release.signaturePI)
        ? "valid"
        : "invalid";
  }

  return { pi, rnd };
};

// ======================================
// GET /api/fund-release/bookings   (PI)
// The PI's approved advertisements that still hold a booking
// ======================================
export const getMyBookings = async (req, res) => {
  try {
    const recruitments = await Recruitment.find({
      requestedBy: req.user.email,
      status: "Approved",
      fundBlocked: true,
    })
      .sort({ createdAt: -1 })
      .lean();

    const pending = await FundRelease.find({
      recruitmentId: { $in: recruitments.map((r) => r._id) },
      status: "PENDING",
    })
      .select("recruitmentId")
      .lean();
    const pendingIds = new Set(pending.map((p) => String(p.recruitmentId)));

    const bookings = await Promise.all(
      recruitments.map(async (recruitment) => {
        const form = getSignedPayload(recruitment);

        return {
          recruitmentId: recruitment._id,
          projectCode: form.projectCode,
          projectTitle: form.projectTitle,
          fundHead: form.fundHead,
          amount: bookedAmount(recruitment),
          positions: (form.positions || []).map((p) => p.positionName),
          approvedOn: recruitment.updatedAt,
          formHash: computeFormHash(recruitment),
          releasePending: pendingIds.has(String(recruitment._id)),
          blocker: await releaseBlocker(recruitment),
        };
      }),
    );

    res.json({ success: true, bookings });
  } catch (err) {
    console.error("Fund release bookings error:", err);
    sendError(res, 500, "Server error");
  }
};

// ======================================
// GET /api/fund-release/my   (PI)
// ======================================
export const getMyReleases = async (req, res) => {
  try {
    const releases = await FundRelease.find({ requestedBy: req.user.email })
      .sort({ createdAt: -1 })
      .lean();

    res.json({ success: true, releases });
  } catch (err) {
    console.error("My fund releases error:", err);
    sendError(res, 500, "Server error");
  }
};

// ======================================
// POST /api/fund-release   (PI)
// body: { payload, signature }
// ======================================
export const createRelease = async (req, res) => {
  try {
    const { payload, signature } = req.body;

    if (!payload || !signature) {
      return sendError(res, 400, "Payload or signature missing");
    }

    if (payload.action !== REQUEST_ACTION) {
      return sendError(res, 400, "Signed payload has the wrong action");
    }

    if (!String(payload.reason || "").trim()) {
      return sendError(res, 400, "Please give a reason for the release");
    }

    const recruitment = await Recruitment.findById(payload.recruitmentId);

    if (!recruitment || recruitment.requestedBy !== req.user.email) {
      return sendError(res, 404, "Advertisement not found");
    }

    const blocker = await releaseBlocker(recruitment);
    if (blocker) return sendError(res, 400, blocker);

    // The signed payload must describe exactly this booking
    const form = getSignedPayload(recruitment);

    if (
      payload.projectCode !== form.projectCode ||
      payload.fundHead !== form.fundHead ||
      Number(payload.amount) !== bookedAmount(recruitment) ||
      payload.formHash !== computeFormHash(recruitment)
    ) {
      return sendError(
        res,
        400,
        "Signed payload does not match the booking. Refresh and try again.",
      );
    }

    // Signed with the logged-in PI's own key
    const user = await User.findById(req.user.id);

    if (!user?.publicKey) return sendError(res, 404, "Public key not found");

    if (!verifyRsa(user.publicKey, payload, signature)) {
      return sendError(
        res,
        401,
        "Invalid private key uploaded. Signature verification failed",
      );
    }

    const release = await FundRelease.create({
      recruitmentId: recruitment._id,
      piPayload: payload,
      signaturePI: signature,
      piUserId: user._id,
      requestedBy: user.email,
      piName: user.fullName,
    });

    res.status(201).json({
      success: true,
      message: "Fund release request sent to R&D",
      release,
    });
  } catch (err) {
    if (err.code === 11000) {
      return sendError(
        res,
        409,
        "A release request for this advertisement is already pending",
      );
    }
    console.error("Create fund release error:", err);
    sendError(res, 500, "Server error");
  }
};

// ======================================
// GET /api/fund-release   (RND)
// All requests with the project's fund position and signature checks
// ======================================
export const getAllReleases = async (req, res) => {
  try {
    const releases = await FundRelease.find().sort({ createdAt: -1 }).lean();

    const enriched = await Promise.all(
      releases.map(async (release) => {
        const [project, recruitment, verification] = await Promise.all([
          findProjectByCode(release.piPayload?.projectCode),
          Recruitment.findById(release.recruitmentId)
            .select("recruitmentAdPath finalApprovalLetterPath approvalLetterPath")
            .lean(),
          verifyRelease(release),
        ]);

        return {
          ...release,
          projectFunds: getProjectFunds(project),
          verification,
          advertisementPath: recruitment?.recruitmentAdPath || null,
          approvalLetterPath:
            recruitment?.finalApprovalLetterPath ||
            recruitment?.approvalLetterPath ||
            null,
        };
      }),
    );

    res.json({ success: true, releases: enriched });
  } catch (err) {
    console.error("Fund releases error:", err);
    sendError(res, 500, "Server error");
  }
};

// ======================================
// PUT /api/fund-release/:id/decision   (RND)
// body: { action: APPROVE | REJECT, remarks, payload, signature }
// ======================================
export const decideRelease = async (req, res) => {
  const { id } = req.params;

  try {
    const { action, payload, signature } = req.body;

    if (!DECISIONS.includes(action)) return sendError(res, 400, "Invalid action");
    if (!payload || !signature) {
      return sendError(res, 400, "Payload or signature missing");
    }

    const release = await FundRelease.findById(id);
    if (!release) return sendError(res, 404, "Request not found");
    if (release.status !== "PENDING") {
      return sendError(res, 409, "This request was already decided. Refresh.");
    }

    // R&D signature: bound to this request, this action and the PI's signature
    if (
      payload.releaseId !== id ||
      payload.action !== action ||
      payload.piSignatureHash !== sha256(release.signaturePI)
    ) {
      return sendError(res, 400, "Signed payload does not match request");
    }

    if (action === "REJECT" && !String(payload.remarks || "").trim()) {
      return sendError(res, 400, "Remarks are required to reject");
    }

    const rndUser = await User.findById(req.user.id);
    if (!rndUser?.publicKey) return sendError(res, 404, "Public key not found");

    if (!verifyRsa(rndUser.publicKey, payload, signature)) {
      return sendError(
        res,
        401,
        "Invalid private key uploaded. Signature verification failed",
      );
    }

    const recruitment = await Recruitment.findById(release.recruitmentId);

    if (action === "APPROVE") {
      // The PI's signature and the advertisement must still check out
      const { pi } = await verifyRelease(release);
      if (pi !== "valid") {
        return sendError(res, 400, "PI signature could not be verified");
      }

      if (
        !recruitment ||
        release.piPayload.formHash !== computeFormHash(recruitment)
      ) {
        return sendError(res, 400, "Advertisement changed after the PI signed");
      }

      const blocker = await releaseBlocker(recruitment);
      if (blocker) return sendError(res, 400, blocker);
    }

    const decision = {
      status: action === "APPROVE" ? "APPROVED" : "REJECTED",
      rndPayload: payload,
      signatureRND: signature,
      rndUserId: rndUser._id,
      rndBy: rndUser.fullName,
      decidedAt: new Date(),
    };

    // Only if nobody decided it meanwhile
    const updated = await FundRelease.findOneAndUpdate(
      { _id: id, status: "PENDING" },
      { $set: decision },
      { new: true },
    );

    if (!updated) {
      return sendError(res, 409, "This request was just decided by someone else. Refresh.");
    }

    if (action === "APPROVE") {
      const undo = () =>
        FundRelease.updateOne(
          { _id: id },
          {
            $set: { status: "PENDING" },
            $unset: {
              rndPayload: 1,
              signatureRND: 1,
              rndUserId: 1,
              rndBy: 1,
              decidedAt: 1,
            },
          },
        );

      // Take the booking off the advertisement only once (the offer-letter
      // step uses the same atomic flag, so only one of them gets it)
      const unbooked = await Recruitment.findOneAndUpdate(
        { _id: release.recruitmentId, fundBlocked: true, status: "Approved" },
        { $set: { fundBlocked: false } },
      ).lean();

      if (!unbooked) {
        await undo();
        return sendError(res, 409, "The booking is no longer held on this advertisement");
      }

      const { projectCode, fundHead } = release.piPayload;
      const ok = await releaseFund(projectCode, fundHead, bookedAmount(unbooked));

      if (!ok) {
        await Recruitment.updateOne(
          { _id: release.recruitmentId },
          { $set: { fundBlocked: true } },
        );
        await undo();
        return sendError(res, 400, "Project not found. Nothing was released.");
      }
    }

    res.json({
      success: true,
      message:
        action === "APPROVE"
          ? "Fund released back to the project"
          : "Release request rejected",
      release: updated,
    });
  } catch (err) {
    console.error("Fund release decision error:", err);
    sendError(res, 500, "Server error");
  }
};
