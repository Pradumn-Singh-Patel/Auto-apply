#!/usr/bin/env node
/**
 * External Career Site & Workday Portal Autofill Module
 *
 * Supports:
 *   - Workday (*.myworkdayjobs.com)
 *   - Greenhouse, Lever, Ashby, SmartRecruiters, iCIMS, Zoho Recruit,
 *     Darwinbox, Keka, and generic HTML/React application forms.
 *
 * Safety rules:
 *   - Never attempts to solve/bypass CAPTCHAs, anti-bot gates, or login walls.
 *     When one is detected, pauses so you can complete it manually in the
 *     visible browser window, then press Enter to continue autofilling.
 *   - Never invents missing personal data (blank fields in applicant.local.json
 *     are left blank and reported).
 *   - Defaults to pausing before final Submit so you can review everything.
 *
 * Standalone usage:
 *   node externalApply.js --url "https://company.wd1.myworkdayjobs.com/..." --role fullstack
 *   node externalApply.js --from-csv external_jobs.csv
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");
const config = require("./profile.config");

const EXAMPLE_PROFILE_PATH = path.join(__dirname, "applicant.config.example.json");
const LOCAL_PROFILE_PATH = path.join(__dirname, "applicant.local.json");

function loadApplicantProfile(customPath) {
  const candidates = [customPath, LOCAL_PROFILE_PATH, EXAMPLE_PROFILE_PATH].filter(Boolean);
  for (const p of candidates) {
    if (fs.existsSync(p)) {
      const raw = fs.readFileSync(p, "utf-8").trim();
      if (raw) {
        return {
          profile: JSON.parse(raw),
          sourcePath: p,
          isLocal: path.resolve(p) === path.resolve(LOCAL_PROFILE_PATH),
        };
      }
    }
  }
  throw new Error("No applicant profile found. Run `npm run setup-profile` or create applicant.local.json.");
}

function detectPortal(url) {
  const u = String(url || "").toLowerCase();
  if (u.includes("myworkdayjobs.com") || u.includes("workday.com")) return "workday";
  if (u.includes("greenhouse.io")) return "greenhouse";
  if (u.includes("lever.co")) return "lever";
  if (u.includes("ashbyhq.com")) return "ashby";
  if (u.includes("smartrecruiters.com")) return "smartrecruiters";
  if (u.includes("icims.com")) return "icims";
  if (u.includes("zohorecruit")) return "zoho";
  if (u.includes("darwinbox")) return "darwinbox";
  if (u.includes("keka.com")) return "keka";
  return "generic";
}

function detectMissingProfileFields(profile) {
  const missing = [];
  const p = profile.personal || {};
  const l = profile.links || {};
  const c = profile.compensation || {};

  if (!p.streetAddress) missing.push("personal.streetAddress");
  if (!p.postalCode) missing.push("personal.postalCode");
  if (!l.linkedinUrl) missing.push("links.linkedinUrl");
  if (!l.portfolioUrl) missing.push("links.portfolioUrl");
  if (!l.githubUrl) missing.push("links.githubUrl");
  if (!c.currentCtcLpa) missing.push("compensation.currentCtcLpa");
  if (!c.expectedCtcLpa) missing.push("compensation.expectedCtcLpa");
  if (!c.noticePeriodDays) missing.push("compensation.noticePeriodDays");
  if (!c.earliestStartDate) missing.push("compensation.earliestStartDate");

  return missing;
}

function normalizeHint(descriptor) {
  return [
    descriptor.automationId,
    descriptor.label,
    descriptor.ariaLabel,
    descriptor.placeholder,
    descriptor.name,
    descriptor.id,
  ]
    .filter(Boolean)
    .join(" ")
    .toLowerCase()
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function boolToYesNo(val) {
  return val ? "Yes" : "No";
}

/**
 * Returns a tailored cover letter string by substituting the target job title
 * and company name into the template when known.
 */
function buildCoverLetterText(profile, { jobTitle = "", company = "", resumeType = "fullstack" } = {}) {
  let text = (profile && profile.coverLetterDefault) || (config.coverLetter && config.coverLetter.defaultText) || "";
  if (!text) return "";

  const cleanTitle = String(jobTitle || "").trim();
  const cleanCompany = String(company || "").trim();

  if (cleanTitle) {
    text = text.replace(/Software Development Engineer position/i, `${cleanTitle} position`);
  }
  if (cleanCompany && cleanCompany.toLowerCase() !== "unknown") {
    text = text.replace(/at your organization/i, `at ${cleanCompany}`);
  }
  if (resumeType === "frontend") {
    text = text.replace(/strong expertise in full-stack\s+development/i, "strong expertise in frontend and full-stack development");
  }
  return text;
}

/**
 * Pure mapper: given a form field descriptor and applicant profile, returns
 * { key, value, isBool? } or null if no confident match or value is empty.
 */
function resolveFieldValue(descriptor, profile, resumeType = "fullstack", jobContext = {}) {
  const p = profile.personal || {};
  const l = profile.links || {};
  const c = profile.compensation || {};
  const pref = profile.preferences || {};
  const eeo = profile.eeo || {};
  const exp = (profile.experience && profile.experience[0]) || {};
  const edu = (profile.education && profile.education[0]) || {};

  const hint = normalizeHint(descriptor);
  const inputType = String(descriptor.type || "").toLowerCase();
  if (!hint || inputType === "password" || inputType === "hidden" || inputType === "file") {
    return null;
  }

  const email =
    (p.emailsByRole && p.emailsByRole[resumeType]) ||
    p.primaryEmail ||
    "";

  const make = (key, value, extra = {}) => {
    if (value === undefined || value === null || String(value).trim() === "") return null;
    return { key, value: String(value), ...extra };
  };

  // Explicit Workday data-automation-id mappings first
  const autoId = String(descriptor.automationId || "").toLowerCase();
  if (autoId.includes("legalnamesection_firstname") || autoId === "firstname") return make("firstName", p.firstName);
  if (autoId.includes("legalnamesection_middlename") || autoId === "middlename") return make("middleName", p.middleName);
  if (autoId.includes("legalnamesection_lastname") || autoId === "lastname") return make("lastName", p.lastName);
  if (autoId.includes("addresssection_addressline1")) return make("streetAddress", p.streetAddress);
  if (autoId.includes("addresssection_city")) return make("city", p.city);
  if (autoId.includes("addresssection_postalcode")) return make("postalCode", p.postalCode);
  if (autoId.includes("addresssection_countryregion")) return make("state", p.state);
  if (autoId.includes("email")) return make("email", email);
  if (autoId.includes("phone-number") || autoId === "phonenumber") return make("phoneNumber", p.phoneNumber);
  if (autoId.includes("country-phone-code")) return make("phoneCountryCode", p.phoneCountryCode);
  if (autoId.includes("linkedin")) return make("linkedinUrl", l.linkedinUrl);

  // Links / URLs
  if (hint.includes("linkedin")) return make("linkedinUrl", l.linkedinUrl);
  if (hint.includes("github")) return make("githubUrl", l.githubUrl);
  if (hint.includes("portfolio") || hint.includes("personal website") || hint.includes("website url") || hint === "website") {
    return make("portfolioUrl", l.portfolioUrl);
  }

  // Names
  if (/\b(first name|given name|fname)\b/.test(hint)) return make("firstName", p.firstName);
  if (/\b(middle name|mname)\b/.test(hint)) return make("middleName", p.middleName);
  if (/\b(last name|family name|surname|lname)\b/.test(hint)) return make("lastName", p.lastName);
  if (/\b(full name|legal name|candidate name|your name)\b/.test(hint) || hint === "name") {
    return make("fullName", p.fullName);
  }

  // Contact
  if (inputType === "email" || /\b(email|e-mail)\b/.test(hint)) return make("email", email);
  if (/\b(country code|phone code|dial code)\b/.test(hint)) return make("phoneCountryCode", p.phoneCountryCode);
  if (inputType === "tel" || /\b(phone|mobile|contact number|telephone)\b/.test(hint)) {
    return make("phoneNumber", p.phoneNumber || p.phone);
  }

  // Address
  if (/\b(street address|address line 1|current address|residential address|mailing address)\b/.test(hint) || hint === "address") {
    return make("streetAddress", p.streetAddress);
  }
  if (/\b(postal code|zip code|pin code|pincode|zip)\b/.test(hint)) return make("postalCode", p.postalCode);
  if (/\b(city|town|current location)\b/.test(hint)) return make("city", p.city);
  if (/\b(state|province|region)\b/.test(hint) && !hint.includes("united states")) return make("state", p.state);
  if (/\bcountry\b/.test(hint) && !hint.includes("code")) return make("country", p.country);

  // Compensation & availability
  if (/\b(expected ctc|expected salary|expected compensation|desired salary|salary expectation)\b/.test(hint)) {
    return make("expectedCtcLpa", c.expectedCtcLpa ? `${c.expectedCtcLpa} LPA` : "");
  }
  if (/\b(current ctc|current salary|present ctc|current compensation|last drawn)\b/.test(hint)) {
    return make("currentCtcLpa", c.currentCtcLpa ? `${c.currentCtcLpa} LPA` : "");
  }
  if (/\b(notice period|days notice)\b/.test(hint)) {
    return make("noticePeriodDays", c.noticePeriodDays ? `${c.noticePeriodDays} Days` : "");
  }
  if (/\b(serving notice|currently on notice)\b/.test(hint)) {
    return make("currentlyServingNotice", boolToYesNo(c.currentlyServingNotice), { isBool: true, boolVal: Boolean(c.currentlyServingNotice) });
  }
  if (/\b(last working day|lwd)\b/.test(hint)) return make("lastWorkingDay", c.lastWorkingDay);
  if (/\b(offer in hand|holding an offer|existing offer)\b/.test(hint)) {
    return make("hasOfferInHand", boolToYesNo(c.hasOfferInHand), { isBool: true, boolVal: Boolean(c.hasOfferInHand) });
  }
  if (/\b(earliest start|joining date|available to start|start date|availability)\b/.test(hint)) {
    return make("earliestStartDate", c.earliestStartDate);
  }

  // Experience & Education
  if (/\b(total experience|years of experience|relevant experience|work experience)\b/.test(hint)) {
    return make("totalExperienceYears", pref.totalExperienceYears);
  }
  if (/\b(current company|current employer|present employer|organization)\b/.test(hint)) {
    return make("currentCompany", pref.currentCompany || exp.company);
  }
  if (/\b(current title|current role|job title|designation)\b/.test(hint)) {
    return make("currentTitle", pref.currentTitle || exp.title);
  }
  if (/\b(school|university|college|institution)\b/.test(hint)) return make("school", edu.school);
  if (/\b(degree|qualification)\b/.test(hint)) return make("degree", edu.degree);
  if (/\b(field of study|major|branch|discipline|specialization)\b/.test(hint)) return make("fieldOfStudy", edu.fieldOfStudy);
  if (/\b(gpa|cgpa|grade|percentage)\b/.test(hint)) return make("gpa", edu.gpa);

  // Work authorization & preferences
  if (/\b(sponsor|sponsorship|visa)\b/.test(hint)) {
    return make("requiresSponsorship", boolToYesNo(pref.requiresSponsorship), { isBool: true, boolVal: Boolean(pref.requiresSponsorship) });
  }
  if (/\b(authorized to work|legally authorized|eligible to work|right to work)\b/.test(hint)) {
    return make("authorizedToWorkInIndia", boolToYesNo(pref.authorizedToWorkInIndia), { isBool: true, boolVal: Boolean(pref.authorizedToWorkInIndia) });
  }
  if (/\b(relocate|relocation)\b/.test(hint)) {
    return make("willingToRelocate", boolToYesNo(pref.willingToRelocate), { isBool: true, boolVal: Boolean(pref.willingToRelocate) });
  }
  if (/\b(previously worked|former employee|worked for us before|worked here before)\b/.test(hint)) {
    return make("previouslyEmployedAtCompany", boolToYesNo(pref.previouslyEmployedAtCompany), { isBool: true, boolVal: Boolean(pref.previouslyEmployedAtCompany) });
  }
  if (/\b(relative|family member|related to anyone)\b/.test(hint)) {
    return make("hasRelativeAtCompany", boolToYesNo(pref.hasRelativeAtCompany), { isBool: true, boolVal: Boolean(pref.hasRelativeAtCompany) });
  }
  if (/\b(how did you hear|referral source|source)\b/.test(hint) && !hint.includes("open source")) {
    return make("howDidYouHear", pref.howDidYouHear);
  }

  // Cover letter / summary textarea
  if (descriptor.tagName === "textarea" && /\b(cover letter|why do you want|additional information|about yourself|note to hiring)\b/.test(hint)) {
    return make("coverLetterDefault", buildCoverLetterText(profile, { ...jobContext, resumeType }));
  }

  // Optional EEO / Diversity
  if (/\bgender\b/.test(hint)) return make("gender", eeo.gender);
  if (/\b(veteran|military)\b/.test(hint)) return make("veteranStatus", eeo.veteranStatus);
  if (/\bdisability\b/.test(hint)) return make("disabilityStatus", eeo.disabilityStatus);
  if (/\b(race|ethnicity)\b/.test(hint)) return make("ethnicity", eeo.ethnicity);

  return null;
}

function waitForEnter(promptText) {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) =>
    rl.question(promptText, () => {
      rl.close();
      resolve();
    })
  );
}

async function detectBlockers(page) {
  return page.evaluate(() => {
    const bodyText = (document.body.innerText || "").toLowerCase();
    const hasCaptcha = Boolean(
      document.querySelector(
        'iframe[src*="recaptcha"], iframe[src*="hcaptcha"], iframe[src*="turnstile"], [class*="captcha"], #px-captcha'
      )
    );
    const hasPasswordInput = Boolean(document.querySelector('input[type="password"]'));
    const looksLikeSignIn =
      hasPasswordInput &&
      /sign in|log in|create account|already have an account/.test(bodyText);
    return { hasCaptcha, looksLikeSignIn };
  });
}

async function uploadResumeIfPresent(page, resumeType) {
  const resumeInfo = config.resumes[resumeType];
  if (!resumeInfo || !fs.existsSync(resumeInfo.filePath)) {
    return { uploaded: false, reason: "resume_file_missing" };
  }

  const fileInputs = await page.$$('input[type="file"]');
  let fallbackInput = null;
  let resumeInput = null;

  for (const inp of fileInputs) {
    const meta = await inp.evaluate((el) => {
      const grp = el.closest('[data-automation-id^="formField"], .field, .form-group, fieldset');
      const label = grp ? (grp.querySelector("label, legend")?.innerText || "") : "";
      return [
        el.getAttribute("data-automation-id") || "",
        el.name || "",
        el.id || "",
        el.getAttribute("aria-label") || "",
        label,
      ].join(" ").toLowerCase();
    });
    if (meta.includes("cover")) continue; // reserve cover-letter inputs for uploadCoverLetterIfPresent
    if (meta.includes("resume") || meta.includes("cv") || meta.includes("file-upload-input-ref")) {
      resumeInput = inp;
      break;
    }
    if (!fallbackInput) fallbackInput = inp;
  }

  const target = resumeInput || fallbackInput;
  if (!target) return { uploaded: false, reason: "no_file_input_found" };

  try {
    await target.uploadFile(resumeInfo.filePath);
    await new Promise((r) => setTimeout(r, 2000));
    return { uploaded: true, file: path.basename(resumeInfo.filePath) };
  } catch (err) {
    return { uploaded: false, reason: err.message };
  }
}

async function uploadCoverLetterIfPresent(page, profile) {
  const configuredPath = (profile && profile.coverLetterFile)
    ? path.resolve(__dirname, profile.coverLetterFile)
    : (config.coverLetter && config.coverLetter.filePath);

  if (!configuredPath || !fs.existsSync(configuredPath)) {
    return { uploaded: false, reason: "cover_letter_file_missing" };
  }

  const fileInputs = await page.$$('input[type="file"]');
  for (const inp of fileInputs) {
    const meta = await inp.evaluate((el) => {
      const grp = el.closest('[data-automation-id^="formField"], .field, .form-group, fieldset');
      const label = grp ? (grp.querySelector("label, legend")?.innerText || "") : "";
      return [
        el.getAttribute("data-automation-id") || "",
        el.name || "",
        el.id || "",
        el.getAttribute("aria-label") || "",
        label,
      ].join(" ").toLowerCase();
    });
    if (meta.includes("cover")) {
      try {
        await inp.uploadFile(configuredPath);
        await new Promise((r) => setTimeout(r, 1500));
        return { uploaded: true, file: path.basename(configuredPath) };
      } catch (err) {
        return { uploaded: false, reason: err.message };
      }
    }
  }
  return { uploaded: false, reason: "no_cover_letter_input_found" };
}

/**
 * Inspects visible form controls on the page, maps them with resolveFieldValue,
 * and fills them safely using native setters so React/Workday detect changes.
 */
async function fillVisibleFields(page, profile, resumeType, jobContext = {}) {
  const descriptors = await page.evaluate(() => {
    const getLabel = (el) => {
      if (el.id) {
        const lbl = document.querySelector(`label[for="${CSS.escape(el.id)}"]`);
        if (lbl && lbl.innerText) return lbl.innerText.trim();
      }
      const wrapped = el.closest("label");
      if (wrapped && wrapped.innerText) return wrapped.innerText.trim();
      const group = el.closest('[data-automation-id^="formField"], .field, .form-group, fieldset');
      if (group) {
        const gl = group.querySelector("label, legend");
        if (gl && gl.innerText) return gl.innerText.trim();
      }
      return "";
    };

    const nodes = Array.from(document.querySelectorAll("input, textarea, select"));
    return nodes
      .map((el, idx) => {
        const rect = el.getBoundingClientRect();
        const visible = rect.width > 0 && rect.height > 0 && !el.disabled && !el.readOnly;
        if (!visible) return null;
        return {
          idx,
          tagName: el.tagName.toLowerCase(),
          type: (el.type || "").toLowerCase(),
          id: el.id || "",
          name: el.name || "",
          placeholder: el.placeholder || "",
          ariaLabel: el.getAttribute("aria-label") || "",
          automationId: el.getAttribute("data-automation-id") || "",
          label: getLabel(el),
          currentValue: el.value || "",
          required: Boolean(el.required || el.getAttribute("aria-required") === "true"),
        };
      })
      .filter(Boolean);
  });

  const filled = [];
  const skippedEmpty = [];
  const unfilledRequired = [];

  for (const desc of descriptors) {
    const match = resolveFieldValue(desc, profile, resumeType, jobContext);
    if (!match) {
      if (desc.required && !desc.currentValue) {
        unfilledRequired.push(desc.label || desc.name || desc.placeholder || desc.automationId || "unknown");
      }
      continue;
    }

    // Avoid overwriting already-populated non-empty text fields
    if (desc.tagName !== "select" && desc.type !== "radio" && desc.type !== "checkbox" && desc.currentValue.trim()) {
      continue;
    }

    const didFill = await page.evaluate(
      (idx, val) => {
        const els = document.querySelectorAll("input, textarea, select");
        const el = els[idx];
        if (!el) return false;

        const tag = el.tagName.toLowerCase();
        if (tag === "select") {
          const target = val.toLowerCase();
          const opt = Array.from(el.options).find(
            (o) => o.text.trim().toLowerCase() === target || o.value.trim().toLowerCase() === target
          ) || Array.from(el.options).find(
            (o) => o.text.trim().toLowerCase().includes(target) || o.value.trim().toLowerCase().includes(target)
          );
          if (!opt) return false;
          el.value = opt.value;
          el.dispatchEvent(new Event("change", { bubbles: true }));
          el.dispatchEvent(new Event("blur", { bubbles: true }));
          return true;
        }

        if (el.type === "radio" || el.type === "checkbox") {
          const labelText = (
            el.labels?.[0]?.innerText ||
            el.closest("label")?.innerText ||
            el.getAttribute("aria-label") ||
            el.value ||
            ""
          ).toLowerCase();
          if (labelText.includes(val.toLowerCase())) {
            el.click();
            return true;
          }
          return false;
        }

        // Native prototype setter ensures React/Angular/Workday pick up the change
        const proto = tag === "textarea" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter) setter.call(el, val);
        else el.value = val;

        el.dispatchEvent(new Event("input", { bubbles: true }));
        el.dispatchEvent(new Event("change", { bubbles: true }));
        el.dispatchEvent(new Event("blur", { bubbles: true }));
        return true;
      },
      desc.idx,
      match.value
    );

    if (didFill) {
      filled.push(`${match.key}`);
    } else {
      skippedEmpty.push(match.key);
    }
  }

  return {
    filled: Array.from(new Set(filled)),
    skippedEmpty: Array.from(new Set(skippedEmpty)),
    unfilledRequired: Array.from(new Set(unfilledRequired)),
  };
}

/**
 * Main helper called by autoApply.js (or standalone CLI) when a job lands on
 * an external site or Workday portal.
 */
async function autofillExternalPage(page, { resumeType = "fullstack", profilePath = null, interactive = true, jobTitle = "", company = "" } = {}) {
  const { profile, sourcePath, isLocal } = loadApplicantProfile(profilePath);
  const portal = detectPortal(page.url());
  const missing = detectMissingProfileFields(profile);

  console.log(`    [External Autofill] Portal=${portal} | Resume=${resumeType} | Profile=${path.basename(sourcePath)}`);
  if (!isLocal) {
    console.warn("    [External Autofill] Using applicant.config.example.json. Run `npm run setup-profile` to fill missing personal fields.");
  }
  if (missing.length > 0) {
    console.log(`    [External Autofill] Blank profile fields (left empty if asked): ${missing.join(", ")}`);
  }

  // Never bypass CAPTCHA or login walls — pause for manual completion
  let blockers = await detectBlockers(page);
  if (blockers.hasCaptcha && interactive && profile.automation?.pauseOnLoginOrCaptcha !== false) {
    console.log("    [External Autofill] CAPTCHA / anti-bot check detected. Please complete it in the browser.");
    await waitForEnter("    Press Enter here once you are on the application form... ");
  } else if (blockers.looksLikeSignIn && interactive && profile.automation?.pauseOnLoginOrCaptcha !== false) {
    console.log("    [External Autofill] Login / account creation page detected (Workday/ATS). Please sign in manually.");
    await waitForEnter("    Press Enter here once the application form is open... ");
  }

  const uploadResult = await uploadResumeIfPresent(page, resumeType);
  if (uploadResult.uploaded) {
    console.log(`    [External Autofill] Uploaded resume: ${uploadResult.file}`);
  } else {
    console.log(`    [External Autofill] Resume upload skipped (${uploadResult.reason})`);
  }

  const coverUploadResult = await uploadCoverLetterIfPresent(page, profile);
  if (coverUploadResult.uploaded) {
    console.log(`    [External Autofill] Uploaded cover letter: ${coverUploadResult.file}`);
  }

  const fillResult = await fillVisibleFields(page, profile, resumeType, { jobTitle, company });
  console.log(`    [External Autofill] Filled (${fillResult.filled.length}): ${fillResult.filled.join(", ") || "none"}`);
  if (fillResult.unfilledRequired.length > 0) {
    console.log(`    [External Autofill] Needs manual attention: ${fillResult.unfilledRequired.join(" | ")}`);
  }

  if (interactive && profile.automation?.waitForManualReview !== false && !profile.automation?.autoSubmitExternal) {
    await waitForEnter(
      "    [External Autofill] Review filled fields, click Next/Submit if ready (if multi-step, you can submit manually). Press Enter when finished... "
    );
  }

  return {
    portal,
    uploadResult,
    coverUploadResult,
    ...fillResult,
    missingProfileFields: missing,
  };
}

// ---------------- Standalone CLI ----------------
function parseCliArgs(argv = process.argv.slice(2)) {
  const args = { url: null, role: "fullstack", fromCsv: null };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--url" && argv[i + 1]) args.url = argv[++i];
    else if (argv[i] === "--role" && argv[i + 1]) args.role = argv[++i].toLowerCase();
    else if (argv[i] === "--from-csv" && argv[i + 1]) args.fromCsv = argv[++i];
  }
  return args;
}

function parseCsvLine(line) {
  const fields = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        cur += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      fields.push(cur);
      cur = "";
    } else {
      cur += ch;
    }
  }
  fields.push(cur);
  return fields;
}

async function runCli() {
  const args = parseCliArgs();
  if (!args.url && !args.fromCsv) {
    console.log("Usage:");
    console.log('  node externalApply.js --url "https://company.myworkdayjobs.com/..." --role frontend|fullstack');
    console.log("  node externalApply.js --from-csv external_jobs.csv");
    process.exit(1);
  }

  const puppeteer = require("puppeteer");
  const targets = [];

  if (args.url) {
    targets.push({ url: args.url, resumeType: args.role === "frontend" ? "frontend" : "fullstack", title: "Direct URL" });
  } else if (args.fromCsv) {
    if (!fs.existsSync(args.fromCsv)) {
      console.error(`CSV not found: ${args.fromCsv}`);
      process.exit(1);
    }
    const lines = fs.readFileSync(args.fromCsv, "utf-8").split(/\r?\n/).filter(Boolean);
    if (lines.length < 2) {
      console.log("No rows found in CSV.");
      return;
    }
    const header = parseCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
    const iUrl = header.indexOf("job_url");
    const iRole = header.indexOf("resume_type");
    const iTitle = header.indexOf("title");
    for (let i = 1; i < lines.length; i++) {
      const cols = parseCsvLine(lines[i]);
      const url = cols[iUrl];
      if (!url) continue;
      targets.push({
        url,
        resumeType: (iRole !== -1 && cols[iRole] === "frontend") ? "frontend" : "fullstack",
        title: (iTitle !== -1 && cols[iTitle]) || url,
      });
    }
  }

  fs.mkdirSync(config.chromeProfileDir, { recursive: true });
  const browser = await puppeteer.launch({
    headless: false,
    userDataDir: config.chromeProfileDir, // persistent Chrome profile (not incognito)
    defaultViewport: null,
    args: ["--start-maximized"],
    protocolTimeout: 120000,
  });

  process.on("SIGTERM", async () => {
    try { if (browser.connected) await browser.close(); } catch {}
    process.exit(0);
  });

  try {
    for (const target of targets) {
      console.log(`\n=== Opening [${target.resumeType}] ${target.title} ===\n${target.url}`);
      const page = await browser.newPage();
      try {
        await page.goto(target.url, { waitUntil: "networkidle2", timeout: 60000 });
        await new Promise((r) => setTimeout(r, 2500));
        await autofillExternalPage(page, { resumeType: target.resumeType, interactive: true });
      } catch (err) {
        console.error(`  Error on ${target.url}: ${err.message}`);
      } finally {
        try {
          if (!page.isClosed()) await page.close();
        } catch {}
      }
    }
  } finally {
    await browser.close();
  }
}

if (require.main === module) {
  runCli().catch((err) => {
    console.error("Fatal error:", err);
    process.exit(1);
  });
}

module.exports = {
  loadApplicantProfile,
  detectPortal,
  detectMissingProfileFields,
  buildCoverLetterText,
  resolveFieldValue,
  autofillExternalPage,
};
