/**
 * Run this once (or whenever your Naukri session expires).
 * Opens Chrome with a persistent profile (.chrome-profile/) — NOT incognito —
 * so your login persists across runs.
 *
 * Automatically detects when you finish logging in on Naukri, saves session
 * cookies to naukri_cookies.json, closes Chrome, and exits cleanly.
 * You can also press Enter (or click "Continue / Save Now" in the dashboard)
 * to save immediately, or close the browser window / send SIGTERM to cancel.
 */

const puppeteer = require("puppeteer");
const fs = require("fs");
const readline = require("readline");
const config = require("./profile.config");

const COOKIES_FILE = "naukri_cookies.json";
const LOGIN_URL = "https://www.naukri.com/nlogin/login";
const AUTH_COOKIE_NAMES = new Set(["nauk_at", "NKWAP", "MYNAUKRI[UNID]", "nauk_rt"]);

async function hasAuthenticatedSession(page) {
  const url = (page.url() || "").toLowerCase();
  if (!url.includes("naukri.com")) return false;
  // Still on the login/register page
  if (url.includes("/nlogin") || url.includes("/registration")) return false;

  // Logged-in dashboard/profile pages are a strong signal
  if (url.includes("/mnjuser/homepage") || url.includes("/mnjuser/profile") || url.includes("/mnjuser/")) {
    return true;
  }

  // Otherwise check for known Naukri auth cookies
  try {
    const cookies = await page.cookies("https://www.naukri.com");
    return cookies.some((c) => AUTH_COOKIE_NAMES.has(c.name) && c.value);
  } catch {
    return false;
  }
}

(async () => {
  fs.mkdirSync(config.chromeProfileDir, { recursive: true });

  const browser = await puppeteer.launch({
    headless: false,
    userDataDir: config.chromeProfileDir, // persistent Chrome profile (not incognito)
    defaultViewport: null,
    args: ["--start-maximized"],
  });

  let finished = false;
  let pollTimer = null;
  let rl = null;

  async function cleanup(exitCode = 0) {
    if (finished) return;
    finished = true;
    if (pollTimer) clearInterval(pollTimer);
    if (rl) {
      try { rl.close(); } catch {}
    }
    try {
      if (browser.connected) await browser.close();
    } catch {}
    process.exit(exitCode);
  }

  async function saveAndExit(page, reason) {
    if (finished) return;
    try {
      console.log(`Saving cookies (${reason})...`);
      const cookies = await page.cookies("https://www.naukri.com", "https://login.naukri.com");
      if (!cookies || cookies.length === 0) {
        console.warn("Warning: no cookies captured yet.");
      }
      fs.writeFileSync(COOKIES_FILE, JSON.stringify(cookies, null, 2));
      console.log(`Saved ${cookies.length} cookies to ${COOKIES_FILE}.`);
    } catch (err) {
      console.error(`Failed to save cookies: ${err.message}`);
    }
    await cleanup(0);
  }

  // Clean shutdown on Stop / Ctrl+C / browser close
  process.on("SIGTERM", () => {
    console.log("Received SIGTERM — closing browser and exiting.");
    cleanup(0);
  });
  process.on("SIGINT", () => {
    console.log("Received SIGINT — closing browser and exiting.");
    cleanup(0);
  });
  browser.on("disconnected", () => {
    if (!finished) {
      console.log("Browser window closed — exiting.");
      cleanup(0);
    }
  });

  const pages = await browser.pages();
  const page = pages[0] || (await browser.newPage());

  // Check if the persistent profile is already logged in
  console.log(`Using persistent Chrome profile: ${config.chromeProfileDir}`);
  await page.goto(LOGIN_URL, { waitUntil: "networkidle2", timeout: 60000 }).catch(() => {});

  if (await hasAuthenticatedSession(page)) {
    console.log("Already logged in via saved Chrome profile!");
    await new Promise((r) => setTimeout(r, 1500));
    await saveAndExit(page, "existing session detected");
    return;
  }

  console.log("Log in manually in the Chrome window.");
  console.log("Cookies will be saved AUTOMATICALLY once you reach your Naukri homepage.");
  console.log("(Or press Enter / click 'Save & Finish' in the dashboard once logged in.)");

  // Auto-detect login completion every 2s
  pollTimer = setInterval(async () => {
    if (finished) return;
    try {
      const openPages = await browser.pages();
      for (const p of openPages) {
        if (await hasAuthenticatedSession(p)) {
          clearInterval(pollTimer);
          pollTimer = null;
          console.log(`Login detected on ${p.url()} — waiting briefly for cookies to settle...`);
          await new Promise((r) => setTimeout(r, 2000));
          await saveAndExit(p, "auto-detected login");
          return;
        }
      }
    } catch {
      // ignore transient navigation errors while polling
    }
  }, 2000);

  // Also allow manual Enter trigger from terminal or dashboard
  rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  rl.question("", async () => {
    if (!finished) {
      const openPages = await browser.pages().catch(() => [page]);
      const target = openPages.find((p) => (p.url() || "").includes("naukri.com")) || page;
      await saveAndExit(target, "manual continue");
    }
  });
})();
