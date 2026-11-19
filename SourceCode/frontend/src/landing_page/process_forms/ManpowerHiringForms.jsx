import { useState, useEffect, useMemo, useRef } from "react";
import { useNavigate } from "react-router-dom";
import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
  keyMatchesPublicKey,
} from "../../utils/digitalSignature";
import { axiosInstance } from "../../config/api";

const emptyPosition = () => ({
  positionName: "",
  numberOfPosts: "",
  ageLimit: "",
  salaryStart: "",
  salaryEnd: "",
  // Duration is a number + unit; `duration` (the printed text) is built
  // from them on submit
  durationValue: "",
  durationUnit: "Months",
  extendable: false,
  essentialQualifications: [""],
  desirableQualifications: [""],
});

const AGENCIES = [
  "MeitY",
  "IBITF",
  "C3iHub (IIT Kanpur)",
  "DST",
  "SERB",
  "CSIR",
  "DRDO",
  "Education Ministry",
  "ICMR",
];

const POSITION_SUGGESTIONS = [
  "Junior Research Fellow (JRF)",
  "Senior Research Fellow (SRF)",
  "Project Associate",
  "Project Assistant",
  "Project Manager",
  "Project Engineer",
  "Intern",
];

const DURATION_UNITS = ["Days", "Months", "Years"];

const DURATION_SUGGESTIONS = [
  { durationValue: "89", durationUnit: "Days", extendable: true },
  { durationValue: "6", durationUnit: "Months", extendable: false },
  { durationValue: "12", durationUnit: "Months", extendable: false },
  { durationValue: "18", durationUnit: "Months", extendable: false },
  { durationValue: "24", durationUnit: "Months", extendable: false },
];

const QUALIFICATION_FIELDS = [
  {
    field: "essentialQualifications",
    title: "Essential Qualifications",
    placeholder: "Essential Qualification",
    addLabel: "+ Add Essential Qualification",
  },
  {
    field: "desirableQualifications",
    title: "Desirable Qualifications",
    placeholder: "Desirable Qualification",
    addLabel: "+ Add Desirable Qualification",
  },
];

const WORD_ACCEPT =
  ".doc,.docx,application/msword,application/vnd.openxmlformats-officedocument.wordprocessingml.document";

// 89 Days -> 2.97, 12 Months -> 12, 1.5 Years -> 18.
// Must match getDurationInMonths in backend/controllers/recruitmentController.js
const getDurationInMonths = (position) => {
  const value = Number(position?.durationValue);

  if (!(value > 0)) return 0;
  if (position.durationUnit === "Days") return value / 30;
  if (position.durationUnit === "Months") return value;
  if (position.durationUnit === "Years") return value * 12;

  return 0;
};

// Text printed on the advertisement, e.g. "89 Days (Extendable)", "1 Year"
const getDurationText = (position) => {
  const value = Number(position?.durationValue);
  const unit =
    value === 1
      ? position.durationUnit.replace(/s$/, "")
      : position.durationUnit;

  return `${value} ${unit}${position.extendable ? " (Extendable)" : ""}`;
};

// Local (not UTC) date / date-time strings for the date inputs
const pad = (n) => String(n).padStart(2, "0");
const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const localDateTime = (d = new Date()) =>
  `${localDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;

const isWebUrl = (value) => {
  try {
    const url = new URL(String(value || "").trim());
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());

const fmt = (n) =>
  Number(n || 0).toLocaleString(undefined, { maximumFractionDigits: 1 });

// Error key of a position field, e.g. "positions.0.ageLimit"
const positionKey = (index, field) => `positions.${index}.${field}`;

// Checks the whole form at once. Returns { [fieldKey]: message }; empty
// when the form can be submitted.
const validateForm = (formData, { projectData, isBudgetExceeded, keyStatus }) => {
  const errors = {};
  const blank = (value) => !String(value ?? "").trim();
  const required = (key, value, message) => {
    if (blank(value)) errors[key] = message;
  };

  if (projectData?.piSubmission?.status !== "APPROVED") {
    errors.form = "This project is not approved by R&D yet";
  } else if (!formData.projectCode) {
    errors.form = "Project code is missing. Please contact R&D";
  }

  // Project and PI details
  required("sponsoringAgency", formData.sponsoringAgency, "Enter the sponsoring agency");
  required("piDesignation", formData.piDesignation, "Enter your designation");
  required("officeAddress", formData.officeAddress, "Enter your office address");

  if (blank(formData.piWebsite)) {
    errors.piWebsite = "Enter your website link";
  } else if (!isWebUrl(formData.piWebsite)) {
    errors.piWebsite = "Enter a full link starting with http:// or https://";
  }

  // Positions
  formData.positions.forEach((p, i) => {
    const key = (field) => positionKey(i, field);
    const posts = Number(p.numberOfPosts);
    const age = Number(p.ageLimit);

    required(key("positionName"), p.positionName, "Enter the position name");

    if (!Number.isInteger(posts) || posts < 1) {
      errors[key("numberOfPosts")] = "Enter a whole number of at least 1";
    }

    if (!Number.isInteger(age) || age < 18 || age > 100) {
      errors[key("ageLimit")] = "Enter a whole number between 18 and 100";
    }

    if (blank(p.salaryStart) || blank(p.salaryEnd)) {
      errors[key("salary")] = "Enter both the start and end of the salary range";
    } else if (Number(p.salaryStart) > Number(p.salaryEnd)) {
      errors[key("salary")] =
        "Minimum salary cannot be greater than maximum salary";
    } else if (!(Number(p.salaryEnd) > 0) || Number(p.salaryStart) < 0) {
      errors[key("salary")] = "Salary range is invalid";
    }

    if (getDurationInMonths(p) <= 0) {
      errors[key("duration")] = "Enter a duration greater than 0";
    }

    QUALIFICATION_FIELDS.forEach(({ field }) => {
      p[field].forEach((value, j) => {
        required(key(`${field}.${j}`), value, "Fill this in or remove the row");
      });
    });
  });

  // Submission and interview
  if (blank(formData.submissionEmail)) {
    errors.submissionEmail = "Enter the submission email";
  } else if (!isEmail(formData.submissionEmail)) {
    errors.submissionEmail = "Enter a valid email address";
  }

  required("emailSubject", formData.emailSubject, "Enter the email subject");
  required("interviewMode", formData.interviewMode, "Select the interview mode");
  required("venue", formData.venue, "Enter the venue");
  required("reportingTime", formData.reportingTime, "Enter the reporting time");

  if (blank(formData.submissionDeadline)) {
    errors.submissionDeadline = "Enter the submission deadline";
  } else if (new Date(formData.submissionDeadline) <= new Date()) {
    errors.submissionDeadline = "Submission deadline must be in the future";
  }

  if (blank(formData.interviewDate)) {
    errors.interviewDate = "Enter the interview date";
  } else if (formData.submissionDeadline) {
    // Interview (date + reporting time) must be after the deadline
    const interview = new Date(
      `${formData.interviewDate}T${formData.reportingTime || "23:59"}`,
    );

    if (interview <= new Date(formData.submissionDeadline)) {
      errors.interviewDate =
        "Interview (date and reporting time) must be after the submission deadline";
    }
  }

  // Committee: every row filled
  formData.committeeMembers.forEach((member, i) => {
    required(`committeeMembers.${i}`, member, "Enter a name or remove the row");
  });

  // Files, budget and signing key
  if (!formData.attachment) {
    errors.attachment = "Upload the application form (Word .doc or .docx)";
  }

  if (isBudgetExceeded) {
    errors.budget = "Requested manpower cost exceeds available budget";
  }

  if (!formData.privateKeyFile) {
    errors.privateKeyFile = "Upload your signing key (.pem)";
  } else if (keyStatus === "invalid") {
    errors.privateKeyFile = "This signing key does not belong to your account";
  } else if (keyStatus === "unreadable") {
    errors.privateKeyFile = "This file is not a valid signing key";
  }

  return errors;
};

// Result of checking the signing key against the account's public key
const KEY_STATUS = {
  checking: { text: "Checking signing key...", color: "text-gray-500" },
  valid: { text: "✓ Signing key matches your account", color: "text-green-700" },
  unchecked: {
    text: "Could not check the key now; it will be verified on submit",
    color: "text-amber-700",
  },
};

const baseInput =
  "w-full border rounded-lg px-4 py-2 outline-none focus:ring-2 focus:ring-blue-500";

// Red border when the field has an error
const inputClass = (error) =>
  `${baseInput} ${error ? "border-red-500" : "border-gray-300"}`;
const readOnlyClass = `${baseInput} border-gray-300 bg-gray-100 cursor-not-allowed`;
const fileInputClass = (error) =>
  `w-full mt-2 p-2 border rounded ${error ? "border-red-500" : ""}`;
const chipClass =
  "px-3 py-1 text-sm bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100 rounded-full transition";

// Links an input to its error message for screen readers
const errorProps = (id, message) => ({
  "aria-invalid": Boolean(message),
  "aria-describedby": message ? `${id}-error` : undefined,
});

// `htmlFor` ties the label to its input: clicking the label focuses the
// input and screen readers announce the label
const Label = ({ htmlFor, children }) => (
  <label
    htmlFor={htmlFor}
    className="block text-sm font-medium mb-1 text-gray-700"
  >
    {children}
  </label>
);

// Error message under a field. `field-error` is used to scroll to the
// first error on submit.
const FieldError = ({ id, message }) =>
  message ? (
    <p
      id={`${id}-error`}
      role="alert"
      className="field-error text-red-600 text-sm mt-2"
    >
      {message}
    </p>
  ) : null;

const showPicker = (e) => e.target.showPicker?.();

export default function ManpowerHiringForms({
  projectData,
  process,
  selectedHead,
  selectedHeadAmount,
  refreshProject,
}) {
  const navigate = useNavigate();
  const [submitting, setSubmitting] = useState(false);
  const subjectEdited = useRef(false);

  const [formData, setFormData] = useState({
    projectTitle: "",
    projectCode: "",
    sponsoringAgency: "",
    piName: "",
    piDesignation: "",
    piDepartment: "",
    officeAddress: "",
    piEmail: "",
    piWebsite: "",

    positions: [emptyPosition()],

    process: "",
    fundHead: "",
    fundHeadAmount: "",

    submissionEmail: "",
    emailSubject: "",
    submissionDeadline: "",
    interviewDate: "",
    interviewMode: "",
    venue: "",
    reportingTime: "",
    committeeMembers: [""],
    attachment: null,
    privateKeyFile: null,
  });

  // Errors are shown for every field once the PI tries to submit; before
  // that only the checks that are useful while typing are shown
  const [showAllErrors, setShowAllErrors] = useState(false);
  const [attachmentProblem, setAttachmentProblem] = useState("");

  // Signing key check: idle | checking | valid | invalid | unreadable | unchecked
  const [keyStatus, setKeyStatus] = useState("idle");
  const keyCheckRun = useRef(0);
  const publicKeyPem = useRef(null);

  // Requests of this PI still in progress (not yet blocked by R&D)
  const [myRequests, setMyRequests] = useState([]);

  useEffect(() => {
    axiosInstance
      .get(`/api/recruitment/my-requests`)
      .then((res) => setMyRequests(Array.isArray(res.data) ? res.data : []))
      .catch((err) => console.error(err));
  }, []);

  // ---------- Derived values ----------
  // Sanctioned - blocked (from the Fund Booking page)
  const headAmount = Number(selectedHeadAmount) || 0;

  // Already asked for on this head by requests still in progress. The server
  // counts the same amount, so several requests cannot over-book the head.
  const inProcessAmount = useMemo(
    () =>
      myRequests
        .filter(
          (r) =>
            r.status === "Pending" &&
            !r.fundBlocked &&
            r.signedPayload?.projectCode === formData.projectCode &&
            r.signedPayload?.fundHead === selectedHead,
        )
        .reduce(
          (total, r) => total + (Number(r.signedPayload?.requestedAmount) || 0),
          0,
        ),
    [myRequests, formData.projectCode, selectedHead],
  );

  const availableAmount = headAmount - inProcessAmount;

  // posts x maximum salary x duration (months). The server recalculates
  // this from the positions and rejects the request if it differs.
  const requestedAmount = useMemo(
    () =>
      Math.round(
        formData.positions.reduce(
          (total, p) =>
            total +
            (Number(p.numberOfPosts) || 0) *
              (Number(p.salaryEnd) || 0) *
              getDurationInMonths(p),
          0,
        ),
      ),
    [formData.positions],
  );

  const remainingBalance = availableAmount - requestedAmount;
  const isBudgetExceeded = requestedAmount > availableAmount;

  // ---------- Validation (all fields at once) ----------
  const allErrors = useMemo(() => {
    const errors = validateForm(formData, {
      projectData,
      isBudgetExceeded,
      keyStatus,
    });

    if (attachmentProblem) errors.attachment = attachmentProblem;

    return errors;
  }, [formData, projectData, isBudgetExceeded, keyStatus, attachmentProblem]);

  // Checks shown while typing, before the first submit
  const isLiveError = (key) => {
    const salary = key.match(/^positions\.(\d+)\.salary$/);
    const duration = key.match(/^positions\.(\d+)\.duration$/);

    if (key === "piWebsite") return formData.piWebsite.trim() !== "";
    if (key === "attachment") return Boolean(attachmentProblem);
    if (key === "privateKeyFile") return Boolean(formData.privateKeyFile);
    if (salary) {
      const p = formData.positions[Number(salary[1])] || {};
      return p.salaryStart !== "" && p.salaryEnd !== "";
    }
    if (duration) {
      return formData.positions[Number(duration[1])]?.durationValue !== "";
    }

    return false;
  };

  const errors = showAllErrors
    ? allErrors
    : Object.fromEntries(
        Object.entries(allErrors).filter(([key]) => isLiveError(key)),
      );

  const errorCount = Object.keys(allErrors).length;

  // ---------- Prefill from the approved project ----------
  useEffect(() => {
    if (!projectData) return;

    const sp = projectData.piSubmission?.signedPayload || {};
    const email = projectData.piSubmission?.submittedBy || "";

    setFormData((prev) => ({
      ...prev,
      projectTitle: sp.title || "",
      projectCode: projectData.rndDecision?.signedPayload?.projectCode || "",
      piName: sp.piName || "",
      piDepartment: sp.department || "",
      piEmail: email,
      submissionEmail: prev.submissionEmail || email,
      process,
      fundHead: selectedHead,
      fundHeadAmount: headAmount,
    }));
  }, [projectData, process, selectedHead, headAmount]);

  // ---------- Auto email subject (stops once the PI edits it) ----------
  useEffect(() => {
    if (subjectEdited.current) return;

    const agency = formData.sponsoringAgency?.replace(/\s+/g, "");
    const position = formData.positions[0]?.positionName?.replace(/\s+/g, "");

    const now = new Date();
    const month = now.toLocaleString("en-US", { month: "long" });
    const year = now.getFullYear();

    if (agency && position) {
      setFormData((prev) => ({
        ...prev,
        emailSubject: `${agency}-${month}-${year}-${position}`,
      }));
    }
  }, [formData.sponsoringAgency, formData.positions]);

  // ---------- Handlers ----------
  const handleChange = (e) => {
    const { name, value } = e.target;

    if (name === "emailSubject") subjectEdited.current = true;

    setFormData((prev) => ({ ...prev, [name]: value }));
  };

  const updatePosition = (index, patch) => {
    setFormData((prev) => ({
      ...prev,
      positions: prev.positions.map((p, i) =>
        i === index ? { ...p, ...patch } : p,
      ),
    }));
  };

  const handlePositionChange = (index, e) => {
    updatePosition(index, { [e.target.name]: e.target.value });
  };

  const handleArrayChange = (positionIndex, field, valueIndex, value) => {
    setFormData((prev) => ({
      ...prev,
      positions: prev.positions.map((p, i) =>
        i === positionIndex
          ? {
              ...p,
              [field]: p[field].map((v, j) => (j === valueIndex ? value : v)),
            }
          : p,
      ),
    }));
  };

  const addArrayField = (positionIndex, field) => {
    setFormData((prev) => ({
      ...prev,
      positions: prev.positions.map((p, i) =>
        i === positionIndex ? { ...p, [field]: [...p[field], ""] } : p,
      ),
    }));
  };

  const removeArrayField = (positionIndex, field, valueIndex) => {
    setFormData((prev) => ({
      ...prev,
      positions: prev.positions.map((p, i) =>
        i === positionIndex && p[field].length > 1
          ? { ...p, [field]: p[field].filter((_, j) => j !== valueIndex) }
          : p,
      ),
    }));
  };

  const addPosition = () => {
    setFormData((prev) => ({
      ...prev,
      positions: [...prev.positions, emptyPosition()],
    }));
  };

  const removePosition = (index) => {
    setFormData((prev) =>
      prev.positions.length > 1
        ? { ...prev, positions: prev.positions.filter((_, i) => i !== index) }
        : prev,
    );
  };

  const handleCommitteeChange = (index, value) => {
    setFormData((prev) => ({
      ...prev,
      committeeMembers: prev.committeeMembers.map((m, i) =>
        i === index ? value : m,
      ),
    }));
  };

  const addCommitteeMember = () => {
    setFormData((prev) => ({
      ...prev,
      committeeMembers: [...prev.committeeMembers, ""],
    }));
  };

  const removeCommitteeMember = (index) => {
    setFormData((prev) =>
      prev.committeeMembers.length > 1
        ? {
            ...prev,
            committeeMembers: prev.committeeMembers.filter(
              (_, i) => i !== index,
            ),
          }
        : prev,
    );
  };

  // Checks right away that the signing key belongs to this account, so a
  // wrong key is reported before anything is sent
  const handleKeyFileChange = async (e) => {
    const file = e.target.files[0] || null;
    const run = ++keyCheckRun.current;

    setFormData((prev) => ({ ...prev, privateKeyFile: file }));

    if (!file) {
      setKeyStatus("idle");
      return;
    }

    setKeyStatus("checking");

    let privateKey;
    try {
      privateKey = await importPrivateKey(await readPem(file));
    } catch {
      if (run === keyCheckRun.current) setKeyStatus("unreadable");
      return;
    }

    try {
      if (!publicKeyPem.current) {
        const res = await axiosInstance.get(`/api/my-public-key`);
        publicKeyPem.current = res.data.publicKey;
      }

      const matches = await keyMatchesPublicKey(
        privateKey,
        publicKeyPem.current,
      );

      if (run === keyCheckRun.current) {
        setKeyStatus(matches ? "valid" : "invalid");
      }
    } catch (err) {
      // Could not check (network etc.): the server still verifies on submit
      console.error(err);
      if (run === keyCheckRun.current) setKeyStatus("unchecked");
    }
  };

  const handleAttachmentChange = (e) => {
    const file = e.target.files[0];

    if (!file) {
      setAttachmentProblem("");
      setFormData((prev) => ({ ...prev, attachment: null }));
      return;
    }

    // Check the extension: Windows often gives .doc files no MIME type
    const problem = !/\.(doc|docx)$/i.test(file.name)
      ? "Only Word files (.doc or .docx) are allowed"
      : file.size > 5 * 1024 * 1024
        ? "File size should be less than 5MB"
        : "";

    setAttachmentProblem(problem);
    setFormData((prev) => ({ ...prev, attachment: problem ? null : file }));

    if (problem) e.target.value = "";
  };

  // ---------- Submit ----------
  const handleSubmit = async (e) => {
    e.preventDefault();

    if (submitting || keyStatus === "checking") return;

    if (errorCount > 0) {
      setShowAllErrors(true);

      // Bring the first problem into view once the errors are rendered
      setTimeout(() => {
        document
          .querySelector(".field-error")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 0);
      return;
    }

    setSubmitting(true);

    try {
      // Data that gets signed (no file objects)
      const { attachment, privateKeyFile, ...rest } = formData;

      const signedData = {
        ...rest,
        piWebsite: rest.piWebsite.trim(),
        positions: rest.positions.map((p) => ({
          ...p,
          duration: getDurationText(p),
        })),
        committeeMembers: rest.committeeMembers.filter((m) => m.trim() !== ""),
        projectId: projectData._id,
        requestedAmount,
      };

      // =========================
      // CREATE DIGITAL SIGNATURE
      // =========================
      const payload = canonicalPayload(signedData);

      const pem = await readPem(privateKeyFile);
      const privateKey = await importPrivateKey(pem);
      const signature = await signData(privateKey, payload);

      // =========================
      // CREATE FORMDATA
      // =========================
      const sendData = new FormData();

      sendData.append("payload", JSON.stringify(payload));
      sendData.append("signature", signature);
      sendData.append("attachment", attachment);

      // =========================
      // CREATE REQUEST
      // The server generates the advertisement and the approval letter
      // from the signed data in this same request
      // =========================
      // multipart header: the shared axios instance defaults to JSON, which
      // would turn the FormData into JSON and drop the Word file
      const res = await axiosInstance.post(
        `/api/recruitment/create-advertisement`,
        sendData,
        { headers: { "Content-Type": "multipart/form-data" } },
      );

      const data = res.data;

      alert("✅ PDFs generated & request sent to DRRD for verification");

      // Open generated PDFs
      if (data.advertisementUrl) window.open(data.advertisementUrl, "_blank");
      if (data.approvalLetterUrl) window.open(data.approvalLetterUrl, "_blank");

      await refreshProject?.();
      navigate("/my-recruitment-requests");
    } catch (err) {
      console.error(err);
      alert(
        err.response?.data?.message ||
          err.response?.data?.msg ||
          err.message ||
          "Server Error",
      );
    } finally {
      setSubmitting(false);
    }
  };

  const today = localDate();
  const submitDisabled =
    submitting || isBudgetExceeded || keyStatus === "checking";
  const keyStatusInfo = KEY_STATUS[keyStatus];

  return (
    <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-8">
      <div className="max-w-6xl mx-auto bg-white shadow-xl rounded-2xl p-4 sm:p-6 md:p-8">
        <h1 className="text-xl sm:text-2xl md:text-3xl font-bold mb-6 md:mb-8 text-center">
          Project Staff Recruitment Form
        </h1>

        {/* Problems with the project itself (not a single field) */}
        {errors.form && (
          <p
            role="alert"
            className="field-error mb-6 p-3 rounded-lg bg-red-50 border border-red-200 text-red-700"
          >
            {errors.form}
          </p>
        )}

        {/* noValidate: all problems are shown under the fields at once
            instead of the browser's one-at-a-time bubbles */}
        <form onSubmit={handleSubmit} noValidate className="space-y-10">
          {/* ========================= */}
          {/* PROJECT DETAILS */}
          {/* ========================= */}
          <div>
            <h2 className="text-xl font-semibold mb-4 border-b pb-2">
              Project Details
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="mh-requestDate">Date of Request</Label>
                <input
                  id="mh-requestDate"
                  type="date"
                  value={today}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div>
                <Label htmlFor="mh-projectTitle">Project Title</Label>
                <input
                  id="mh-projectTitle"
                  type="text"
                  value={formData.projectTitle}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div>
                <Label htmlFor="mh-projectCode">Project Code</Label>
                <input
                  id="mh-projectCode"
                  type="text"
                  value={formData.projectCode}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div>
                <Label htmlFor="mh-fundHead">Fund Head</Label>
                <input
                  id="mh-fundHead"
                  type="text"
                  value={formData.fundHead}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div className="md:col-span-2">
                <Label htmlFor="mh-sponsoringAgency">Sponsoring Agency</Label>
                <input
                  id="mh-sponsoringAgency"
                  type="text"
                  name="sponsoringAgency"
                  value={formData.sponsoringAgency}
                  onChange={handleChange}
                  placeholder="Enter Sponsoring Agency"
                  className={inputClass(errors.sponsoringAgency)}
                  {...errorProps("mh-sponsoringAgency", errors.sponsoringAgency)}
                />
                <FieldError
                  id="mh-sponsoringAgency"
                  message={errors.sponsoringAgency}
                />
                <p className="text-xs text-gray-500 mt-2">Suggested Agencies</p>
                <div className="flex flex-wrap gap-2 mt-2">
                  {AGENCIES.map((agency) => (
                    <button
                      key={agency}
                      type="button"
                      onClick={() =>
                        setFormData((prev) => ({
                          ...prev,
                          sponsoringAgency: agency,
                        }))
                      }
                      className={chipClass}
                    >
                      {agency}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* ========================= */}
          {/* PI DETAILS */}
          {/* ========================= */}
          <div>
            <h2 className="text-xl font-semibold mb-4 border-b pb-2">
              PI Details
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="mh-piName">PI Name</Label>
                <input
                  id="mh-piName"
                  type="text"
                  name="piName"
                  value={formData.piName}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div>
                <Label htmlFor="mh-piDesignation">PI Designation</Label>
                <input
                  id="mh-piDesignation"
                  type="text"
                  name="piDesignation"
                  placeholder="e.g. Associate Professor"
                  value={formData.piDesignation}
                  onChange={handleChange}
                  className={inputClass(errors.piDesignation)}
                  {...errorProps("mh-piDesignation", errors.piDesignation)}
                />
                <FieldError
                  id="mh-piDesignation"
                  message={errors.piDesignation}
                />
              </div>

              <div>
                <Label htmlFor="mh-officeAddress">Office Address</Label>
                <input
                  id="mh-officeAddress"
                  type="text"
                  name="officeAddress"
                  placeholder="Enter office Address"
                  value={formData.officeAddress}
                  onChange={handleChange}
                  className={inputClass(errors.officeAddress)}
                  {...errorProps("mh-officeAddress", errors.officeAddress)}
                />
                <FieldError
                  id="mh-officeAddress"
                  message={errors.officeAddress}
                />
              </div>

              <div>
                <Label htmlFor="mh-piDepartment">PI Department</Label>
                <input
                  id="mh-piDepartment"
                  type="text"
                  name="piDepartment"
                  value={formData.piDepartment}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div>
                <Label htmlFor="mh-piEmail">PI Email</Label>
                <input
                  id="mh-piEmail"
                  type="email"
                  name="piEmail"
                  value={formData.piEmail}
                  readOnly
                  className={readOnlyClass}
                />
              </div>

              <div>
                <Label htmlFor="mh-piWebsite">PI Website</Label>
                <input
                  id="mh-piWebsite"
                  type="url"
                  name="piWebsite"
                  placeholder="https://..."
                  value={formData.piWebsite}
                  onChange={handleChange}
                  className={inputClass(errors.piWebsite)}
                  {...errorProps("mh-piWebsite", errors.piWebsite)}
                />
                <FieldError id="mh-piWebsite" message={errors.piWebsite} />
              </div>
            </div>
          </div>

          {/* ========================= */}
          {/* POSITIONS */}
          {/* ========================= */}
          <div>
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4 border-b pb-2">
              <h2 className="text-lg sm:text-xl font-semibold">Positions</h2>

              <button
                type="button"
                onClick={addPosition}
                className="bg-blue-600 text-white px-4 py-2 rounded-lg w-full sm:w-auto"
              >
                + Add Position
              </button>
            </div>

            {formData.positions.map((position, positionIndex) => {
              const id = (field) => `mh-pos-${positionIndex}-${field}`;
              const error = (field) => errors[positionKey(positionIndex, field)];
              const onChange = (e) => handlePositionChange(positionIndex, e);

              return (
                <div
                  key={positionIndex}
                  className="border rounded-xl p-4 sm:p-6 mb-6 sm:mb-8 bg-gray-50"
                >
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="font-semibold text-gray-700">
                      Position {positionIndex + 1}
                    </h3>

                    {formData.positions.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removePosition(positionIndex)}
                        className="text-red-600 text-sm hover:underline"
                      >
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                    <div>
                      <Label htmlFor={id("positionName")}>Position Name</Label>
                      <input
                        id={id("positionName")}
                        type="text"
                        name="positionName"
                        placeholder="Enter Position Name"
                        value={position.positionName}
                        onChange={onChange}
                        className={inputClass(error("positionName"))}
                        {...errorProps(id("positionName"), error("positionName"))}
                      />
                      <FieldError
                        id={id("positionName")}
                        message={error("positionName")}
                      />
                      <p className="text-xs text-gray-500 mt-2">
                        Suggested Positions
                      </p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {POSITION_SUGGESTIONS.map((item) => (
                          <button
                            key={item}
                            type="button"
                            onClick={() =>
                              updatePosition(positionIndex, {
                                positionName: item,
                              })
                            }
                            className={chipClass}
                          >
                            {item}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <Label htmlFor={id("numberOfPosts")}>Number of Posts</Label>
                      <input
                        id={id("numberOfPosts")}
                        type="number"
                        min="1"
                        name="numberOfPosts"
                        placeholder="Enter Number of Posts"
                        value={position.numberOfPosts}
                        onChange={onChange}
                        className={inputClass(error("numberOfPosts"))}
                        {...errorProps(id("numberOfPosts"), error("numberOfPosts"))}
                      />
                      <FieldError
                        id={id("numberOfPosts")}
                        message={error("numberOfPosts")}
                      />
                    </div>

                    <div>
                      <Label htmlFor={id("ageLimit")}>Age Limit</Label>
                      <input
                        id={id("ageLimit")}
                        type="number"
                        min="18"
                        max="100"
                        step="1"
                        name="ageLimit"
                        placeholder="Enter Age Limit (years)"
                        value={position.ageLimit}
                        onChange={onChange}
                        className={inputClass(error("ageLimit"))}
                        {...errorProps(id("ageLimit"), error("ageLimit"))}
                      />
                      <FieldError
                        id={id("ageLimit")}
                        message={error("ageLimit")}
                      />
                    </div>

                    {/* Salary range: one error for the pair */}
                    <div>
                      <Label htmlFor={id("salaryStart")}>
                        Salary Range (per month)
                      </Label>
                      <div className="grid grid-cols-2 gap-4">
                        <input
                          id={id("salaryStart")}
                          type="number"
                          min="0"
                          name="salaryStart"
                          placeholder="Start Range"
                          aria-label="Salary start range"
                          value={position.salaryStart || ""}
                          onChange={onChange}
                          className={inputClass(error("salary"))}
                          {...errorProps(id("salary"), error("salary"))}
                        />

                        <input
                          id={id("salaryEnd")}
                          type="number"
                          min="0"
                          name="salaryEnd"
                          placeholder="End Range"
                          aria-label="Salary end range"
                          value={position.salaryEnd || ""}
                          onChange={onChange}
                          className={inputClass(error("salary"))}
                          {...errorProps(id("salary"), error("salary"))}
                        />
                      </div>
                      <FieldError id={id("salary")} message={error("salary")} />
                    </div>

                    {/* Duration: number + unit + extendable */}
                    <div>
                      <Label htmlFor={id("durationValue")}>Duration</Label>
                      <div className="grid grid-cols-2 gap-4">
                        <input
                          id={id("durationValue")}
                          type="number"
                          min="0"
                          step="any"
                          name="durationValue"
                          placeholder="e.g. 12"
                          value={position.durationValue}
                          onChange={onChange}
                          className={inputClass(error("duration"))}
                          {...errorProps(id("duration"), error("duration"))}
                        />

                        <select
                          id={id("durationUnit")}
                          name="durationUnit"
                          aria-label="Duration unit"
                          value={position.durationUnit}
                          onChange={onChange}
                          className={inputClass(false)}
                        >
                          {DURATION_UNITS.map((unit) => (
                            <option key={unit} value={unit}>
                              {unit}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label
                        htmlFor={id("extendable")}
                        className="flex items-center gap-2 mt-2 text-sm text-gray-700"
                      >
                        <input
                          id={id("extendable")}
                          type="checkbox"
                          checked={position.extendable}
                          onChange={(e) =>
                            updatePosition(positionIndex, {
                              extendable: e.target.checked,
                            })
                          }
                        />
                        Extendable
                      </label>

                      <FieldError
                        id={id("duration")}
                        message={error("duration")}
                      />
                      <p className="text-xs text-gray-500 mt-2">
                        Suggested Durations
                      </p>
                      <div className="flex flex-wrap gap-2 mt-2">
                        {DURATION_SUGGESTIONS.map((suggestion) => {
                          const text = getDurationText(suggestion);

                          return (
                            <button
                              key={text}
                              type="button"
                              onClick={() =>
                                updatePosition(positionIndex, suggestion)
                              }
                              className={chipClass}
                            >
                              {text}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  </div>

                  {/* ESSENTIAL + DESIRABLE QUALIFICATIONS */}
                  {QUALIFICATION_FIELDS.map(
                    ({ field, title, placeholder, addLabel }) => (
                      <fieldset key={field} className="mt-6">
                        <legend className="font-semibold mb-2">{title}</legend>

                        {position[field].map((item, index) => {
                          const itemId = id(`${field}-${index}`);
                          const itemError = error(`${field}.${index}`);

                          return (
                            <div key={index} className="mb-2">
                              <div className="flex gap-2">
                                <input
                                  id={itemId}
                                  type="text"
                                  value={item}
                                  placeholder={placeholder}
                                  aria-label={`${placeholder} ${index + 1}`}
                                  onChange={(e) =>
                                    handleArrayChange(
                                      positionIndex,
                                      field,
                                      index,
                                      e.target.value,
                                    )
                                  }
                                  className={inputClass(itemError)}
                                  {...errorProps(itemId, itemError)}
                                />

                                {position[field].length > 1 && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      removeArrayField(positionIndex, field, index)
                                    }
                                    className="px-3 text-red-600 border border-red-200 rounded-lg hover:bg-red-50"
                                    aria-label={`Remove ${placeholder} ${index + 1}`}
                                  >
                                    ✕
                                  </button>
                                )}
                              </div>
                              <FieldError id={itemId} message={itemError} />
                            </div>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => addArrayField(positionIndex, field)}
                          className="text-blue-600 text-sm"
                        >
                          {addLabel}
                        </button>
                      </fieldset>
                    ),
                  )}
                </div>
              );
            })}
          </div>

          {/* ========================= */}
          {/* FUND SUMMARY */}
          {/* ========================= */}
          <div className="bg-gray-50 border rounded-2xl p-5">
            <h3 className="text-lg font-semibold mb-1">Fund Summary</h3>
            <p className="text-sm text-gray-500 mb-4">
              Head: {formData.fundHead} · Estimated as posts × maximum salary ×
              duration (months)
            </p>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div className="bg-white rounded-xl p-4 shadow-sm border">
                <p className="text-sm text-gray-500">Available Fund</p>
                <p className="text-xl font-bold text-blue-600">
                  ₹{fmt(availableAmount)}
                </p>
                {inProcessAmount > 0 && (
                  <p className="text-xs text-gray-500 mt-1">
                    ₹{fmt(headAmount)} in head − ₹{fmt(inProcessAmount)} in
                    your other pending requests
                  </p>
                )}
              </div>

              <div className="bg-white rounded-xl p-4 shadow-sm border">
                <p className="text-sm text-gray-500">Requested Amount</p>
                <p className="text-xl font-bold text-orange-500">
                  ₹{fmt(requestedAmount)}
                </p>
              </div>

              <div className="bg-white rounded-xl p-4 shadow-sm border">
                <p className="text-sm text-gray-500">Remaining Balance</p>
                <p
                  className={`text-xl font-bold ${
                    remainingBalance < 0 ? "text-red-500" : "text-green-600"
                  }`}
                >
                  ₹{fmt(remainingBalance)}
                </p>
              </div>
            </div>

            {isBudgetExceeded && (
              <p className="field-error mt-4 text-red-500 font-medium">
                Requested amount exceeds available fund balance
              </p>
            )}
          </div>

          {/* ========================= */}
          {/* SUBMISSION DETAILS */}
          {/* ========================= */}
          <div>
            <h2 className="text-xl font-semibold mb-4 border-b pb-2">
              Submission & Interview
            </h2>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <Label htmlFor="mh-submissionEmail">Submission Email</Label>
                <input
                  id="mh-submissionEmail"
                  type="email"
                  name="submissionEmail"
                  placeholder="Submission Email"
                  value={formData.submissionEmail}
                  onChange={handleChange}
                  className={inputClass(errors.submissionEmail)}
                  {...errorProps("mh-submissionEmail", errors.submissionEmail)}
                />
                <FieldError
                  id="mh-submissionEmail"
                  message={errors.submissionEmail}
                />
              </div>

              <div>
                <Label htmlFor="mh-emailSubject">Subject-line of the email</Label>
                <input
                  id="mh-emailSubject"
                  type="text"
                  name="emailSubject"
                  placeholder="Email Subject"
                  value={formData.emailSubject}
                  onChange={handleChange}
                  className={inputClass(errors.emailSubject)}
                  {...errorProps("mh-emailSubject", errors.emailSubject)}
                />
                <FieldError
                  id="mh-emailSubject"
                  message={errors.emailSubject}
                />
              </div>

              <div>
                <Label htmlFor="mh-submissionDeadline">Submission Deadline</Label>
                <input
                  id="mh-submissionDeadline"
                  type="datetime-local"
                  min={localDateTime()}
                  name="submissionDeadline"
                  onFocus={showPicker}
                  value={formData.submissionDeadline}
                  onChange={handleChange}
                  className={inputClass(errors.submissionDeadline)}
                  {...errorProps(
                    "mh-submissionDeadline",
                    errors.submissionDeadline,
                  )}
                />
                <FieldError
                  id="mh-submissionDeadline"
                  message={errors.submissionDeadline}
                />
              </div>

              <div>
                <Label htmlFor="mh-interviewDate">Interview Date</Label>
                <input
                  id="mh-interviewDate"
                  type="date"
                  name="interviewDate"
                  min={formData.submissionDeadline?.slice(0, 10) || today}
                  onFocus={showPicker}
                  value={formData.interviewDate}
                  onChange={handleChange}
                  className={inputClass(errors.interviewDate)}
                  {...errorProps("mh-interviewDate", errors.interviewDate)}
                />
                <FieldError
                  id="mh-interviewDate"
                  message={errors.interviewDate}
                />
              </div>

              <div>
                <Label htmlFor="mh-interviewMode">Interview Mode</Label>
                <select
                  id="mh-interviewMode"
                  name="interviewMode"
                  value={formData.interviewMode}
                  onChange={handleChange}
                  className={inputClass(errors.interviewMode)}
                  {...errorProps("mh-interviewMode", errors.interviewMode)}
                >
                  <option value="">Select Interview Mode</option>
                  <option value="Online">Online</option>
                  <option value="Offline">Offline</option>
                  <option value="Hybrid">Hybrid</option>
                </select>
                <FieldError
                  id="mh-interviewMode"
                  message={errors.interviewMode}
                />
              </div>

              <div>
                <Label htmlFor="mh-venue">Venue</Label>
                <input
                  id="mh-venue"
                  type="text"
                  name="venue"
                  placeholder="Venue"
                  value={formData.venue}
                  onChange={handleChange}
                  className={inputClass(errors.venue)}
                  {...errorProps("mh-venue", errors.venue)}
                />
                <FieldError id="mh-venue" message={errors.venue} />
              </div>

              <div>
                <Label htmlFor="mh-reportingTime">Reporting Time</Label>
                <input
                  id="mh-reportingTime"
                  type="time"
                  name="reportingTime"
                  onFocus={showPicker}
                  value={formData.reportingTime}
                  onChange={handleChange}
                  className={inputClass(errors.reportingTime)}
                  {...errorProps("mh-reportingTime", errors.reportingTime)}
                />
                <FieldError
                  id="mh-reportingTime"
                  message={errors.reportingTime}
                />
              </div>
            </div>
          </div>

          {/* ========================= */}
          {/* COMMITTEE MEMBERS */}
          {/* ========================= */}
          <div role="group" aria-labelledby="mh-committee-title">
            <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4 border-b pb-2">
              <h2
                id="mh-committee-title"
                className="text-lg sm:text-xl font-semibold"
              >
                Committee Members
              </h2>

              <button
                type="button"
                onClick={addCommitteeMember}
                className="bg-green-600 text-white px-4 py-2 rounded-lg w-full sm:w-auto"
              >
                + Add Member
              </button>
            </div>

            {formData.committeeMembers.map((member, index) => {
              const memberId = `mh-committee-${index}`;
              const memberError = errors[`committeeMembers.${index}`];

              return (
                <div key={index} className="mb-3">
                  <div className="flex gap-2">
                    <input
                      id={memberId}
                      type="text"
                      value={member}
                      placeholder="Committee Member Name"
                      aria-label={`Committee member ${index + 1}`}
                      onChange={(e) =>
                        handleCommitteeChange(index, e.target.value)
                      }
                      className={inputClass(memberError)}
                      {...errorProps(memberId, memberError)}
                    />

                    {formData.committeeMembers.length > 1 && (
                      <button
                        type="button"
                        onClick={() => removeCommitteeMember(index)}
                        className="px-3 text-red-600 border border-red-200 rounded-lg hover:bg-red-50"
                        aria-label={`Remove committee member ${index + 1}`}
                      >
                        ✕
                      </button>
                    )}
                  </div>
                  <FieldError id={memberId} message={memberError} />
                </div>
              );
            })}
          </div>

          {/* ========================= */}
          {/* ATTACHMENT */}
          {/* ========================= */}
          <div>
            <Label htmlFor="mh-attachment">
              Upload Application Form (Word .doc / .docx)
            </Label>

            <input
              id="mh-attachment"
              type="file"
              accept={WORD_ACCEPT}
              onChange={handleAttachmentChange}
              className={fileInputClass(errors.attachment)}
              {...errorProps("mh-attachment", errors.attachment)}
            />

            <p className="text-xs text-gray-500 mt-1">Maximum size 5MB</p>
            <FieldError id="mh-attachment" message={errors.attachment} />
          </div>

          {/* ========================= */}
          {/* PRIVATE KEY */}
          {/* ========================= */}
          <div>
            <Label htmlFor="mh-privateKey">Upload Your Signing Key (.pem)</Label>

            <input
              id="mh-privateKey"
              type="file"
              accept=".pem"
              onChange={handleKeyFileChange}
              className={fileInputClass(errors.privateKeyFile)}
              {...errorProps("mh-privateKey", errors.privateKeyFile)}
            />

            <p className="text-xs text-gray-500 mt-1">
              Required for digital signature verification. The key is used in
              your browser only and is never uploaded.
            </p>

            {keyStatusInfo && !errors.privateKeyFile && (
              <p className={`text-sm mt-2 ${keyStatusInfo.color}`}>
                {keyStatusInfo.text}
              </p>
            )}
            <FieldError id="mh-privateKey" message={errors.privateKeyFile} />
          </div>

          {/* SUBMIT */}
          <div>
            {showAllErrors && errorCount > 0 && (
              <p role="alert" className="mb-3 text-red-600 font-medium">
                Please fix {errorCount} problem{errorCount > 1 ? "s" : ""}{" "}
                highlighted above.
              </p>
            )}

            <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
              <button
                type="submit"
                disabled={submitDisabled}
                className={`btn-primary ${
                  submitDisabled
                    ? "bg-gray-400 cursor-not-allowed"
                    : "bg-blue-700 hover:bg-blue-800"
                }`}
              >
                {submitting
                  ? "Submitting..."
                  : keyStatus === "checking"
                    ? "Checking key..."
                    : "Submit to DRRD"}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
