import { accessSync, constants } from "node:fs";
import { execSync } from "node:child_process";
import { platform } from "node:os";
import path from "node:path";

let cached;

function exists(filePath) {
  try {
    accessSync(filePath, constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function fromPath(command) {
  try {
    const flag = platform() === "win32" ? "where" : "which";
    const found = execSync(`${flag} ${command}`, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })
      .trim()
      .split(/\r?\n/)[0]
      ?.trim();
    return found && exists(found) ? found : null;
  } catch {
    return null;
  }
}

function platformCandidates() {
  const os = platform();
  if (os === "win32") {
    const local = process.env.LOCALAPPDATA;
    return [
      "chrome.exe",
      path.join(process.env.ProgramFiles || "C:\\Program Files", "Google\\Chrome\\Application\\chrome.exe"),
      path.join(process.env["ProgramFiles(x86)"] || "C:\\Program Files (x86)", "Google\\Chrome\\Application\\chrome.exe"),
      local ? path.join(local, "Google\\Chrome\\Application\\chrome.exe") : "",
    ].filter(Boolean);
  }
  if (os === "darwin") {
    return [
      "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
      "/Applications/Chromium.app/Contents/MacOS/Chromium",
    ];
  }
  return [
    "/usr/bin/google-chrome-stable",
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/snap/bin/chromium",
  ];
}

export function resolveChromePath() {
  if (cached) return cached;

  const tried = new Set();
  const candidates = [];

  if (process.env.CHROME_PATH) {
    candidates.push(process.env.CHROME_PATH);
    candidates.push(fromPath(process.env.CHROME_PATH));
  }
  candidates.push(...platformCandidates());
  for (const name of ["google-chrome-stable", "google-chrome", "chromium", "chromium-browser", "chrome.exe", "chrome"]) {
    candidates.push(fromPath(name));
  }

  for (const candidate of candidates) {
    if (!candidate || tried.has(candidate)) continue;
    tried.add(candidate);
    if (exists(candidate)) {
      cached = candidate;
      return cached;
    }
  }

  const hint =
    platform() === "win32"
      ? "Install Google Chrome or set CHROME_PATH in .env (e.g. C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe)."
      : "Install Chromium/Chrome or set CHROME_PATH in the server environment.";
  throw new Error(`Chrome is required to build invoice PDFs. ${hint}`);
}