// Shared PDF helpers: the recruitment and offer letter PDFs are rendered
// from EJS templates with Puppeteer, using the same letterhead and logos.
import ejs from "ejs";
import path from "path";
import fs from "fs";
import puppeteer from "puppeteer";
import { install, Browser } from "@puppeteer/browsers";
import chromium from "@sparticuz/chromium";
import { fileURLToPath } from "url";
import { env } from "../config/env.js";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// ======================================
// PDF GENERATION
// The advertisement and the approval letter are both rendered from EJS
// templates with Puppeteer, using the same header, footer and logos.
// ======================================

export const loadLogos = () => ({
  logoBase64: fs.readFileSync(
    path.join(__dirname, "../assets/iit-logo.png"),
    "base64",
  ),
  g20Base64: fs.readFileSync(
    path.join(__dirname, "../assets/g20-logo.png"),
    "base64",
  ),
  azadiBase64: fs.readFileSync(
    path.join(__dirname, "../assets/azadi-logo.png"),
    "base64",
  ),
});

const pdfHeaderFooter = ({ logoBase64, g20Base64, azadiBase64 }) => {
    const headerTemplate = `
        <div style="
            width:100%;
            padding:0 25px;
            box-sizing:border-box;
            font-family:'Times New Roman';
        ">

            <div style="
                display:flex;
                justify-content:space-between;
                align-items:flex-start;
                width:100%;
            ">

                <div>
                    <img
                        src="data:image/png;base64,${logoBase64}"
                        style="
                            width:90px;
                            height:auto;
                        "
                    />
                </div>

                <div style="
                    text-align:right;
                    color:#4b3f8f;
                    line-height:1.15;
                    flex:1;
                    margin-top:4px;
                ">

                    <div style="
                        font-size:22px;
                        font-weight:bold;
                    ">
                        भारतीय प्रौद्योगिकी संस्थान भिलाई
                    </div>

                    <div style="
                        font-size:13px;
                        margin-top:2px;
                    ">
                        जिला-दुर्ग, छत्तीसगढ़-491001
                    </div>

                    <div style="
                        font-size:21px;
                        font-weight:bold;
                        margin-top:4px;
                    ">
                        Indian Institute of Technology, Bhilai
                    </div>

                    <div style="
                        font-size:13px;
                        margin-top:2px;
                    ">
                        Dist.- Durg, Chhattisgarh - 491001
                    </div>

                    <div style="
                        font-size:13px;
                        color:#1a4ea1;
                        margin-top:2px;
                    ">
                        Website: www.iitbhilai.ac.in
                    </div>

                </div>

            </div>

        </div>
    `;

    const footerTemplate = `
        <div style="
            width:100%;
            padding:0 25px;
            box-sizing:border-box;
            font-size:10px;
            font-family:'Times New Roman';
        ">

            <div style="
                display:flex;
                justify-content:space-between;
                align-items:center;
                width:100%;
            ">

                <!-- LEFT LOGO -->

                <div style="width:70px;">
                    <img
                        src="data:image/png;base64,${g20Base64}"
                        style="
                            width:65px;
                            height:auto;
                        "
                    />
                </div>

                <!-- CENTER TEXT -->

                <div style="
                    flex:1;
                    text-align:center;
                    line-height:1.4;
                ">

                    Indian Institute of Technology, Bhilai – 491001, Durg district

                    <br>

                    rndoffice@iitbhilai.ac.in

                    <br>

                    Page
                    <span class="pageNumber"></span>
                    of
                    <span class="totalPages"></span>

                </div>

                <!-- RIGHT LOGO -->

                <div style="
                    width:70px;
                    text-align:right;
                ">

                    <img
                        src="data:image/png;base64,${azadiBase64}"
                        style="
                            width:55px;
                            height:auto;
                        "
                    />

                </div>

            </div>

        </div>
    `;
  return { headerTemplate, footerTemplate };
};

// ======================================
// Make sure Chrome is really on disk. On hosts like Render the copy that
// `postinstall` downloads during the build can be missing when the service
// runs ("Browser was not found at the configured executablePath"). In that
// case download the exact build puppeteer expects, into the same folder, once.
// ======================================
let chromeReady = null;

const ensureChrome = () => {
  const executablePath = puppeteer.executablePath();
  if (fs.existsSync(executablePath)) return Promise.resolve(executablePath);

  if (!chromeReady) {
    // .../<cacheDir>/chrome/<platform>-<buildId>/...
    // .../<cacheDir>/chrome/<platform>-<buildId>/chrome-<platform>/chrome
    const match = executablePath.match(/^((.*)[\\/]chrome[\\/][^\\/]+?-([\d.]+))[\\/]/);
    if (!match) {
      return Promise.reject(new Error(`Chrome not found at ${executablePath}`));
    }
    const [, browserDir, cacheDir, buildId] = match;

    // A half-finished download (interrupted build or restart) leaves the
    // folder without the executable, and the installer refuses to touch an
    // existing folder. Remove it so the download can start clean.
    if (fs.existsSync(browserDir)) {
      console.log(`Removing incomplete Chrome download at ${browserDir}`);
      fs.rmSync(browserDir, { recursive: true, force: true });
    }

    console.log(`Chrome missing, downloading build ${buildId} to ${cacheDir} ...`);

    chromeReady = install({ browser: Browser.CHROME, buildId, cacheDir })
      .then(() => {
        if (!fs.existsSync(executablePath)) {
          throw new Error(`Chrome download finished but ${executablePath} is missing`);
        }
        console.log("Chrome downloaded.");
        return executablePath;
      })
      .catch((error) => {
        chromeReady = null; // let the next request try again
        throw error;
      });
  }
  return chromeReady;
};

// Start the download (if needed) as soon as the server boots, so the first
// PDF request doesn't have to wait for it.
// On Render (Linux) use the Chromium bundled in @sparticuz/chromium: it comes
// with `npm install`, so nothing is downloaded while the server runs (the
// runtime download never finished there). Locally the normal puppeteer
// Chrome is used.
const USE_BUNDLED_CHROMIUM = Boolean(process.env.RENDER) && process.platform === "linux";

// Unpack the bundled Chromium only once and share the result. Two requests
// unpacking at the same time make one of them start the file while it is
// still being written ("spawn ETXTBSY").
let bundledPath = null;
const bundledExecutable = () => {
  if (!bundledPath) {
    chromium.setGraphicsMode = false; // PDFs need no GPU
    bundledPath = chromium.executablePath().catch((error) => {
      bundledPath = null;
      throw error;
    });
  }
  return bundledPath;
};

if (USE_BUNDLED_CHROMIUM) {
  bundledExecutable().catch((error) =>
    console.error("Could not unpack Chromium for PDFs:", error.message),
  );
} else {
  ensureChrome().catch((error) =>
    console.error("Could not prepare Chrome for PDFs:", error.message),
  );
}

const launchOptions = async () => {
  if (USE_BUNDLED_CHROMIUM) {
    return {
      executablePath: await bundledExecutable(),
      args: puppeteer.defaultArgs({ args: chromium.args, headless: "shell" }),
      headless: "shell",
      timeout: 60_000,
    };
  }

  const args = [];
  // Chromium refuses to start as root (Docker, some hosts) unless the
  // sandbox is off. Only switch it off when the host needs it.
  if (env.PUPPETEER_NO_SANDBOX) {
    args.push("--no-sandbox", "--disable-setuid-sandbox");
  }
  return { executablePath: await ensureChrome(), headless: true, args, timeout: 60_000 };
};

// ======================================
// At most MAX_BROWSERS Chromium processes run at once. Each one needs a few
// hundred MB, so without a limit a handful of simultaneous requests can
// exhaust a small server. Extra requests wait their turn (up to MAX_WAITING).
// ======================================
const MAX_BROWSERS = 2;
const MAX_WAITING = 20;
let running = 0;
const waiting = [];

const acquire = () =>
  new Promise((resolve, reject) => {
    if (running < MAX_BROWSERS) {
      running++;
      return resolve();
    }
    if (waiting.length >= MAX_WAITING) {
      const error = new Error("PDF generator is busy. Please try again shortly.");
      error.status = 503;
      error.expose = true;
      return reject(error);
    }
    waiting.push(resolve);
  });

const release = () => {
  const next = waiting.shift();
  if (next) next(); // hand the slot straight to the next in line
  else running--;
};

export const launchBrowser = async () => {
  await acquire();

  try {
    // Never let a request hang: give up after 90 s with a clear error
    let timer;
    const browser = await Promise.race([
      launchOptions().then((options) =>
        // the freshly unpacked file can still be busy for a moment: retry once
        puppeteer.launch(options).catch(async (error) => {
          if (!String(error.message).includes("ETXTBSY")) throw error;
          await new Promise((r) => setTimeout(r, 1500));
          return puppeteer.launch(options);
        }),
      ),
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error("Starting the PDF browser took longer than 90 seconds")),
          90_000,
        );
      }),
    ]).finally(() => clearTimeout(timer));

    // the slot is given back when the browser is closed (once)
    const close = browser.close.bind(browser);
    let released = false;
    browser.close = async () => {
      try {
        await close();
      } finally {
        if (!released) {
          released = true;
          release();
        }
      }
    };

    return browser;
  } catch (error) {
    release();
    throw error;
  }
};

// Renders templates/<templateName> with `data` into a PDF buffer.
// The page is locked down: no JavaScript and no network. Letters only need the
// HTML and the logos embedded in it, so a value typed into a form can never
// make the server's browser run a script or fetch a URL.
export const renderPdf = async (browser, templateName, data, logos) => {
  const html = await ejs.renderFile(
    path.join(__dirname, "../templates", templateName),
    { ...data, ...logos },
  );

  const page = await browser.newPage();

  try {
    await page.setJavaScriptEnabled(false);
    await page.setRequestInterception(true);
    page.on("request", (request) => {
      const url = request.url();
      // setContent loads about:blank; logos are data: URIs
      if (url.startsWith("data:") || url === "about:blank") request.continue();
      else request.abort();
    });

    await page.setContent(html);

    return await page.pdf({
      format: "A4",
      printBackground: true,
      displayHeaderFooter: true,
      ...pdfHeaderFooter(logos),
    });
  } finally {
    await page.close();
  }
};

// Diagnostic for GET /health/pdf: tries each step of PDF generation and
// reports which one failed, so a production problem can be seen directly.
export const pdfSelfTest = async () => {
  const started = Date.now();
  let step = "start Chrome";
  try {
    const browser = await launchBrowser();
    try {
      step = "render PDF";
      const page = await browser.newPage();
      await page.setContent("<p>PDF self-test</p>");
      const pdf = await page.pdf({ format: "A4" });
      return {
        ok: true,
        bytes: pdf.length,
        ms: Date.now() - started,
        browser: USE_BUNDLED_CHROMIUM ? "bundled chromium" : "puppeteer chrome",
      };
    } finally {
      await browser.close();
    }
  } catch (error) {
    return { ok: false, failedAt: step, error: error.message, ms: Date.now() - started };
  }
};
