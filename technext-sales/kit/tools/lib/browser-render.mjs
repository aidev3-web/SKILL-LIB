// The page as a real browser shows it after its scripts ran: headless Chrome or Edge with --dump-dom. Used by tools/fetch-web-job.mjs
// (an AI worker reading a page) and tools/web-source-compare.mjs. Only opens the address it is given; the caller checks it is public.
import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36";
export const findBrowser = () => [process.env.CHROME_PATH, "C:/Program Files/Google/Chrome/Application/chrome.exe", "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe", "/usr/bin/google-chrome", "/usr/bin/chromium", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"]
  .find((p) => p && existsSync(p));

/** @returns {Promise<string>} the rendered HTML */
export function renderWithBrowser(url, { timeoutMs = 45_000, browser = findBrowser() } = {}) {
  return new Promise((resolve, reject) => {
    if (!browser) return reject(new Error("no_browser"));
    const dir = mkdtempSync(join(tmpdir(), "wsc-"));
    const p = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", "--disable-extensions", "--mute-audio", `--user-agent=${UA}`,
      "--window-size=1280,2000", "--virtual-time-budget=10000", `--user-data-dir=${dir}`, "--dump-dom", url], { stdio: ["ignore", "pipe", "ignore"] });
    let buf = "", done = false;
    const finish = (fn, v) => { if (done) return; done = true; clearTimeout(timer); try { rmSync(dir, { recursive: true, force: true }); } catch {} fn(v); };
    const timer = setTimeout(() => { spawn("taskkill", ["/pid", String(p.pid), "/T", "/F"], { stdio: "ignore" }).on("error", () => p.kill()); finish(reject, new Error("browser_timeout")); }, timeoutMs);
    p.stdout.on("data", (d) => { buf += d; if (buf.length > 8_000_000) p.kill(); });
    p.on("error", (e) => finish(reject, e));
    p.on("close", () => finish(resolve, buf));
  });
}
