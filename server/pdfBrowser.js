import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { resolveChromePath } from "./chromePath.js";

const LINUX_ARGS = ["--headless=new", "--no-sandbox", "--disable-setuid-sandbox", "--disable-dev-shm-usage", "--disable-gpu"];

function systemChromePath() {
  try {
    return resolveChromePath();
  } catch {
    return null;
  }
}

async function launchOptions() {
  if (process.env.CHROME_PATH) {
    return {
      executablePath: resolveChromePath(),
      headless: true,
      args: LINUX_ARGS,
    };
  }

  if (process.platform === "linux") {
    const systemChrome = systemChromePath();
    if (systemChrome) {
      return {
        executablePath: systemChrome,
        headless: true,
        args: LINUX_ARGS,
      };
    }
    return {
      executablePath: await chromium.executablePath(),
      headless: chromium.headless,
      args: [...chromium.args, "--no-sandbox", "--disable-setuid-sandbox"],
    };
  }

  return {
    executablePath: resolveChromePath(),
    headless: true,
    args: ["--headless=new", "--disable-gpu"],
  };
}

export async function renderHtmlPdf(html) {
  const browser = await puppeteer.launch(await launchOptions());
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0" });
    const pdf = await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
    // Puppeteer returns a Uint8Array. Baileys only accepts a Node Buffer for media.
    return Buffer.from(pdf);
  } finally {
    await browser.close();
  }
}
