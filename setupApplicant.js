#!/usr/bin/env node
/**
 * Interactive CLI setup wizard to populate applicant.local.json
 * (used by externalApply.js for Workday & external career portal autofill).
 *
 * Keeps existing/resume-extracted values as defaults — just press Enter to keep.
 * Passwords are NOT collected or stored in this file for security.
 */

const fs = require("fs");
const path = require("path");
const readline = require("readline");

const EXAMPLE_PATH = path.join(__dirname, "applicant.config.example.json");
const LOCAL_PATH = path.join(__dirname, "applicant.local.json");

function loadBase() {
  const src = fs.existsSync(LOCAL_PATH) ? LOCAL_PATH : EXAMPLE_PATH;
  return JSON.parse(fs.readFileSync(src, "utf-8"));
}

function ask(rl, label, currentVal) {
  const display = currentVal !== undefined && currentVal !== "" ? ` [${currentVal}]` : "";
  return new Promise((resolve) => {
    rl.question(`${label}${display}: `, (ans) => {
      const trimmed = ans.trim();
      resolve(trimmed === "" ? currentVal : trimmed);
    });
  });
}

function askBool(rl, label, currentVal) {
  const def = currentVal ? "y" : "n";
  return new Promise((resolve) => {
    rl.question(`${label} (y/n) [${def}]: `, (ans) => {
      const t = ans.trim().toLowerCase();
      if (t === "") return resolve(Boolean(currentVal));
      resolve(t.startsWith("y"));
    });
  });
}

async function main() {
  const data = loadBase();
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  console.log("=== Applicant Profile Setup (External Sites / Workday Autofill) ===");
  console.log("Press Enter to keep any shown default value.\n");

  console.log("--- Personal & Contact ---");
  data.personal.firstName = await ask(rl, "First Name", data.personal.firstName);
  data.personal.middleName = await ask(rl, "Middle Name", data.personal.middleName);
  data.personal.lastName = await ask(rl, "Last Name", data.personal.lastName);
  data.personal.fullName = [data.personal.firstName, data.personal.middleName, data.personal.lastName]
    .filter(Boolean)
    .join(" ");
  data.personal.primaryEmail = await ask(rl, "Primary Email (for external accounts)", data.personal.primaryEmail);
  data.personal.emailsByRole.frontend = await ask(rl, "Frontend Resume Email", data.personal.emailsByRole.frontend);
  data.personal.emailsByRole.fullstack = await ask(rl, "FullStack Resume Email", data.personal.emailsByRole.fullstack);
  data.personal.phoneCountryCode = await ask(rl, "Phone Country Code", data.personal.phoneCountryCode);
  data.personal.phoneNumber = await ask(rl, "Mobile Number (no country code)", data.personal.phoneNumber);
  data.personal.phone = `${data.personal.phoneCountryCode}-${data.personal.phoneNumber}`;
  data.personal.streetAddress = await ask(rl, "Street Address", data.personal.streetAddress);
  data.personal.city = await ask(rl, "City", data.personal.city);
  data.personal.state = await ask(rl, "State", data.personal.state);
  data.personal.postalCode = await ask(rl, "Postal / PIN Code", data.personal.postalCode);
  data.personal.country = await ask(rl, "Country", data.personal.country);

  console.log("\n--- Profile Links ---");
  data.links.linkedinUrl = await ask(rl, "LinkedIn URL", data.links.linkedinUrl);
  data.links.portfolioUrl = await ask(rl, "Portfolio URL", data.links.portfolioUrl);
  data.links.githubUrl = await ask(rl, "GitHub URL", data.links.githubUrl);

  console.log("\n--- Compensation & Availability ---");
  data.compensation.currentCtcLpa = await ask(rl, "Current CTC (in LPA, e.g. 8)", data.compensation.currentCtcLpa);
  data.compensation.expectedCtcLpa = await ask(rl, "Expected CTC (in LPA, e.g. 12)", data.compensation.expectedCtcLpa);
  data.compensation.noticePeriodDays = await ask(rl, "Notice Period (in days, e.g. 30)", data.compensation.noticePeriodDays);
  data.compensation.currentlyServingNotice = await askBool(rl, "Currently serving notice period?", data.compensation.currentlyServingNotice);
  if (data.compensation.currentlyServingNotice) {
    data.compensation.lastWorkingDay = await ask(rl, "Last Working Day (YYYY-MM-DD)", data.compensation.lastWorkingDay);
  }
  data.compensation.hasOfferInHand = await askBool(rl, "Do you have any offer in hand?", data.compensation.hasOfferInHand);
  if (data.compensation.hasOfferInHand) {
    data.compensation.offerAmountLpa = await ask(rl, "Offer Amount (in LPA)", data.compensation.offerAmountLpa);
  }
  data.compensation.earliestStartDate = await ask(rl, "Earliest Joining Date (YYYY-MM-DD or Immediate)", data.compensation.earliestStartDate);

  console.log("\n--- Work Preferences & Authorization ---");
  data.preferences.totalExperienceYears = await ask(rl, "Total Years of Experience", data.preferences.totalExperienceYears);
  data.preferences.workMode = await ask(rl, "Work Mode (any / remote / hybrid / onsite)", data.preferences.workMode);
  data.preferences.willingToRelocate = await askBool(rl, "Willing to relocate?", data.preferences.willingToRelocate);
  data.preferences.authorizedToWorkInIndia = await askBool(rl, "Legally authorized to work in India?", data.preferences.authorizedToWorkInIndia);
  data.preferences.requiresSponsorship = await askBool(rl, "Require visa sponsorship?", data.preferences.requiresSponsorship);
  data.preferences.howDidYouHear = await ask(rl, "How did you hear about us (default)", data.preferences.howDidYouHear);

  console.log("\n--- Education ---");
  if (data.education[0]) {
    data.education[0].graduationMonth = await ask(rl, "Graduation Month (e.g. May / 05)", data.education[0].graduationMonth);
  }

  console.log("\n--- Optional EEO / Diversity Defaults ---");
  data.eeo.gender = await ask(rl, "Gender", data.eeo.gender);
  data.eeo.veteranStatus = await ask(rl, "Veteran Status", data.eeo.veteranStatus);
  data.eeo.disabilityStatus = await ask(rl, "Disability Status", data.eeo.disabilityStatus);

  console.log("\n--- Automation Behavior ---");
  data.automation.autoSubmitExternal = await askBool(
    rl,
    "Auto-submit external forms without manual review? (Recommended: n)",
    data.automation.autoSubmitExternal
  );

  rl.close();

  fs.writeFileSync(LOCAL_PATH, JSON.stringify(data, null, 2) + "\n", "utf-8");
  console.log(`\nSaved profile to ${LOCAL_PATH} (gitignored).`);
  console.log("You can edit this file anytime or re-run: npm run setup-profile");
}

main().catch((err) => {
  console.error("Setup failed:", err);
  process.exit(1);
});
