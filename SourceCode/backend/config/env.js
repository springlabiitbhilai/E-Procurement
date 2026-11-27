// Validates the environment once, at start-up. A missing or weak setting stops
// the server with a clear message instead of failing later at run time.
import dotenv from "dotenv";
import Joi from "joi";

dotenv.config();

const schema = Joi.object({
  NODE_ENV: Joi.string()
    .valid("development", "production", "test")
    .default("development"),
  PORT: Joi.number().port().default(5000),

  MONGODB_URI: Joi.string()
    .pattern(/^mongodb(\+srv)?:\/\//)
    .required(),

  // Signs every login token: a short or guessable value lets anyone forge a
  // token for any role (see SECURITY-FIXES.md)
  JWT_SECRET: Joi.string().min(32).required(),
  JWT_EXPIRES_IN: Joi.string().default("8h"),

  // One origin, or several separated by commas
  FRONTEND_URL: Joi.string().required(),

  CLOUDINARY_CLOUD_NAME: Joi.string().required(),
  CLOUDINARY_API_KEY: Joi.string().required(),
  CLOUDINARY_API_SECRET: Joi.string().required(),

  // Number of reverse proxies in front of the API (Render = 1). Needed so the
  // rate limiter sees the visitor's IP, not the proxy's.
  TRUST_PROXY_HOPS: Joi.number().integer().min(0).max(5).default(1),

  // When set, signing up for an officer desk (DRRD, DORD, RND, MEDIA_CELL)
  // needs this code. Leave empty only while testing.
  OFFICER_INVITE_CODE: Joi.string().min(12).allow("").default(""),

  // Accounts created before the password change still hold bcrypt(SHA-256(pw)).
  // Keep true until everybody has logged in once, then set to false.
  ALLOW_LEGACY_PREHASH_LOGIN: Joi.boolean().default(true),

  BCRYPT_COST: Joi.number().integer().min(10).max(14).default(11),

  // Chromium cannot start as root without this on some hosts (Docker, Render)
  PUPPETEER_NO_SANDBOX: Joi.boolean().default(false),
}).unknown(true);

const { value, error } = schema.validate(process.env, {
  abortEarly: false,
  convert: true,
});

if (error) {
  // Names only: never print the values
  console.error("Invalid environment configuration:");
  error.details.forEach((d) => console.error(`  - ${d.message.replace(/"/g, "")}`));
  process.exit(1);
}

export const env = {
  ...value,
  isProd: value.NODE_ENV === "production",
  FRONTEND_ORIGINS: value.FRONTEND_URL.split(",")
    .map((o) => o.trim().replace(/\/+$/, ""))
    .filter(Boolean),
};

if (env.isProd && !env.OFFICER_INVITE_CODE) {
  console.warn(
    "WARNING: OFFICER_INVITE_CODE is not set. Anyone can sign up for an officer desk.",
  );
}
