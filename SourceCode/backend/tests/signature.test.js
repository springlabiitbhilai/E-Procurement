import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import {
  canonicalJson,
  verifySignature,
  verifyRawSignature,
  verifyFormSignature,
  assertRsaPublicKey,
} from "../utils/signature.js";

// the browser's canonicalPayload (frontend/src/utils/digitalSignature.js), copied verbatim
const canonicalPayload = (obj) => {
  if (obj === null || typeof obj !== "object") return obj;
  if (Array.isArray(obj)) return obj.map(canonicalPayload);
  const result = {};
  Object.keys(obj).sort().forEach((key) => { result[key] = canonicalPayload(obj[key]); });
  return result;
};

const { publicKey, privateKey } = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
const publicPem = publicKey.export({ type: "spki", format: "pem" });

const sign = (text) =>
  crypto.sign("RSA-SHA256", Buffer.from(text), privateKey).toString("base64");

const payload = {
  title: "Test", divisionHeads: { Equipment: 10, Overhead: 5 },
  list: [{ b: 2, a: 1 }], timestamp: "2026-11-24T00:00:00.000Z",
};

test("a signature made over canonical JSON verifies", () => {
  assert.equal(verifySignature(publicPem, payload, sign(canonicalJson(payload))), true);
});

test("verification does not depend on the key order the database returns", () => {
  const signature = sign(canonicalJson(payload));
  const shuffled = { timestamp: payload.timestamp, list: [{ a: 1, b: 2 }], title: "Test",
    divisionHeads: { Overhead: 5, Equipment: 10 } };
  assert.equal(verifySignature(publicPem, shuffled, signature), true);
});

test("records signed the old way (JSON.stringify of the stored order) still verify", () => {
  const unsorted = { z: 1, a: 2 };
  assert.equal(verifySignature(publicPem, unsorted, sign(JSON.stringify(unsorted))), true);
});

test("a changed value fails", () => {
  const signature = sign(canonicalJson(payload));
  assert.equal(verifySignature(publicPem, { ...payload, title: "Other" }, signature), false);
});

test("garbage input returns false and never throws", () => {
  for (const bad of [undefined, null, "", "not base64!!", 42, {}]) {
    assert.equal(verifySignature(publicPem, payload, bad), false);
  }
  assert.equal(verifySignature("not a key", payload, "AAAA"), false);
  assert.equal(verifySignature(publicPem, "a string", "AAAA"), false);
  assert.equal(verifySignature(publicPem, null, "AAAA"), false);
});

test("a different user's key does not verify", () => {
  const other = crypto.generateKeyPairSync("rsa", { modulusLength: 2048 });
  const otherPem = other.publicKey.export({ type: "spki", format: "pem" });
  assert.equal(verifySignature(otherPem, payload, sign(canonicalJson(payload))), false);
});

test("raw text and form signatures", () => {
  const text = JSON.stringify(canonicalPayload(payload));
  const signature = sign(text);
  assert.equal(verifyRawSignature(publicPem, text, signature), true);
  assert.equal(verifyRawSignature(publicPem, text + " ", signature), false);
  assert.equal(verifyFormSignature(publicPem, "garbage", payload, signature), true);
});

test("BROWSER COMPATIBILITY: WebCrypto signature (as the frontend makes it) verifies on the server", async () => {
  // keys generated exactly as keyUtils.js (RSA-PSS), imported as the signer does
  const pair = await crypto.webcrypto.subtle.generateKey(
    { name: "RSA-PSS", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true, ["sign", "verify"]);
  const spki = Buffer.from(await crypto.webcrypto.subtle.exportKey("spki", pair.publicKey));
  const pkcs8 = await crypto.webcrypto.subtle.exportKey("pkcs8", pair.privateKey);
  const pem = `-----BEGIN PUBLIC KEY-----\n${spki.toString("base64").match(/.{1,64}/g).join("\n")}\n-----END PUBLIC KEY-----`;

  const signKey = await crypto.webcrypto.subtle.importKey(
    "pkcs8", pkcs8, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);

  const signed = canonicalPayload({ zeta: 1, alpha: { y: 2, x: [3, { d: 4, c: 5 }] }, ts: "2026-11-24T10:00:00.000Z" });
  const bytes = new TextEncoder().encode(JSON.stringify(signed));
  const sig = Buffer.from(await crypto.webcrypto.subtle.sign("RSASSA-PKCS1-v1_5", signKey, bytes)).toString("base64");

  assert.equal(verifySignature(pem, signed, sig), true);
  assert.equal(verifyRawSignature(pem, JSON.stringify(signed), sig), true);
  assert.equal(assertRsaPublicKey(pem), true);
});

test("registered keys must be RSA of at least 2048 bits", () => {
  assert.equal(assertRsaPublicKey(publicPem), true);
  const small = crypto.generateKeyPairSync("rsa", { modulusLength: 1024 }).publicKey.export({ type: "spki", format: "pem" });
  assert.equal(assertRsaPublicKey(small), false);
  const ec = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" }).publicKey.export({ type: "spki", format: "pem" });
  assert.equal(assertRsaPublicKey(ec), false);
  assert.equal(assertRsaPublicKey("-----BEGIN PUBLIC KEY-----\nxx\n-----END PUBLIC KEY-----"), false);
});
