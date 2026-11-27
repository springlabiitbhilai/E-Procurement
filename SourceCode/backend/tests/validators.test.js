// Runs the Joi schemas against realistic payloads, including attack attempts.
// Needs `npm install` first (joi). Skipped, not failed, if joi is missing.
import test from "node:test";
import assert from "node:assert/strict";

let Joi;
try { ({ default: Joi } = await import("joi")); } catch { /* not installed */ }
const skip = Joi ? false : "joi is not installed (run npm install)";

const OPTIONS = { abortEarly: false, convert: true, errors: { wrap: { label: false } } };
const ok = (schema, value) => { const { error } = schema.validate(value, OPTIONS); assert.equal(error, undefined, error?.message); };
const bad = (schema, value, pattern) => {
  const { error } = schema.validate(value, OPTIONS);
  assert.ok(error, "expected a validation error");
  if (pattern) assert.match(error.message, pattern);
};

const ID = "64b7f0f5e4b0a1a2b3c4d5e6";
const SIG = "QUJDREVGR0g=";
const HASH = "a".repeat(64);
const TS = "2026-11-24T10:00:00.000Z";

test("login: NoSQL operators are rejected (audit F1)", { skip }, async () => {
  const { loginBody } = await import("../validators/authSchemas.js");
  ok(loginBody, { email: "Paul@IITBhilai.ac.in", password: "x", role: "PI" });
  bad(loginBody, { email: { $ne: null }, password: "x", role: "PI" });
  bad(loginBody, { email: "a@iitbhilai.ac.in", password: { $gt: "" }, role: "PI" });
  bad(loginBody, { email: { $ne: null }, password: { $ne: null }, role: "PI" });
  bad(loginBody, { email: "a@iitbhilai.ac.in", password: "x", role: { $ne: "" } });
  bad(loginBody, { email: "a@iitbhilai.ac.in", password: "x", role: "ADMIN" });
  bad(loginBody, { email: "a@iitbhilai.ac.in", password: "x", role: "PI", extra: 1 });
});

test("login: email is trimmed and lower-cased", { skip }, async () => {
  const { loginBody } = await import("../validators/authSchemas.js");
  const { value } = loginBody.validate({ email: "  Paul@IITBhilai.ac.in ", password: "x", role: "PI" }, OPTIONS);
  assert.equal(value.email, "paul@iitbhilai.ac.in");
});

test("signup: domain, password policy, role", { skip }, async () => {
  const { signupBody } = await import("../validators/authSchemas.js");
  const good = { fullName: "Dr. A Kumar", email: "a.kumar@iitbhilai.ac.in", employeeId: "EMP-1001",
    department: "CSE", role: "PI", password: "Str0ng#Pass", confirmPassword: "Str0ng#Pass" };
  ok(signupBody, good);
  bad(signupBody, { ...good, email: "a@gmail.com" }, /iitbhilai/);
  bad(signupBody, { ...good, password: "short1!", confirmPassword: "short1!" });
  bad(signupBody, { ...good, password: "alllowercase1!", confirmPassword: "alllowercase1!" }, /uppercase/);
  bad(signupBody, { ...good, confirmPassword: "different" }, /do not match/);
  bad(signupBody, { ...good, role: "ADMIN" });
  bad(signupBody, { ...good, fullName: "<script>alert(1)</script>" }, /not allowed/);
  bad(signupBody, { ...good, employeeId: "x y; drop" });
});

test("project form: exactly what ProjectRegistrationForm signs", { skip }, async () => {
  const { projectForm } = await import("../validators/projectSchemas.js");
  const good = { title: "AI for Agriculture", piName: "Dr. A Kumar", piEmpId: "EMP-1001", department: "CSE",
    totalFundReceived: "1000000", bankTransactionId: "TXN123456", bifurcationYear: "2026",
    divisionHeads: { "Manpower (including Interns)": 500000, Equipment: 200000, "Consumables/Contingency/Travel": 100000,
      "Bootcamps/Events": 100000, Overhead: 100000 }, pdfHash: HASH, role: "PI", timestamp: TS };
  ok(projectForm, good);
  bad(projectForm, { ...good, divisionHeads: { ...good.divisionHeads, Equipment: -5 } });
  bad(projectForm, { ...good, divisionHeads: { Equipment: 1 } });
  bad(projectForm, { ...good, pdfHash: "nothex" });
  bad(projectForm, { ...good, role: "RND" });
  bad(projectForm, { ...good, totalFundReceived: { $gt: 0 } });
  bad(projectForm, { ...good, extraField: "x" });
});

test("R&D approve / reject payloads", { skip }, async () => {
  const { approveBody, rejectBody, listQuery } = await import("../validators/projectSchemas.js");
  ok(approveBody, { signature: SIG, payload: { projectId: ID, action: "APPROVED", projectCode: "2026/CSE/0001",
    year: 2026, department: "CSE", sequenceNumber: 1, piSignatureHash: HASH, signedBy: "RND", timestamp: TS } });
  ok(rejectBody, { signature: SIG, payload: { projectId: ID, action: "REJECTED", reason: "Incomplete", piSignatureHash: HASH, signedBy: "RND", timestamp: TS } });
  bad(rejectBody, { signature: SIG, payload: { projectId: "../../etc", action: "REJECTED", piSignatureHash: HASH, signedBy: "RND", timestamp: TS } });
  ok(listQuery, { status: "PENDING" });
  bad(listQuery, { status: "PENDING' || '1'=='1" });
  bad(listQuery, { status: { $ne: "x" } });
});

test("workflow actions (DRRD / R&D / Media) and Dean", { skip }, async () => {
  const { workflowActionBody, deanBody } = await import("../validators/recruitmentSchemas.js");
  const payload = { recruitmentId: ID, action: "FORWARD", remarks: "", formHash: HASH, timestamp: TS };
  ok(workflowActionBody, { action: "FORWARD", remarks: "", payload, signature: SIG });
  ok(deanBody, { payload: { ...payload, action: "APPROVED" }, signatureDean: SIG });
  bad(workflowActionBody, { action: "FORWARD", payload: { ...payload, recruitmentId: { $ne: 1 } }, signature: SIG });
  bad(workflowActionBody, { action: "FORWARD", payload, signature: "not base64 !!" });
});

test("recruitment form: shape of the advertisement a PI signs", { skip }, async () => {
  const { recruitmentForm } = await import("../validators/recruitmentSchemas.js");
  const good = { projectId: ID, projectTitle: "AI for Agriculture", projectCode: "2026/CSE/0001", sponsoringAgency: "DST",
    piName: "Dr. A Kumar", piDesignation: "Professor", piDepartment: "CSE", officeAddress: "IIT Bhilai",
    piEmail: "a.kumar@iitbhilai.ac.in", piWebsite: "https://example.org",
    positions: [{ positionName: "JRF", numberOfPosts: "2", ageLimit: "30", salaryStart: "31000", salaryEnd: "35000",
      durationValue: "12", durationUnit: "Months", duration: "12 Months", essentialQualifications: ["B.Tech"], desirableQualifications: [""] }],
    process: "Interview", fundHead: "Manpower (including Interns)", fundHeadAmount: "500000", requestedAmount: 840000,
    submissionEmail: "x@iitbhilai.ac.in", emailSubject: "Application", submissionDeadline: "2026-12-10",
    interviewDate: "2026-12-20", interviewMode: "Offline", venue: "Room 1", reportingTime: "10:00", committeeMembers: ["Dr. A Kumar", "B"] };
  ok(recruitmentForm, good);
  bad(recruitmentForm, { ...good, fundHead: "Unknown head" });
  bad(recruitmentForm, { ...good, fundHead: { $ne: "" } });
  bad(recruitmentForm, { ...good, positions: [] });
  bad(recruitmentForm, { ...good, projectId: "123" });
  bad(recruitmentForm, { ...good, projectTitle: "<img src=x onerror=alert(1)>" }, /not allowed/);
});

test("offer form keeps blank rows so validateOfferForm can explain them", { skip }, async () => {
  const { offerForm } = await import("../validators/offerSchemas.js");
  ok(offerForm, { recruitmentId: ID, projectCode: "2026/CSE/0001", fundHead: "Equipment",
    committeeMembers: ["Dr. A Kumar", ""], meetingDate: "2026-12-01", meetingTimeFrom: "10:00", meetingTimeTo: "11:00",
    meetingVenue: "Room 1", interviewDate: "2026-12-02", interviewTimeFrom: "10:00", interviewTimeTo: "12:00",
    interviewType: "Offline", interviewVenue: "Room 2", appliedCandidates: ["A", "B", ""], appearedCandidates: ["A"],
    selectedCandidates: [{ name: "A", position: "JRF", salary: "31000", durationValue: "12", durationUnit: "Months",
      email: "a@x.com", contact: "9876543210" }], totalAmount: 372000 });
  bad(offerForm, { recruitmentId: "bad", committeeMembers: [], appliedCandidates: [], appearedCandidates: [], selectedCandidates: [] });
});

test("fund release payloads", { skip }, async () => {
  const { createReleaseBody, decisionBody } = await import("../validators/fundReleaseSchemas.js");
  ok(createReleaseBody, { signature: SIG, payload: { action: "FUND_RELEASE_REQUEST", recruitmentId: ID, projectCode: "2026/CSE/0001",
    fundHead: "Equipment", amount: 1000, formHash: HASH, reason: "Not needed", timestamp: TS } });
  ok(decisionBody, { action: "APPROVE", remarks: "", signature: SIG, payload: { releaseId: ID, action: "APPROVE", remarks: "", piSignatureHash: HASH, timestamp: TS } });
  bad(decisionBody, { action: "DELETE", signature: SIG, payload: { releaseId: ID, action: "DELETE", piSignatureHash: HASH, timestamp: TS } });
});

test("public key registration accepts PEM only", { skip }, async () => {
  const { savePublicKeyBody } = await import("../validators/authSchemas.js");
  ok(savePublicKeyBody, { publicKey: "-----BEGIN PUBLIC KEY-----\nMIIB\n-----END PUBLIC KEY-----" });
  bad(savePublicKeyBody, { publicKey: "just text" });
  bad(savePublicKeyBody, { publicKey: { $ne: null } });
});
