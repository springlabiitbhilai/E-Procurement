import { saveFile } from "../../utils/downloadFile";
import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { axiosInstance } from "../../config/api";
import BackButton from "../../components/BackButton";
import {
  inputClass,
  readOnlyClass,
  pickerClass,
  primaryBtn,
  outlineBtn,
  fileInputClass,
  openPicker,
  Section,
  Label,
  FieldError,
  FormPage,
  FormHeader,
  SubmitBar,
} from "../../components/form";
import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
  keyMatchesPublicKey,
} from "../../utils/digitalSignature";

// ======================================
// OFFER LETTER REQUEST (PHASE 2) - PI FORM
// 1. Fill the selection details (saved as a draft automatically)
// 2. Download the MoM, print it and get the committee's signatures
// 3. Come back any time, upload the signed MoM, sign and submit
// PI -> DRRD -> RND -> DRRD -> DORD -> DRRD -> RND (offer letters issued)
// ======================================

const DURATION_UNITS = ["Days", "Months", "Years"];
const INTERVIEW_TYPES = ["Offline (Walk-in)", "Online", "Hybrid"];

// How long after the last change the draft is saved (ms)
const AUTOSAVE_DELAY = 1200;

const emptyCandidate = () => ({
  name: "",
  position: "",
  salary: "",
  durationValue: "",
  durationUnit: "Months",
  email: "",
  contact: "",
});

const emptyForm = () => ({
  committeeMembers: [""],
  meetingDate: "",
  meetingTimeFrom: "",
  meetingTimeTo: "",
  meetingVenue: "",
  interviewDate: "",
  interviewType: INTERVIEW_TYPES[0],
  interviewVenue: "",
  interviewTimeFrom: "",
  interviewTimeTo: "",
  appliedText: "",
  appearedText: "",
  selectedCandidates: [emptyCandidate()],
});

// Same rule as the server: Days / 30, Years x 12
const durationInMonths = (c) => {
  const value = Number(c.durationValue);
  if (!(value > 0)) return 0;
  if (c.durationUnit === "Days") return value / 30;
  if (c.durationUnit === "Months") return value;
  if (c.durationUnit === "Years") return value * 12;
  return 0;
};

// salary x months for every selected candidate (the server checks it)
const computeTotalAmount = (candidates) =>
  Math.round(
    candidates.reduce(
      (total, c) => total + (Number(c.salary) || 0) * durationInMonths(c),
      0,
    ),
  );

// Text area with one name per line -> list of names
const toNames = (text) =>
  text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);

const formatAmount = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN")}`;

const formatDateTime = (value) =>
  value
    ? new Date(value).toLocaleString("en-GB", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "";

const isEmail = (value) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim());
// 10-digit Indian mobile number (starts with 6-9)
const isPhone = (value) => /^[6-9]\d{9}$/.test(value.trim());
// Letters, spaces, dots, apostrophes and hyphens (e.g. "Dr. A. K. D'Souza")
const isName = (value) => /^[A-Za-z][A-Za-z .'-]*$/.test(value.trim());

// Case/space-insensitive key for comparing names
const nameKey = (value) => value.trim().replace(/\s+/g, " ").toLowerCase();

// How many times each name occurs (by nameKey). Two candidates may share a
// name, so lists are compared by counts, not as sets.
const countNames = (values) =>
  values.reduce((counts, v) => {
    const k = nameKey(v);
    if (k) counts.set(k, (counts.get(k) || 0) + 1);
    return counts;
  }, new Map());

// Today as YYYY-MM-DD in local time (same format as <input type="date">)
const todayISO = () => new Date().toLocaleDateString("en-CA");

const MIN_VENUE_LENGTH = 3;

// Same object, whatever the key order
const sameData = (a, b) =>
  JSON.stringify(canonicalPayload(a)) === JSON.stringify(canonicalPayload(b));

// "From" and "To" time inputs side by side, each with its own label
const TimeRange = ({
  idPrefix,
  from,
  to,
  fromName,
  toName,
  error,
  onChange,
}) => (
  <div className="grid grid-cols-2 gap-2">
    {[
      ["From", fromName, from],
      ["To", toName, to],
    ].map(([label, name, value]) => (
      <div key={name}>
        <label
          htmlFor={`${idPrefix}-${label}`}
          className="block text-xs text-gray-500 mb-0.5"
        >
          {label}
        </label>
        <input
          id={`${idPrefix}-${label}`}
          type="time"
          name={name}
          value={value}
          onChange={onChange}
          onClick={openPicker}
          className={pickerClass(error)}
        />
      </div>
    ))}
  </div>
);

// Result of checking the signing key against the account's public key
const KEY_STATUS = {
  checking: { text: "Checking signing key...", color: "text-gray-500" },
  valid: {
    text: "✓ Signing key matches your account",
    color: "text-green-700",
  },
  unchecked: {
    text: "Could not check the key now; it will be verified on submit",
    color: "text-amber-700",
  },
};

export default function OfferLetterRequestForm() {
  const { recruitmentId } = useParams();
  const navigate = useNavigate();

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [advertisement, setAdvertisement] = useState(null);
  const [existingRequest, setExistingRequest] = useState(null);

  const [form, setForm] = useState(emptyForm);

  // What the last downloaded MoM contained (from the server draft)
  const [momSnapshot, setMomSnapshot] = useState(null);
  const [momDownloadedAt, setMomDownloadedAt] = useState(null);

  // Draft auto-save: "" | "saving" | "saved" | "error"
  const [draftState, setDraftState] = useState("");
  const [draftSavedAt, setDraftSavedAt] = useState(null);
  const draftReady = useRef(false);

  const [momFile, setMomFile] = useState(null);
  const [momProblem, setMomProblem] = useState("");
  const [privateKeyFile, setPrivateKeyFile] = useState(null);
  const [keyStatus, setKeyStatus] = useState("idle");
  const keyCheckRun = useRef(0);
  const publicKeyPem = useRef(null);

  // Which errors are shown: "" (only live ones), "form" (after a download
  // attempt), "submit" (after a submit attempt: everything)
  const [shownErrors, setShownErrors] = useState("");
  const [busy, setBusy] = useState(""); // "", "mom", "letter", "submit"

  // ---------- Load the advertisement and the PI's draft ----------
  useEffect(() => {
    axiosInstance
      .get(`/api/offers/source/${recruitmentId}`)
      .then((res) => {
        const {
          advertisement: ad,
          existingRequest: existing,
          draft,
        } = res.data;

        setAdvertisement(ad);
        setExistingRequest(existing);

        // Committee from the advertisement (phase 1); the PI is the Chair
        const piKey = (ad.piName || "").trim().toLowerCase();
        const committee = [
          ad.piName || "",
          ...(ad.committeeMembers || []).filter(
            (name) => name.trim().toLowerCase() !== piKey,
          ),
        ];

        if (draft?.draftForm) {
          // Continue where the PI left off; the Chair is always the PI
          const saved = { ...emptyForm(), ...draft.draftForm };
          saved.committeeMembers = [
            ad.piName || "",
            ...(saved.committeeMembers || []).slice(1),
          ];
          setForm(saved);
          setDraftSavedAt(draft.updatedAt);
          setDraftState("saved");
        } else {
          setForm((prev) => ({ ...prev, committeeMembers: committee }));
        }

        setMomSnapshot(draft?.momSnapshot || null);
        setMomDownloadedAt(draft?.momDownloadedAt || null);
      })
      .catch((err) =>
        setLoadError(
          err.response?.data?.message || "Could not load the advertisement",
        ),
      )
      .finally(() => setLoading(false));
  }, [recruitmentId]);

  // ---------- Auto-save the draft a moment after each change ----------
  useEffect(() => {
    if (!advertisement || existingRequest) return;

    // Skip the save right after loading
    if (!draftReady.current) {
      draftReady.current = true;
      return;
    }

    setDraftState("saving");

    const timer = setTimeout(() => {
      axiosInstance
        .put(`/api/offers/draft`, { recruitmentId, form })
        .then((res) => {
          setDraftSavedAt(res.data.savedAt);
          setDraftState("saved");
        })
        .catch((err) => {
          console.error(err);
          setDraftState("error");
        });
    }, AUTOSAVE_DELAY);

    return () => clearTimeout(timer);
  }, [form, advertisement, existingRequest, recruitmentId]);

  // ---------- Derived values ----------
  const applied = toNames(form.appliedText);
  const appeared = toNames(form.appearedText);
  const selected = form.selectedCandidates;
  const approvedAmount = Number(advertisement?.approvedAmount) || 0;

  const totalAmount = useMemo(() => computeTotalAmount(selected), [selected]);

  // Selected per position vs advertised posts
  const postUsage = (advertisement?.positions || []).map((p) => ({
    ...p,
    selected: selected.filter((c) => c.position === p.positionName).length,
  }));

  // The data that goes into the PDFs and gets signed
  const buildPayload = () => ({
    recruitmentId: advertisement.recruitmentId,
    projectCode: advertisement.projectCode,
    projectTitle: advertisement.projectTitle,
    fundingAgency: advertisement.fundingAgency,
    piName: advertisement.piName,
    piDepartment: advertisement.piDepartment,
    fundHead: advertisement.fundHead,
    committeeMembers: form.committeeMembers
      .map((m) => m.trim())
      .filter(Boolean),
    meetingDate: form.meetingDate,
    meetingTimeFrom: form.meetingTimeFrom,
    meetingTimeTo: form.meetingTimeTo,
    meetingVenue: form.meetingVenue.trim(),
    interviewDate: form.interviewDate,
    interviewType: form.interviewType,
    interviewVenue: form.interviewVenue.trim(),
    interviewTimeFrom: form.interviewTimeFrom,
    interviewTimeTo: form.interviewTimeTo,
    appliedCandidates: applied,
    appearedCandidates: appeared,
    selectedCandidates: selected.map((c) => ({
      name: c.name.trim(),
      position: c.position,
      salary: Number(c.salary),
      durationValue: Number(c.durationValue),
      durationUnit: c.durationUnit,
      email: c.email.trim(),
      contact: c.contact.trim(),
    })),
    totalAmount,
  });

  // Details changed since the MoM was printed: the signed paper would no
  // longer match (the server refuses it too)
  const momChanged =
    Boolean(advertisement && momSnapshot) &&
    !sameData(buildPayload(), momSnapshot);

  // ---------- Validation: { fieldKey: message } (same rules as the server) ----------
  const formErrors = useMemo(() => {
    const e = {};
    const today = todayISO();

    // ----- Committee -----
    const seenMembers = new Set();
    form.committeeMembers.forEach((m, i) => {
      const k = nameKey(m);
      if (i > 0 && !k) e[`committee.${i}`] = "Enter a name or remove the row";
      else if (i > 0 && !isName(m))
        e[`committee.${i}`] = "Name can contain letters, spaces and . ' - only";
      else if (k && seenMembers.has(k))
        e[`committee.${i}`] = "This member is already in the committee";
      if (k) seenMembers.add(k);
    });
    if (form.committeeMembers.filter((m) => m.trim()).length < 2) {
      e.committee = "Add at least one committee member besides the Chair";
    }

    // ----- Meeting (held on or after the interview) -----
    if (!form.meetingDate) e.meetingDate = "Enter the meeting date";
    else if (form.meetingDate > today)
      e.meetingDate = "Meeting date cannot be in the future";
    else if (form.interviewDate && form.meetingDate < form.interviewDate)
      e.meetingDate = "Meeting must be on or after the interview date";
    if (!form.meetingTimeFrom || !form.meetingTimeTo) {
      e.meetingTime = "Enter the meeting start and end time";
    } else if (form.meetingTimeTo <= form.meetingTimeFrom) {
      e.meetingTime = "End time must be after the start time";
    }
    if (!form.meetingVenue.trim()) e.meetingVenue = "Enter the meeting venue";
    else if (form.meetingVenue.trim().length < MIN_VENUE_LENGTH)
      e.meetingVenue = "Venue is too short";

    // ----- Interview (comes first, then the committee meeting) -----
    if (!form.interviewDate) e.interviewDate = "Enter the interview date";
    else if (form.interviewDate > today)
      e.interviewDate = "Interview date cannot be in the future";
    if (!form.interviewTimeFrom || !form.interviewTimeTo) {
      e.interviewTime = "Enter the interview start and end time";
    } else if (form.interviewTimeTo <= form.interviewTimeFrom) {
      e.interviewTime = "End time must be after the start time";
    }
    if (!form.interviewVenue.trim())
      e.interviewVenue = "Enter the interview venue";
    else if (form.interviewVenue.trim().length < MIN_VENUE_LENGTH)
      e.interviewVenue = "Venue is too short";

    // ----- Applied / appeared lists -----
    // Two candidates may have the same name, so names may repeat; a name
    // just can't appear (or be selected) more times than it was applied
    // (or appeared).
    const appliedCounts = countNames(applied);
    const appearedCounts = countNames(appeared);

    if (!applied.length) e.applied = "Add the candidates who applied";

    const notApplied = appeared.find((n) => !appliedCounts.has(nameKey(n)));
    const tooOften = [...appearedCounts].find(
      ([k, n]) => n > (appliedCounts.get(k) || 0),
    );
    if (!appeared.length) {
      e.appeared = "Add the candidates who appeared";
    } else if (appeared.length > applied.length) {
      e.appeared = "More candidates appeared than applied";
    } else if (notApplied) {
      e.appeared = `"${notApplied}" is not in the applied list`;
    } else if (tooOften) {
      const name = appeared.find((n) => nameKey(n) === tooOften[0]);
      e.appeared = `"${name}" is listed more times than in the applied list`;
    }

    // ----- Selected candidates -----
    const selectedCounts = new Map();
    const seenEmails = new Set();
    selected.forEach((c, i) => {
      const key = (field) => `cand.${i}.${field}`;
      const k = nameKey(c.name);
      const salary = Number(c.salary);
      const advertised = advertisement?.positions?.find(
        (p) => p.positionName === c.position,
      );

      const timesSelected = (selectedCounts.get(k) || 0) + 1;
      if (k) selectedCounts.set(k, timesSelected);

      if (!k) e[key("name")] = "Choose the candidate";
      else if (!isName(c.name))
        e[key("name")] = "Name can contain letters, spaces and . ' - only";
      else if (appeared.length && !appearedCounts.has(k)) {
        e[key("name")] = "Candidate is not in the appeared list";
      } else if (appeared.length && timesSelected > appearedCounts.get(k)) {
        e[key("name")] = "This candidate is already selected";
      }

      if (!c.position) e[key("position")] = "Choose the position";

      if (!(salary > 0)) e[key("salary")] = "Enter the salary";
      else if (!Number.isInteger(salary))
        e[key("salary")] = "Salary must be a whole number";

      if (!(durationInMonths(c) > 0)) e[key("duration")] = "Enter the duration";
      else if (
        advertised &&
        durationInMonths(c) > durationInMonths(advertised)
      ) {
        e[key("duration")] =
          `Cannot exceed the advertised ${advertised.durationValue} ${advertised.durationUnit}`;
      }

      const email = c.email.trim().toLowerCase();
      if (!isEmail(c.email)) e[key("email")] = "Enter a valid email";
      else if (seenEmails.has(email))
        e[key("email")] = "Email already used for another candidate";
      if (email) seenEmails.add(email);

      if (!isPhone(c.contact))
        e[key("contact")] = "Enter a 10-digit mobile number";
    });

    if (appeared.length && selected.length > appeared.length) {
      e.posts = "More candidates selected than appeared";
    }

    const over = postUsage.find((p) => p.selected > p.numberOfPosts);
    if (over) {
      e.posts = `Only ${over.numberOfPosts} post(s) were advertised for ${over.positionName}`;
    }

    if (totalAmount > approvedAmount) {
      e.total = `Total exceeds the amount approved in phase 1 (${formatAmount(approvedAmount)})`;
    }

    return e;
  }, [
    form,
    applied,
    appeared,
    selected,
    postUsage,
    totalAmount,
    approvedAmount,
    advertisement,
  ]);

  // Extra checks only needed for submitting
  const submitErrors = useMemo(() => {
    const e = { ...formErrors };

    if (!momSnapshot) {
      e.print = "Download the MoM and get it signed by the committee first";
    } else if (momChanged) {
      e.print =
        "Details changed after the MoM was downloaded. Download it again and get it signed.";
    }

    if (!momFile)
      e.mom =
        momProblem || "Upload the MoM signed by the selection committee (PDF)";
    if (!privateKeyFile) e.key = "Upload your signing key (.pem)";
    else if (keyStatus === "invalid")
      e.key = "This signing key does not belong to your account";
    else if (keyStatus === "unreadable")
      e.key = "This file is not a valid signing key";

    return e;
  }, [
    formErrors,
    momSnapshot,
    momChanged,
    momFile,
    momProblem,
    privateKeyFile,
    keyStatus,
  ]);

  // Problems that are worth showing before any attempt
  const liveErrors = {
    ...(formErrors.posts && { posts: formErrors.posts }),
    ...(formErrors.total && { total: formErrors.total }),
    ...(momChanged && { print: submitErrors.print }),
    ...(momProblem && { mom: momProblem }),
    ...(submitErrors.key && privateKeyFile && { key: submitErrors.key }),
  };

  const errors =
    shownErrors === "submit"
      ? submitErrors
      : shownErrors === "form"
        ? { ...liveErrors, ...formErrors }
        : liveErrors;

  const errorCount = Object.keys(
    shownErrors === "submit" ? submitErrors : formErrors,
  ).length;

  // Bring the first problem into view once the errors are rendered
  const showProblems = (which) => {
    setShownErrors(which);
    setTimeout(() => {
      document
        .querySelector(".field-error")
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 0);
  };

  // ---------- Handlers ----------
  const setField = (name, value) =>
    setForm((prev) => ({ ...prev, [name]: value }));

  const handleChange = (e) => setField(e.target.name, e.target.value);

  const updateCommittee = (index, value) =>
    setField(
      "committeeMembers",
      form.committeeMembers.map((m, i) => (i === index ? value : m)),
    );

  const updateCandidate = (index, patch) =>
    setField(
      "selectedCandidates",
      selected.map((c, i) => (i === index ? { ...c, ...patch } : c)),
    );

  const handleMomChange = (e) => {
    const file = e.target.files[0] || null;

    const problem = !file
      ? ""
      : !/\.pdf$/i.test(file.name)
        ? "The signed MoM must be a PDF file"
        : file.size > 5 * 1024 * 1024
          ? "File size should be less than 5MB"
          : "";

    setMomProblem(problem);
    setMomFile(problem ? null : file);
    if (problem) e.target.value = "";
  };

  // Checks right away that the signing key belongs to this account
  const handleKeyFileChange = async (e) => {
    const file = e.target.files[0] || null;
    const run = ++keyCheckRun.current;

    setPrivateKeyFile(file);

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

      if (run === keyCheckRun.current)
        setKeyStatus(matches ? "valid" : "invalid");
    } catch (err) {
      console.error(err);
      if (run === keyCheckRun.current) setKeyStatus("unchecked");
    }
  };

  // MoM (for the committee's signatures) or request letter, for printing
  const downloadPdf = async (doc) => {
    if (Object.keys(formErrors).length) {
      showProblems("form");
      return;
    }

    try {
      setBusy(doc);

      const payload = buildPayload();
      const res = await axiosInstance.post(
        `/api/offers/preview/${doc}`,
        payload,
        {
          responseType: "blob",
        },
      );

      // The server recorded this MoM in the draft
      if (doc === "mom") {
        setMomSnapshot(payload);
        setMomDownloadedAt(new Date().toISOString());
      }

      saveFile(
        res.data,
        `${doc === "mom" ? "MoM" : "Offer-Request-Letter"}-${payload.projectCode || "draft"}`,
      );
    } catch (err) {
      console.error(err);
      // Error responses come back as a Blob because of responseType
      let message = "Could not generate the PDF";
      try {
        message = JSON.parse(await err.response.data.text()).message || message;
      } catch {
        // keep the default message
      }
      alert(message);
    } finally {
      setBusy("");
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();

    if (busy || keyStatus === "checking") return;

    if (Object.keys(submitErrors).length) {
      showProblems("submit");
      return;
    }

    try {
      setBusy("submit");

      const payload = canonicalPayload({
        ...buildPayload(),
        timestamp: new Date().toISOString(),
      });

      const privateKey = await importPrivateKey(await readPem(privateKeyFile));
      const signature = await signData(privateKey, payload);

      const sendData = new FormData();
      sendData.append("payload", JSON.stringify(payload));
      sendData.append("signature", signature);
      sendData.append("mom", momFile);

      // multipart header: the shared axios instance defaults to JSON
      await axiosInstance.post(`/api/offers`, sendData, {
        headers: { "Content-Type": "multipart/form-data" },
      });

      alert("✅ Offer letter request sent to DRRD for verification");
      navigate("/my-offer-requests");
    } catch (err) {
      console.error(err);
      alert(err.response?.data?.message || err.message || "Submission failed");
    } finally {
      setBusy("");
    }
  };

  // ---------- Render ----------
  if (loading)
    return (
      <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-8">
        <BackButton />
        <p className="text-gray-700">Loading...</p>
      </div>
    );

  if (loadError) {
    return (
      <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-8">
        <BackButton />
        <p className="bg-red-100 text-red-700 p-4 rounded-lg">{loadError}</p>
      </div>
    );
  }

  if (existingRequest) {
    return (
      <div className="min-h-screen bg-[#d6e3da] p-4 sm:p-6 md:p-8">
        <BackButton />
        <div className="bg-white rounded-2xl shadow p-6 max-w-xl">
          <p className="text-gray-800">
            An offer letter request has already been submitted for this
            advertisement.
          </p>
          <button
            onClick={() => navigate("/my-offer-requests")}
            className="btn-primary mt-4"
          >
            View My Offer Requests
          </button>
        </div>
      </div>
    );
  }

  const ad = advertisement;

  // Choices for a selected candidate's name: everyone who appeared, once
  // per name. A name is "taken" when the other selected candidates already
  // use it as many times as it appeared (two people can share a name).
  const nameOptions = (index) => {
    const counts = countNames(appeared);
    const usedElsewhere = countNames(
      selected.filter((_, i) => i !== index).map((c) => c.name),
    );
    const options = [...counts].map(([key, count]) => ({
      key,
      count,
      name: appeared.find((n) => nameKey(n) === key).trim(),
      taken: (usedElsewhere.get(key) || 0) >= count,
    }));
    // keep a name saved earlier visible even if it is no longer in the list
    const current = selected[index]?.name?.trim();
    if (current && !counts.has(nameKey(current))) {
      options.unshift({ key: `saved:${current}`, name: current, count: 1, taken: false });
    }
    return options;
  };

  // Values filled in automatically (from the advertisement) get this tint
  const autoFilledClass = `${readOnlyClass.replace(
    "border-gray-200 bg-gray-50 text-gray-600",
    "",
  )} border-sky-300 bg-sky-50 text-sky-900`;
  const autoEditableClass = (error) =>
    error ? inputClass(error) : `${inputClass(false)} !bg-sky-50 !border-sky-300`;
  const isFromAd = (member) =>
    Boolean(member.trim()) &&
    (ad?.committeeMembers || []).some((m) => nameKey(m || "") === nameKey(member));
  const isAdvertisedDuration = (c) => {
    const p = ad?.positions?.find((x) => x.positionName === c.position);
    return Boolean(p) && String(p.durationValue) === String(c.durationValue) && p.durationUnit === c.durationUnit;
  };
  const keyInfo = KEY_STATUS[keyStatus];

  return (
    <FormPage>
      <BackButton />
      <FormHeader
        title="Minutes of the Meeting Form"
        description="Fill the selection details, download the MoM for the committee's signatures, then upload the signed MoM and submit."
        steps={[
          ["Fill the details", "Saved automatically"],
          ["Print the MoM", "Get committee signatures"],
          ["Upload & sign", "Submit to DRRD"],
        ]}
        status={
          /* Draft status: the PI can leave and come back later */
          draftState && (
            <span
              className={`shrink-0 inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium border ${
                draftState === "error"
                  ? "bg-red-50 border-red-200 text-red-700"
                  : "bg-[#eef4f1] border-[#aec3b0] text-[#124559]"
              }`}
            >
              <span
                className={`h-2 w-2 rounded-full ${
                  draftState === "saving"
                    ? "bg-amber-400 animate-pulse"
                    : draftState === "saved"
                      ? "bg-green-600"
                      : "bg-red-500"
                }`}
              />
              {draftState === "saving" && "Saving draft..."}
              {draftState === "saved" &&
                `Draft saved ${formatDateTime(draftSavedAt)}`}
              {draftState === "error" && "Could not save the draft"}
            </span>
          )
        }
      />

      <form onSubmit={handleSubmit} noValidate className="space-y-6">
        <p className="flex items-center gap-2 text-sm text-gray-600">
          <span className="inline-block h-4 w-6 rounded border border-sky-300 bg-sky-50" />
          Blue fields are filled in automatically from the advertisement. Editable ones can still be changed.
        </p>

        {/* PROJECT (from the published advertisement) */}
        <Section
          title="Project Details"
          description="From the published advertisement"
        >
          <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-6 gap-y-4 rounded-lg border border-sky-300 bg-sky-50 p-4">
            {[
              ["Project Code", ad.projectCode],
              ["Project Topic", ad.projectTitle, "sm:col-span-2"],
              ["Funding Agency", ad.fundingAgency],
              ["PI", ad.piName],
              ["Approved in phase 1", formatAmount(approvedAmount)],
            ].map(([label, value, span]) => (
              <div key={label} className={span || ""}>
                <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                  {label}
                </dt>
                <dd className="mt-1 text-sm font-medium text-gray-800 break-words">
                  {value || "—"}
                </dd>
              </div>
            ))}
            <div className="sm:col-span-2 lg:col-span-3">
              <dt className="text-xs font-medium uppercase tracking-wide text-gray-500">
                Advertised Posts
              </dt>
              <dd className="mt-1.5 flex flex-wrap gap-2">
                {ad.positions.map((p) => (
                  <span
                    key={p.positionName}
                    className="rounded-full bg-[#eef4f1] border border-[#aec3b0] px-3 py-1 text-xs font-medium text-[#124559]"
                  >
                    {p.positionName} × {p.numberOfPosts}
                  </span>
                ))}
              </dd>
            </div>
          </dl>
        </Section>

        {/* COMMITTEE: from the advertisement; the PI is the Chair */}
        <Section
          title="Selection Committee"
          description="The PI chairs the committee"
        >
          {form.committeeMembers.map((member, index) => (
            <div key={index} className="mb-3">
              <div className="flex gap-2 items-center">
                <input
                  type="text"
                  value={member}
                  readOnly={index === 0}
                  placeholder="Member name"
                  aria-label={
                    index === 0 ? "Chair (PI)" : `Committee member ${index + 1}`
                  }
                  onChange={(e) => updateCommittee(index, e.target.value)}
                  className={
                    index === 0
                      ? autoFilledClass
                      : isFromAd(member)
                        ? autoEditableClass(errors[`committee.${index}`])
                        : inputClass(errors[`committee.${index}`])
                  }
                />
                {index === 0 && (
                  <span className="px-3 py-1 rounded-full bg-[#eef4f1] border border-[#aec3b0] text-[#124559] text-xs font-semibold whitespace-nowrap">
                    Chair (PI)
                  </span>
                )}
                {index > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      setField(
                        "committeeMembers",
                        form.committeeMembers.filter((_, i) => i !== index),
                      )
                    }
                    className="h-10 w-10 shrink-0 flex items-center justify-center text-red-600 border border-red-200 rounded-lg hover:bg-red-50 hover:border-red-300 transition"
                    aria-label={`Remove committee member ${index + 1}`}
                  >
                    ✕
                  </button>
                )}
              </div>
              <FieldError message={errors[`committee.${index}`]} />
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              setField("committeeMembers", [...form.committeeMembers, ""])
            }
            className={`${outlineBtn} mt-1`}
          >
            + Add Member
          </button>
          <FieldError message={errors.committee} />
        </Section>

        {/* MEETING + INTERVIEW */}
        <Section
          title="Interview & Meeting"
          description="When and where the candidates were interviewed, then when the committee met"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="of-interviewDate">Date of Interview</Label>
              <input
                id="of-interviewDate"
                type="date"
                name="interviewDate"
                max={todayISO()}
                value={form.interviewDate}
                onChange={handleChange}
                onClick={openPicker}
                className={`${inputClass(errors.interviewDate)} cursor-pointer`}
              />
              <FieldError message={errors.interviewDate} />
            </div>

            <div>
              <Label htmlFor="of-interviewType">Interview Type</Label>
              <select
                id="of-interviewType"
                name="interviewType"
                value={form.interviewType}
                onChange={handleChange}
                className={inputClass(false)}
              >
                {INTERVIEW_TYPES.map((type) => (
                  <option key={type} value={type}>
                    {type}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <Label htmlFor="of-interviewVenue">Interview Venue</Label>
              <input
                id="of-interviewVenue"
                type="text"
                name="interviewVenue"
                placeholder="e.g. 112, ED1, IIT Bhilai"
                value={form.interviewVenue}
                onChange={handleChange}
                className={inputClass(errors.interviewVenue)}
              />
              <FieldError message={errors.interviewVenue} />
            </div>

            <div>
              <p className="block text-sm font-medium mb-1 text-gray-700">
                Interview Time
              </p>
              <TimeRange
                idPrefix="of-interviewTime"
                from={form.interviewTimeFrom}
                to={form.interviewTimeTo}
                fromName="interviewTimeFrom"
                toName="interviewTimeTo"
                error={errors.interviewTime}
                onChange={handleChange}
              />
              <FieldError message={errors.interviewTime} />
            </div>

            <div className="md:col-span-2 border-t border-gray-200 pt-4">
              <p className="text-sm font-semibold text-[#124559]">
                Committee meeting
              </p>
            </div>

            <div>
              <Label htmlFor="of-meetingDate">Meeting Date</Label>
              <input
                id="of-meetingDate"
                type="date"
                name="meetingDate"
                min={form.interviewDate || undefined}
                max={todayISO()}
                value={form.meetingDate}
                onChange={handleChange}
                onClick={openPicker}
                className={`${inputClass(errors.meetingDate)} cursor-pointer`}
              />
              <FieldError message={errors.meetingDate} />
            </div>

            <div>
              <p className="block text-sm font-medium mb-1 text-gray-700">
                Meeting Time
              </p>
              <TimeRange
                idPrefix="of-meetingTime"
                from={form.meetingTimeFrom}
                to={form.meetingTimeTo}
                fromName="meetingTimeFrom"
                toName="meetingTimeTo"
                error={errors.meetingTime}
                onChange={handleChange}
              />
              <FieldError message={errors.meetingTime} />
            </div>

            <div className="md:col-span-2">
              <Label htmlFor="of-meetingVenue">Meeting Venue</Label>
              <input
                id="of-meetingVenue"
                type="text"
                name="meetingVenue"
                placeholder="e.g. 112, ED1, IIT Bhilai"
                value={form.meetingVenue}
                onChange={handleChange}
                className={inputClass(errors.meetingVenue)}
              />
              <FieldError message={errors.meetingVenue} />
            </div>
          </div>
        </Section>

        {/* APPLIED + APPEARED */}
        <Section
          title="Candidates"
          description="One name per line. Everyone who appeared must be in the applied list."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <Label htmlFor="of-applied">
                Applied candidates{" "}
                <span className="ml-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                  {applied.length}
                </span>
              </Label>
              <textarea
                id="of-applied"
                rows={10}
                value={form.appliedText}
                onChange={(e) => setField("appliedText", e.target.value)}
                className={inputClass(errors.applied)}
              />
              <FieldError message={errors.applied} />
            </div>

            <div>
              <Label htmlFor="of-appeared">
                Appeared for interview{" "}
                <span className="ml-1 rounded-full bg-gray-100 px-2 py-0.5 text-xs text-gray-600">
                  {appeared.length}
                </span>
              </Label>
              <textarea
                id="of-appeared"
                rows={10}
                value={form.appearedText}
                onChange={(e) => setField("appearedText", e.target.value)}
                className={inputClass(errors.appeared)}
              />
              <FieldError message={errors.appeared} />
            </div>
          </div>
        </Section>

        {/* SELECTED */}
        <Section
          title="Selected Candidates"
          description="Recommended by the committee"
        >
          <div className="flex flex-wrap gap-3 text-sm">
            {postUsage.map((p) => (
              <span
                key={p.positionName}
                className={`px-3 py-1 rounded-full border text-xs font-medium ${
                  p.selected > p.numberOfPosts
                    ? "bg-red-50 border-red-300 text-red-700"
                    : "bg-[#eef4f1] border-[#aec3b0] text-[#124559]"
                }`}
              >
                {p.positionName}: {p.selected} / {p.numberOfPosts} posts
              </span>
            ))}
          </div>
          <FieldError message={errors.posts} />

          {appeared.length === 0 && (
            <p className="mt-3 text-sm text-amber-700">
              Fill in "Appeared for interview" above to choose the selected candidates.
            </p>
          )}

          <div className="mt-4">
            {selected.map((c, index) => {
              const err = (field) => errors[`cand.${index}.${field}`];
              const amount = Math.round(
                (Number(c.salary) || 0) * durationInMonths(c),
              );

              return (
                <div
                  key={index}
                  className="border border-gray-200 border-l-4 border-l-[#598392] rounded-xl p-4 sm:p-5 mb-4 bg-[#f8faf9]"
                >
                  <div className="flex justify-between items-center mb-4">
                    <h3 className="font-semibold text-[#124559]">
                      Candidate {index + 1}
                      {c.name.trim() && (
                        <span className="font-normal text-gray-500">
                          {" "}
                          — {c.name.trim()}
                        </span>
                      )}
                    </h3>
                    {selected.length > 1 && (
                      <button
                        type="button"
                        onClick={() =>
                          setField(
                            "selectedCandidates",
                            selected.filter((_, i) => i !== index),
                          )
                        }
                        className="text-red-600 text-sm font-medium px-2 py-1 rounded-md hover:bg-red-50 transition"
                      >
                        Remove
                      </button>
                    )}
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div>
                      <Label htmlFor={`of-c${index}-name`}>Name</Label>
                      <select
                        id={`of-c${index}-name`}
                        value={c.name}
                        onChange={(e) =>
                          updateCandidate(index, { name: e.target.value })
                        }
                        className={inputClass(err("name"))}
                      >
                        <option value="">Select candidate</option>
                        {nameOptions(index).map((o) => (
                          <option key={o.key} value={o.name} disabled={o.taken}>
                            {o.name}
                            {o.count > 1 ? ` (${o.count} candidates)` : ""}
                            {o.taken ? " — already selected" : ""}
                          </option>
                        ))}
                      </select>
                      <FieldError message={err("name")} />
                    </div>

                    <div>
                      <Label htmlFor={`of-c${index}-position`}>Position</Label>
                      <select
                        id={`of-c${index}-position`}
                        value={c.position}
                        onChange={(e) => {
                          // Duration comes from the advertised position
                          // (can still be changed)
                          const advertised = ad.positions.find(
                            (p) => p.positionName === e.target.value,
                          );
                          updateCandidate(index, {
                            position: e.target.value,
                            ...(advertised && {
                              durationValue: advertised.durationValue,
                              durationUnit: advertised.durationUnit,
                            }),
                          });
                        }}
                        className={inputClass(err("position"))}
                      >
                        <option value="">Select position</option>
                        {ad.positions.map((p) => (
                          <option key={p.positionName} value={p.positionName}>
                            {p.positionName}
                          </option>
                        ))}
                      </select>
                      <FieldError message={err("position")} />
                    </div>

                    <div>
                      <Label htmlFor={`of-c${index}-salary`}>
                        Salary per month (₹)
                      </Label>
                      <input
                        id={`of-c${index}-salary`}
                        type="number"
                        min="0"
                        value={c.salary}
                        onChange={(e) =>
                          updateCandidate(index, { salary: e.target.value })
                        }
                        className={inputClass(err("salary"))}
                      />
                      <FieldError message={err("salary")} />
                    </div>

                    <div>
                      <Label htmlFor={`of-c${index}-duration`}>Duration</Label>
                      <div className="grid grid-cols-2 gap-2">
                        <input
                          id={`of-c${index}-duration`}
                          type="number"
                          min="0"
                          step="any"
                          value={c.durationValue}
                          onChange={(e) =>
                            updateCandidate(index, {
                              durationValue: e.target.value,
                            })
                          }
                          className={
                            isAdvertisedDuration(c)
                              ? autoEditableClass(err("duration"))
                              : inputClass(err("duration"))
                          }
                        />
                        <select
                          aria-label="Duration unit"
                          value={c.durationUnit}
                          onChange={(e) =>
                            updateCandidate(index, {
                              durationUnit: e.target.value,
                            })
                          }
                          className={inputClass(false)}
                        >
                          {DURATION_UNITS.map((unit) => (
                            <option key={unit} value={unit}>
                              {unit}
                            </option>
                          ))}
                        </select>
                      </div>
                      <FieldError message={err("duration")} />
                    </div>

                    <div>
                      <Label htmlFor={`of-c${index}-email`}>Email ID</Label>
                      <input
                        id={`of-c${index}-email`}
                        type="email"
                        value={c.email}
                        onChange={(e) =>
                          updateCandidate(index, { email: e.target.value })
                        }
                        className={inputClass(err("email"))}
                      />
                      <FieldError message={err("email")} />
                    </div>

                    <div>
                      <Label htmlFor={`of-c${index}-contact`}>Mobile No</Label>
                      <input
                        id={`of-c${index}-contact`}
                        type="tel"
                        inputMode="numeric"
                        maxLength={10}
                        placeholder="10-digit mobile number"
                        value={c.contact}
                        onChange={(e) =>
                          // digits only, at most 10
                          updateCandidate(index, {
                            contact: e.target.value.replace(/\D/g, "").slice(0, 10),
                          })
                        }
                        className={inputClass(err("contact"))}
                      />
                      <FieldError message={err("contact")} />
                    </div>
                  </div>

                  <p className="text-sm text-gray-600 mt-4 pt-3 border-t border-gray-200">
                    Amount: {formatAmount(c.salary)} ×{" "}
                    {Number(durationInMonths(c).toFixed(2))} months ={" "}
                    <span className="font-semibold">
                      {formatAmount(amount)}
                    </span>
                  </p>
                </div>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() =>
              setField("selectedCandidates", [...selected, emptyCandidate()])
            }
            className={outlineBtn}
          >
            + Add Candidate
          </button>

          {/* Total vs the amount approved in phase 1 */}
          <div
            className={`mt-5 p-4 sm:p-5 rounded-xl border grid grid-cols-1 sm:grid-cols-3 gap-4 sm:divide-x ${
              errors.total
                ? "bg-red-50 border-red-300 divide-red-200"
                : "bg-[#eef4f1] border-[#aec3b0] divide-[#aec3b0]"
            }`}
          >
            <div>
              <p className="text-sm text-gray-600">Approved in phase 1</p>
              <p className="text-xl font-bold text-gray-800">
                {formatAmount(approvedAmount)}
              </p>
            </div>
            <div className="sm:pl-4">
              <p className="text-sm text-gray-600">
                Total (salary × duration of all selected)
              </p>
              <p
                className={`text-xl font-bold ${
                  errors.total ? "text-red-600" : "text-[#124559]"
                }`}
              >
                {formatAmount(totalAmount)}
              </p>
            </div>
            <div className="sm:pl-4">
              <p className="text-sm text-gray-600">Remaining</p>
              <p
                className={`text-xl font-bold ${
                  approvedAmount - totalAmount < 0
                    ? "text-red-600"
                    : "text-green-700"
                }`}
              >
                {formatAmount(approvedAmount - totalAmount)}
              </p>
            </div>
          </div>
          <FieldError message={errors.total} />
        </Section>

        {/* PRINT */}
        <Section
          title="Print for Signatures"
          description="Download the MoM and get it signed by all committee members"
        >
          <div className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-3 sm:p-4 text-sm text-amber-900">
            Your form is saved — you can come back later to upload the signed
            MoM. <strong>Do not change the details after printing</strong>, or
            the MoM has to be printed and signed again.
          </div>

          {momDownloadedAt && !momChanged && (
            <p className="mb-4 inline-flex items-center gap-2 rounded-lg bg-green-50 border border-green-200 px-3 py-2 text-sm text-green-800">
              ✓ MoM downloaded {formatDateTime(momDownloadedAt)} — matches the
              current details
            </p>
          )}

          <div className="flex flex-col sm:flex-row flex-wrap gap-3">
            <button
              type="button"
              onClick={() => downloadPdf("mom")}
              disabled={Boolean(busy)}
              className={primaryBtn}
            >
              {busy === "mom" ? "Generating..." : "Download MoM (PDF)"}
            </button>
            <button
              type="button"
              onClick={() => downloadPdf("letter")}
              disabled={Boolean(busy)}
              className={outlineBtn}
            >
              {busy === "letter"
                ? "Generating..."
                : "Download Request Letter (PDF)"}
            </button>
          </div>
          <FieldError message={errors.print} />
        </Section>

        {/* UPLOAD + SIGN */}
        <Section
          title="Upload & Sign"
          description="Upload the signed MoM and sign with your key"
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <div>
              <Label htmlFor="of-mom">Signed MoM (scanned PDF, max 5MB)</Label>
              <input
                id="of-mom"
                type="file"
                accept=".pdf,application/pdf"
                onChange={handleMomChange}
                className={fileInputClass(errors.mom)}
              />
              <FieldError message={errors.mom} />
            </div>

            <div>
              <Label htmlFor="of-key">Upload Your Signing Key (.pem)</Label>
              <input
                id="of-key"
                type="file"
                accept=".pem"
                onChange={handleKeyFileChange}
                className={fileInputClass(errors.key)}
              />
              <p className="text-xs text-gray-500 mt-1">
                The key is used in your browser only and is never uploaded.
              </p>
              {keyInfo && !errors.key && (
                <p className={`text-sm mt-1 ${keyInfo.color}`}>
                  {keyInfo.text}
                </p>
              )}
              <FieldError message={errors.key} />
            </div>
          </div>
        </Section>

        {/* SUBMIT */}
        <SubmitBar
          message="The request goes to DRRD for verification."
          error={
            shownErrors && errorCount > 0
              ? `Please fix ${errorCount} problem${errorCount > 1 ? "s" : ""} highlighted above.`
              : ""
          }
        >
          <button
            type="submit"
            disabled={Boolean(busy) || keyStatus === "checking"}
            className={`${primaryBtn} sm:min-w-[180px]`}
          >
            {busy === "submit"
              ? "Submitting..."
              : keyStatus === "checking"
                ? "Checking key..."
                : "Submit to DRRD"}
          </button>
        </SubmitBar>
      </form>
    </FormPage>
  );
}
