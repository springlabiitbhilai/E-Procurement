import test from "node:test";
import assert from "node:assert/strict";
import {
  financialYearOf,
  letterNumber,
  rupeesInWords,
  durationLabel,
  validateLetterDetails,
  offerLetterData,
} from "../utils/offerLetter.js";

test("offer letter: financial year runs April to March (India time)", () => {
  assert.equal(financialYearOf(new Date("2026-06-01T10:00:00Z")), "2026-27");
  assert.equal(financialYearOf(new Date("2027-03-31T10:00:00Z")), "2026-27");
  assert.equal(financialYearOf(new Date("2027-04-01T10:00:00Z")), "2027-28");
  // 31 March 20:00 UTC is already 1 April in India
  assert.equal(financialYearOf(new Date("2027-03-31T20:00:00Z")), "2027-28");
  assert.equal(financialYearOf(new Date("2099-05-01T10:00:00Z")), "2099-00");
});

test("offer letter: number format", () => {
  assert.equal(letterNumber("2026-27", 195), "IITBH/R&D/2026-27/195");
});

test("offer letter: amount in words (Indian system)", () => {
  assert.equal(rupeesInWords(39000), "Thirty Nine Thousand");
  assert.equal(rupeesInWords(31000), "Thirty One Thousand");
  assert.equal(rupeesInWords(125500), "One Lakh Twenty Five Thousand Five Hundred");
  assert.equal(rupeesInWords(12000000), "One Crore Twenty Lakh");
  assert.equal(rupeesInWords(20), "Twenty");
});

test("offer letter: duration as in the letter", () => {
  assert.equal(durationLabel({ durationValue: 6, durationUnit: "Months" }), "06 Months");
  assert.equal(durationLabel({ durationValue: 1, durationUnit: "Years" }), "01 Year");
});

test("offer letter: R&D details are checked", () => {
  const ok = validateLetterDetails(
    [
      { candidateIndex: 1, serial: 196, address: " Bilaspur " },
      { candidateIndex: 0, serial: 195, address: "Durg" },
    ],
    2,
  );
  assert.deepEqual(ok.letters.map((l) => l.serial), [195, 196]);
  assert.equal(ok.letters[1].address, "Bilaspur");

  assert.ok(validateLetterDetails([{ candidateIndex: 0, serial: 195, address: "x" }], 2).error);
  assert.ok(
    validateLetterDetails(
      [
        { candidateIndex: 0, serial: 195, address: "a" },
        { candidateIndex: 1, serial: 195, address: "b" },
      ],
      2,
    ).error,
  );
  assert.ok(validateLetterDetails([{ candidateIndex: 0, serial: 0, address: "a" }], 1).error);
  assert.ok(validateLetterDetails([{ candidateIndex: 0, serial: 5, address: "  " }], 1).error);
  assert.ok(validateLetterDetails([{ candidateIndex: 0, serial: 5, address: "<script>" }], 1).error);
});

test("offer letter: template data from the request", () => {
  const data = offerLetterData({
    offer: {
      signedPayload: {
        projectTitle: "FinTech Security",
        fundingAgency: "MeiTy",
        piName: "Prof X",
        selectedCandidates: [
          { name: "Renu", position: "Project Associate", salary: "39000", durationValue: 6, durationUnit: "Months", email: "r@x.in" },
        ],
      },
    },
    ad: { piDesignation: "Professor", piDepartment: "CSE" },
    candidateIndex: 0,
    letter: { letterNo: "IITBH/R&D/2026-27/195", address: "Line 1\nLine 2", issuedOn: "2026-06-01T06:00:00Z" },
  });
  assert.equal(data.letterDate, "June 1, 2026");
  assert.deepEqual(data.addressLines, ["Line 1", "Line 2"]);
  assert.equal(data.salaryText, "39000");
  assert.equal(data.salaryWords, "Thirty Nine Thousand");
  assert.equal(data.durationText, "06 Months");
});
