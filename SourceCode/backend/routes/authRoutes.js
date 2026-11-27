import express from "express";
import { auth } from "../middleware/auth.js";
import { validate } from "../middleware/validate.js";
import {
  loginIpLimiter,
  loginAccountLimiter,
  signupLimiter,
  keyLimiter,
} from "../middleware/rateLimit.js";
import {
  signupBody,
  loginBody,
  savePublicKeyBody,
} from "../validators/authSchemas.js";
import {
  signup,
  savePublicKey,
  login,
  logout,
  myPublicKey,
} from "../controllers/authController.js";

const router = express.Router();

router.post("/signup", signupLimiter, validate({ body: signupBody }), signup);

router.post(
  "/save-public-key",
  keyLimiter,
  validate({ body: savePublicKeyBody }),
  savePublicKey,
);

router.post(
  "/login",
  loginIpLimiter,
  loginAccountLimiter,
  validate({ body: loginBody }),
  login,
);

router.post("/logout", auth(), logout);

router.get("/my-public-key", auth(), myPublicKey);

export default router;
