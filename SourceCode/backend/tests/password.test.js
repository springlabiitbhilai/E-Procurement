import test from "node:test";
import assert from "node:assert/strict";
import crypto from "crypto";
import bcrypt from "bcryptjs";

process.env.BCRYPT_COST = "10"; // fast for tests
const { checkPassword, hashPassword } = await import("../utils/password.js");

const sha256Hex = (t) => crypto.createHash("sha256").update(t).digest("hex");

test("new-format account: right and wrong password", async () => {
  const user = { password: await hashPassword("Correct#Horse1"), pwFormat: "raw" };
  assert.equal((await checkPassword(user, "Correct#Horse1")).ok, true);
  assert.equal((await checkPassword(user, "wrong")).ok, false);
  // a leaked SHA-256 digest is NOT the password of a new-format account
  assert.equal((await checkPassword(user, sha256Hex("Correct#Horse1"))).ok, false);
});

test("legacy account: plain password from the new frontend logs in and asks for an upgrade", async () => {
  const user = { password: await bcrypt.hash(sha256Hex("Old#Pass123"), 10), pwFormat: "legacy-sha256" };
  const result = await checkPassword(user, "Old#Pass123");
  assert.equal(result.ok, true);
  assert.equal(result.upgrade, "Old#Pass123");
  assert.equal((await checkPassword(user, "nope")).ok, false);
});

test("legacy account: digest from a cached old frontend still works (no upgrade possible)", async () => {
  const user = { password: await bcrypt.hash(sha256Hex("Old#Pass123"), 10), pwFormat: "legacy-sha256" };
  const result = await checkPassword(user, sha256Hex("Old#Pass123"));
  assert.equal(result.ok, true);
  assert.equal(result.upgrade, undefined);
});

test("legacy digest login can be switched off", async () => {
  process.env.ALLOW_LEGACY_PREHASH_LOGIN = "false";
  const user = { password: await bcrypt.hash(sha256Hex("Old#Pass123"), 10), pwFormat: "legacy-sha256" };
  assert.equal((await checkPassword(user, sha256Hex("Old#Pass123"))).ok, false);
  assert.equal((await checkPassword(user, "Old#Pass123")).ok, true); // plain password still fine
  delete process.env.ALLOW_LEGACY_PREHASH_LOGIN;
});

test("unknown account fails (and still does the bcrypt work)", async () => {
  assert.equal((await checkPassword(null, "anything")).ok, false);
  assert.equal((await checkPassword({}, "anything")).ok, false);
});
