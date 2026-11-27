import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
  sha256Hex,
} from "./digitalSignature";

// ======================================
// FUND RELEASE: PI (signed request) -> R&D (signed approve / reject)
// Payloads are canonical (sorted keys) and stored unchanged on the server.
// ======================================

export const formatAmount = (value) =>
  `₹${Number(value || 0).toLocaleString("en-IN")}`;

export const RELEASE_STATUS = {
  PENDING: { text: "Pending with R&D", color: "bg-yellow-100 text-yellow-800" },
  APPROVED: { text: "Released", color: "bg-green-100 text-green-700" },
  REJECTED: { text: "Rejected", color: "bg-red-100 text-red-700" },
};

const signWithKeyFile = async (privateKeyFile, payload) => {
  const privateKey = await importPrivateKey(await readPem(privateKeyFile));
  return signData(privateKey, payload);
};

// PI: request to release the whole booking of an advertisement
export const signReleaseRequest = async ({ privateKeyFile, booking, reason }) => {
  const payload = canonicalPayload({
    action: "FUND_RELEASE_REQUEST",
    recruitmentId: String(booking.recruitmentId),
    projectCode: booking.projectCode,
    fundHead: booking.fundHead,
    amount: booking.amount,
    formHash: booking.formHash,
    reason: reason.trim(),
    timestamp: new Date().toISOString(),
  });

  return { payload, signature: await signWithKeyFile(privateKeyFile, payload) };
};

// R&D: approve / reject, bound to the PI's signature
export const signReleaseDecision = async ({
  privateKeyFile,
  release,
  action,
  remarks = "",
}) => {
  const payload = canonicalPayload({
    releaseId: release._id,
    action,
    remarks: remarks.trim(),
    piSignatureHash: await sha256Hex(release.signaturePI),
    timestamp: new Date().toISOString(),
  });

  return { payload, signature: await signWithKeyFile(privateKeyFile, payload) };
};
