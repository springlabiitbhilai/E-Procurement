// Where puppeteer keeps its Chrome download.
//
// On Render, the default (~/.cache/puppeteer) is filled during the build but
// is NOT part of the running service, and downloads during the build were
// left incomplete. So on Render:
//   - Chrome lives inside the project folder (kept at runtime), and
//   - the build does not download it (skipDownload); the server downloads it
//     itself on first start, see ensureChrome() in utils/pdfUtils.js.
// Render sets RENDER=true in both build and runtime; locally nothing changes
// (npm install downloads Chrome to the usual place as before).
const { join } = require("path");

module.exports = process.env.RENDER
  ? { cacheDirectory: join(__dirname, ".cache", "puppeteer"), skipDownload: true }
  : {};
