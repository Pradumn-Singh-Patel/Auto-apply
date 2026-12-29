/**
 * Pure job-matching, experience-filtering, skill-extraction, and
 * resume-routing logic driven by profile.config.js.
 */

const defaultConfig = require("./profile.config");

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function normalizeText(text) {
  return String(text || "").toLowerCase().replace(/\s+/g, " ").trim();
}

/**
 * Checks whether a keyword/phrase matches on clean word boundaries so that
 * short tokens like "go", "ai", "s3", "rest", "java" don't falsely match inside
 * unrelated words like "javascript" (for "java") or "interesting" (for "rest").
 */
function hasTerm(text, term) {
  const haystack = normalizeText(text);
  const needle = normalizeText(term);
  if (!haystack || !needle) return false;

  // Special handling for terms containing punctuation (c++, next.js, node.js, .net, c#)
  const startsWord = /^[a-z0-9]/.test(needle);
  const endsWord = /[a-z0-9]$/.test(needle);
  const pattern =
    (startsWord ? "(?<![a-z0-9])" : "") +
    escapeRegExp(needle) +
    (endsWord ? "(?![a-z0-9])" : "");

  return new RegExp(pattern, "i").test(haystack);
}

/**
 * Parses experience strings commonly found on Naukri cards / job pages.
 * Examples:
 *   "2-5 Yrs"             -> { min: 2, max: 5, raw }
 *   "0 - 3 years"         -> { min: 0, max: 3, raw }
 *   "3+ yrs"              -> { min: 3, max: null, raw }
 *   "4 yrs"               -> { min: 4, max: 4, raw }
 *   "3.5 - 5 Yrs"         -> { min: 3.5, max: 5, raw }
 *   "Minimum 4 years"     -> { min: 4, max: null, raw }
 *   "No fixed duration"   -> null
 */
function parseExperienceRange(text) {
  const raw = String(text || "").trim();
  if (!raw) return null;

  // Range: "2-5 Yrs", "2 - 5 years", "2 to 5 yrs"
  const rangeMatch = raw.match(/(\d+(?:\.\d+)?)\s*(?:-|–|—|to)\s*(\d+(?:\.\d+)?)\s*(?:yrs?|years?)/i);
  if (rangeMatch) {
    return {
      min: parseFloat(rangeMatch[1]),
      max: parseFloat(rangeMatch[2]),
      raw,
    };
  }

  // Plus format: "4+ yrs", "3 + years"
  const plusMatch = raw.match(/(\d+(?:\.\d+)?)\s*\+\s*(?:yrs?|years?)/i);
  if (plusMatch) {
    return {
      min: parseFloat(plusMatch[1]),
      max: null,
      raw,
    };
  }

  // "Minimum 4 years", "at least 5 yrs"
  const minMatch = raw.match(/(?:minimum|min\.?|at\s+least)\s+(\d+(?:\.\d+)?)\s*(?:yrs?|years?)/i);
  if (minMatch) {
    return {
      min: parseFloat(minMatch[1]),
      max: null,
      raw,
    };
  }

  // Single number: "3 Yrs", "4 years"
  const singleMatch = raw.match(/(\d+(?:\.\d+)?)\s*(?:yrs?|years?)/i);
  if (singleMatch) {
    const val = parseFloat(singleMatch[1]);
    return {
      min: val,
      max: val,
      raw,
    };
  }

  return null;
}

/**
 * Evaluates whether a parsed experience range satisfies the candidate's rule:
 * "less than 4 years experience" (min < maxYearsExclusive).
 */
function isExperienceEligible(expRange, config = defaultConfig) {
  const expCfg = config.candidate.experience;
  if (!expRange) {
    return {
      eligible: Boolean(expCfg.allowUnknownExperience),
      reason: expCfg.allowUnknownExperience ? "experience_not_listed_allowed" : "experience_not_listed_skipped",
    };
  }

  if (expRange.min >= expCfg.maxYearsExclusive) {
    return {
      eligible: false,
      reason: `min_exp_${expRange.min}_gte_${expCfg.maxYearsExclusive}`,
    };
  }

  if (
    expCfg.maxUpperBoundInclusive !== null &&
    expRange.max !== null &&
    expRange.max > expCfg.maxUpperBoundInclusive
  ) {
    return {
      eligible: false,
      reason: `max_exp_${expRange.max}_gt_${expCfg.maxUpperBoundInclusive}`,
    };
  }

  return { eligible: true, reason: "within_experience_range" };
}

const SKILL_CANONICAL_MAP = {
  "react.js": "react",
  reactjs: "react",
  "next.js": "next.js",
  nextjs: "next.js",
  "node.js": "node.js",
  nodejs: "node.js",
  "node js": "node.js",
  "express.js": "express.js",
  expressjs: "express.js",
  express: "express.js",
  "styled-components": "styled components",
  mui: "material ui",
  postgres: "postgresql",
  mongo: "mongodb",
  "rest api": "rest apis",
  restful: "rest apis",
  rest: "rest apis",
  "json web token": "jwt",
  "role-based access": "rbac",
  "amazon s3": "s3",
  html5: "html",
  css3: "css",
};

function canonicalizeSkill(skill) {
  const key = normalizeText(skill);
  return SKILL_CANONICAL_MAP[key] || key;
}

/**
 * Extracts unique matched resume skills across all skill categories.
 * Aliases (e.g., "react.js", "reactjs", "react") are collapsed into a single
 * canonical skill name so scores aren't inflated.
 */
function extractMatchedSkills(text, config = defaultConfig) {
  const normalized = normalizeText(text);
  if (!normalized) {
    return {
      all: [],
      frontend: [],
      backend: [],
      languages: [],
      databases: [],
      cloudAndAi: [],
      toolsAndPractices: [],
      frontendScore: 0,
      backendScore: 0,
      totalScore: 0,
    };
  }

  const found = {};
  const seen = new Set();

  for (const [category, list] of Object.entries(config.skills)) {
    const catSet = new Set();
    for (const skill of list) {
      if (hasTerm(normalized, skill)) {
        const canonical = canonicalizeSkill(skill);
        seen.add(canonical);
        catSet.add(canonical);
      }
    }
    found[category] = Array.from(catSet);
  }

  const all = Array.from(seen);
  const frontendScore = found.frontend.length;
  const backendScore = found.backend.length + found.databases.length;

  return {
    all,
    frontend: found.frontend,
    backend: found.backend,
    languages: found.languages,
    databases: found.databases,
    cloudAndAi: found.cloudAndAi,
    toolsAndPractices: found.toolsAndPractices,
    frontendScore,
    backendScore,
    totalScore: all.length,
  };
}

/**
 * Determines whether a title hits any excluded role/stack keyword.
 * Note: "java" is only excluded if it isn't part of "javascript".
 */
function findExcludedTitleKeyword(title, config = defaultConfig) {
  const t = normalizeText(title);
  for (const kw of config.excludeTitleKeywords) {
    const clean = kw.trim();
    if (!clean) continue;
    if (hasTerm(t, clean)) {
      return clean;
    }
  }
  return null;
}

/**
 * Routes a job to either "frontend" or "fullstack" resume (or null if irrelevant).
 *
 * Rules:
 *   1. Explicit Full Stack / MERN / MEAN / PERN title -> "fullstack"
 *   2. Explicit Frontend / React / Next.js / UI title -> "frontend"
 *   3. Node/Express/Backend title -> "fullstack"
 *   4. Generic SWE/SDE/Software Developer title -> picks based on skill balance
 *      (if frontend skills strongly lead without backend skills -> "frontend",
 *       otherwise -> "fullstack" when skills match)
 *   5. Any other title -> null
 */
function selectResumeForRole(title, extraText = "", config = defaultConfig) {
  const t = normalizeText(title);
  const fePatterns = config.resumes.frontend.rolePatterns;
  const fsPriority = config.resumes.fullstack.priorityRolePatterns;
  const fsSecondary = config.resumes.fullstack.rolePatterns;

  // 1. Explicit Full Stack / MERN always uses Full Stack resume
  if (fsPriority.some((p) => hasTerm(t, p))) {
    return "fullstack";
  }

  // 2. Explicit Frontend or React Developer always uses Frontend resume
  if (fePatterns.some((p) => hasTerm(t, p))) {
    return "frontend";
  }

  // 3. Backend / Node / Express / generic SWE roles
  const hasSecondaryFullstack = fsSecondary.some((p) => hasTerm(t, p));
  if (hasSecondaryFullstack) {
    const isGenericSwe =
      hasTerm(t, "software developer") ||
      hasTerm(t, "software engineer") ||
      hasTerm(t, "sde") ||
      hasTerm(t, "associate software") ||
      hasTerm(t, "web engineer");

    if (isGenericSwe && extraText) {
      const skills = extractMatchedSkills(extraText, config);
      if (skills.frontendScore >= 2 && skills.backendScore === 0) {
        return "frontend";
      }
    }
    return "fullstack";
  }

  return null;
}

/**
 * Full eligibility evaluation for a job (used both on search cards and on
 * full job detail pages).
 */
function evaluateJob(
  { title = "", experienceText = "", skillsText = "", descriptionText = "" },
  { stage = "card", roleFilter = "all" } = {},
  config = defaultConfig
) {
  const excluded = findExcludedTitleKeyword(title, config);
  if (excluded) {
    return {
      shouldApply: false,
      reason: `excluded_title:${excluded}`,
      resumeType: null,
      resumePath: null,
      experience: parseExperienceRange(experienceText),
      skills: extractMatchedSkills(`${title} ${skillsText} ${descriptionText}`, config),
    };
  }

  const combinedText = [title, skillsText, descriptionText].filter(Boolean).join(" ");
  const skills = extractMatchedSkills(combinedText, config);
  const experience = parseExperienceRange(experienceText);
  const resumeType = selectResumeForRole(title, `${skillsText} ${descriptionText}`, config);

  if (!resumeType) {
    return {
      shouldApply: false,
      reason: "role_not_matching_frontend_or_fullstack",
      resumeType: null,
      resumePath: null,
      experience,
      skills,
    };
  }

  if (roleFilter !== "all" && resumeType !== roleFilter) {
    return {
      shouldApply: false,
      reason: `filtered_out_by_role_flag:${resumeType}`,
      resumeType,
      resumePath: config.resumes[resumeType].filePath,
      experience,
      skills,
    };
  }

  const expCheck = isExperienceEligible(experience, config);
  if (!expCheck.eligible) {
    return {
      shouldApply: false,
      reason: expCheck.reason,
      resumeType,
      resumePath: config.resumes[resumeType].filePath,
      experience,
      skills,
    };
  }

  // Enforce skill overlap threshold (stronger check once full JD is loaded)
  const minSkills =
    stage === "full"
      ? config.search.fullPageMinSkillMatches
      : config.search.cardMinSkillMatches;

  if (skills.totalScore < minSkills) {
    // Allow explicit React/Frontend/MERN/FullStack titles at card stage even if
    // the card didn't display skill tags yet; full-page check still validates JD.
    if (stage === "card" && !skillsText.trim()) {
      return {
        shouldApply: true,
        reason: "role_match_pending_jd_skills",
        resumeType,
        resumePath: config.resumes[resumeType].filePath,
        experience,
        skills,
      };
    }

    return {
      shouldApply: false,
      reason: `insufficient_skill_match:${skills.totalScore}_lt_${minSkills}`,
      resumeType,
      resumePath: config.resumes[resumeType].filePath,
      experience,
      skills,
    };
  }

  return {
    shouldApply: true,
    reason: "matched",
    resumeType,
    resumePath: config.resumes[resumeType].filePath,
    experience,
    skills,
  };
}

/**
 * Matches a Naukri chatbot question to a configured answer.
 */
function findChatbotAnswer(questionText, config = defaultConfig) {
  const qLower = normalizeText(questionText);
  if (!qLower) return null;
  for (const entry of config.chatbotAnswers) {
    if (entry.match.some((m) => hasTerm(qLower, m))) {
      return entry.answer;
    }
  }
  return null;
}

module.exports = {
  hasTerm,
  normalizeText,
  parseExperienceRange,
  isExperienceEligible,
  extractMatchedSkills,
  findExcludedTitleKeyword,
  selectResumeForRole,
  evaluateJob,
  findChatbotAnswer,
};
