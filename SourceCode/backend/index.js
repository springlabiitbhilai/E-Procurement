import express from "express";
import { env } from "./config/env.js";
import connectDB from "./db.js";
import {
  securityHeaders,
  corsPolicy,
  blockOperatorInjection,
  notFound,
  errorHandler,
} from "./middleware/security.js";
import { apiLimiter } from "./middleware/rateLimit.js";
import authRoutes from "./routes/authRoutes.js";
import projectRoutes from "./routes/projectsRoutes.js";
import fileRoutes from "./routes/fileRoutes.js";
import recruitmentRoutes from "./routes/recruitmentRoutes.js";
import offerRoutes from "./routes/offerRoutes.js";
import fundReleaseRoutes from "./routes/fundReleaseRoutes.js";

const app = express();

// Behind Render's proxy: use the visitor's real IP (rate limiting, logs)
app.set("trust proxy", env.TRUST_PROXY_HOPS);
app.disable("x-powered-by");

app.use(securityHeaders);
app.use(corsPolicy);
app.use(apiLimiter);

// Signed payloads are small; anything larger is refused
app.use(express.json({ limit: "300kb" }));
app.use(blockOperatorInjection);

// Health check
app.get("/", (req, res) => {
  res.json({ status: "ok", message: "E-Procura backend is running" });
});

// Signup, login, logout, key registration (/api/signup, /api/login ...)
app.use("/api", authRoutes);

app.use("/api/projects", projectRoutes);
app.use("/api/files", fileRoutes);
app.use("/api/recruitment", recruitmentRoutes);
app.use("/api/offers", offerRoutes);
app.use("/api/fund-release", fundReleaseRoutes);

app.use(notFound);
app.use(errorHandler);

// connect to DB, then listen
await connectDB();

app.listen(env.PORT, () => {
  console.log(`Server running on port ${env.PORT}`);
});
