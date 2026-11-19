// Shared PDF helpers: the recruitment and offer letter PDFs are rendered
// from EJS templates with Puppeteer, using the same letterhead and logos.
import ejs from "ejs";
import path from "path";
import fs from "fs";
import puppeteer from "puppeteer";
import chromium from "@sparticuz/chromium";
import { fileURLToPath } from "url";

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

export const launchBrowser = async () => {
  // for local
//   return puppeteer.launch({
//     executablePath: puppeteer.executablePath(),
//     headless: true,
//   });

  // for Production
  const isProduction = process.env.NODE_ENV === "production";

  return puppeteer.launch({
    executablePath: isProduction
      ? await chromium.executablePath()
      : puppeteer.executablePath(),
    args: isProduction ? chromium.args : [],
    headless: true,
  });
};

// Renders templates/<templateName> with `data` into a PDF buffer
export const renderPdf = async (browser, templateName, data, logos) => {
  const html = await ejs.renderFile(
    path.join(__dirname, "../templates", templateName),
    { ...data, ...logos },
  );

  const page = await browser.newPage();

  try {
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

