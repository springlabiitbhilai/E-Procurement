import Joi from "joi";
import {
  ROLES,
  institutionalEmail,
  email,
  safeText,
  text,
  strongPassword,
  publicKeyPem,
} from "./common.js";

export const signupBody = Joi.object({
  fullName: safeText(2, 120).required(),
  email: institutionalEmail.required().messages({
    "string.pattern.name": "Email must end with @iitbhilai.ac.in",
  }),
  employeeId: text(1, 40)
    .pattern(/^[A-Za-z0-9._/-]+$/)
    .required()
    .messages({
      "string.pattern.base":
        "Employee ID can only contain letters, numbers and . _ / -",
    }),
  department: safeText(1, 80).required(),
  role: Joi.string()
    .valid(...ROLES)
    .required(),
  password: strongPassword.required(),
  confirmPassword: Joi.string()
    .valid(Joi.ref("password"))
    .messages({ "any.only": "Passwords do not match" }),
  // Needed for officer desks when OFFICER_INVITE_CODE is configured
  inviteCode: Joi.string().allow("").max(100),
});

export const loginBody = Joi.object({
  email: email.required(),
  // Not checked against the signup rules: older accounts may predate them
  password: Joi.string().min(1).max(128).required(),
  role: Joi.string()
    .valid(...ROLES)
    .required(),
});

export const savePublicKeyBody = Joi.object({
  publicKey: publicKeyPem.required(),
});
