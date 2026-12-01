// Offer letter details R&D enters before issuing (components/OfferLetterDetails.jsx)

// Values R&D entered, with the suggested number when nothing was typed
export const letterInputsFor = (offer, inputs, nextSerial) =>
  (offer.signedPayload?.selectedCandidates || []).map((_, index) => ({
    candidateIndex: index,
    serial: inputs?.[index]?.serial ?? (nextSerial ? String(nextSerial + index) : ""),
    address: inputs?.[index]?.address ?? "",
  }));

// Returns an error message, or null when every letter has a number and address
export const checkLetterInputs = (offer, letters) => {
  const names = offer.signedPayload?.selectedCandidates || [];
  for (const l of letters) {
    const name = names[l.candidateIndex]?.name || `Candidate ${l.candidateIndex + 1}`;
    if (!/^\d{1,6}$/.test(String(l.serial)) || Number(l.serial) < 1) {
      return `${name}: enter the letter number`;
    }
    if (!String(l.address).trim()) return `${name}: enter the address`;
  }
  const serials = letters.map((l) => Number(l.serial));
  if (new Set(serials).size !== serials.length) return "Two candidates have the same letter number";
  return null;
};
