/** The installed Chrome that takes the pictures (step M2) and prints the PDF (step M3): CHROMIUM_PATH, or Chrome's usual place. Nothing is downloaded. */
import fs from "node:fs";
import path from "node:path";

export function findChrome(env: Record<string, string | undefined> = process.env, exists: (p: string) => boolean = fs.existsSync): string {
  const fromEnv = env.CHROMIUM_PATH;
  if (fromEnv) {
    if (!exists(fromEnv)) throw new Error(`CHROMIUM_PATH points at ${fromEnv}, which does not exist.`);
    return fromEnv;
  }
  const candidates =
    process.platform === "win32"
      ? [
          "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
          "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
          path.join(env.LOCALAPPDATA ?? "", "Google", "Chrome", "Application", "chrome.exe"),
        ]
      : process.platform === "darwin"
        ? ["/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
        : ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"];
  const found = candidates.find((c) => exists(c));
  if (!found) throw new Error("No Chrome found. Install Chrome or set CHROMIUM_PATH to a Chrome or Chromium program. Nothing is downloaded.");
  return found;
}
