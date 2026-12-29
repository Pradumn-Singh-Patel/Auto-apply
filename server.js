#!/usr/bin/env node
/**
 * Local Control Panel Server for Naukri Auto-Apply Bot
 * Zero extra dependencies (uses built-in http, fs, path, child_process).
 *
 * Usage:
 *   npm start            (starts at http://localhost:3000)
 *   PORT=4000 npm start
 */

const http = require("http");
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");
const config = require("./profile.config");

const PORT = parseInt(process.env.PORT || "3000", 10);
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, "public");
const RESUMES_DIR = path.join(ROOT, "resumes");
const COOKIES_FILE = path.join(ROOT, "naukri_cookies.json");
const LOCAL_PROFILE = path.join(ROOT, "applicant.local.json");
const EXAMPLE_PROFILE = path.join(ROOT, "applicant.config.example.json");

const LOG_FILES = {
  applied: path.join(ROOT, "applied_jobs.csv"),
  visited: path.join(ROOT, "visited_jobs.csv"),
  external: path.join(ROOT, "external_jobs.csv"),
  unresolved: path.join(ROOT, "unresolved_popups.csv"),
};

// Track currently running child process (at most one interactive Chrome bot at a time)
let activeJob = null; // { id, name, command, startedAt, proc, exitCode, logs: [] }
const MAX_LOG_LINES = 500;

function pushLog(line) {
  if (!activeJob) return;
  const text = String(line || "");
  for (const part of text.split(/\r?\n/)) {
    if (!part) continue;
    activeJob.logs.push(`[${new Date().toLocaleTimeString()}] ${part}`);
  }
  if (activeJob.logs.length > MAX_LOG_LINES) {
    activeJob.logs = activeJob.logs.slice(-MAX_LOG_LINES);
  }
}

function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"' && text[i + 1] === '"') {
        field += '"';
        i++;
      } else if (ch === '"') {
        inQuotes = false;
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      row.push(field);
      field = "";
    } else if (ch === "\r") {
      continue;
    } else if (ch === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else {
      field += ch;
    }
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function readCsvObjects(filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) return [];
  const raw = fs.readFileSync(filePath, "utf-8");
  const rows = parseCsv(raw);
  if (rows.length < 2) return [];
  const header = rows[0];
  return rows.slice(1).reverse().slice(0, 200).map((r) => {
    const obj = {};
    header.forEach((h, i) => (obj[h] = r[i] ?? ""));
    return obj;
  });
}

function countCsvRows(filePath) {
  if (!fs.existsSync(filePath) || fs.statSync(filePath).size === 0) return 0;
  const raw = fs.readFileSync(filePath, "utf-8");
  const rows = parseCsv(raw);
  return Math.max(0, rows.length - 1);
}

function getStatus() {
  const frontendPdf = path.join(RESUMES_DIR, "frontend_resume.pdf");
  const fullstackPdf = path.join(RESUMES_DIR, "fullstack_resume.pdf");
  const coverPdf = path.join(RESUMES_DIR, "cover_letter.pdf");
  const cookiesValid = (() => {
    if (!fs.existsSync(COOKIES_FILE)) return false;
    try {
      const parsed = JSON.parse(fs.readFileSync(COOKIES_FILE, "utf-8"));
      return Array.isArray(parsed) && parsed.length > 0;
    } catch {
      return false;
    }
  })();

  const hasNodeModules = fs.existsSync(path.join(ROOT, "node_modules", "puppeteer"));
  const hasLocalProfile = fs.existsSync(LOCAL_PROFILE);
  const maxExp = config.candidate.experience.maxYearsExclusive;

  return {
    candidate: {
      name: config.candidate.name,
      email: config.candidate.email,
      experienceRule: `<= ${maxExp - 1} years`,
    },
    searchDefaults: {
      skills: (config.search.defaultSkillsFilter || ["React.js", "JavaScript", "TypeScript", "Node.js", "SQL"]).join(", "),
      experience: String(config.candidate.experience.searchExperienceParam || "4"),
      jobAgeDays: Number(config.search.jobAgeDays || 1),
      maxApplies: Number(config.search.maxApplies || 15),
    },
    checks: {
      nodeModules: hasNodeModules,
      frontendResume: fs.existsSync(frontendPdf),
      fullstackResume: fs.existsSync(fullstackPdf),
      coverLetterPdf: fs.existsSync(coverPdf),
      cookiesSaved: cookiesValid,
      applicantProfile: hasLocalProfile,
    },
    counts: {
      applied: countCsvRows(LOG_FILES.applied),
      visited: countCsvRows(LOG_FILES.visited),
      external: countCsvRows(LOG_FILES.external),
      unresolved: countCsvRows(LOG_FILES.unresolved),
    },
    activeJob: activeJob
      ? {
          name: activeJob.name,
          command: activeJob.command,
          running: activeJob.proc !== null,
          startedAt: activeJob.startedAt,
          exitCode: activeJob.exitCode,
          logs: activeJob.logs,
        }
      : null,
  };
}

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, { "Content-Type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(data));
}

function readBody(req, limitBytes = 20 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limitBytes) {
        req.destroy();
        return reject(new Error("Payload too large"));
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function startChildJob(name, scriptFile, scriptArgs = []) {
  if (activeJob && activeJob.proc) {
    throw new Error(`"${activeJob.name}" is still running. Finish it or click "Stop" first.`);
  }

  const proc = spawn(process.execPath, [path.join(ROOT, scriptFile), ...scriptArgs], {
    cwd: ROOT,
    stdio: ["pipe", "pipe", "pipe"],
  });

  const jobRef = {
    name,
    command: `node ${scriptFile} ${scriptArgs.join(" ")}`.trim(),
    startedAt: new Date().toISOString(),
    proc,
    exitCode: null,
    logs: [],
  };
  activeJob = jobRef;

  const markEnded = (code) => {
    if (jobRef.proc) {
      jobRef.proc = null;
      jobRef.exitCode = code;
    }
  };

  pushLog(`Started: ${jobRef.command}`);
  proc.stdout.on("data", (chunk) => pushLog(chunk.toString()));
  proc.stderr.on("data", (chunk) => pushLog(chunk.toString()));
  proc.on("exit", (code) => {
    pushLog(`Process exited with code ${code}`);
    markEnded(code);
  });
  proc.on("close", (code) => {
    markEnded(code);
  });
  proc.on("error", (err) => {
    pushLog(`Error: ${err.message}`);
    markEnded(-1);
  });
}

const server = http.createServer(async (req, res) => {
  const urlObj = new URL(req.url, `http://127.0.0.1:${PORT}`);
  const pathname = urlObj.pathname;

  try {
    // Serve UI
    if (req.method === "GET" && (pathname === "/" || pathname === "/index.html")) {
      const html = fs.readFileSync(path.join(PUBLIC_DIR, "index.html"), "utf-8");
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
      return res.end(html);
    }

    // Status & logs
    if (req.method === "GET" && pathname === "/api/status") {
      return sendJson(res, 200, getStatus());
    }

    // CSV logs viewer
    if (req.method === "GET" && pathname.startsWith("/api/logs/")) {
      const key = pathname.replace("/api/logs/", "").trim();
      if (!LOG_FILES[key]) return sendJson(res, 404, { error: "Unknown log type" });
      return sendJson(res, 200, { rows: readCsvObjects(LOG_FILES[key]) });
    }

    // Read / save applicant profile
    if (req.method === "GET" && pathname === "/api/profile") {
      const src = fs.existsSync(LOCAL_PROFILE) ? LOCAL_PROFILE : EXAMPLE_PROFILE;
      const data = JSON.parse(fs.readFileSync(src, "utf-8"));
      return sendJson(res, 200, { isLocal: src === LOCAL_PROFILE, profile: data });
    }

    if (req.method === "POST" && pathname === "/api/profile") {
      const buf = await readBody(req);
      const parsed = JSON.parse(buf.toString("utf-8"));
      fs.writeFileSync(LOCAL_PROFILE, JSON.stringify(parsed, null, 2) + "\n", "utf-8");
      return sendJson(res, 200, { ok: true, saved: "applicant.local.json" });
    }

    // Upload resume PDFs (base64 JSON payload)
    if (req.method === "POST" && pathname === "/api/upload-resume") {
      const buf = await readBody(req, 20 * 1024 * 1024);
      const { type, dataBase64 } = JSON.parse(buf.toString("utf-8"));
      const fileMap = {
        frontend: "frontend_resume.pdf",
        fullstack: "fullstack_resume.pdf",
        cover: "cover_letter.pdf",
      };
      if (!fileMap[type]) {
        return sendJson(res, 400, { error: "type must be 'frontend', 'fullstack', or 'cover'" });
      }
      if (!dataBase64) return sendJson(res, 400, { error: "Missing PDF data" });
      fs.mkdirSync(RESUMES_DIR, { recursive: true });
      const filename = fileMap[type];
      const fileBuf = Buffer.from(dataBase64, "base64");
      fs.writeFileSync(path.join(RESUMES_DIR, filename), fileBuf);
      return sendJson(res, 200, { ok: true, file: filename, bytes: fileBuf.length });
    }

    // Run bot action
    if (req.method === "POST" && pathname === "/api/run") {
      const buf = await readBody(req);
      const body = JSON.parse(buf.toString("utf-8") || "{}");
      const action = body.action;

      const buildFilterArgs = () => {
        const extra = [];
        if (body.role && ["frontend", "fullstack", "all"].includes(body.role)) extra.push("--role", body.role);
        if (body.skills && String(body.skills).trim()) extra.push("--skills", String(body.skills).trim());
        if (body.experience !== undefined && String(body.experience).trim() !== "") {
          const exp = parseInt(body.experience, 10);
          if (!Number.isNaN(exp) && exp >= 0) extra.push("--experience", String(exp));
        }
        if (body.jobAgeDays !== undefined && String(body.jobAgeDays).trim() !== "") {
          const age = parseInt(body.jobAgeDays, 10);
          if (!Number.isNaN(age) && age > 0) extra.push("--job-age", String(age));
        }
        return extra;
      };

      if (action === "save-cookies") {
        startChildJob("Save Naukri Cookies", "saveCookies.js");
      } else if (action === "dry-run") {
        startChildJob("Dry Run", "autoApply.js", ["--dry-run", ...buildFilterArgs()]);
      } else if (action === "apply") {
        const args = buildFilterArgs();
        if (body.maxApplies) args.push("--max-applies", String(parseInt(body.maxApplies, 10) || 15));
        if (body.noResumeSwitch) args.push("--no-resume-switch");
        if (body.skipExternal) args.push("--skip-external");
        else if (body.fillExternal) args.push("--fill-external");
        startChildJob("Auto Apply", "autoApply.js", args);
      } else if (action === "external-csv") {
        startChildJob("External Autofill (CSV)", "externalApply.js", ["--from-csv", "external_jobs.csv"]);
      } else if (action === "external-url" && body.url) {
        const role = body.role === "frontend" ? "frontend" : "fullstack";
        startChildJob("External Autofill (URL)", "externalApply.js", ["--url", body.url, "--role", role]);
      } else {
        return sendJson(res, 400, { error: "Invalid action" });
      }

      return sendJson(res, 200, { ok: true, status: getStatus() });
    }

    // Send Enter to paused interactive child process (e.g., after login / CAPTCHA / review)
    if (req.method === "POST" && pathname === "/api/send-enter") {
      if (!activeJob || !activeJob.proc) {
        return sendJson(res, 400, { error: "No running process" });
      }
      activeJob.proc.stdin.write("\n");
      pushLog("[Dashboard] Sent Enter to process.");
      return sendJson(res, 200, { ok: true });
    }

    // Stop running job (SIGTERM, then force SIGKILL after 2s if still alive)
    if (req.method === "POST" && pathname === "/api/stop") {
      if (!activeJob || !activeJob.proc) {
        return sendJson(res, 200, { ok: true, alreadyStopped: true });
      }
      const targetProc = activeJob.proc;
      const targetJob = activeJob;
      try { targetProc.kill("SIGTERM"); } catch {}
      pushLog("[Dashboard] Sent SIGTERM to process.");

      setTimeout(() => {
        if (targetJob.proc === targetProc) {
          try { targetProc.kill("SIGKILL"); } catch {}
          targetJob.proc = null;
          targetJob.exitCode = -1;
          pushLog("[Dashboard] Force-stopped process (SIGKILL).");
        }
      }, 2000);

      return sendJson(res, 200, { ok: true });
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (err) {
    sendJson(res, 500, { error: err.message });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`\n=== Auto-Apply Control Panel running at http://localhost:${PORT} ===\n`);
});
