import OfferLetterNumber from "../models/offerLetterNumberModel.js";

// ======================================
// OFFER LETTERS (end of phase 2, issued by R&D)
// Number: IITBH/R&D/<financial year>/<serial>, e.g. IITBH/R&D/2026-27/195.
// The server suggests the next free serial of the financial year; R&D may
// change it to match the dispatch register. The number and the candidate's
// address are part of what R&D signs when issuing the offer letters.
// ======================================

export const LETTER_PREFIX = "IITBH/R&D";
const TZ = "Asia/Kolkata";

// Indian financial year (April - March) of a date: "2026-27"
export const financialYearOf = (date = new Date()) => {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", { timeZone: TZ, year: "numeric", month: "numeric" })
      .formatToParts(date)
      .map((p) => [p.type, Number(p.value)]),
  );
  const start = parts.month >= 4 ? parts.year : parts.year - 1;
  return `${start}-${String((start + 1) % 100).padStart(2, "0")}`;
};

export const letterNumber = (financialYear, serial) =>
  `${LETTER_PREFIX}/${financialYear}/${serial}`;

// Next free serial: one after the highest used this financial year
export const nextSerial = async (financialYear) => {
  const last = await OfferLetterNumber.findOne({ financialYear })
    .sort({ serial: -1 })
    .select("serial")
    .lean();
  return (last?.serial || 0) + 1;
};

// ---------- Text helpers ----------

const ONES = [
  "", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten",
  "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen",
  "Eighteen", "Nineteen",
];
const TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];

const belowHundred = (n) =>
  n < 20 ? ONES[n] : `${TENS[Math.floor(n / 10)]}${n % 10 ? ` ${ONES[n % 10]}` : ""}`;

const belowThousand = (n) => {
  const hundreds = Math.floor(n / 100);
  const rest = n % 100;
  return [hundreds ? `${ONES[hundreds]} Hundred` : "", rest ? belowHundred(rest) : ""]
    .filter(Boolean)
    .join(" ");
};

// Indian numbering: 39000 -> "Thirty Nine Thousand", 150000 -> "One Lakh Fifty Thousand"
export const rupeesInWords = (amount) => {
  let n = Math.round(Number(amount) || 0);
  if (n === 0) return "Zero";

  const parts = [];
  for (const [size, name] of [[10000000, "Crore"], [100000, "Lakh"], [1000, "Thousand"]]) {
    if (n >= size) {
      const count = Math.floor(n / size);
      parts.push(`${size === 10000000 ? rupeesInWords(count) : belowHundred(count)} ${name}`);
      n %= size;
    }
  }
  if (n) parts.push(belowThousand(n));
  return parts.join(" ");
};

// "06 Months", "01 Year", "15 Days"
export const durationLabel = (candidate) => {
  const value = Number(candidate.durationValue) || 0;
  const unit = String(candidate.durationUnit || "Months");
  const singular = unit.replace(/s$/, "");
  return `${String(value).padStart(2, "0")} ${value === 1 ? singular : unit}`;
};

// "June 1, 2026"
export const longDate = (date) =>
  new Date(date).toLocaleDateString("en-US", {
    timeZone: TZ,
    year: "numeric",
    month: "long",
    day: "numeric",
  });

// ---------- Letter details from R&D ----------

const SAFE = /^[^<>\u0000-\u0008\u000B\u000C\u000E-\u001F]*$/;

// letters: [{ candidateIndex, serial, address }] for every selected candidate.
// Returns { error } or { letters } (sorted by candidate, cleaned).
export const validateLetterDetails = (letters, candidateCount) => {
  if (!Array.isArray(letters) || letters.length !== candidateCount) {
    return { error: "Enter the letter number and address for every selected candidate" };
  }

  const cleaned = [];
  const seen = new Set();

  for (const l of letters) {
    const index = Number(l?.candidateIndex);
    const serial = Number(l?.serial);
    const address = String(l?.address ?? "").trim();

    if (!Number.isInteger(index) || index < 0 || index >= candidateCount || seen.has(index)) {
      return { error: "Letter details do not match the selected candidates" };
    }
    if (!Number.isInteger(serial) || serial < 1 || serial > 999999) {
      return { error: `Candidate ${index + 1}: enter a valid letter number` };
    }
    if (!address || address.length > 400 || !SAFE.test(address)) {
      return { error: `Candidate ${index + 1}: enter the address (up to 400 characters)` };
    }

    seen.add(index);
    cleaned.push({ candidateIndex: index, serial, address });
  }

  const serials = cleaned.map((l) => l.serial);
  if (new Set(serials).size !== serials.length) {
    return { error: "Two candidates have the same letter number" };
  }

  return { letters: cleaned.sort((a, b) => a.candidateIndex - b.candidateIndex) };
};

// Numbers of this financial year that are already used, or []
export const usedNumbers = async (financialYear, serials) =>
  (
    await OfferLetterNumber.find({ financialYear, serial: { $in: serials } })
      .select("serial")
      .lean()
  ).map((n) => letterNumber(financialYear, n.serial));

// ---------- Template data ----------

// offer: the offer letter request; ad: signed payload of the advertisement
// (PI designation and department); letter: { letterNo, address, issuedOn }
export const offerLetterData = ({ offer, ad = {}, candidateIndex, letter }) => {
  const form = offer.signedPayload || {};
  const c = form.selectedCandidates?.[candidateIndex] || {};
  const salary = Math.round(Number(c.salary) || 0);

  return {
    letterNo: letter.letterNo,
    letterDate: longDate(letter.issuedOn || new Date()),
    name: c.name,
    addressLines: String(letter.address || "")
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean),
    email: c.email,
    position: c.position,
    fundingAgency: form.fundingAgency || ad.sponsoringAgency || "",
    projectTitle: form.projectTitle || ad.projectTitle || "",
    piName: form.piName || ad.piName || "",
    piDesignation: ad.piDesignation || "",
    piDepartment: ad.piDepartment || "",
    durationText: durationLabel(c),
    salaryText: String(salary), // "39000", as in the institute's format

    salaryWords: rupeesInWords(salary),
  };
};
