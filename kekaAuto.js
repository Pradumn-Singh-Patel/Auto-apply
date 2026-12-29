#!/usr/bin/env node
/**
 * visit_careers_pages.js
 *
 * Walks through keka_companies.csv (the output of keka_careers_finder.js)
 * and opens each company's careers page in your default browser, a batch
 * at a time (10 by default), marking each opened row as "visited" in the
 * CSV as it goes so progress survives stopping and restarting the tool.
 *
 * HOW IT WORKS
 * ------------
 * 1. Loads the CSV and adds "visited" (Yes/No) and "visited_at" (timestamp)
 *    columns if they aren't already there.
 * 2. Asks you for a starting row index (0-based). Press Enter to accept the
 *    suggested default, which is the first not-yet-visited row - so you can
 *    just keep hitting Enter across multiple runs to pick up where you left
 *    off, without having to remember a number.
 * 3. Opens that batch's links (one OS "open URL" call per row, via the
 *    system's default browser - no npm packages needed), marks those rows
 *    visited, and immediately saves the CSV so nothing is lost if you stop.
 * 4. Prompts you to press Enter before opening the next batch, or type 'q'
 *    to stop. Re-run the script later and the default starting index will
 *    pick up right after the last row you opened.
 *
 * REQUIREMENTS
 * ------------
 *   Node.js 18+ (no npm install needed). Works on macOS, Windows, and Linux
 *   (uses `open` / `start` / `xdg-open` respectively to launch the browser).
 *
 * USAGE
 * -----
 *   node visit_careers_pages.js
 *   node visit_careers_pages.js --csv keka_companies.csv --batch-size 10
 *   node visit_careers_pages.js --link-column final_url
 *
 * NOTES
 * -----
 * - A row is marked "visited" as soon as the open command is sent for it,
 *   not after you've actually read the page - "visited" tracks whether the
 *   tool opened it for you, not your review status.
 * - The CSV parser handles quoted fields (commas/quotes inside a field),
 *   matching how keka_careers_finder.js writes its output, so columns like
 *   matched_keywords (which can contain commas) round-trip correctly.
 */

const fs = require("fs");
const readline = require("readline");
const { exec } = require("child_process");

function parseArgs() {
  const args = { csv: "keka_companies.csv", batchSize: 10, linkColumn: "careers_url" };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--csv") args.csv = argv[++i];
    else if (argv[i] === "--batch-size") args.batchSize = parseInt(argv[++i], 10);
    else if (argv[i] === "--link-column") args.linkColumn = argv[++i];
  }
  return args;
}

// ---------------------------------------------------------------------------
// Minimal RFC4180-ish CSV parser/writer (handles quoted fields containing
// commas, quotes, or newlines) - matches the format keka_careers_finder.js
// writes, so we can round-trip the file without corrupting any column.
// ---------------------------------------------------------------------------
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  let i = 0;
  const len = text.length;

  while (i < len) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 2;
          continue;
        }
        inQuotes = false;
        i++;
        continue;
      }
      field += c;
      i++;
      continue;
    }
    if (c === '"') {
      inQuotes = true;
      i++;
      continue;
    }
    if (c === ",") {
      row.push(field);
      field = "";
      i++;
      continue;
    }
    if (c === "\r") {
      i++;
      continue;
    }
    if (c === "\n") {
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
      i++;
      continue;
    }
    field += c;
    i++;
  }
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => !(r.length === 1 && r[0] === ""));
}

function escapeCsvField(val) {
  const s = String(val ?? "");
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function rowsToCsv(header, rows) {
  const lines = [header.map(escapeCsvField).join(",")];
  for (const row of rows) {
    lines.push(header.map((h) => escapeCsvField(row[h])).join(","));
  }
  return lines.join("\n") + "\n";
}

function loadCsv(csvPath) {
  const raw = fs.readFileSync(csvPath, "utf-8");
  const rawRows = parseCsv(raw);
  if (rawRows.length === 0) throw new Error("CSV is empty");
  const header = rawRows[0];
  const rows = rawRows.slice(1).map((r) => {
    const obj = {};
    header.forEach((h, idx) => (obj[h] = r[idx] ?? ""));
    return obj;
  });
  return { header, rows };
}

function saveCsv(csvPath, header, rows) {
  fs.writeFileSync(csvPath, rowsToCsv(header, rows), "utf-8");
}

// ---------------------------------------------------------------------------
// Cross-platform "open URL in default browser" - no npm packages needed.
// ---------------------------------------------------------------------------
function openInBrowser(url) {
  const platform = process.platform;
  let cmd;
  if (platform === "darwin") cmd = `open "${url}"`;
  else if (platform === "win32") cmd = `start "" "${url}"`;
  else cmd = `xdg-open "${url}"`;
  exec(cmd, (err) => {
    if (err) console.error(`    Could not open ${url}: ${err.message}`);
  });
}

function ask(rl, question) {
  return new Promise((resolve) => rl.question(question, resolve));
}

async function main() {
  const args = parseArgs();

  if (!fs.existsSync(args.csv)) {
    console.error(`Could not find ${args.csv}. Run keka_careers_finder.js first, or pass --csv <path>.`);
    process.exit(1);
  }

  const { header, rows } = loadCsv(args.csv);

  if (!header.includes("visited")) header.push("visited");
  if (!header.includes("visited_at")) header.push("visited_at");
  for (const row of rows) {
    if (!row.visited) row.visited = "No";
    if (row.visited_at === undefined) row.visited_at = "";
  }

  if (!header.includes(args.linkColumn)) {
    console.error(`Column "${args.linkColumn}" not found in ${args.csv}. Available columns: ${header.join(", ")}`);
    process.exit(1);
  }

  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });

  const alreadyVisited = rows.filter((r) => r.visited === "Yes").length;
  const firstUnvisited = rows.findIndex((r) => r.visited !== "Yes");
  const suggestedStart = firstUnvisited === -1 ? 0 : firstUnvisited;

  console.log(`Loaded ${rows.length} row(s) from ${args.csv} (${alreadyVisited} already marked visited).`);
  const startAnswer = await ask(
    rl,
    `Enter starting row index (0-based) [default ${suggestedStart}]: `
  );
  let index = startAnswer.trim() === "" ? suggestedStart : parseInt(startAnswer.trim(), 10);
  if (Number.isNaN(index) || index < 0 || index >= rows.length) {
    console.log(`Invalid index, starting from ${suggestedStart} instead.`);
    index = suggestedStart;
  }

  console.log(
    `\nOpening ${args.batchSize} link(s) at a time from "${args.linkColumn}", starting at row ${index}.\n` +
      `Press Enter after each batch to continue, or type 'q' then Enter to stop.\n`
  );

  while (index < rows.length) {
    const batch = rows.slice(index, index + args.batchSize);
    console.log(`--- Batch: rows ${index}-${index + batch.length - 1} of ${rows.length - 1} ---`);

    for (let i = 0; i < batch.length; i++) {
      const row = batch[i];
      const url = row[args.linkColumn];
      if (!url) {
        console.log(`  [${index + i}] ${row.company || "?"} - no URL in "${args.linkColumn}", skipped`);
        continue;
      }
      console.log(`  [${index + i}] Opening ${row.company || ""}: ${url}`);
      openInBrowser(url);
      row.visited = "Yes";
      row.visited_at = new Date().toISOString();
    }

    saveCsv(args.csv, header, rows);
    console.log(`Saved progress to ${args.csv}.\n`);

    index += args.batchSize;
    if (index >= rows.length) {
      console.log("Reached the end of the CSV.");
      break;
    }

    const next = Math.min(args.batchSize, rows.length - index);
    const cont = await ask(rl, `Press Enter to open the next ${next} link(s) (or 'q' to quit): `);
    if (cont.trim().toLowerCase() === "q") {
      console.log(`Stopped at row ${index}. Re-run this tool and accept the default starting index to resume from here.`);
      break;
    }
  }

  rl.close();
}

main().catch((e) => {
  console.error("Fatal error:", e);
  process.exit(1);
});