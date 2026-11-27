import crypto from "crypto";

// ======================================
// SIGNATURES
// Every signature in the system is RSA-SHA256 over the payload serialised as
// compact JSON with the keys sorted at every level (the browser does this in
// canonicalPayload before signing). Verifying against the same canonical form
// means a signature no longer depends on the key order MongoDB hands back.
//
// Older records were signed over JSON.stringify(payload) of an already sorted
// object, which is byte-for-byte the same text, so they still verify. A raw
// JSON.stringify fallback is kept for anything stored in another order.
// ======================================

export const canonicalize = (value) => {
  if (value === null || typeof value !== "object") return value;

  if (Array.isArray(value)) return value.map(canonicalize);

  return Object.keys(value)
    .sort()
    .reduce((result, key) => {
      result[key] = canonicalize(value[key]);
      return result;
    }, {});
};

export const canonicalJson = (value) => JSON.stringify(canonicalize(value));

const rsaVerify = (publicKey, text, signatureBuffer) => {
  try {
    const verify = crypto.createVerify("RSA-SHA256");
    verify.update(text);
    verify.end();
    return verify.verify(publicKey, signatureBuffer);
  } catch {
    return false;
  }
};

const BASE64 = /^[A-Za-z0-9+/]+={0,2}$/;

// payload: the signed object. Returns true / false, never throws.
export const verifySignature = (publicKey, payload, signature) => {
  if (
    typeof publicKey !== "string" ||
    typeof signature !== "string" ||
    !BASE64.test(signature) ||
    payload === null ||
    typeof payload !== "object"
  ) {
    return false;
  }

  const sig = Buffer.from(signature, "base64");
  const canonical = canonicalJson(payload);

  if (rsaVerify(publicKey, canonical, sig)) return true;

  const legacy = JSON.stringify(payload);
  return legacy !== canonical && rsaVerify(publicKey, legacy, sig);
};

// Signed text exactly as received (multipart forms send the JSON string)
export const verifyRawSignature = (publicKey, text, signature) => {
  if (
    typeof publicKey !== "string" ||
    typeof text !== "string" ||
    typeof signature !== "string" ||
    !BASE64.test(signature)
  ) {
    return false;
  }
  return rsaVerify(publicKey, text, Buffer.from(signature, "base64"));
};

// A multipart form sends the signed JSON as text. Check the exact text first,
// then the parsed object (canonical form), so either way of signing works.
export const verifyFormSignature = (publicKey, rawText, parsed, signature) =>
  verifyRawSignature(publicKey, rawText, signature) ||
  verifySignature(publicKey, parsed, signature);

export const sha256Hex = (text) =>
  crypto.createHash("sha256").update(text).digest("hex");

// A registered key must be a real RSA public key of a safe size
export const assertRsaPublicKey = (pem) => {
  try {
    const key = crypto.createPublicKey(pem);
    return (
      key.asymmetricKeyType === "rsa" &&
      (key.asymmetricKeyDetails?.modulusLength || 0) >= 2048
    );
  } catch {
    return false;
  }
};
