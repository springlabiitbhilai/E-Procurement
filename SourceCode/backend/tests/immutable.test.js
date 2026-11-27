import test from "node:test";
import assert from "node:assert/strict";
import { updateTouches, changedPaths } from "../utils/immutable.js";
import ProjectRegistration from "../models/projectRegistrationModel.js";
import Recruitment from "../models/recruitmentModel.js";

const PROTECTED = ["piSubmission.signedPayload", "piSubmission.signaturePI",
  "piSubmission.attachmentUrl", "piSubmission.submittedBy"];

test("updates that touch signed fields are detected", () => {
  assert.deepEqual(updateTouches({ $set: { "piSubmission.signaturePI": "x" } }, PROTECTED), ["piSubmission.signaturePI"]);
  assert.deepEqual(updateTouches({ $set: { piSubmission: {} } }, PROTECTED).length, 4); // whole parent replaced
  assert.deepEqual(updateTouches({ "piSubmission.signedPayload.title": "x" }, PROTECTED), ["piSubmission.signedPayload"]);
});

test("normal workflow updates are allowed", () => {
  assert.deepEqual(updateTouches({ $set: { "piSubmission.status": "APPROVED", rndDecision: {} } }, PROTECTED), []);
  assert.deepEqual(updateTouches({ $set: { stage: "X", fundBlocked: true }, $push: { history: {} } }, ["signedPayload", "signaturePI", "requestedBy"]), []);
});

const projectDoc = () => ProjectRegistration.hydrate({
  piSubmission: { signedPayload: { title: "T" }, signaturePI: "QUJD", submittedBy: "a@iitbhilai.ac.in",
    attachmentUrl: "https://res.cloudinary.com/x/raw/upload/a.pdf", status: "PENDING" },
});

test("save(): approving a project (status + rndDecision) is allowed", () => {
  const doc = projectDoc();
  doc.piSubmission.status = "APPROVED";
  doc.rndDecision = { signatureRND: "QUJD", year: 2026 };
  assert.deepEqual(changedPaths(doc, PROTECTED), []);
});

test("save(): editing what the PI signed is refused", () => {
  const a = projectDoc(); a.piSubmission.signaturePI = "RElF";
  assert.deepEqual(changedPaths(a, PROTECTED), ["piSubmission.signaturePI"]);

  const b = projectDoc(); b.piSubmission.signedPayload = { title: "Changed" };
  assert.deepEqual(changedPaths(b, PROTECTED), ["piSubmission.signedPayload"]);

  const c = projectDoc(); c.piSubmission.submittedBy = "victim@iitbhilai.ac.in";
  assert.deepEqual(changedPaths(c, PROTECTED), ["piSubmission.submittedBy"]);
});

test("recruitment: stage changes are fine, signed form is not", () => {
  const doc = Recruitment.hydrate({ requestedBy: "a@x", signedPayload: { a: 1 }, signaturePI: "QUJD", stage: "DRRD_VERIFICATION" });
  doc.stage = "RND_FUND_CHECK"; doc.fundBlocked = true;
  assert.deepEqual(changedPaths(doc, ["signedPayload", "signaturePI", "requestedBy"]), []);
  doc.signedPayload = { a: 2 };
  assert.deepEqual(changedPaths(doc, ["signedPayload", "signaturePI", "requestedBy"]), ["signedPayload"]);
});
