# Naukri Auto-Apply Bot (Dual-Resume, Node.js / Puppeteer)

Configured for **Pradumn Singh Patel** using extracted skills, languages, and role tracks from both resumes:

- **Frontend / React / Next.js / UI roles** → `resumes/frontend_resume.pdf`
- **Full Stack / MERN / Node.js roles** → `resumes/fullstack_resume.pdf`
- **Experience rule:** applies only to jobs requiring **less than 4 years** (`minExp < 4`)

> ⚠️ Automates actions normally done manually — against Naukri's Terms of Service.
> Risk of CAPTCHA challenges, temporary blocks, or account suspension. Use in small batches and keep `headless: false`.

---

## Quick Start — Local Control Panel (Recommended)

```bash
npm install
npm start
```

Open **http://localhost:3000** in your browser to:
- Upload `frontend_resume.pdf` and `fullstack_resume.pdf`
- Fill and save your Workday/external autofill profile (`applicant.local.json`)
- Trigger **Save Naukri Cookies**, **Dry Run**, **Run Auto-Apply**, or **External Autofill**
- Watch live logs and inspect `applied_jobs.csv`, `visited_jobs.csv`, `external_jobs.csv`, and `unresolved_popups.csv`

---

## CLI Workflow

### 1. Install

```bash
npm install
```

## 2. Place your two resume PDFs

Copy your PDF files into the `resumes/` folder using these exact filenames:

- `resumes/frontend_resume.pdf`
- `resumes/fullstack_resume.pdf`

(Paths can be changed in [profile.config.js](./profile.config.js).)

## 3. Verify your profile & chatbot answers

Open [profile.config.js](./profile.config.js) and review:

- `chatbotAnswers`: update your real **notice period**, **current CTC**, **expected CTC**, and **years of experience**.
- `candidate.email`: set to `pradumnsinghpatel18@gmail.com` across both resume tracks and external portals.
- `candidate.experience.maxYearsExclusive`: currently `4` (skips jobs whose minimum required experience is `>= 4` years).
  - If you also want to skip jobs whose **upper range** exceeds 4 (e.g. skip `3-6 Yrs`), set `maxUpperBoundInclusive: 4`.

## 4. Save your Naukri login session (one-time)

```bash
node saveCookies.js
```

Log in manually (enter OTP/CAPTCHA yourself), then press Enter in the terminal to save `naukri_cookies.json`.

## 5. Set up External Site / Workday Autofill

Run the interactive wizard once to create your local (gitignored) `applicant.local.json`:

```bash
npm run setup-profile
```

(Or copy `applicant.config.example.json` to `applicant.local.json` and fill in the blank fields.)

Once `applicant.local.json` exists, `autoApply.js` automatically invokes [externalApply.js](./externalApply.js) whenever a Naukri job redirects to an external site or Workday portal (you can override with `--fill-external` or `--skip-external`).

You can also run external autofill standalone on any Workday / ATS link or logged CSV:

```bash
node externalApply.js --url "https://company.myworkdayjobs.com/..." --role fullstack
npm run apply:external   # processes external_jobs.csv
```

> Login walls and CAPTCHAs are never bypassed—when detected, the bot pauses so you can complete them in the browser window and press Enter to continue autofilling. Passwords are never stored in `applicant.local.json`.

## 6. Run the bot

Preview matches, experience filtering, and resume routing without applying:

```bash
npm run apply:dry
```

Run live:

```bash
npm run apply              # Both Frontend & FullStack tracks (default max 15 applies)
npm run apply:frontend     # Frontend / React roles only
npm run apply:fullstack    # Full Stack / MERN / Node.js roles only
node autoApply.js --max-applies 10
node autoApply.js --no-resume-switch
node autoApply.js --skip-external
```

## 7. Run tests

```bash
npm test
```

---

## How resume routing & filtering work

1. **Excluded titles:** Skips unrelated domains (Android, iOS, Flutter, SAP, Salesforce, PHP, .NET, DevOps, Data Scientist, Angular-only, Vue-only, Intern/Trainee, Architect/Lead/Manager, etc.).
2. **Role routing (`matcher.js`):**
   - Explicit `Full Stack` / `MERN` / `MEAN` / `PERN` titles → **FullStack resume**
   - Explicit `Frontend` / `Front-End` / `React` / `Next.js` / `UI Developer` / `JavaScript Developer` / `TypeScript Developer` titles → **Frontend resume**
   - `Node.js` / `Express` / `Backend` / generic `Software Developer` / `SDE` titles → **FullStack resume** (or **Frontend** for generic SWE roles whose skills are strongly frontend-only)
3. **Experience filter:** Parses `X-Y Yrs`, `X+ yrs`, `Minimum X years`, `X yrs` from both search cards and job detail pages, skipping any role where `minExp >= 4`.
4. **Skill matching:** Matches canonicalized skills & languages extracted from both resumes (JavaScript, TypeScript, React.js, Next.js, Redux, Context API, Material UI, Styled Components, HTML5, CSS3, Webpack, Vite, Node.js, Express.js, REST APIs, SQL, NoSQL, PostgreSQL, MongoDB, Java, Spring Boot, Python, C++, AWS S3/Rekognition/Lambda, LLM, Agentic AI, Stripe, JWT, RBAC, Jest, Git, Agile/Scrum, etc.).
5. **Resume switching:** When applying directly on Naukri, uploads the matching PDF to your Naukri profile (when the role type changes) and/or into the apply popup if a file input is present.

## Files

- `profile.config.js` — extracted candidate profile, skills, search keywords, exclusions, resume paths, chatbot answers
- `matcher.js` — pure role routing, experience parsing/filtering, skill scoring, and chatbot matching logic
- `autoApply.js` — main Puppeteer Naukri bot (updated for Puppeteer v22+, dual-resume routing, `--dry-run`, `--role`, CSV logging)
- `saveCookies.js` — one-time login/session saver
- `openVisitedJobs.js` — opens logged `visited_jobs.csv` entries in batches (header-aware, shows resume tag)
- `keka.js` / `kekaAuto.js` — Keka careers finder (updated IT keywords) and batch opener
- `test/matcher.test.js` — automated unit tests for `matcher.js`
- `resumes/` — place `frontend_resume.pdf` and `fullstack_resume.pdf` here
