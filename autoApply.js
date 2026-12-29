/**
 * Naukri Auto-Apply Bot (Node.js/Puppeteer)
 * Tailored for: Pradumn Singh Patel (Frontend & Full Stack Developer)
 *
 * Features:
 *   - Dual-resume routing:
 *       * Frontend / React / Next.js / UI roles  -> resumes/frontend_resume.pdf
 *       * Full Stack / MERN / Node.js roles      -> resumes/fullstack_resume.pdf
 *   - Strict experience filtering: applies ONLY to jobs requiring < 4 years
 *   - Skill & language matching extracted from both resumes (profile.config.js)
 *   - Automatic resume switching on Naukri profile & apply-modal file uploads
 *   - Safe --dry-run mode to preview matches & resume routing without applying
 *   - Puppeteer v22+ compatible (no deprecated page.$x calls)
 *
 * PREREQUISITES:
 *   npm install
 *   Place PDFs in ./resumes/frontend_resume.pdf and ./resumes/fullstack_resume.pdf
 *   node saveCookies.js   (one-time manual login)
 *
 * USAGE:
 *   node autoApply.js
 *   node autoApply.js --dry-run
 *   node autoApply.js --role frontend
 *   node autoApply.js --role fullstack --max-applies 10
 *   node autoApply.js --no-resume-switch
 */

const puppeteer = require("puppeteer");
const fs = require("fs");
const path = require("path");
const config = require("./profile.config");
const { evaluateJob, findChatbotAnswer } = require("./matcher");
const { autofillExternalPage } = require("./externalApply");

// ---------------- CLI ARGS ----------------
function parseArgs(argv = process.argv.slice(2)) {
  const args = {
    dryRun: false,
    role: "all", // "all" | "frontend" | "fullstack"
    maxApplies: config.search.maxApplies,
    autoSwitchProfileResume: config.search.autoSwitchProfileResume,
    fillExternal: fs.existsSync(path.join(__dirname, "applicant.local.json")),
    skills: [...(config.search.defaultSkillsFilter || ["React.js", "JavaScript", "TypeScript", "Node.js", "SQL"])],
    experienceParam: String(config.candidate.experience.searchExperienceParam || "4"),
    jobAgeDays: Number(config.search.jobAgeDays || 1),
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--role" && argv[i + 1]) {
      const val = argv[++i].toLowerCase();
      if (["all", "frontend", "fullstack"].includes(val)) args.role = val;
      else console.warn(`Unknown --role "${val}", defaulting to "all".`);
    } else if (arg === "--max-applies" && argv[i + 1]) {
      const parsed = parseInt(argv[++i], 10);
      if (!Number.isNaN(parsed) && parsed > 0) args.maxApplies = parsed;
    } else if (arg === "--skills" && argv[i + 1]) {
      const list = argv[++i].split(",").map((s) => s.trim()).filter(Boolean);
      if (list.length > 0) args.skills = list;
    } else if (arg === "--experience" && argv[i + 1]) {
      const exp = parseInt(argv[++i], 10);
      if (!Number.isNaN(exp) && exp >= 0) args.experienceParam = String(exp);
    } else if (arg === "--job-age" && argv[i + 1]) {
      const age = parseInt(argv[++i], 10);
      if (!Number.isNaN(age) && age > 0) args.jobAgeDays = age;
    } else if (arg === "--no-resume-switch") {
      args.autoSwitchProfileResume = false;
    } else if (arg === "--fill-external") {
      args.fillExternal = true;
    } else if (arg === "--skip-external") {
      args.fillExternal = false;
    }
  }
  return args;
}

// ---------------- CONFIG ----------------
const LOCATIONS = config.search.locations;
const INCLUDE_REMOTE = config.search.includeRemote;
const REMOTE_SENTINEL = "REMOTE";
const ONLY_JOB_AGE_1 = config.search.onlyJobAge1;
const MAX_PAGES = config.search.maxPages;
const MIN_DELAY = config.search.minDelayMs;
const MAX_DELAY = config.search.maxDelayMs;

const COOKIES_FILE = path.join(__dirname, "naukri_cookies.json");
const APPLIED_LOG = path.join(__dirname, "applied_jobs.csv");
const VISITED_LOG = path.join(__dirname, "visited_jobs.csv");
const EXTERNAL_LOG = path.join(__dirname, "external_jobs.csv");
const UNRESOLVED_LOG = path.join(__dirname, "unresolved_popups.csv");
const NAUKRI_PROFILE_URL = "https://www.naukri.com/mnjuser/profile";

// ------------------------------------------

function randomDelay(min = MIN_DELAY, max = MAX_DELAY) {
  const ms = Math.floor(Math.random() * (max - min + 1)) + min;
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function escapeCsv(val) {
  const s = String(val ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function ensureCsvHeader(filePath, header) {
  const needsHeader = !fs.existsSync(filePath) || fs.statSync(filePath).size === 0;
  if (needsHeader) {
    fs.writeFileSync(filePath, header + "\n", "utf-8");
  }
}

function appendCsvRow(filePath, header, fields) {
  ensureCsvHeader(filePath, header);
  fs.appendFileSync(filePath, fields.map(escapeCsv).join(",") + "\n", "utf-8");
}

function loadIdSetFromCsv(filePath) {
  const ids = new Set();
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) return ids;
  const lines = fs.readFileSync(filePath, "utf-8").split(/\r?\n/).filter(Boolean);
  for (let i = 1; i < lines.length; i++) {
    const id = lines[i].split(",")[0]?.replace(/^"|"$/g, "").trim();
    if (id) ids.add(id);
  }
  return ids;
}

function logVisited(jobId, title, company, jobUrl, evaluation) {
  const header = "job_id,title,company,job_url,resume_type,experience,match_score,matched_skills,timestamp";
  appendCsvRow(VISITED_LOG, header, [
    jobId,
    title,
    company,
    jobUrl,
    evaluation.resumeType || "",
    evaluation.experience ? evaluation.experience.raw : "",
    evaluation.skills ? evaluation.skills.totalScore : 0,
    evaluation.skills ? evaluation.skills.all.join("; ") : "",
    new Date().toISOString(),
  ]);
}

function logApplied(jobId, title, company, evaluation) {
  const header = "job_id,title,company,resume_type,resume_file,experience,match_score,matched_skills,timestamp";
  appendCsvRow(APPLIED_LOG, header, [
    jobId,
    title,
    company,
    evaluation.resumeType || "",
    evaluation.resumePath ? path.basename(evaluation.resumePath) : "",
    evaluation.experience ? evaluation.experience.raw : "",
    evaluation.skills ? evaluation.skills.totalScore : 0,
    evaluation.skills ? evaluation.skills.all.join("; ") : "",
    new Date().toISOString(),
  ]);
}

function logExternal(jobId, title, company, email, jobUrl, evaluation) {
  const header = "job_id,title,company,email,job_url,resume_type,experience,matched_skills,timestamp";
  appendCsvRow(EXTERNAL_LOG, header, [
    jobId,
    title,
    company,
    email || "",
    jobUrl,
    evaluation.resumeType || "",
    evaluation.experience ? evaluation.experience.raw : "",
    evaluation.skills ? evaluation.skills.all.join("; ") : "",
    new Date().toISOString(),
  ]);
}

function logUnresolved(jobId, title, company, resumeType, questionText, jobUrl) {
  const header = "job_id,title,company,resume_type,question,job_url,timestamp";
  appendCsvRow(UNRESOLVED_LOG, header, [
    jobId,
    title,
    company,
    resumeType || "",
    (questionText || "").replace(/\s+/g, " ").trim(),
    jobUrl,
    new Date().toISOString(),
  ]);
}

// Puppeteer v22+ friendly element finder (replaces removed page.$x)
async function findClickableByText(page, texts, tagSelectors = "button, a") {
  const needles = texts.map((t) => t.toLowerCase());
  const handle = await page.evaluateHandle(
    (selector, matchTexts) => {
      const els = Array.from(document.querySelectorAll(selector));
      return (
        els.find((el) => {
          const rect = el.getBoundingClientRect();
          if (rect.width === 0 || rect.height === 0) return false;
          const text = (el.innerText || el.textContent || "").trim().toLowerCase();
          return matchTexts.some((m) => text.includes(m));
        }) || null
      );
    },
    tagSelectors,
    needles
  );
  const el = handle.asElement();
  if (!el) {
    await handle.dispose();
    return null;
  }
  return el;
}

// Crude email finder - scans visible page text for an email address pattern
async function findEmailOnPage(targetPage) {
  try {
    const bodyText = await targetPage.evaluate(() => document.body.innerText);
    const match = bodyText.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/);
    return match ? match[0] : null;
  } catch {
    return null;
  }
}

function loadCookies() {
  if (!fs.existsSync(COOKIES_FILE)) {
    console.error(`No ${COOKIES_FILE} found. Run "node saveCookies.js" first and log in manually.`);
    process.exit(1);
  }
  const raw = fs.readFileSync(COOKIES_FILE, "utf-8").trim();
  if (!raw) {
    console.error(`${COOKIES_FILE} is empty. Run "node saveCookies.js" first and log in manually.`);
    process.exit(1);
  }
  try {
    const cookies = JSON.parse(raw);
    if (!Array.isArray(cookies) || cookies.length === 0) {
      throw new Error("Cookie file does not contain a non-empty array.");
    }
    return cookies;
  } catch (err) {
    console.error(`Invalid JSON in ${COOKIES_FILE}: ${err.message}. Re-run "node saveCookies.js".`);
    process.exit(1);
  }
}

const warnedMissingResumes = new Set();
function resumeFileExists(resumeType) {
  const info = config.resumes[resumeType];
  if (!info || !info.filePath) return false;
  if (fs.existsSync(info.filePath)) return true;
  if (!warnedMissingResumes.has(resumeType)) {
    warnedMissingResumes.add(resumeType);
    console.warn(
      `  [WARN] Missing ${info.label} resume PDF at: ${info.filePath}\n` +
        `         Place your PDF there so auto-upload / profile switching can use it.`
    );
  }
  return false;
}

/**
 * Uploads the selected resume PDF on Naukri's profile page so that direct
 * Naukri 1-click applies submit the correct resume (Frontend vs FullStack).
 */
async function switchProfileResume(browser, resumeType) {
  const info = config.resumes[resumeType];
  if (!info || !resumeFileExists(resumeType)) return false;

  console.log(`    Switching Naukri profile resume -> ${info.label} (${path.basename(info.filePath)})...`);
  const profilePage = await browser.newPage();
  try {
    await profilePage.goto(NAUKRI_PROFILE_URL, { waitUntil: "networkidle2", timeout: 60000 });
    await randomDelay(2000, 3500);

    // SELECTOR: Naukri profile resume upload input
    const fileInput = await profilePage.$(
      "#attachCV, input#attachCV, input[type='file'][accept*='pdf'], input[type='file']"
    );
    if (!fileInput) {
      console.warn("    Could not find resume file input on Naukri profile page (selectors may need updating).");
      return false;
    }

    await fileInput.uploadFile(info.filePath);
    await randomDelay(3500, 5500);
    console.log(`    Profile resume uploaded: ${path.basename(info.filePath)}`);
    return true;
  } catch (err) {
    console.warn(`    Failed to switch profile resume: ${err.message}`);
    return false;
  } finally {
    try {
      if (!profilePage.isClosed()) await profilePage.close();
    } catch {}
  }
}

/**
 * If an apply popup/modal exposes its own resume file input, upload the
 * matching resume PDF directly there.
 */
async function tryUploadResumeInPopup(jobPage, resumeType) {
  if (!resumeFileExists(resumeType)) return false;
  try {
    const fileInput = await jobPage.$(
      ".chatbot_DrawerContentWrapper input[type='file'], [class*='modal'] input[type='file'], input[type='file'][accept*='pdf']"
    );
    if (!fileInput) return false;
    await fileInput.uploadFile(config.resumes[resumeType].filePath);
    await randomDelay(2000, 3500);
    console.log(`    Uploaded ${config.resumes[resumeType].label} resume inside apply popup.`);
    return true;
  } catch (err) {
    console.warn(`    Popup resume upload skipped: ${err.message}`);
    return false;
  }
}

/**
 * Extracts structured details from a Naukri job search card.
 */
async function readCardDetails(card) {
  return card.evaluate((el) => {
    const titleEl = el.querySelector("a.title");
    const companyEl = el.querySelector("a.comp-name, .comp-name");
    const expEl = el.querySelector(".expwdth, .exp, [class*='exp-wrap'], span[title*='Yrs'], span[title*='yrs']");
    const skillEls = Array.from(el.querySelectorAll("ul.tags-gt li, .tags-gt li, [class*='tag-li']"));

    return {
      title: titleEl ? (titleEl.innerText || "").trim() : "",
      jobUrl: titleEl ? titleEl.href || "" : "",
      company: companyEl ? (companyEl.innerText || "").trim() : "Unknown",
      experienceText: expEl ? (expEl.getAttribute("title") || expEl.innerText || "").trim() : "",
      skillsText: skillEls.map((s) => (s.innerText || "").trim()).filter(Boolean).join(", "),
    };
  });
}

/**
 * Extracts structured details (experience badge, key skills, JD text) from a
 * Naukri job detail page.
 */
async function readJobPageDetails(jobPage) {
  return jobPage.evaluate(() => {
    const expEl = document.querySelector(
      "[class*='jhc__exp'], .exp, [class*='experience'], span[title*='Yrs'], span[title*='yrs']"
    );
    const skillEls = Array.from(
      document.querySelectorAll(
        "[class*='key-skill'] a, [class*='styles_chip'], a[class*='chip'], .key-skill a"
      )
    );
    const descEl = document.querySelector(
      "[class*='JDC__dang-inner-html'], .job-desc, [class*='job-desc'], section[class*='job-desc']"
    );

    return {
      experienceText: expEl ? (expEl.getAttribute("title") || expEl.innerText || "").trim() : "",
      skillsText: skillEls.map((s) => (s.innerText || "").trim()).filter(Boolean).join(", "),
      descriptionText: descEl ? (descEl.innerText || "").trim() : "",
    };
  });
}

/**
 * Handles Naukri's post-apply chatbot/questionnaire popup, if present.
 */
async function handleApplyPopup(jobPage, jobId, title, company, resumeType, jobUrl) {
  const MAX_POPUP_STEPS = 6;

  for (let step = 0; step < MAX_POPUP_STEPS; step++) {
    await randomDelay(1200, 2200);

    await tryUploadResumeInPopup(jobPage, resumeType);

    const modal = await jobPage.$(".chatbot_DrawerContentWrapper, .chatbot_Drawer, [class*='chatbot']");
    if (!modal) return true;

    let questionText = "";
    try {
      const qEls = await jobPage.$$("[class*='botMsg'], [class*='chatbot_MessageContainer'] [class*='botMsg']");
      if (qEls.length > 0) {
        questionText = (await (await qEls[qEls.length - 1].getProperty("innerText")).jsonValue()) || "";
      }
    } catch {}

    const textInput = await jobPage.$(
      ".chatbot_DrawerContentWrapper input[type='text'], .chatbot_DrawerContentWrapper textarea, [class*='chatbot'] input[type='text'], [class*='chatbot'] textarea"
    );

    const optionChips = await jobPage.$$(
      ".chatbot_DrawerContentWrapper [class*='chatbot_ListItem'], [class*='chatbot'] [class*='ListItem'], [class*='chatbot'] li[class*='option']"
    );

    const continueBtn = await findClickableByText(
      jobPage,
      ["save and continue", "submit", "continue", "skip"],
      "button"
    );

    if (questionText) {
      const answer = findChatbotAnswer(questionText, config);

      if (answer) {
        if (optionChips.length > 0) {
          let clicked = false;
          for (const chip of optionChips) {
            const chipText = ((await (await chip.getProperty("innerText")).jsonValue()) || "").toLowerCase();
            if (chipText.includes(answer.toLowerCase())) {
              await chip.click();
              clicked = true;
              await randomDelay(800, 1500);
              break;
            }
          }
          if (!clicked && optionChips[0]) {
            await optionChips[0].click();
            await randomDelay(800, 1500);
          }
        } else if (textInput) {
          await textInput.click();
          await textInput.type(answer, { delay: 50 });
          await randomDelay(500, 1000);
        }

        if (continueBtn) {
          await continueBtn.click();
          await randomDelay(1000, 2000);
          continue;
        }
        return true;
      }

      if (textInput || optionChips.length > 0) {
        console.log(`    Unrecognized popup question - logging for manual review: "${questionText.slice(0, 80)}..."`);
        logUnresolved(jobId, title, company, resumeType, questionText, jobUrl);
        return false;
      }
    }

    if (continueBtn) {
      await continueBtn.click();
      await randomDelay(1000, 2000);
      continue;
    }

    return true;
  }

  console.log("    Popup handler hit max steps - leaving as-is.");
  logUnresolved(jobId, title, company, resumeType, "MAX_STEPS_REACHED", jobUrl);
  return false;
}

function slugify(keyword) {
  return keyword
    .toLowerCase()
    .replace(/,/g, " ")
    .replace(/\./g, "-dot-")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-");
}

function buildSearchUrl(keyword, location, pageNo, jobAgeDays, experienceParam) {
  const slug = slugify(keyword);
  const k = encodeURIComponent(keyword.toLowerCase());

  let url;
  if (location === REMOTE_SENTINEL) {
    url = `https://www.naukri.com/${slug}-jobs?k=${k}&wfhType=2&experience=${experienceParam}`;
  } else if (location) {
    const locSlug = location.toLowerCase().replace(/\s+/g, "-");
    const l = encodeURIComponent(location.toLowerCase());
    url = `https://www.naukri.com/${slug}-jobs-in-${locSlug}?k=${k}&l=${l}&experience=${experienceParam}`;
  } else {
    url = `https://www.naukri.com/${slug}-jobs?k=${k}&experience=${experienceParam}`;
  }

  if (pageNo > 1) url += `&pageNo=${pageNo}`;
  if (jobAgeDays) url += `&jobAge=${jobAgeDays}`;
  return url;
}

function describeLocation(location) {
  if (location === REMOTE_SENTINEL) return "Remote (WFH)";
  return location || "All India";
}

function buildKeywordList(roleFilter, skillsFilter) {
  const combinedSkillQuery = (skillsFilter || []).join(", ");
  const roleKeywords =
    roleFilter === "frontend"
      ? [...config.search.keywordSearches.frontend]
      : roleFilter === "fullstack"
        ? [...config.search.keywordSearches.fullstack]
        : [
            ...config.search.keywordSearches.frontend,
            ...config.search.keywordSearches.fullstack,
          ];

  // Always start with the exact multi-skill filter query first
  // (e.g. "React.js, JavaScript, TypeScript, Node.js, SQL")
  return combinedSkillQuery ? [combinedSkillQuery, ...roleKeywords] : roleKeywords;
}

/**
 * Verifies the Naukri Freshness filter ("Last 1 day") is active on the page
 * in case Naukri strips/resets the query param during SPA hydration.
 */
async function ensureFreshnessFilterOnPage(page, jobAgeDays) {
  if (!jobAgeDays) return;
  try {
    const currentUrl = page.url() || "";
    if (currentUrl.includes(`jobAge=${jobAgeDays}`)) return;

    const labelText = jobAgeDays === 1 ? "last 1 day" : `last ${jobAgeDays} days`;
    const applied = await page.evaluate((target) => {
      const clickable = Array.from(document.querySelectorAll("a, button, li, span, label"));
      const match = clickable.find((el) => {
        const text = (el.innerText || el.textContent || "").trim().toLowerCase();
        return text === target || text.includes(target);
      });
      if (match) {
        match.click();
        return true;
      }
      return false;
    }, labelText);
    if (applied) {
      await randomDelay(2000, 3500);
    }
  } catch {
    // non-fatal; URL param already requested jobAge
  }
}

/**
 * Finds the best Naukri Apply button on a job detail page, skipping
 * "Already Applied" / "Applied" indicators cleanly.
 */
async function findNaukriApplyButton(jobPage) {
  const directSelectors = [
    "#apply-button",
    "button.apply-button",
    "button[class*='apply-button']",
    "a[class*='apply-button']",
    "button[id*='apply-button']",
  ];

  for (const sel of directSelectors) {
    const btn = await jobPage.$(sel);
    if (btn) {
      const text = ((await (await btn.getProperty("innerText")).jsonValue()) || "").trim().toLowerCase();
      if (text) return { btn, text };
    }
  }

  const fallbackBtn = await findClickableByText(jobPage, ["apply on company site", "apply now", "apply"], "button, a");
  if (fallbackBtn) {
    const text = ((await (await fallbackBtn.getProperty("innerText")).jsonValue()) || "").trim().toLowerCase();
    if (text && !text.includes("filter") && !text.includes("save")) {
      return { btn: fallbackBtn, text };
    }
  }

  return { btn: null, text: "" };
}

/**
 * Checks the job page for visible confirmation that an apply succeeded.
 */
async function hasApplyConfirmation(jobPage) {
  try {
    return await jobPage.evaluate(() => {
      const bodyText = (document.body.innerText || "").toLowerCase();
      if (
        bodyText.includes("you have successfully applied") ||
        bodyText.includes("applied successfully") ||
        bodyText.includes("successfully applied to")
      ) {
        return true;
      }
      const btn = document.querySelector("#apply-button, button.apply-button, button[class*='apply-button']");
      if (btn) {
        const t = (btn.innerText || "").trim().toLowerCase();
        if (t === "applied" || t.includes("already applied")) return true;
      }
      return false;
    });
  } catch {
    return false;
  }
}

(async () => {
  const args = parseArgs();
  const cookies = loadCookies();
  const keywordSearches = buildKeywordList(args.role, args.skills);

  // Build effective config honoring any CLI --experience override
  const runtimeConfig = {
    ...config,
    candidate: {
      ...config.candidate,
      experience: {
        ...config.candidate.experience,
        searchExperienceParam: args.experienceParam,
        maxYearsExclusive: Math.max(
          config.candidate.experience.maxYearsExclusive,
          parseInt(args.experienceParam, 10) + 1
        ),
      },
    },
  };

  console.log("=== Naukri Auto-Apply Bot ===");
  console.log(`Candidate     : ${runtimeConfig.candidate.name}`);
  console.log(`Skill Filters : ${args.skills.join(", ")}`);
  console.log(`Exp Filter    : ${args.experienceParam} yrs (accepts minExp <= ${runtimeConfig.candidate.experience.maxYearsExclusive - 1} yrs)`);
  console.log(`Freshness     : Last ${args.jobAgeDays} day(s) (jobAge=${args.jobAgeDays})`);
  console.log(`Role Filter   : ${args.role}`);
  console.log(`Keywords      : ${keywordSearches.join(" | ")}`);
  console.log(`Dry Run       : ${args.dryRun ? "YES (no applications will be submitted)" : "NO"}`);
  console.log(`Max Applies   : ${args.maxApplies}`);
  console.log(`Profile Switch: ${args.autoSwitchProfileResume ? "ON" : "OFF"}`);
  console.log(`Fill External : ${args.fillExternal ? "ON (Workday / ATS autofill)" : "OFF (log only)"}`);
  resumeFileExists("frontend");
  resumeFileExists("fullstack");

  fs.mkdirSync(runtimeConfig.chromeProfileDir, { recursive: true });
  const browser = await puppeteer.launch({
    headless: false,
    userDataDir: runtimeConfig.chromeProfileDir, // persistent Chrome profile (not incognito)
    defaultViewport: null,
    args: ["--start-maximized"],
    protocolTimeout: 120000,
  });

  process.on("SIGTERM", async () => {
    console.log("\nReceived SIGTERM — closing browser...");
    try { if (browser.connected) await browser.close(); } catch {}
    process.exit(0);
  });

  const pages = await browser.pages();
  const page = pages[0] || (await browser.newPage());
  await page.setCookie(...cookies);

  const appliedJobs = loadIdSetFromCsv(APPLIED_LOG);
  const visitedJobs = loadIdSetFromCsv(VISITED_LOG);
  let appliesDone = 0;
  let externalCount = 0;
  let unresolvedCount = 0;
  let currentProfileResume = null; // tracks which resume was last uploaded to Naukri profile

  const passes = ONLY_JOB_AGE_1 ? [args.jobAgeDays] : [null, args.jobAgeDays];
  const searchLocations = [null, ...LOCATIONS, ...(INCLUDE_REMOTE ? [REMOTE_SENTINEL] : [])];

  for (const keyword of keywordSearches) {
    if (appliesDone >= args.maxApplies) break;

    for (const location of searchLocations) {
      if (appliesDone >= args.maxApplies) break;

      for (const jobAgePass of passes) {
        if (appliesDone >= args.maxApplies) break;

        for (let pageNo = 1; pageNo <= MAX_PAGES; pageNo++) {
          if (appliesDone >= args.maxApplies) break;

          const url = buildSearchUrl(keyword, location, pageNo, jobAgePass, args.experienceParam);
          console.log(
            `\n--- [${keyword}] ${describeLocation(location)} | exp=${args.experienceParam} | freshness=${jobAgePass ? jobAgePass + "d" : "default"} | page ${pageNo}: ${url}`
          );

          try {
            await page.goto(url, { waitUntil: "networkidle2", timeout: 60000 });
          } catch (e) {
            console.log(`  Failed to load page: ${e.message}`);
            continue;
          }
          await randomDelay(3000, 6000);
          if (jobAgePass) await ensureFreshnessFilterOnPage(page, jobAgePass);

          // SELECTOR: job cards
          const jobCards = await page.$$("div.srp-jobtuple-wrapper, article.jobTuple");

          if (jobCards.length === 0) {
            console.log("  No job cards found - selectors may be outdated, no results, or captcha shown.");
            break;
          }

          console.log(`  Found ${jobCards.length} job cards.`);

          for (const card of jobCards) {
            if (appliesDone >= args.maxApplies) break;

            let cardData;
            try {
              cardData = await readCardDetails(card);
            } catch (e) {
              console.log(`  Error reading card: ${e.message}`);
              continue;
            }

            const { title, jobUrl, company, experienceText, skillsText } = cardData;
            if (!title || !jobUrl) continue;

            const jobId = jobUrl.split("-").pop().split("?")[0];

            if (appliedJobs.has(jobId)) {
              console.log(`  Skipping (already applied): ${title} @ ${company}`);
              continue;
            }

            if (visitedJobs.has(jobId)) {
              console.log(`  Skipping (already visited): ${title} @ ${company}`);
              continue;
            }

            const cardEval = evaluateJob(
              { title, experienceText, skillsText },
              { stage: "card", roleFilter: args.role },
              runtimeConfig
            );

            if (!cardEval.shouldApply) {
              console.log(
                `  Skipping (${cardEval.reason}): ${title} @ ${company} [exp: ${experienceText || "n/a"}]`
              );
              continue;
            }

            if (args.dryRun) {
              console.log(
                `  [DRY RUN] Would open -> ${title} @ ${company} | resume=${cardEval.resumeType} | exp="${experienceText || "n/a"}" | skills=${cardEval.skills.all.join(", ")}`
              );
              continue;
            }

            console.log(
              `  Opening: ${title} @ ${company} | target_resume=${cardEval.resumeType} | exp="${experienceText || "n/a"}"`
            );

            const jobPage = await browser.newPage();
            try {
              await jobPage.goto(jobUrl, { waitUntil: "networkidle2", timeout: 60000 });
              await randomDelay(2500, 4500);

              const detailData = await readJobPageDetails(jobPage);
              const fullEval = evaluateJob(
                {
                  title,
                  experienceText: detailData.experienceText || experienceText,
                  skillsText: [skillsText, detailData.skillsText].filter(Boolean).join(", "),
                  descriptionText: detailData.descriptionText,
                },
                { stage: "full", roleFilter: args.role },
                runtimeConfig
              );

              logVisited(jobId, title, company, jobUrl, fullEval);
              visitedJobs.add(jobId);

              if (!fullEval.shouldApply) {
                console.log(
                  `    Skipping after JD check (${fullEval.reason}): ${title} @ ${company} [exp: ${fullEval.experience ? fullEval.experience.raw : "n/a"}]`
                );
                continue;
              }

              const resumeType = fullEval.resumeType;
              const resumeLabel = runtimeConfig.resumes[resumeType].label;
              console.log(
                `    Matched! Resume=${resumeLabel} | Skills(${fullEval.skills.totalScore}): ${fullEval.skills.all.slice(0, 10).join(", ")}`
              );

              // SELECTOR: apply button
              const { btn: applyBtn, text: btnText } = await findNaukriApplyButton(jobPage);

              if (!applyBtn) {
                console.log("    No apply button found - skipping.");
                continue;
              }

              if (btnText === "applied" || btnText.includes("already applied")) {
                console.log(`    Already applied on Naukri -> ${title} @ ${company}`);
                logApplied(jobId, title, company, fullEval);
                appliedJobs.add(jobId);
                continue;
              }

              const looksExternalByText = btnText.includes("company site") || btnText.includes("external");

              // Switch active resume on Naukri profile only when applying directly & resume changed
              if (
                !looksExternalByText &&
                args.autoSwitchProfileResume &&
                currentProfileResume !== resumeType &&
                resumeFileExists(resumeType)
              ) {
                const switched = await switchProfileResume(browser, resumeType);
                if (switched) currentProfileResume = resumeType;
              }

              const pagesBefore = (await browser.pages()).length;

              try {
                await applyBtn.click();
              } catch (clickErr) {
                console.log(`    Click failed: ${clickErr.message}`);
                continue;
              }
              await randomDelay(2500, 4500);

              const pagesAfter = await browser.pages();
              let externalPage = null;
              if (pagesAfter.length > pagesBefore) {
                const candidate = pagesAfter[pagesAfter.length - 1];
                const candidateUrl = candidate.url();
                if (candidateUrl && !candidateUrl.includes("naukri.com")) {
                  externalPage = candidate;
                }
              }

              const currentUrl = jobPage.url();
              const navigatedExternal = currentUrl && !currentUrl.includes("naukri.com");

              if (looksExternalByText || externalPage || navigatedExternal) {
                const targetPage = externalPage || jobPage;
                const email = await findEmailOnPage(targetPage);
                const externalUrl = externalPage ? externalPage.url() : currentUrl;
                console.log(
                  `    External/company-site apply detected. Email: ${email || "none"}. Resume=${resumeLabel}. URL: ${externalUrl}`
                );
                logExternal(jobId, title, company, email, externalUrl || jobUrl, fullEval);
                externalCount++;

                if (args.fillExternal && externalUrl && !externalUrl.includes("naukri.com")) {
                  try {
                    await autofillExternalPage(targetPage, {
                      resumeType,
                      interactive: true,
                      jobTitle: title,
                      company,
                    });
                  } catch (extErr) {
                    console.warn(`    [External Autofill] Error: ${extErr.message}`);
                  }
                } else {
                  console.log("    Skipping external autofill (run `npm run setup-profile` or pass --fill-external).");
                }

                if (externalPage) {
                  try {
                    await externalPage.close();
                  } catch {}
                }
              } else {
                const popupOk = await handleApplyPopup(jobPage, jobId, title, company, resumeType, jobUrl);
                const confirmed = popupOk || (await hasApplyConfirmation(jobPage));

                if (confirmed) {
                  console.log(`    APPLIED [${resumeLabel}] -> ${title} @ ${company}`);
                  logApplied(jobId, title, company, fullEval);
                  appliedJobs.add(jobId);
                  appliesDone++;
                } else {
                  console.log(`    Apply incomplete (unresolved popup question) -> ${title} @ ${company}`);
                  unresolvedCount++;
                }
              }
            } catch (e) {
              console.log(`    Error on job page: ${e.message}`);
            } finally {
              try {
                if (!jobPage.isClosed()) await jobPage.close();
              } catch {}
              await randomDelay();
            }
          }
        }
      }
    }
  }

  console.log(`\nDone. Summary -> Applied: ${appliesDone} | External: ${externalCount} | Unresolved: ${unresolvedCount}`);
  await browser.close();
})();
