# e-Procura: security fixes and hardening

Response to the de.ci.phe.red Lab audit (4 Nov 2026) plus a full read of the
source in `E-ProcurementShwetank.zip`.

---

## 0. Do this first: your live secrets are in the Git history

This is not in the audit and it outranks every finding in it.

`SourceCode/backend/.env` was committed in `e3b6ada` (10 Oct 2026) and removed
from tracking in `f8bfa2a` (29 Oct). Removing a file does not remove it from
history. I compared hashes (no values were printed): **the `MONGODB_URI`,
`JWT_SECRET` and `CLOUDINARY_API_SECRET` in your current `.env` are identical
to the committed ones.** The repository is `github.com/springlabiitbhilai/E-Procurement`.

Anyone who can read that repository can:

- sign a valid login token for **any role** (Dean, R&D, DRRD) with the JWT secret;
- read, change or delete the whole database with the Mongo credentials;
- read, overwrite or delete every uploaded PDF with the Cloudinary secret.

The `.env` files were also inside the zip you sent me, so rotate regardless.

| Secret | What to do |
|---|---|
| `JWT_SECRET` | Generate a new one (command in `backend/.env.example`). Set it on Render. Everyone is logged out once. |
| MongoDB | Atlas: create a new database user/password, update `MONGODB_URI`, delete the old user. |
| Cloudinary | Dashboard: regenerate the API secret, update `CLOUDINARY_API_SECRET`. |
| Git history | Make the repository private now. Then remove the file from history (`git filter-repo --path SourceCode/backend/.env --invert-paths`, or BFG) and force-push. Treat the old values as burnt even after this. |

The `frontend/.env` holds only the public API URL, so it needs no rotation.
The `.env` files are **not** in the zip I'm returning.

---

## 1. Audit findings

| # | Finding | Status | Where |
|---|---|---|---|
| F1 | NoSQL injection reaches login query | **Fixed** (three layers) | Joi `loginBody` rejects non-string email/password/role; `blockOperatorInjection` refuses any `$` key in body/query/params; login query uses a validated string |
| F2 | Project list exposes all PIs' data | **Fixed** | Lists filter on `submittedBy` (email recorded from the token). `GET /api/projects` is now R&D only (a PI is scoped to their own); the unused DRRD access was removed |
| F3 | No rate limit; enumeration oracle | **Fixed** | 30 attempts / 15 min per IP, 10 failures / 15 min per account; one generic message for unknown email, wrong password, wrong role and inactive account; unknown-email path does the same bcrypt work (no timing difference) |
| F4 | Unsalted client-side SHA-256 | **Fixed, with migration** | The server already ran bcrypt on the digest, so the audit's "unsalted" wording was partly out of date, but the digest was still the real password and the server's length rule was checking a 64-character hash. The browser now sends the password over HTTPS; bcrypt (cost 11) runs on the server; password policy is enforced server-side. Old accounts upgrade to the new hash on their next login. |
| F5 | Canonicalisation relies on key order | **Fixed** | One shared `utils/signature.js`: sorted-key canonical JSON, used by every verifier. Existing signatures still verify (tested), including a signature made with real WebCrypto the way the browser makes it |
| F6 | HS256 token, localStorage, no revocation | **Partly fixed** | Algorithm pinned to HS256; the account is re-checked on **every request** (deactivation, role change and logout take effect immediately); `POST /api/logout` revokes all tokens of the account; default lifetime 8 h (was 24 h); secret must be 32+ characters or the server will not start. **Not changed:** token still lives in localStorage (see section 5) |
| F7 | Missing security headers, stack disclosure | **Fixed** | Helmet on the API; `x-powered-by` removed; JSON error handler (no stack traces, no database messages); `frontend/vercel.json` adds HSTS, CSP, frame, nosniff, referrer and permissions headers |
| F8 | Key registration immutability | **Verified in code, tightened** | Signup rejects an existing email (it always did); the key can be saved once, by the setup-token holder only; the key must be a real RSA key of 2048+ bits |
| A1 | Shared private keys | **Not a code change** | Rotate every key before production (each user regenerates theirs) |
| A2 | Shared passwords | **Not a code change** | Force a reset before production. New signups now need 8+ chars, upper, lower, number, symbol |
| A3 | Self-chosen role at signup | **Mitigated** | Officer roles (DRRD, DORD, RND, MEDIA_CELL) need `OFFICER_INVITE_CODE` when it is set. One active holder per office was already enforced. Set the code before production |

---

## 2. Problems I found that the audit did not

| # | Severity | Problem | Fix |
|---|---|---|---|
| N1 | **Critical** | Production secrets in Git history (section 0) | Rotate |
| N2 | High | **File overwrite.** The project PDF was stored under the uploader's own file name, so a second PI uploading `sanction.pdf` replaced the first one's file and made it show as "tampered". Other uploads used `Date.now()` names, which are guessable on public URLs | Every upload gets a random 128-bit name; `overwrite:false` |
| N3 | High | **A PI could sign someone else's identity.** `piName`, `piEmpId` and `department` came from the form, never checked against the login | Server requires them to match the logged-in PI |
| N4 | High | **Double-booking race.** Two simultaneous "fund available" clicks could both pass the stage check and both block money; two rejects could both release it, inflating the available fund | Every recruitment transition is now one atomic update that only matches while the request is still at the stage it was loaded at (409 on the loser). Block-then-commit with compensation; commit-then-release with rollback |
| N5 | High | `POST /purchase/submit` was unauthenticated, launched Chromium for anyone, and called a function that does not exist | Removed (dead: no screen routes to it) |
| N6 | Medium | `GET /api/projects/pi-list` was public (names and employee IDs) | R&D only |
| N7 | Medium | Uploads checked by file extension only | First bytes verified (`%PDF-`, DOCX zip with `word/`, legacy DOC); 5 MB, 1 file, field limits |
| N8 | Medium | PDF generation: no cap on Chromium processes; the page could run scripts and fetch URLs | Max 2 at once, queue of 20; JavaScript off and all network requests blocked (tested: injected `<script>` did not run, external fetch blocked, page numbers still render). Templates were already safe: every value is HTML-escaped |
| N9 | Medium | Signup rules only in the browser (domain, password, role); same employee ID could register twice | Enforced in Joi on the server |
| N10 | Medium | A malformed ID in a URL or malformed JSON gave a 500 | 400 with a clear message |
| N11 | Low | Fund head name is built into a MongoDB path (`blockedFunds.<head>`) | Allow-list of the five heads in front of every such update |
| N12 | Low | Frontend: PI/R&D screens without a route guard; `PublicRoute` ignored Media Cell; `target="_blank"` without `rel`; debug `console.log` of server replies | Fixed |
| N13 | Low | Unused/risky dependencies: npm placeholders `crypto`, `fs`, `router`; unused `puppeteer-core` and `@sparticuz/chromium` | Removed |
| N14 | Low | `getAllRecruitments` ran one project query per request (N+1), unbounded | One lookup per project code, capped at 500 |

---

## 3. Database validation

- **Joi** (`backend/validators/`): `common.js`, `authSchemas.js`, `projectSchemas.js`, `recruitmentSchemas.js`, `offerSchemas.js`, `fundReleaseSchemas.js`, applied by `middleware/validate.js` on every route that takes input (params, query, body). Environment variables are validated at start-up too (`config/env.js`).
- **Signed payloads are validated but never rewritten.** A signature covers the exact object, so Joi only checks it; the controller still stores what the user signed, byte for byte. Schemas for free-form signed forms keep `unknown(true)`; the project form (exactly 11 known fields) is strict.
- **Mongoose models**: required fields, lengths, email/PEM/base64/https formats, `password` hidden from queries by default (`select:false`), `pwFormat`, `tokenVersion`, `active`, indexes for the lookups every dashboard runs.
- **Immutability** (`utils/immutable.js`): `save()` or any update that touches a signed field (`signedPayload`, `signaturePI`, `submittedBy`, `attachmentUrl`, `requestedBy`) is refused, so a future coding mistake cannot silently invalidate a signature.

---

## 4. Deploy steps (in this order)

1. Rotate the secrets (section 0).
2. Backend: `cd backend && npm install` (adds joi, helmet, express-rate-limit; this also updates `package-lock.json`, commit both). Node 20+.
3. Render environment: set the new `JWT_SECRET` (32+ chars), `MONGODB_URI`, Cloudinary values, `FRONTEND_URL`, `TRUST_PROXY_HOPS=1`, and `OFFICER_INVITE_CODE`. Leave `ALLOW_LEGACY_PREHASH_LOGIN=true` for now. The server prints which setting is wrong and exits if one is missing. If Chromium fails with a sandbox/root error, set `PUPPETEER_NO_SANDBOX=true`.
4. Frontend: deploy to Vercel. `vercel.json` hard-codes your API origin in the CSP (`https://e-procura-api.onrender.com`); change it if the API URL changes.
5. After everyone has logged in once, set `ALLOW_LEGACY_PREHASH_LOGIN=false` (this closes the last "digest is the password" path for old accounts).
6. Give the officer invitation code only to the people who hold those offices.

**What users will notice:** login errors say "check your email, password and role" in every failure case; new passwords need 8+ characters with all four character types; officer signups ask for an invitation code; a second simultaneous click on an approval now gets "just acted on by someone else"; the signed MoM / application form must really be a PDF / Word file.

---

## 5. Honest limits: what I verified and what I could not

**Ran and passed (22 tests, `npm test` in `backend/`):** signature verification (key-order independence, legacy records, tampering, wrong key, garbage input, a **WebCrypto signature produced the way your frontend produces it**), the password migration paths, upload content checks, immutability of the real models. Separately: the locked-down PDF renderer against the real approval-letter template with a real Chromium; all 39 backend modules load and link; frontend lint shows no new errors (the 2 existing fast-refresh errors are in the original code too).

**Could not run here, please run on your side:**

- **The 10 Joi tests are skipped** (no network to install Joi). `npm install && npm test` runs them. They use realistic payloads and attack strings; **if any fails, send me the message**: it most likely means a schema is stricter than a real form.
- **Nothing was run against MongoDB.** The atomic transitions (`commit()` in `recruitmentController.js`) follow the pattern your offer controller already uses in production, but the first real test should be: Dean approves; click approve twice quickly; R&D fund check twice quickly; reject after fund block and confirm the available amount returns exactly once.
- **The Vite build could not run** (the zipped `node_modules` holds Windows binaries). Syntax and imports are lint-checked only. Open the Vercel preview and watch the browser console on login, a PDF preview and a download; if the CSP blocks something, the console names the directive.
- Suggested smoke test: PI signup/login (an existing account should upgrade silently), project registration, recruitment request through all desks, offer flow, fund release, logout then reuse the old token (must give 401).

**Left alone on purpose, for you to decide:**

1. **Token in localStorage.** Moving to httpOnly cookies is the better design, but your frontend (Vercel) and API (Render) are different sites, so browsers increasingly block those cookies; it needs a shared domain first. The CSP and revocation reduce the exposure meanwhile.
2. **Signup has no email verification.** Anyone can register `anyone@iitbhilai.ac.in` as a PI. Needs a mail service (OTP link). Until then, treat PI identity as "claimed", and R&D approval as the real check.
3. **Sanction-order amounts are not machine-verified.** The server checks the PDF hash and that heads sum to the total the PI entered, but cannot read the PDF. R&D comparing the PDF with the numbers is the control; the audit's "inflated budget" test would succeed for that reason.
4. **Cloudinary files are public-by-URL.** Names are now unguessable, but the true fix is Cloudinary "authenticated" delivery with signed URLs.
5. **Append-only key history** (audit F8) is not implemented: replacing a user's key is still a manual database edit.
6. The `Documentation/` folder still describes browser-side password hashing; update that section.
