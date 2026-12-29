const test = require("node:test");
const assert = require("node:assert/strict");
const config = require("../profile.config");
const {
  parseExperienceRange,
  isExperienceEligible,
  extractMatchedSkills,
  selectResumeForRole,
  evaluateJob,
  findChatbotAnswer,
} = require("../matcher");

test("routes Frontend and React roles to frontend resume", () => {
  assert.equal(selectResumeForRole("React Developer"), "frontend");
  assert.equal(selectResumeForRole("Frontend Developer (React / TypeScript)"), "frontend");
  assert.equal(selectResumeForRole("Senior Front-End Engineer"), "frontend");
  assert.equal(selectResumeForRole("Next.js UI Developer"), "frontend");
  assert.equal(selectResumeForRole("JavaScript Developer"), "frontend");
});

test("routes Full Stack, MERN, and Node.js roles to fullstack resume", () => {
  assert.equal(selectResumeForRole("Full Stack Developer"), "fullstack");
  assert.equal(selectResumeForRole("Fullstack Engineer (React + Node.js)"), "fullstack");
  assert.equal(selectResumeForRole("MERN Stack Developer"), "fullstack");
  assert.equal(selectResumeForRole("Java Full Stack Developer"), "fullstack");
  assert.equal(selectResumeForRole("Node.js Backend Developer"), "fullstack");
});

test("routes generic Software Engineer based on skill balance", () => {
  assert.equal(
    selectResumeForRole("Software Engineer", "React.js, TypeScript, Redux, HTML5, CSS3"),
    "frontend"
  );
  assert.equal(
    selectResumeForRole("Software Engineer", "React.js, Node.js, Express.js, PostgreSQL"),
    "fullstack"
  );
});

test("parses experience strings accurately", () => {
  assert.deepEqual(parseExperienceRange("2-5 Yrs"), { min: 2, max: 5, raw: "2-5 Yrs" });
  assert.deepEqual(parseExperienceRange("0 - 3 years"), { min: 0, max: 3, raw: "0 - 3 years" });
  assert.deepEqual(parseExperienceRange("3.5 to 5 yrs"), { min: 3.5, max: 5, raw: "3.5 to 5 yrs" });
  assert.deepEqual(parseExperienceRange("4+ yrs"), { min: 4, max: null, raw: "4+ yrs" });
  assert.deepEqual(parseExperienceRange("Minimum 4 years"), { min: 4, max: null, raw: "Minimum 4 years" });
  assert.deepEqual(parseExperienceRange("3 Yrs"), { min: 3, max: 3, raw: "3 Yrs" });
  assert.equal(parseExperienceRange("No fixed duration"), null);
});

test("enforces 4 years or less minimum experience (maxYearsExclusive=5)", () => {
  assert.equal(isExperienceEligible(parseExperienceRange("0-2 Yrs"), config).eligible, true);
  assert.equal(isExperienceEligible(parseExperienceRange("1-3 Yrs"), config).eligible, true);
  assert.equal(isExperienceEligible(parseExperienceRange("2-4 Yrs"), config).eligible, true);
  assert.equal(isExperienceEligible(parseExperienceRange("3-5 Yrs"), config).eligible, true);
  assert.equal(isExperienceEligible(parseExperienceRange("4-7 Yrs"), config).eligible, true);
  assert.equal(isExperienceEligible(parseExperienceRange("4 Yrs"), config).eligible, true);
  assert.equal(isExperienceEligible(parseExperienceRange("5-8 Yrs"), config).eligible, false);
  assert.equal(isExperienceEligible(parseExperienceRange("5+ Yrs"), config).eligible, false);
  assert.equal(isExperienceEligible(parseExperienceRange("6-10 Yrs"), config).eligible, false);
});

test("extracts and deduplicates canonical resume skills without false word matches", () => {
  const res = extractMatchedSkills("React.js, ReactJS, Redux, JavaScript, Node.js, PostgreSQL, REST API, AWS S3");
  assert.equal(res.all.includes("react"), true);
  assert.equal(res.all.filter((s) => s === "react").length, 1);
  assert.equal(res.all.includes("java"), false); // "javascript" must not trigger "java"
  assert.equal(res.all.includes("javascript"), true);
  assert.equal(res.all.includes("node.js"), true);
  assert.equal(res.all.includes("postgresql"), true);
  assert.equal(res.all.includes("s3"), true);
});

test("evaluateJob accepts matching Frontend <4 yrs and skips >=4 yrs or excluded stacks", () => {
  const feGood = evaluateJob(
    {
      title: "React.js Frontend Developer",
      experienceText: "2-4 Yrs",
      skillsText: "React, TypeScript, Redux, CSS3",
      descriptionText: "Build scalable UI with React.js, TypeScript, Redux, Jest.",
    },
    { stage: "full", roleFilter: "all" },
    config
  );
  assert.equal(feGood.shouldApply, true);
  assert.equal(feGood.resumeType, "frontend");

  const fsGood = evaluateJob(
    {
      title: "MERN Full Stack Developer",
      experienceText: "1-3 Yrs",
      skillsText: "React, Node.js, Express, MongoDB",
      descriptionText: "End-to-end REST APIs and React dashboard with JWT and RBAC.",
    },
    { stage: "full", roleFilter: "all" },
    config
  );
  assert.equal(fsGood.shouldApply, true);
  assert.equal(fsGood.resumeType, "fullstack");

  const tooSenior = evaluateJob(
    {
      title: "React Developer",
      experienceText: "5-8 Yrs",
      skillsText: "React, TypeScript, Redux",
    },
    { stage: "card", roleFilter: "all" },
    config
  );
  assert.equal(tooSenior.shouldApply, false);
  assert.match(tooSenior.reason, /min_exp_5_gte_5/);

  const excluded = evaluateJob(
    {
      title: "Flutter Mobile Developer",
      experienceText: "2-3 Yrs",
      skillsText: "Flutter, Dart",
    },
    { stage: "card", roleFilter: "all" },
    config
  );
  assert.equal(excluded.shouldApply, false);
  assert.match(excluded.reason, /excluded_title:flutter/);

  const roleFiltered = evaluateJob(
    {
      title: "Full Stack Developer",
      experienceText: "2-3 Yrs",
      skillsText: "React, Node.js",
    },
    { stage: "card", roleFilter: "frontend" },
    config
  );
  assert.equal(roleFiltered.shouldApply, false);
  assert.match(roleFiltered.reason, /filtered_out_by_role_flag:fullstack/);
});

test("evaluateJob rejects Java-only role while allowing Java Full Stack role", () => {
  const pureJava = evaluateJob(
    {
      title: "Java Spring Boot Developer",
      experienceText: "2-4 Yrs",
      skillsText: "Java, Spring Boot, SQL",
    },
    { stage: "card", roleFilter: "all" },
    config
  );
  assert.equal(pureJava.shouldApply, false);

  const javaFullStack = evaluateJob(
    {
      title: "Java Full Stack Developer",
      experienceText: "2-4 Yrs",
      skillsText: "Java, Spring Boot, React, SQL",
    },
    { stage: "full", roleFilter: "all" },
    config
  );
  assert.equal(javaFullStack.shouldApply, true);
  assert.equal(javaFullStack.resumeType, "fullstack");
});

test("findChatbotAnswer matches extracted skills and defaults", () => {
  assert.equal(findChatbotAnswer("How many years of experience do you have in React.js?"), "3.5");
  assert.equal(findChatbotAnswer("How many years in JavaScript?"), "3.5");
  assert.equal(findChatbotAnswer("Total experience in Node.js"), "3");
  assert.equal(findChatbotAnswer("What is your notice period?"), "30 Days");
  assert.equal(findChatbotAnswer("Years of experience with Spring Boot?"), "1.5");
  assert.equal(findChatbotAnswer("Do you have a valid passport?"), null);
});
