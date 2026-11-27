import Joi from "joi";

// Reusable building blocks for every schema.

export const ROLES = ["PI", "DRRD", "DORD", "RND", "MEDIA_CELL"];
export const OFFICER_ROLES = ["DRRD", "DORD", "RND", "MEDIA_CELL"];

// The five heads a project's fund is split into (ProjectRegistrationForm)
export const FUND_HEADS = [
  "Manpower (including Interns)",
  "Equipment",
  "Consumables/Contingency/Travel",
  "Bootcamps/Events",
  "Overhead",
];

export const objectId = Joi.string().hex().length(24);

export const idParams = Joi.object({ id: objectId.required() });

export const text = (min, max) => Joi.string().trim().min(min).max(max);

export const optionalText = (max) => Joi.string().trim().allow("").max(max);

// Letters, digits and the punctuation found in names, titles and addresses.
// Blocks control characters and angle brackets.
export const SAFE_TEXT = /^[^<>\u0000-\u0008\u000B\u000C\u000E-\u001F]*$/;
const UNSAFE = { "string.pattern.base": "{#label} contains characters that are not allowed" };
export const safeText = (min, max) =>
  text(min, max).pattern(SAFE_TEXT).messages(UNSAFE);
export const optionalSafeText = (max) =>
  optionalText(max).pattern(SAFE_TEXT).messages(UNSAFE);

export const email = Joi.string()
  .trim()
  .lowercase()
  .max(254)
  .email({ tlds: { allow: false } });

export const institutionalEmail = email.pattern(/@iitbhilai\.ac\.in$/, {
  name: "institutional email",
});

export const hex64 = Joi.string().length(64).hex();

export const base64Signature = Joi.string()
  .max(2048)
  .pattern(/^[A-Za-z0-9+/]+={0,2}$/, { name: "base64 signature" });

export const isoTimestamp = Joi.string().isoDate();

export const money = Joi.number().min(0).max(100000000000);

export const strongPassword = Joi.string()
  .min(8)
  .max(128)
  .custom((value, helpers) => {
    const ok =
      /[A-Z]/.test(value) &&
      /[a-z]/.test(value) &&
      /[0-9]/.test(value) &&
      /[^A-Za-z0-9]/.test(value);

    return ok
      ? value
      : helpers.message(
          "Password needs an uppercase letter, a lowercase letter, a number and a symbol",
        );
  });

export const publicKeyPem = Joi.string()
  .max(2000)
  .pattern(/^-----BEGIN PUBLIC KEY-----[\s\S]+-----END PUBLIC KEY-----\s*$/, {
    name: "public key",
  });

// A signed action payload always names what it acts on and when
export const signedAction = (extra = {}) =>
  Joi.object({
    action: Joi.string().max(40).required(),
    formHash: hex64,
    remarks: Joi.string().allow("").max(2000),
    timestamp: isoTimestamp,
    ...extra,
  }).unknown(true);
