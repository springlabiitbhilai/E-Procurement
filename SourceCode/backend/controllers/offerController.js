import crypto from "crypto";
import path from "path";
import mongoose from "mongoose";
import OfferRequest from "../models/offerRequestModel.js";
import Recruitment from "../models/recruitmentModel.js";
import User from "../models/user.js";
import uploadPdfToCloudinary from "../utils/uploadPdfToCloudinary.js";
import { loadLogos, launchBrowser, renderPdf } from "../utils/pdfUtils.js";
import { getSignedPayload, getStage } from "../utils/recruitmentWorkflow.js";
import { verifyFormSignature } from "../utils/signature.js";
import { requirePdf } from "../utils/fileGuards.js";
import { HttpError, sendCaught, parseJsonField } from "../utils/http.js";
import { assertValid } from "../middleware/validate.js";
import { offerForm } from "../validators/offerSchemas.js";
import { offerFundPosition } from "../utils/offerFunds.js";

// ======================================
// OFFER LETTER REQUEST (PHASE 2) - PI SIDE
// The PI fills the selection details, prints the MoM for the committee's
// signatures, uploads the signed MoM and signs the request digitally.
// PI -> DRRD -> RND -> DRRD -> DORD -> DRRD -> RND (offer letters issued)
// ======================================

// Requests that still count: a rejected one may be submitted again
const ACTIVE_STATUSES = ["Pending", "Completed"];

const DURATION_UNITS = ["Days", "Months", "Years"];

// ---------- Text helpers for the PDFs ----------

const ONES = [
  "Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight",
  "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen",
  "Sixteen", "Seventeen", "Eighteen", "Nineteen",
];
const TENS = [
  "", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty",
  "Ninety",
];

// 31 -> "Thirty One", 105 -> "One Hundred Five" (counts up to 999)
const numberToWords = (n) => {
  if (n < 20) return ONES[n];
  if (n < 100) return `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;
  return `${ONES[Math.floor(n / 100)]} Hundred${n % 100 ? ` ${numberToWords(n % 100)}` : ""}`;
};

// 31 -> "31 (Thirty One)"
const countText = (n) => `${n} (${numberToWords(n)})`;

const MONTHS = [
  "January", "February", "March", "April", "May", "June", "July", "August",
  "September", "October", "November", "December",
];

// "2026-05-30" -> { year, month, day } without any time-zone shift
const parseDate = (value) => {
  const [year, month, day] = String(value || "").split("-").map(Number);
  return { year, month, day };
};

// "2026-05-30" -> "May 30, 2026"
const longDate = (value) => {
  const { year, month, day } = parseDate(value);
  return `${MONTHS[month - 1]} ${day}, ${year}`;
};

// "2026-05-30" -> "30 May 2026"
const dayMonthYear = (value) => {
  const { year, month, day } = parseDate(value);
  return `${day} ${MONTHS[month - 1]} ${year}`;
};

// "17:30" -> "5:30 PM"
const time12 = (value) => {
  const [h, m] = String(value || "").split(":").map(Number);
  return `${h % 12 || 12}:${String(m).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

// "2026-05-30" -> "2026 May"
const recruitmentCycle = (interviewDate) => {
  const { year, month } = parseDate(interviewDate);
  return `${year} ${MONTHS[month - 1]}`;
};

const salaryText = (amount) =>
  `Rs. ${Number(amount).toLocaleString("en-IN")}/-`;

const durationText = (c) => {
  const value = Number(c.durationValue);
  const unit = value === 1 ? c.durationUnit.replace(/s$/, "") : c.durationUnit;
  return `${value} ${unit}`;
};

// Same rule as the recruitment form: Days / 30, Years x 12
const durationInMonths = (c) => {
  const value = Number(c.durationValue);
  if (!(value > 0)) return 0;
  if (c.durationUnit === "Days") return value / 30;
  if (c.durationUnit === "Months") return value;
  if (c.durationUnit === "Years") return value * 12;
  return 0;
};

// salary x months for every selected candidate (must match the form)
const computeTotalAmount = (candidates = []) =>
  Math.round(
    candidates.reduce(
      (total, c) => total + (Number(c.salary) || 0) * durationInMonths(c),
      0,
    ),
  );

// "3 (Three) candidates as Project Associate and 1 (One) as Project Assistant"
const recommendationText = (candidates) => {
  const counts = [];
  candidates.forEach((c) => {
    const found = counts.find((x) => x.position === c.position);
    if (found) found.count += 1;
    else counts.push({ position: c.position, count: 1 });
  });

  const parts = counts.map(
    (x, i) =>
      `${countText(x.count)}${i === 0 ? (x.count === 1 ? " candidate" : " candidates") : ""} as ${x.position}`,
  );

  return parts.length > 1
    ? `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`
    : parts[0];
};

// ---------- Advertisement (phase 1) data ----------

// Duration of an advertised position as number + unit: from the duration
// fields, or from older free text ("6 Months", "89 Days (Extendable)")
const positionDuration = (p) => {
  if (Number(p.durationValue) > 0 && DURATION_UNITS.includes(p.durationUnit)) {
    return { durationValue: Number(p.durationValue), durationUnit: p.durationUnit };
  }

  const text = String(p.duration || "").toLowerCase();
  const value = parseFloat(text);
  const unit = text.includes("day")
    ? "Days"
    : text.includes("year")
      ? "Years"
      : text.includes("month")
        ? "Months"
        : "";

  return value > 0 && unit
    ? { durationValue: value, durationUnit: unit }
    : { durationValue: "", durationUnit: "Months" };
};

// The published advertisement: positions, posts, committee and project
// details, used to fill the offer letter request form
const getAdvertisement = (recruitment) => {
  const ad = getSignedPayload(recruitment);

  return {
    recruitmentId: String(recruitment._id),
    projectCode: ad.projectCode,
    projectTitle: ad.projectTitle,
    fundingAgency: ad.sponsoringAgency,
    piName: ad.piName,
    piDepartment: ad.piDepartment,
    fundHead: ad.fundHead,
    // Amount approved in phase 1 (the advertisement): the offers may not
    // cost more than this
    approvedAmount: Number(ad.requestedAmount) || 0,
    committeeMembers: names(ad.committeeMembers),
    positions: (ad.positions || []).map((p) => ({
      positionName: p.positionName,
      numberOfPosts: Number(p.numberOfPosts) || 0,
      ...positionDuration(p),
    })),
  };
};

const getDeanName = async () => {
  const dean = await User.findOne({ role: "DORD", active: { $ne: false } })
    .select("fullName")
    .lean();
  return dean?.fullName || "";
};

// ---------- Validation ----------

const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(value || "").trim());
// 10-digit Indian mobile number (starts with 6-9)
const isPhone = (value) => /^[6-9]\d{9}$/.test(String(value || "").trim());
const isDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(String(value || ""));
const isTime = (value) => /^\d{2}:\d{2}$/.test(String(value || ""));
const filled = (value) => String(value ?? "").trim() !== "";
const names = (list) => (Array.isArray(list) ? list.filter(filled) : []);

// Returns an error message, or null when the form is valid.
// `ad` is the published advertisement the request belongs to.
const validateOfferForm = (form, ad) => {
  // Project details must be those of the advertisement
  for (const key of ["recruitmentId", "projectCode", "fundHead"]) {
    if (String(form[key] ?? "") !== String(ad[key] ?? "")) {
      return "Project details do not match the advertisement";
    }
  }

  if (!names(form.committeeMembers).length) {
    return "Add at least one committee member";
  }

  // The PI chairs the selection committee (first member)
  if (names(form.committeeMembers)[0] !== ad.piName) {
    return "The PI must be the Chair (first member) of the committee";
  }

  if (!isDate(form.meetingDate) || !isTime(form.meetingTimeFrom) || !isTime(form.meetingTimeTo)) {
    return "Enter the meeting date and time";
  }
  if (form.meetingTimeTo <= form.meetingTimeFrom) {
    return "Meeting end time must be after the start time";
  }
  if (!filled(form.meetingVenue)) return "Enter the meeting venue";

  if (!isDate(form.interviewDate) || !isTime(form.interviewTimeFrom) || !isTime(form.interviewTimeTo)) {
    return "Enter the interview date and time";
  }
  if (form.interviewTimeTo <= form.interviewTimeFrom) {
    return "Interview end time must be after the start time";
  }
  if (!filled(form.interviewType)) return "Enter the interview type";
  if (!filled(form.interviewVenue)) return "Enter the interview venue";

  const applied = names(form.appliedCandidates);
  const appeared = names(form.appearedCandidates);

  if (!applied.length) return "Add the candidates who applied";
  if (!appeared.length) return "Add the candidates who appeared";
  if (appeared.length > applied.length) {
    return "More candidates appeared than applied";
  }

  const selected = Array.isArray(form.selectedCandidates)
    ? form.selectedCandidates
    : [];

  if (!selected.length) return "Add at least one selected candidate";
  if (selected.length > appeared.length) {
    return "More candidates selected than appeared";
  }

  for (const [i, c] of selected.entries()) {
    const label = `Selected candidate ${i + 1}`;
    const position = ad.positions.find((p) => p.positionName === c.position);

    if (!filled(c.name)) return `${label}: enter the name`;
    if (!position) return `${label}: choose a position from the advertisement`;
    if (!(Number(c.salary) > 0)) return `${label}: enter the salary`;
    if (!DURATION_UNITS.includes(c.durationUnit) || !(durationInMonths(c) > 0)) {
      return `${label}: enter the duration`;
    }
    if (!isEmail(c.email)) return `${label}: enter a valid email`;
    if (!isPhone(c.contact)) return `${label}: enter a 10-digit mobile number`;
  }

  // Not more candidates per position than the advertised posts
  for (const p of ad.positions) {
    const count = selected.filter((c) => c.position === p.positionName).length;
    if (count > p.numberOfPosts) {
      return `Only ${p.numberOfPosts} post(s) were advertised for ${p.positionName}`;
    }
  }

  if (Number(form.totalAmount) !== computeTotalAmount(selected)) {
    return "Total amount does not match the selected candidates";
  }

  if (computeTotalAmount(selected) > ad.approvedAmount) {
    return `Total amount exceeds the amount approved for this advertisement (Rs. ${ad.approvedAmount.toLocaleString("en-IN")})`;
  }

  return null;
};

// What is printed in the MoM, for comparing the downloaded MoM with the
// submitted data
const momFingerprint = (form) => JSON.stringify(momData(form));

// ---------- PDF data ----------

const candidateRows = (form) =>
  form.selectedCandidates.map((c) => ({
    name: c.name,
    position: c.position,
    salaryText: salaryText(c.salary),
    durationText: durationText(c),
    email: c.email,
    contact: c.contact,
  }));

const momData = (form) => {
  const applied = names(form.appliedCandidates);
  const appeared = names(form.appearedCandidates);

  return {
    committeeMembers: names(form.committeeMembers),
    meetingDateText: longDate(form.meetingDate),
    meetingTimeText: `${time12(form.meetingTimeFrom)} - ${time12(form.meetingTimeTo)}`,
    meetingVenue: form.meetingVenue,
    projectCode: form.projectCode,
    projectTitle: form.projectTitle,
    fundingAgency: form.fundingAgency,
    piName: form.piName,
    interviewDateText: dayMonthYear(form.interviewDate),
    interviewType: form.interviewType,
    interviewVenue: form.interviewVenue,
    interviewTimeText: `${time12(form.interviewTimeFrom)} - ${time12(form.interviewTimeTo)}`,
    appliedCandidates: applied,
    appliedCountText: countText(applied.length),
    appearedCandidates: appeared,
    appearedCountText: countText(appeared.length),
    recommendationText: recommendationText(form.selectedCandidates),
    selectedCandidates: candidateRows(form),
  };
};

const letterData = (form, extra = {}) => ({
  projectCode: form.projectCode,
  recruitmentCycle: recruitmentCycle(form.interviewDate),
  piName: form.piName,
  selectedCandidates: candidateRows(form),
  deanName: extra.deanName || "",
  letterDate: new Date().toLocaleDateString("en-GB", { timeZone: "Asia/Kolkata" }),
  ...extra,
});

// Renders one template to a PDF buffer
const renderOne = async (templateName, data) => {
  let browser;
  try {
    browser = await launchBrowser();
    return await renderPdf(browser, templateName, data, loadLogos());
  } finally {
    if (browser) await browser.close().catch(() => {});
  }
};

// The PI's own published advertisement, or an error to send back
const loadOwnPublishedAd = async (recruitmentId, email) => {
  if (!mongoose.isValidObjectId(recruitmentId)) {
    return { error: [404, "Advertisement not found"] };
  }

  const recruitment = await Recruitment.findById(recruitmentId);

  if (!recruitment) return { error: [404, "Advertisement not found"] };
  if (recruitment.requestedBy !== email) {
    return { error: [403, "This advertisement is not yours"] };
  }
  if (getStage(recruitment) !== "PUBLISHED") {
    return {
      error: [400, "Offer letters can be requested only after the advertisement is published"],
    };
  }

  return { recruitment };
};

// An active (submitted) request blocks a new one; a rejected one does not
const hasActiveRequest = (recruitmentId) =>
  OfferRequest.exists({ recruitmentId, status: { $in: ACTIVE_STATUSES } });

// Creates or updates the PI's draft for this advertisement
const upsertDraft = (recruitment, email, set) =>
  OfferRequest.findOneAndUpdate(
    { recruitmentId: recruitment._id, requestedBy: email, status: "Draft" },
    {
      $set: set,
      $setOnInsert: {
        projectCode: getAdvertisement(recruitment).projectCode,
      },
    },
    { upsert: true, new: true },
  );

const sendError = (res, [status, message]) =>
  res.status(status).json({ success: false, message });

// ======================================
// GET /api/offers/source/:recruitmentId
// Advertisement details for the form, any submitted request, and the
// PI's draft (so they can continue later)
// ======================================
export const getOfferSource = async (req, res) => {
  try {
    const { recruitment, error } = await loadOwnPublishedAd(
      req.params.recruitmentId,
      req.user.email,
    );

    if (error) return sendError(res, error);

    const existing = await OfferRequest.findOne({
      recruitmentId: recruitment._id,
      status: { $in: ACTIVE_STATUSES },
    })
      .select("_id stage status createdAt")
      .lean();

    const draft = existing
      ? null
      : await OfferRequest.findOne({
          recruitmentId: recruitment._id,
          requestedBy: req.user.email,
          status: "Draft",
        })
          .select("draftForm momSnapshot momDownloadedAt updatedAt")
          .lean();

    res.json({
      success: true,
      advertisement: getAdvertisement(recruitment),
      deanName: await getDeanName(),
      existingRequest: existing || null,
      draft: draft || null,
    });
  } catch (error) {
    console.error("Offer source error:", error);
    sendCaught(res, error);
  }
};

// ======================================
// PUT /api/offers/draft
// Saves the form as the PI left it (body: { recruitmentId, form }).
// Not validated: a draft may be incomplete.
// ======================================
export const saveOfferDraft = async (req, res) => {
  try {
    const { recruitmentId, form } = req.body || {};

    const { recruitment, error } = await loadOwnPublishedAd(
      recruitmentId,
      req.user.email,
    );

    if (error) return sendError(res, error);

    if (await hasActiveRequest(recruitment._id)) {
      return sendError(res, [409, "A request has already been submitted for this advertisement"]);
    }

    const draft = await upsertDraft(recruitment, req.user.email, {
      draftForm: form || {},
    });

    res.json({ success: true, savedAt: draft.updatedAt });
  } catch (error) {
    console.error("Save offer draft error:", error);
    sendCaught(res, error);
  }
};

// ======================================
// POST /api/offers/preview/:doc   (doc = mom | letter)
// PDF for printing. Downloading the MoM also records exactly what was
// printed, so the signed MoM uploaded later can be matched to the data.
// ======================================
export const previewOfferPdf = async (req, res) => {
  try {
    const { doc } = req.params;

    if (!["mom", "letter"].includes(doc)) {
      return sendError(res, [404, "Unknown document"]);
    }

    const form = req.body || {};
    const { recruitment, error } = await loadOwnPublishedAd(
      form.recruitmentId,
      req.user.email,
    );

    if (error) return sendError(res, error);

    if (await hasActiveRequest(recruitment._id)) {
      return sendError(res, [409, "A request has already been submitted for this advertisement"]);
    }

    const formError = validateOfferForm(form, getAdvertisement(recruitment));
    if (formError) return sendError(res, [400, formError]);

    const pdf =
      doc === "mom"
        ? await renderOne("offerMoM.ejs", momData(form))
        : await renderOne(
            "offerRequestLetter.ejs",
            letterData(form, { deanName: await getDeanName() }),
          );

    if (doc === "mom") {
      await upsertDraft(recruitment, req.user.email, {
        momSnapshot: form,
        momDownloadedAt: new Date(),
      });
    }

    res.set({
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="${doc === "mom" ? "MoM" : "Request-for-offer-letters"}.pdf"`,
    });
    res.send(Buffer.from(pdf));
  } catch (error) {
    console.error("Offer preview error:", error);
    sendCaught(res, error);
  }
};

// ======================================
// POST /api/offers   (multipart: payload, signature, mom)
// Step 1: the PI submits the signed request with the signed MoM.
// The draft becomes the request (same id).
// ======================================
export const createOfferRequest = async (req, res) => {
  try {
    if (req.user.role !== "PI") {
      return sendError(res, [403, "Unauthorized"]);
    }

    const form = parseJsonField(req.body.payload, "payload");
    assertValid(offerForm, form, "Form");

    // ---------- PI digital signature ----------
    const user = await User.findById(req.user.id);

    if (!user?.publicKey) {
      return sendError(res, [404, "Public key not found"]);
    }

    if (!verifyFormSignature(user.publicKey, req.body.payload, form, req.body.signature)) {
      return sendError(res, [400, "Invalid private key uploaded. Signature verification failed"]);
    }

    // ---------- Advertisement, one active request ----------
    const { recruitment, error } = await loadOwnPublishedAd(
      form.recruitmentId,
      req.user.email,
    );

    if (error) return sendError(res, error);

    if (await hasActiveRequest(recruitment._id)) {
      return sendError(res, [409, "An offer letter request already exists for this advertisement"]);
    }

    const formError = validateOfferForm(form, getAdvertisement(recruitment));
    if (formError) return sendError(res, [400, formError]);

    // ---------- The signed MoM must be the one downloaded ----------
    const draft = await OfferRequest.findOne({
      recruitmentId: recruitment._id,
      requestedBy: req.user.email,
      status: "Draft",
    });

    if (!draft?.momSnapshot) {
      return sendError(res, [400, "Download the MoM and get it signed by the committee before submitting"]);
    }

    if (momFingerprint(draft.momSnapshot) !== momFingerprint(form)) {
      return sendError(res, [
        400,
        "The details changed after the MoM was downloaded. Download the MoM again and get it signed.",
      ]);
    }

    if (!req.file) {
      return sendError(res, [400, "Upload the MoM signed by the selection committee (PDF)"]);
    }
    requirePdf(req.file, "The signed MoM must be a PDF file");

    // ---------- Request letter (PI digitally signed) ----------
    const reference = `OFR/${form.projectCode}/${String(draft._id).slice(-6).toUpperCase()}`;
    const signedAt = new Date().toLocaleString("en-GB", {
      timeZone: "Asia/Kolkata",
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });

    const letterPdf = await renderOne(
      "offerRequestLetter.ejs",
      letterData(form, {
        deanName: await getDeanName(),
        reference,
        piSignedAt: signedAt,
      }),
    );

    // Uploads one after another, after the PDF is ready (no idle connection)
    const momUpload = await uploadPdfToCloudinary(
      req.file.buffer,
      "e-procura-offer-moms",
      "mom.pdf",
    );

    const letterUpload = await uploadPdfToCloudinary(
      letterPdf,
      "e-procura-generated-pdfs",
      "offer-request.pdf",
    );

    // ---------- Draft -> request: workflow starts at DRRD verification ----------
    // Only if it is still a draft (a second click cannot submit twice)
    const offerRequest = await OfferRequest.findOneAndUpdate(
      { _id: draft._id, status: "Draft" },
      {
        $set: {
          projectCode: form.projectCode,
          signedPayload: form,
          signaturePI: req.body.signature,
          momPath: momUpload.secure_url,
          momPublicId: momUpload.public_id,
          momOriginalName: path.basename(req.file.originalname).slice(0, 120),
          requestLetterPath: letterUpload.secure_url,
          totalAmount: computeTotalAmount(form.selectedCandidates),
          status: "Pending",
          stage: "DRRD_VERIFICATION",
          history: [
            {
              stage: "PI_SUBMISSION",
              action: "SUBMITTED",
              role: "PI",
              userId: user._id,
              by: user.fullName,
              at: new Date(),
              // signature and signed payload are stored once, in
              // signaturePI / signedPayload
            },
          ],
        },
        $unset: { draftForm: "" },
      },
      { new: true },
    );

    if (!offerRequest) {
      return sendError(res, [409, "This request was already submitted"]);
    }

    res.status(201).json({
      success: true,
      message: "Offer letter request submitted",
      offerRequest,
    });
  } catch (error) {
    console.error("Create offer request error:", error);
    sendCaught(res, error);
  }
};

// ======================================
// GET /api/offers/my
// The PI's own offer letter requests (drafts included, to continue them)
// ======================================
export const getMyOfferRequests = async (req, res) => {
  try {
    const requests = await OfferRequest.find({ requestedBy: req.user.email })
      .select("-draftForm -momSnapshot")
      .sort({ createdAt: -1 })
      .lean();

    // fund still blocked after the offer letters, deducted and returned by R&D
    res.json({
      success: true,
      requests: requests.map((r) => ({ ...r, fundPosition: offerFundPosition(r) })),
    });
  } catch (error) {
    console.error("My offer requests error:", error);
    res.status(500).json({ success: false, message: "Server Error" });
  }
};
