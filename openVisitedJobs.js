/**
 * Open Visited Jobs (Node.js/Puppeteer)
 *
 * Reads visited_jobs.csv (produced by autoApply.js) and opens job_url
 * entries in batches of BATCH_SIZE separate tabs, starting from a given
 * row index. After each batch it pauses and waits for you to press
 * Enter in the terminal before opening the next batch (or "q" to stop).
 *
 * PREREQUISITES:
 *   - visited_jobs.csv must exist in the same folder (from autoApply.js)
 *   - naukri_cookies.json (optional) - if present, tabs open with your
 *     logged-in session; otherwise jobs open logged-out
 *
 * USAGE:
 *   node openVisitedJobs.js
 *
 *   On launch it asks for a starting row index (0-based, header row
 *   excluded) in the terminal - press Enter alone to start at 0.
 *   After each batch of BATCH_SIZE tabs it asks again - press Enter to
 *   open the next batch, or type "q" to quit (it then tells you which
 *   index to enter next time to resume).
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const puppeteer = require("puppeteer");

const config = require("./profile.config");

// ---------------- CONFIG ----------------
const VISITED_LOG = path.join(__dirname, "visited_jobs.csv");
const COOKIES_FILE = path.join(__dirname, "naukri_cookies.json");
const BATCH_SIZE = 10;
const TAB_STAGGER_MS = 600; // small delay between opening each tab in a batch
// -----------------------------------------

// Parses one CSV line, handling quoted fields (visited_jobs.csv quotes
// title/company/job_url and replaces embedded " with ', so no escaped
// quotes to worry about).
function parseCsvLine(line) {
  const fields = [];
  let cur = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
      } else if (ch === ",") {
        fields.push(cur);
        cur = "";
      } else {
        cur += ch;
      }
    }
  }
  fields.push(cur);
  return fields;
}

function loadVisitedJobs() {
  if (!fs.existsSync(VISITED_LOG)) {
    console.error(`No ${VISITED_LOG} found. Run autoApply.js first to generate it.`);
    process.exit(1);
  }

  const lines = fs.readFileSync(VISITED_LOG, "utf-8").split(/\r?\n/).filter(Boolean);
  if (lines.length === 0) return [];

  const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const idx = (name, fallback) => {
    const found = header.indexOf(name);
    return found === -1 ? fallback : found;
  };

  const iId = idx("job_id", 0);
  const iTitle = idx("title", 1);
  const iCompany = idx("company", 2);
  const iUrl = idx("job_url", 3);
  const iResume = header.indexOf("resume_type");
  const iTime = idx("timestamp", 4);

  const rows = [];
  for (let i = 1; i < lines.length; i++) { // skip header
    const cols = parseCsvLine(lines[i]);
    const job_url = cols[iUrl];
    if (job_url) {
      rows.push({
        job_id: cols[iId] || "",
        title: cols[iTitle] || "",
        company: cols[iCompany] || "",
        job_url,
        resume_type: iResume === -1 ? "" : (cols[iResume] || ""),
        timestamp: cols[iTime] || "",
      });
    }
  }

  return rows;
}

function prompt(promptText) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => {
    rl.question(promptText, (answer) => {
      rl.close();
      resolve(answer.trim().toLowerCase());
    });
  });
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

(async () => {
  const jobs = loadVisitedJobs();
  if (jobs.length === 0) {
    console.log("visited_jobs.csv has no data rows.");
    return;
  }

  console.log(`Loaded ${jobs.length} rows from visited_jobs.csv (valid indices: 0-${jobs.length - 1}).`);

  let startIndex = 0;
  while (true) {
    const raw = await prompt("Start at which row index? (Enter for 0): ");
    if (raw === "") { startIndex = 0; break; }
    const parsed = parseInt(raw, 10);
    if (isNaN(parsed) || parsed < 0 || parsed >= jobs.length) {
      console.log(`  Enter a number between 0 and ${jobs.length - 1}.`);
      continue;
    }
    startIndex = parsed;
    break;
  }

  // ---- launch browser with persistent profile, load session cookies if available ----
  fs.mkdirSync(config.chromeProfileDir, { recursive: true });
  const browser = await puppeteer.launch({
    headless: false,
    userDataDir: config.chromeProfileDir,
    defaultViewport: null,
    args: ["--start-maximized"],
  });

  if (fs.existsSync(COOKIES_FILE)) {
    const cookiePage = await browser.newPage();
    const cookies = JSON.parse(fs.readFileSync(COOKIES_FILE, "utf-8"));
    await cookiePage.setCookie(...cookies);
    await cookiePage.close();
    console.log("Loaded session cookies from naukri_cookies.json.");
  } else {
    console.log("No naukri_cookies.json found - tabs will open logged-out.");
  }

  let index = startIndex;

  while (index < jobs.length) {
    const batch = jobs.slice(index, index + BATCH_SIZE);
    console.log(`\n--- Opening rows ${index} to ${index + batch.length - 1} (${batch.length} jobs) ---`);

    for (let i = 0; i < batch.length; i++) {
      const job = batch[i];
      const rowNum = index + i;
      const resumeTag = job.resume_type ? ` [${job.resume_type}]` : "";
      console.log(`  [${rowNum}]${resumeTag} ${job.title} @ ${job.company}`);

      const tab = await browser.newPage();
      try {
        await tab.goto(job.job_url, { waitUntil: "domcontentloaded", timeout: 60000 });
      } catch (e) {
        console.log(`    Failed to open: ${e.message}`);
      }

      if (i < batch.length - 1) await sleep(TAB_STAGGER_MS);
    }

    index += batch.length;

    if (index >= jobs.length) {
      console.log("\nReached end of visited_jobs.csv.");
      break;
    }

    const answer = await prompt(
      `\nOpened through index ${index - 1}. Press Enter to open next ${BATCH_SIZE} (or "q" to quit): `
    );

    if (answer === "q" || answer === "quit") {
      console.log(`\nStopping. Resume later by running the script again and entering ${index} at the start prompt.`);
      break;
    }
  }

  console.log("\nDone. Browser left open so you can keep reviewing the tabs - close it manually when finished.");
})();