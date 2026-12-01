// Where puppeteer keeps its Chrome download.
//
// On Render, the default (~/.cache/puppeteer) is filled during the build but
// is NOT part of the running service, so Chrome is "not found" at runtime.
// Keeping it inside the project folder means the copy installed by
// `postinstall` during the build is still there when the server starts.
// Render sets RENDER=true in both build and runtime; locally nothing changes.
const { join } = require("path");

module.exports = process.env.RENDER
  ? { cacheDirectory: join(__dirname, ".cache", "puppeteer") }
  : {};
