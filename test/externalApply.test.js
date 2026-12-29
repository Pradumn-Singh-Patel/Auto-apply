const test = require("node:test");
const assert = require("node:assert/strict");
const {
  detectPortal,
  detectMissingProfileFields,
  buildCoverLetterText,
  resolveFieldValue,
} = require("../externalApply");

const sampleProfile = {
  personal: {
    firstName: "Pradumn",
    middleName: "Singh",
    lastName: "Patel",
    fullName: "Pradumn Singh Patel",
    primaryEmail: "pradumnsinghpatel18@gmail.com",
    emailsByRole: {
      frontend: "pradumnsinghpatel18@gmail.com",
      fullstack: "pradumnsinghpatel18@gmail.com",
    },
    phoneCountryCode: "+91",
    phoneNumber: "7526003339",
    phone: "+91-7526003339",
    streetAddress: "Sector 22",
    city: "Gurugram",
    state: "Haryana",
    postalCode: "122003",
    country: "India",
  },
  links: {
    linkedinUrl: "https://linkedin.com/in/pradumn",
    portfolioUrl: "https://pradumn.dev",
    githubUrl: "https://github.com/pradumn",
  },
  compensation: {
    currentCtcLpa: "8",
    expectedCtcLpa: "12",
    noticePeriodDays: "30",
    currentlyServingNotice: false,
    hasOfferInHand: false,
    earliestStartDate: "2027-01-15",
  },
  preferences: {
    totalExperienceYears: "3.5",
    currentCompany: "Memorres Digital Private Limited",
    currentTitle: "Software Developer",
    willingToRelocate: true,
    authorizedToWorkInIndia: true,
    requiresSponsorship: false,
    previouslyEmployedAtCompany: false,
    hasRelativeAtCompany: false,
    howDidYouHear: "Job Board",
  },
  eeo: {
    gender: "Decline to self-identify",
    veteranStatus: "I am not a protected veteran",
    disabilityStatus: "I do not wish to answer",
    ethnicity: "Decline to self-identify",
  },
  experience: [{ company: "Memorres Digital Private Limited", title: "Software Developer" }],
  education: [
    {
      school: "Dronacharya College of Engineering",
      degree: "Bachelor of Technology (B.Tech)",
      fieldOfStudy: "Computer Science and Engineering",
      gpa: "8.1/10.0",
    },
  ],
  coverLetterDefault: "Sample cover letter.",
};

test("detectPortal identifies Workday and common ATS URLs", () => {
  assert.equal(detectPortal("https://acme.wd1.myworkdayjobs.com/en-US/Careers/job/123"), "workday");
  assert.equal(detectPortal("https://boards.greenhouse.io/acme/jobs/123"), "greenhouse");
  assert.equal(detectPortal("https://jobs.lever.co/acme/abc"), "lever");
  assert.equal(detectPortal("https://jobs.ashbyhq.com/acme/abc"), "ashby");
  assert.equal(detectPortal("https://vinove.keka.com/careers"), "keka");
  assert.equal(detectPortal("https://example.com/careers/apply"), "generic");
});

test("resolveFieldValue maps Workday data-automation-id fields accurately", () => {
  assert.deepEqual(
    resolveFieldValue({ automationId: "legalNameSection_firstName", type: "text" }, sampleProfile, "fullstack"),
    { key: "firstName", value: "Pradumn" }
  );
  assert.deepEqual(
    resolveFieldValue({ automationId: "legalNameSection_lastName", type: "text" }, sampleProfile, "fullstack"),
    { key: "lastName", value: "Patel" }
  );
  assert.deepEqual(
    resolveFieldValue({ automationId: "addressSection_postalCode", type: "text" }, sampleProfile, "fullstack"),
    { key: "postalCode", value: "122003" }
  );
  assert.deepEqual(
    resolveFieldValue({ automationId: "phone-number", type: "tel" }, sampleProfile, "fullstack"),
    { key: "phoneNumber", value: "7526003339" }
  );
});

test("resolveFieldValue selects email matching the resume role", () => {
  assert.equal(
    resolveFieldValue({ label: "Email Address", type: "email" }, sampleProfile, "frontend").value,
    "pradumnsinghpatel18@gmail.com"
  );
  assert.equal(
    resolveFieldValue({ label: "Email Address", type: "email" }, sampleProfile, "fullstack").value,
    "pradumnsinghpatel18@gmail.com"
  );

  // Confirm role-specific override still works when emails differ
  const splitProfile = {
    ...sampleProfile,
    personal: {
      ...sampleProfile.personal,
      emailsByRole: {
        frontend: "fe@example.com",
        fullstack: "fs@example.com",
      },
    },
  };
  assert.equal(
    resolveFieldValue({ label: "Email Address", type: "email" }, splitProfile, "frontend").value,
    "fe@example.com"
  );
});

test("resolveFieldValue maps links, compensation, authorization, and ignores password/file fields", () => {
  assert.equal(
    resolveFieldValue({ label: "LinkedIn Profile", type: "url" }, sampleProfile).value,
    "https://linkedin.com/in/pradumn"
  );
  assert.equal(
    resolveFieldValue({ label: "Expected CTC", type: "text" }, sampleProfile).value,
    "12 LPA"
  );
  assert.equal(
    resolveFieldValue({ label: "Notice Period (Days)", type: "text" }, sampleProfile).value,
    "30 Days"
  );
  assert.equal(
    resolveFieldValue({ label: "Are you willing to relocate?", type: "radio" }, sampleProfile).value,
    "Yes"
  );
  assert.equal(
    resolveFieldValue({ label: "Will you require visa sponsorship?", type: "radio" }, sampleProfile).value,
    "No"
  );
  assert.equal(
    resolveFieldValue({ label: "Password", type: "password" }, sampleProfile),
    null
  );
  assert.equal(
    resolveFieldValue({ label: "Upload Resume", type: "file" }, sampleProfile),
    null
  );
});

test("detectMissingProfileFields reports blank required personal fields", () => {
  const empty = { personal: {}, links: {}, compensation: {} };
  const missing = detectMissingProfileFields(empty);
  assert.equal(missing.includes("personal.streetAddress"), true);
  assert.equal(missing.includes("links.linkedinUrl"), true);
  assert.equal(missing.includes("compensation.currentCtcLpa"), true);
  assert.equal(missing.includes("compensation.noticePeriodDays"), true);

  assert.deepEqual(detectMissingProfileFields(sampleProfile), []);
});

test("buildCoverLetterText personalizes role, company, and frontend emphasis", () => {
  const profileWithCL = {
    ...sampleProfile,
    coverLetterDefault:
      "I am writing to express my interest in the Software Development Engineer position at your organization. I have developed strong expertise in full-stack development.",
  };

  const fsText = buildCoverLetterText(profileWithCL, {
    jobTitle: "MERN Stack Developer",
    company: "Acme Tech",
    resumeType: "fullstack",
  });
  assert.match(fsText, /MERN Stack Developer position at Acme Tech/);
  assert.match(fsText, /full-stack development/);

  const feText = buildCoverLetterText(profileWithCL, {
    jobTitle: "React Developer",
    company: "Beta Corp",
    resumeType: "frontend",
  });
  assert.match(feText, /React Developer position at Beta Corp/);
  assert.match(feText, /frontend and full-stack development/);

  const field = resolveFieldValue(
    { label: "Cover Letter", tagName: "textarea", type: "textarea" },
    profileWithCL,
    "frontend",
    { jobTitle: "React Developer", company: "Beta Corp" }
  );
  assert.equal(field.key, "coverLetterDefault");
  assert.match(field.value, /React Developer position at Beta Corp/);
});
