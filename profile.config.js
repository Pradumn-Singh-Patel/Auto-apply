/**
 * Resume-derived candidate profile, skill taxonomy, role routing, and
 * bot configuration for Pradumn Singh Patel.
 *
 * Extracted from:
 *   - Frontend Developer Resume
 *   - Full Stack Developer Resume
 * Primary email used everywhere: pradumnsinghpatel18@gmail.com
 *
 * Place the actual PDF files at the paths listed under `resumes` below:
 *   ./resumes/frontend_resume.pdf
 *   ./resumes/fullstack_resume.pdf
 */

const path = require("path");

module.exports = {
  // Persistent Chrome profile directory so logins, cookies, and sessions stay saved
  // across runs (instead of opening a fresh incognito-like profile every time).
  chromeProfileDir: path.join(__dirname, ".chrome-profile"),

  candidate: {
    name: "Pradumn Singh Patel",
    location: "Gurugram, India",
    phone: "+91-7526003339",
    email: "pradumnsinghpatel18@gmail.com",
    emails: {
      frontend: "pradumnsinghpatel18@gmail.com",
      fullstack: "pradumnsinghpatel18@gmail.com",
    },
    education: {
      degree: "B.Tech. in Computer Science and Engineering",
      institution: "Dronacharya College of Engineering, Gurugram",
      years: "2019-2023",
      gpa: "8.1/10.0",
    },
    experience: {
      // Both resumes mention "4 years of experience" (Evolphin Feb 2023 - Jun 2024,
      // Memorres Jul 2024 - Present).
      // Applies to jobs requiring 4 years or less (minExp <= 4, i.e., minExp < 5).
      minYearsExclusive: 0,
      maxYearsExclusive: 5, // allows 0-4, 1-4, 2-5, 3-6, 4-6, 4-8; skips 5+ Yrs, 5-8 Yrs, 6-10 Yrs
      // Set to a number (e.g. 4) to also reject jobs whose UPPER range exceeds it (e.g. reject "3-6 Yrs").
      maxUpperBoundInclusive: null,
      // Used as the &experience= query param in Naukri search URLs (set to 4 years per preference).
      searchExperienceParam: "4",
      // If a job card has NO readable experience string, should we still allow it?
      allowUnknownExperience: true,
    },
  },

  coverLetter: {
    filePath: path.join(__dirname, "resumes", "cover_letter.pdf"),
    defaultText: [
      "Pradumn Singh Patel",
      "Gurugram, India",
      "pradumnsinghpatel18@gmail.com",
      "",
      "Dear Hiring Manager,",
      "",
      "I am writing to express my interest in the Software Development Engineer position at your organization. With nearly 4 years of experience in software development, I have developed strong expertise in full-stack development, particularly in ReactJS, JavaScript, TypeScript, Redux, Node.js, Express.js, SQL, MongoDB, C++, OOPs, HTML5, CSS3, Python, and Material UI.",
      "",
      "Throughout my professional journey, I have contributed to building scalable applications, developing reusable components, and implementing effective solutions using various technologies and frameworks. My technical expertise, problem-solving abilities, and collaborative approach enable me to contribute effectively to development teams and deliver high-quality software solutions.",
      "",
      "I am eager to bring my skills and experience to a new opportunity where I can contribute to impactful projects while continuing to grow professionally. I am available to join immediately and would welcome the opportunity to discuss how my experience and technical skills align with your team's requirements.",
      "",
      "Thank you for considering my application. I look forward to the opportunity to discuss my suitability for the role in an interview.",
      "",
      "Sincerely,",
      "Pradumn Singh Patel",
    ].join("\n"),
  },

  resumes: {
    frontend: {
      type: "frontend",
      label: "Frontend",
      filePath: path.join(__dirname, "resumes", "frontend_resume.pdf"),
      email: "pradumnsinghpatel18@gmail.com",
      // Job titles matching these route to the Frontend resume
      rolePatterns: [
        "frontend",
        "front-end",
        "front end",
        "react",
        "reactjs",
        "react.js",
        "next.js",
        "nextjs",
        "ui developer",
        "ui engineer",
        "react native",
        "web developer",
        "javascript developer",
        "typescript developer",
        "redux",
      ],
    },
    fullstack: {
      type: "fullstack",
      label: "FullStack",
      filePath: path.join(__dirname, "resumes", "fullstack_resume.pdf"),
      email: "pradumnsinghpatel18@gmail.com",
      // Explicit Full Stack / MERN titles always route to the Full Stack resume
      priorityRolePatterns: [
        "full stack",
        "fullstack",
        "full-stack",
        "mern",
        "mean",
        "pern",
      ],
      // Secondary roles that route to Full Stack if not clearly Frontend-only
      rolePatterns: [
        "node.js",
        "nodejs",
        "node js",
        "node developer",
        "express",
        "backend",
        "back-end",
        "back end",
        "software developer",
        "software engineer",
        "sde",
        "associate software",
        "web engineer",
      ],
    },
  },

  // Extracted skills and languages from both resumes
  skills: {
    languages: [
      "javascript",
      "typescript",
      "java",
      "python",
      "c++",
      "sql",
      "html5",
      "html",
      "css3",
      "css",
    ],
    frontend: [
      "react.js",
      "reactjs",
      "react",
      "next.js",
      "nextjs",
      "redux",
      "react hooks",
      "context api",
      "material ui",
      "mui",
      "styled components",
      "styled-components",
      "webpack",
      "vite",
      "npm",
      "react native",
      "es6",
      "memoization",
      "lazy loading",
      "performance optimization",
      "component-driven",
      "figma",
    ],
    backend: [
      "node.js",
      "nodejs",
      "node js",
      "express.js",
      "expressjs",
      "express",
      "rest api",
      "restful",
      "rest",
      "spring boot",
      "microservices",
      "jwt",
      "json web token",
      "rbac",
      "role-based access",
      "stripe",
    ],
    databases: [
      "postgresql",
      "postgres",
      "mongodb",
      "mongo",
      "sql",
      "nosql",
      "firebase",
    ],
    cloudAndAi: [
      "aws",
      "amazon s3",
      "s3",
      "rekognition",
      "lambda",
      "llm",
      "agentic ai",
      "multi-agent",
    ],
    toolsAndPractices: [
      "git",
      "github",
      "jira",
      "agile",
      "scrum",
      "jest",
      "unit testing",
      "code review",
      "oop",
      "data structures",
    ],
  },

  // Search passes executed on Naukri (each runs separately across LOCATIONS + REMOTE)
  search: {
    // Primary skill filter applied directly on Naukri search URLs
    defaultSkillsFilter: [
      "React.js",
      "JavaScript",
      "TypeScript",
      "Node.js",
      "SQL",
    ],
    // Freshness filter in days (1 = Last 1 day, 3 = Last 3 days, 7 = Last 7 days, 15, 30)
    jobAgeDays: 1,
    keywordSearches: {
      frontend: [
        "React Developer",
        "Frontend Developer",
        "Next.js Developer",
      ],
      fullstack: [
        "Full Stack Developer",
        "MERN Stack",
        "Node.js",
      ],
    },
    locations: [
      "Gurugram",
      "Noida",
      "Bangalore",
      "Pune",
      "Hyderabad",
      "Ahmedabad",
      "Indore",
      "Chandigarh",
    ],
    includeRemote: true,
    onlyJobAge1: true,
    maxPages: 10,
    maxApplies: 15, // Keep modest to reduce CAPTCHA/account-flag risk
    minDelayMs: 4000,
    maxDelayMs: 9000,
    // Minimum number of matched resume skills required to apply.
    // On search cards alone (before JD is loaded), use cardMinSkillMatches.
    // On full job detail pages (with description + key skills), use fullPageMinSkillMatches.
    cardMinSkillMatches: 1,
    fullPageMinSkillMatches: 2,
    // If true, also automatically switch your uploaded resume on Naukri's profile
    // page whenever the next job requires the other resume type (frontend vs fullstack).
    // Requires both PDFs to exist at resumes.frontend.filePath and resumes.fullstack.filePath.
    autoSwitchProfileResume: true,
  },

  // Titles containing any of these are skipped (unless overridden by role matching? No - always skip off-domain titles).
  excludeTitleKeywords: [
    "android",
    "ios ",
    "swift",
    "kotlin",
    "flutter",
    "xamarin",
    "salesforce",
    "sap ",
    "servicenow",
    "workday",
    "peoplesoft",
    "shopify",
    "wordpress",
    "magento",
    "drupal",
    "php",
    "laravel",
    ".net",
    "c#",
    "asp.net",
    "ruby",
    "golang",
    "rust",
    "embedded",
    "firmware",
    "vlsi",
    "data scientist",
    "data engineer",
    "machine learning",
    "mlops",
    "devops",
    "sre",
    "site reliability",
    "network engineer",
    "cybersecurity",
    "qa manual",
    "manual test",
    "selenium",
    "support engineer",
    "technical support",
    "helpdesk",
    "graphic designer",
    "intern",
    "trainee",
    "architect",
    "principal",
    "staff engineer",
    "engineering manager",
    "director",
    "vp ",
    "team lead",
    "tech lead",
    "lead developer",
    "lead react",
    "lead frontend",
    "lead full stack",
    "lead fullstack",
    "lead software",
    "angular",
    "vue",
  ],

  // Default answers for Naukri's post-apply chatbot questions.
  // ⚠️ REVIEW & UPDATE notice period, current CTC, and expected CTC before running!
  chatbotAnswers: [
    { match: ["notice period"], answer: "30 Days" },
    { match: ["current ctc", "current salary"], answer: "8 LPA" },
    { match: ["expected ctc", "expected salary"], answer: "12 LPA" },
    { match: ["relocate", "relocation"], answer: "Yes" },
    { match: ["work from office", "hybrid", "onsite"], answer: "Yes" },
    // Skill-specific rules come BEFORE generic "total experience" so questions
    // like "Total experience in Node.js" return the Node.js experience.
    { match: ["java", "spring"], answer: "1.5" },
    { match: ["python"], answer: "1" },
    { match: ["node", "express", "mern", "full stack", "fullstack", "rest", "api", "sql", "postgres", "mongo", "aws", "jest"], answer: "3" },
    { match: ["react", "next.js", "nextjs", "frontend", "front end", "redux", "typescript", "javascript", "html", "css"], answer: "3.5" },
    { match: ["total experience", "years of experience", "work experience"], answer: "3.5" },
  ],
};
