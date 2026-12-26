import chromium from "@sparticuz/chromium";
import puppeteer from "puppeteer-core";
import { resolveChromePath } from "./chromePath.js";

export async function renderHtmlPdf(html) {
  const useBundledLinux = process.platform === "linux" && !process.env.CHROME_PATH;
  const launch =
    useBundledLinux
      ? {
          executablePath: await chromium.executablePath(),
          headless: chromium.headless,
          args: chromium.args,
        }
      : {
          executablePath: resolveChromePath(),
          headless: true,
          args: ["--headless=new", "--no-sandbox", "--disable-dev-shm-usage", "--disable-gpu"],
        };

  const browser = await puppeteer.launch(launch);
  try {
    const page = await browser.newPage();
    await page.setContent(html, { waitUntil: "networkidle0" });
    return await page.pdf({
      format: "A4",
      printBackground: true,
      preferCSSPageSize: true,
    });
  } finally {
    await browser.close();
  }
}