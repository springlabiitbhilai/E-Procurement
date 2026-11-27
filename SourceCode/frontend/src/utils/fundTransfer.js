import {
  readPem,
  importPrivateKey,
  signData,
  canonicalPayload,
} from "./digitalSignature";

// ======================================
// HEAD-WISE FUND TRANSFER (PI, signed, immediate)
// Same rules as the server (backend/utils/recruitmentWorkflow.js).
// ======================================

// Heads money can never be moved OUT of (they can still receive)
export const NON_DEBITABLE_HEADS = ["Manpower (including Interns)", "Equipment"];

// Per head, from the raw project document:
//   sanctioned = PI-signed amount + net transfers
//   available  = sanctioned - booked - utilised
export const getHeadBalances = (project) => {
  const signed = project?.piSubmission?.signedPayload?.divisionHeads || {};
  const moved = project?.transferredFunds || {};
  const blocked = project?.blockedFunds || {};
  const utilised = project?.utilisedFunds || {};

  return Object.fromEntries(
    Object.entries(signed).map(([head, amount]) => {
      const sanctioned = (Number(amount) || 0) + (Number(moved[head]) || 0);
      return [
        head,
        {
          signed: Number(amount) || 0,
          transferred: Number(moved[head]) || 0,
          sanctioned,
          available:
            sanctioned -
            (Number(blocked[head]) || 0) -
            (Number(utilised[head]) || 0),
        },
      ];
    }),
  );
};

// Sanctioned amount per head after transfers, in the { head: amount } shape
// of signedPayload.divisionHeads
export const getSanctionedHeads = (project) =>
  Object.fromEntries(
    Object.entries(getHeadBalances(project)).map(([head, b]) => [
      head,
      b.sanctioned,
    ]),
  );

export const signHeadTransfer = async ({
  privateKeyFile,
  projectId,
  fromHead,
  toHead,
  amount,
  reason = "",
}) => {
  const payload = canonicalPayload({
    action: "HEAD_TRANSFER",
    projectId: String(projectId),
    fromHead,
    toHead,
    amount: Number(amount),
    reason: reason.trim(),
    timestamp: new Date().toISOString(),
  });

  const privateKey = await importPrivateKey(await readPem(privateKeyFile));
  return { payload, signature: await signData(privateKey, payload) };
};
