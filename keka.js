#!/usr/bin/env node
/**
 * keka_careers_finder.js
 *
 * Finds companies hosting their careers page on Keka (e.g. vinove.keka.com/careers)
 * and flags the ones that look like IT/tech companies based on job-title keywords.
 *
 * HOW IT WORKS
 * ------------
 * Company subdomains are discovered from up to FIVE independent sources, then
 * merged and deduped before anything is verified live:
 *
 *  1. crt.sh (Certificate Transparency logs) - finds subdomains that were ever
 *     issued their OWN SSL certificate. NOTE: this misses any tenant served off
 *     a shared/wildcard cert (*.keka.com), which is common for multi-tenant SaaS
 *     platforms - so on its own this source can badly under-count.
 *  2. Common Crawl's CDX index (https://index.commoncrawl.org) - a free public
 *     archive of crawled URLs, queried for any indexed URL under *.keka.com
 *     containing "career". Coverage rotates month to month, so we scan several
 *     recent monthly snapshots and merge them (see --cc-snapshots).
 *  3. Wayback Machine's CDX index (https://web.archive.org) - a different free
 *     public crawl archive than Common Crawl, with its own independent
 *     coverage going back to 1996 in a single queryable index (no monthly
 *     snapshots to page through). Genuinely additive on top of Common Crawl,
 *     not just a duplicate - different crawler, different blind spots.
 *  4. Search-engine APIs (Tavily and/or Brave Search) - the highest-recall
 *     source, since real search engines index far more of the long tail than
 *     either crawl archive above. Opt-in: set TAVILY_API_KEY and/or
 *     BRAVE_API_KEY (env vars, or --tavily-key / --brave-key) and this source
 *     runs automatically. Both have a free tier (no card required) as of
 *     early 2026 - see https://tavily.com and https://brave.com/search/api/.
 *     (Google's Custom Search API is closed to new signups and Bing's Search
 *     API was retired in 2025, so these are the realistic free options now.)
 *  5. A company-name wordlist you supply (--wordlist names.txt, one name per
 *     line - plain names like "Beyond Key Systems Pvt Ltd", not subdomains).
 *     UNLIKE the sources above, this isn't limited by what some external
 *     index happened to crawl/cert/search - it directly probes
 *     https://{slug}.keka.com for slug guesses derived from each name (e.g.
 *     "beyondkeysystems", "beyond-key-systems", "beyondkey" after stripping
 *     legal suffixes like "pvt ltd"). Recall is bounded only by your name
 *     list's quality and size - this is the one source where scaling up the
 *     input (e.g. a business-registry export with thousands of names) scales
 *     up results. IMPORTANT CAVEAT: pushing this to genuinely large scale
 *     (tens of thousands of probed names) starts to look like automated mass
 *     enumeration of a third party's infrastructure regardless of intent -
 *     it likely violates Keka's ToS and risks getting your IP/ASN rate-limited
 *     or blocked. This script intentionally does not bundle a bulk
 *     business-registry wordlist for that reason; a starter sample (~30
 *     names) ships alongside it instead. If you choose to go bigger, do it
 *     deliberately and keep --workers modest.
 *
 * After merging + deduping subdomains from all active sources, each
 * candidate's https://{subdomain}/careers is fetched directly to confirm
 * it's still live (every source above can be stale) and to scan for IT
 * job-title keywords.
 *
 * Use --merge-with previous_output.csv to fold a prior run's results back in
 * as candidates too, so you don't lose them and don't have to re-scan the
 * slower sources from scratch just to add a wordlist or search-API pass.
 *
 * REQUIREMENTS
 * ------------
 *   Node.js 18+ (uses built-in fetch). No npm install needed.
 *
 * USAGE
 * -----
 *   node keka_careers_finder.js
 *   node keka_careers_finder.js --output results.csv --workers 15
 *   node keka_careers_finder.js --domain keka.com
 *   node keka_careers_finder.js --sources crtsh,commoncrawl,wayback   (this is the default)
 *   node keka_careers_finder.js --cc-max-pages 300            (raise if truncated)
 *   node keka_careers_finder.js --cc-snapshots 12              (scan more months of CC data)
 *   node keka_careers_finder.js --wordlist company_names.txt --sources wordlist
 *   node keka_careers_finder.js --merge-with keka_companies.csv --wordlist company_names.txt
 *   TAVILY_API_KEY=tvly-xxx node keka_careers_finder.js          (adds search-API source)
 *   node keka_careers_finder.js --tavily-key tvly-xxx --brave-key BSAxxx
 *   node keka_careers_finder.js --merge-with keka_companies.csv  (kitchen-sink: everything at once)
 *     --wordlist company_names.txt
 *
 * NOTES
 * -----
 * - crt.sh occasionally rate-limits or times out; the script retries with backoff,
 *   and treats a crt.sh failure as non-fatal (logs a warning, keeps going with
 *   whatever the other sources found) instead of crashing the whole run. Same
 *   non-fatal handling applies to every other source.
 * - Common Crawl applies your "career" filter AFTER fetching the full *.keka.com
 *   index page by page, so for a domain with many crawled pages this can mean
 *   dozens/hundreds of index pages to page through, PER snapshot scanned.
 *   --cc-max-pages caps pages per snapshot; --cc-snapshots controls how many
 *   recent monthly snapshots get merged (default 6, i.e. roughly the last
 *   half year of Common Crawl data). The script logs page/snapshot counts as
 *   it goes so you can see if you're truncating and want to raise either.
 * - Wayback Machine's CDX index is queried in a single request (it doesn't
 *   need monthly-snapshot pagination like Common Crawl) but the response can
 *   take a while to generate server-side for a busy domain, so it gets a
 *   longer timeout than other requests.
 * - The search-API source runs a handful of seed queries (e.g. "careers",
 *   "we are hiring") restricted to the target domain, against whichever of
 *   Tavily/Brave you've configured a key for. If you configure both, both
 *   run and results are merged - more queries, better recall, but burns
 *   quota on both faster.
 * - The wordlist source's hit rate depends entirely on (a) the quality of your
 *   company name list and (b) whether the company's actual Keka subdomain
 *   slug matches one of the few naming patterns this script guesses. It will
 *   under-match relative to a human manually checking each company - treat it
 *   as a way to recover names the other sources missed, not a substitute for
 *   spot-checking. See the caveat above about scaling this one up responsibly.
 * - --merge-with reads the "subdomain" column out of a previous CSV produced
 *   by this script and adds those back in as candidates (they get re-checked
 *   live, same as everything else, so stale/now-dead pages naturally drop out).
 * - The "IT-likely" flag is a heuristic based on job-title keywords found on
 *   the careers page, NOT a verified industry classification. Spot-check
 *   results before using them for outreach.
 * - Be a good citizen: this script rate-limits via a small worker pool by
 *   default and pauses briefly between paginated requests to any one source.
 *   Check keka.com's and each target site's robots.txt / terms before doing
 *   large-scale or commercial scraping, and see the wordlist caveat above
 *   before scaling that source to thousands of names.
 */

const fs = require("fs");

const HEADERS = { "User-Agent": "Mozilla/5.0 (compatible; CareersFinder/1.0)" };
const REQUEST_TIMEOUT_MS = 10000;

// Subdomains that are Keka's own infrastructure, not customers
const SYSTEM_SUBDOMAINS = new Set([
  "www", "app", "api", "static", "cdn", "mail", "ns1", "ns2",
  "status", "help", "docs", "support", "blog", "go", "login",
  "auth", "assets", "cms", "dev", "staging", "test",
]);

const IT_KEYWORDS = [
  "frontend", "front-end", "front end", "react developer", "react.js", "reactjs",
  "next.js", "nextjs", "typescript", "javascript", "redux", "ui developer",
  "ui engineer", "full stack", "fullstack", "full-stack", "mern",
  "node.js", "nodejs", "node developer", "express.js", "backend",
  "software developer", "software engineer", "sde", "web developer",
  "spring boot", "postgresql", "mongodb", "aws",
];

function escapeRegExp(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
// Word-boundary regexes so short keywords like "sde" don't match inside
// unrelated text (e.g. minified JS, CSS class names) embedded in the page.
const IT_KEYWORD_PATTERNS = IT_KEYWORDS.map(
  (kw) => [kw, new RegExp(`\\b${escapeRegExp(kw)}\\b`, "i")]
);

function parseArgs() {
  const args = {
    domain: "keka.com",
    output: "keka_companies.csv",
    workers: 10,
    careersPath: "/careers",
    sources: ["crtsh", "commoncrawl", "wayback"],
    ccMaxPages: 200,
    ccSnapshots: 6,
    wordlist: null,
    mergeWith: null,
    tavilyKey: process.env.TAVILY_API_KEY || null,
    braveKey: process.env.BRAVE_API_KEY || null,
  };
  const argv = process.argv.slice(2);
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--domain") args.domain = argv[++i];
    else if (argv[i] === "--output") args.output = argv[++i];
    else if (argv[i] === "--workers") args.workers = parseInt(argv[++i], 10);
    else if (argv[i] === "--careers-path") args.careersPath = argv[++i];
    else if (argv[i] === "--cc-max-pages") args.ccMaxPages = parseInt(argv[++i], 10);
    else if (argv[i] === "--cc-snapshots") args.ccSnapshots = parseInt(argv[++i], 10);
    else if (argv[i] === "--wordlist") args.wordlist = argv[++i];
    else if (argv[i] === "--merge-with") args.mergeWith = argv[++i];
    else if (argv[i] === "--tavily-key") args.tavilyKey = argv[++i];
    else if (argv[i] === "--brave-key") args.braveKey = argv[++i];
    else if (argv[i] === "--sources") args.sources = argv[++i].split(",").map((s) => s.trim().toLowerCase());
  }
  return args;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithTimeout(url, opts = {}, timeoutMs = REQUEST_TIMEOUT_MS) {
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...opts, signal: controller.signal });
  } finally {
    clearTimeout(t);
  }
}

function companySubdomainsFromHost(host, platformDomain, dotsInPlatform) {
  // Returns the company subdomain if `host` is exactly company.<platformDomain>
  // (one level under the platform domain), else null.
  host = host.toLowerCase();
  if (!host.endsWith(`.${platformDomain}`)) return null;
  const parts = host.split(".");
  if (parts.length !== dotsInPlatform + 2) return null;
  const company = parts[0];
  if (SYSTEM_SUBDOMAINS.has(company)) return null;
  return host;
}

// ---------------------------------------------------------------------------
// Source 1: crt.sh (Certificate Transparency logs)
// ---------------------------------------------------------------------------
async function getSubdomainsFromCrtSh(platformDomain, retries = 3) {
  const url = `https://crt.sh/?q=%25.${platformDomain}&output=json`;
  const dotsInPlatform = (platformDomain.match(/\./g) || []).length;
  let data;
  for (let attempt = 1; attempt <= retries; attempt++) {
    try {
      const resp = await fetchWithTimeout(url, { headers: HEADERS });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      data = await resp.json();
      break;
    } catch (e) {
      console.error(`  [crt.sh] attempt ${attempt}/${retries} failed: ${e.message}`);
      if (attempt === retries) {
        console.error(`  [crt.sh] giving up after ${retries} attempts; continuing with other sources.`);
        return [];
      }
      await sleep(3000 * attempt);
    }
  }

  const subdomains = new Set();
  for (const entry of data) {
    const nameValue = entry.name_value || "";
    for (let line of nameValue.split("\n")) {
      line = line.trim().toLowerCase();
      if (line.startsWith("*.")) line = line.slice(2); // wildcard certs won't match below anyway
      const company = companySubdomainsFromHost(line, platformDomain, dotsInPlatform);
      if (company) subdomains.add(company);
    }
  }
  console.log(`  [crt.sh] found ${subdomains.size} candidate subdomains.`);
  return Array.from(subdomains);
}

// ---------------------------------------------------------------------------
// Source 2: Common Crawl CDX index
// ---------------------------------------------------------------------------
async function getRecentCommonCrawlIndexes(count) {
  const resp = await fetchWithTimeout("https://index.commoncrawl.org/collinfo.json");
  if (!resp.ok) throw new Error(`HTTP ${resp.status} fetching collinfo.json`);
  const collections = await resp.json();
  // collinfo.json lists collections newest-first; keep only CC-MAIN (monthly) ones.
  const ccMain = collections.filter((c) => c.id && c.id.startsWith("CC-MAIN"));
  if (ccMain.length === 0) throw new Error("No CC-MAIN collections found in collinfo.json");
  return ccMain.slice(0, count).map((c) => ({ id: c.id, cdxApi: c["cdx-api"] }));
}

async function getSubdomainsFromCommonCrawl(platformDomain, maxPagesPerSnapshot, snapshotCount) {
  const dotsInPlatform = (platformDomain.match(/\./g) || []).length;
  const subdomains = new Set();

  let indexes;
  try {
    indexes = await getRecentCommonCrawlIndexes(snapshotCount);
  } catch (e) {
    console.error(`  [commoncrawl] could not get index list: ${e.message}; skipping this source.`);
    return [];
  }
  console.log(`  [commoncrawl] scanning ${indexes.length} snapshot(s): ${indexes.map((i) => i.id).join(", ")}`);

  const filterValue = "~url:.*career.*"; // matches /careers, /career, /careers/jobs, etc.

  for (const { id, cdxApi } of indexes) {
    const baseParams = `url=${encodeURIComponent(platformDomain)}&matchType=domain&filter=${encodeURIComponent(filterValue)}`;

    let totalPages = 1;
    try {
      const countResp = await fetchWithTimeout(`${cdxApi}?${baseParams}&showNumPages=true&output=json`);
      if (countResp.ok) {
        const info = await countResp.json();
        if (info && typeof info.pages === "number") totalPages = info.pages;
      }
    } catch (e) {
      console.error(`  [commoncrawl:${id}] page-count check failed (${e.message}); assuming 1 page.`);
    }

    const pagesToFetch = Math.min(totalPages, maxPagesPerSnapshot);
    if (totalPages > maxPagesPerSnapshot) {
      console.log(`  [commoncrawl:${id}] index has ${totalPages} pages; fetching first ${maxPagesPerSnapshot} (raise --cc-max-pages to get more).`);
    } else {
      console.log(`  [commoncrawl:${id}] index has ${totalPages} page(s) to scan.`);
    }

    const beforeCount = subdomains.size;
    for (let page = 0; page < pagesToFetch; page++) {
      try {
        const resp = await fetchWithTimeout(`${cdxApi}?${baseParams}&output=json&fl=url,status&page=${page}`);
        if (!resp.ok) {
          console.error(`  [commoncrawl:${id}] page ${page}/${pagesToFetch} returned HTTP ${resp.status}, skipping.`);
          continue;
        }
        const text = await resp.text();
        for (const line of text.split("\n")) {
          if (!line.trim()) continue;
          let entry;
          try {
            entry = JSON.parse(line);
          } catch {
            continue;
          }
          try {
            const host = new URL(entry.url).hostname;
            const company = companySubdomainsFromHost(host, platformDomain, dotsInPlatform);
            if (company) subdomains.add(company);
          } catch {
            // malformed URL in index, skip
          }
        }
      } catch (e) {
        console.error(`  [commoncrawl:${id}] page ${page}/${pagesToFetch} fetch failed: ${e.message}`);
      }
      await sleep(250); // be polite to the shared CDX server
    }
    console.log(`  [commoncrawl:${id}] +${subdomains.size - beforeCount} new candidate subdomains (running total: ${subdomains.size})`);
    await sleep(500); // brief pause between snapshots
  }

  console.log(`  [commoncrawl] found ${subdomains.size} candidate subdomains across ${indexes.length} snapshot(s).`);
  return Array.from(subdomains);
}

// ---------------------------------------------------------------------------
// Source 3: Wayback Machine CDX index (web.archive.org)
// ---------------------------------------------------------------------------
async function getSubdomainsFromWayback(platformDomain) {
  const dotsInPlatform = (platformDomain.match(/\./g) || []).length;
  const subdomains = new Set();

  const url = `https://web.archive.org/cdx/search/cdx?${new URLSearchParams({
    url: platformDomain,
    matchType: "domain",
    filter: "urlkey:.*career.*",
    collapse: "urlkey",
    output: "json",
    fl: "original",
    limit: "100000",
  })}`;

  let resp;
  try {
    resp = await fetchWithTimeout(url, {}, 30000); // can be slow to generate; longer timeout
  } catch (e) {
    console.error(`  [wayback] request failed: ${e.message}; skipping this source.`);
    return [];
  }
  if (!resp.ok) {
    console.error(`  [wayback] HTTP ${resp.status}; skipping this source.`);
    return [];
  }

  let rows;
  try {
    rows = await resp.json();
  } catch (e) {
    console.error(`  [wayback] could not parse response: ${e.message}; skipping this source.`);
    return [];
  }

  // First row is the field-name header (["original"]); skip it.
  for (const row of rows.slice(1)) {
    const original = row[0];
    if (!original) continue;
    try {
      const host = new URL(original).hostname;
      const company = companySubdomainsFromHost(host, platformDomain, dotsInPlatform);
      if (company) subdomains.add(company);
    } catch {
      // malformed URL, skip
    }
  }

  console.log(`  [wayback] found ${subdomains.size} candidate subdomains.`);
  return Array.from(subdomains);
}

// ---------------------------------------------------------------------------
// Source 4: Search-engine APIs (Tavily / Brave) - opt-in via API key
// ---------------------------------------------------------------------------
// A spread of seed queries restricted to the target domain. Multiple distinct
// queries surface different subsets of pages than one query alone would.
const SEARCH_QUERY_SEEDS = [
  "careers",
  "we are hiring",
  "current job openings",
  "join our team",
  "hiring software engineer",
];

async function searchTavily(apiKey, query, domain) {
  const resp = await fetchWithTimeout("https://api.tavily.com/search", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      query,
      include_domains: [domain],
      max_results: 20,
    }),
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  return (data.results || []).map((r) => r.url).filter(Boolean);
}

async function searchBrave(apiKey, query, domain) {
  const url = `https://api.search.brave.com/res/v1/web/search?${new URLSearchParams({
    q: `site:${domain} ${query}`,
    count: "20",
  })}`;
  const resp = await fetchWithTimeout(url, {
    headers: { Accept: "application/json", "X-Subscription-Token": apiKey },
  });
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
  const data = await resp.json();
  return ((data.web && data.web.results) || []).map((r) => r.url).filter(Boolean);
}

async function getSubdomainsFromSearchApis(platformDomain, tavilyKey, braveKey) {
  const dotsInPlatform = (platformDomain.match(/\./g) || []).length;
  const subdomains = new Set();

  for (const seed of SEARCH_QUERY_SEEDS) {
    if (tavilyKey) {
      try {
        const urls = await searchTavily(tavilyKey, seed, platformDomain);
        for (const u of urls) {
          try {
            const company = companySubdomainsFromHost(new URL(u).hostname, platformDomain, dotsInPlatform);
            if (company) subdomains.add(company);
          } catch {
            // malformed URL, skip
          }
        }
      } catch (e) {
        console.error(`  [searchapi:tavily] query "${seed}" failed: ${e.message}`);
      }
      await sleep(300);
    }
    if (braveKey) {
      try {
        const urls = await searchBrave(braveKey, seed, platformDomain);
        for (const u of urls) {
          try {
            const company = companySubdomainsFromHost(new URL(u).hostname, platformDomain, dotsInPlatform);
            if (company) subdomains.add(company);
          } catch {
            // malformed URL, skip
          }
        }
      } catch (e) {
        console.error(`  [searchapi:brave] query "${seed}" failed: ${e.message}`);
      }
      await sleep(300);
    }
  }

  console.log(`  [searchapi] found ${subdomains.size} candidate subdomains.`);
  return Array.from(subdomains);
}

// ---------------------------------------------------------------------------
// Source 5: company-name wordlist brute-force (no external index needed)
// ---------------------------------------------------------------------------

// Legal/corporate suffixes to strip before guessing a subdomain slug, so
// "Beyond Key Systems Pvt Ltd" doesn't turn into "beyondkeysystemspvtltd".
const NAME_SUFFIXES = [
  "private limited", "pvt ltd", "pvt. ltd.", "pvt ltd.", "p ltd",
  "limited", "ltd", "llp", "llc", "inc", "incorporated", "corp",
  "corporation", "co", "company", "group", "technologies", "technology",
  "solutions", "systems", "software", "softwares", "consulting",
  "consultancy", "services", "labs", "global",
];

// Turns a free-text company name into a handful of plausible subdomain slugs.
// This is inherently a guess - real-world Keka subdomains don't follow one
// fixed convention, so we try a few common patterns and let the live HTTP
// check (checkCareersPage) decide which ones actually exist.
function slugVariants(rawName) {
  let name = rawName.trim().toLowerCase();
  if (!name) return [];

  for (const suf of NAME_SUFFIXES) {
    const re = new RegExp(`\\b${escapeRegExp(suf)}\\b\\.?\\s*$`, "i");
    name = name.replace(re, "").trim();
  }
  name = name.replace(/[.,'’&]/g, " ").replace(/\s+/g, " ").trim();
  if (!name) return [];

  const words = name.split(" ");
  const candidates = new Set([
    words.join(""), // "beyond key systems" -> "beyondkeysystems"
    words.join("-"), // "beyond-key-systems"
    words[0], // "beyond" (brand-name-only guess)
  ]);

  return Array.from(candidates).filter((s) => /^[a-z0-9-]{2,}$/.test(s));
}

function loadLinesFromFile(path) {
  const raw = fs.readFileSync(path, "utf-8");
  return raw
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#"));
}

function getSubdomainsFromWordlist(platformDomain, wordlistPath) {
  let names;
  try {
    names = loadLinesFromFile(wordlistPath);
  } catch (e) {
    console.error(`  [wordlist] could not read ${wordlistPath}: ${e.message}; skipping this source.`);
    return [];
  }

  const subdomains = new Set();
  for (const name of names) {
    for (const slug of slugVariants(name)) {
      if (!SYSTEM_SUBDOMAINS.has(slug)) subdomains.add(`${slug}.${platformDomain}`);
    }
  }
  console.log(`  [wordlist] generated ${subdomains.size} candidate subdomains from ${names.length} company names (${wordlistPath}).`);
  console.log(`  [wordlist] note: this is a guess-based source - recall depends entirely on your name list and slug-naming luck.`);
  return Array.from(subdomains);
}

// ---------------------------------------------------------------------------
// --merge-with: fold a previous run's CSV output back in as candidates
// ---------------------------------------------------------------------------
function loadSubdomainsFromPreviousCsv(csvPath) {
  let raw;
  try {
    raw = fs.readFileSync(csvPath, "utf-8");
  } catch (e) {
    console.error(`  [merge] could not read ${csvPath}: ${e.message}; skipping merge.`);
    return [];
  }
  const lines = raw.split("\n").filter((l) => l.trim());
  if (lines.length < 2) return [];

  const header = lines[0].split(",");
  const subIdx = header.indexOf("subdomain");
  if (subIdx === -1) {
    console.error(`  [merge] ${csvPath} has no "subdomain" column; skipping merge.`);
    return [];
  }

  // Hostnames never contain commas, so a plain split is safe for this column
  // specifically even though later columns (matched_keywords) may be quoted.
  const subs = [];
  for (const line of lines.slice(1)) {
    const cols = line.split(",");
    if (cols[subIdx]) subs.push(cols[subIdx].trim().toLowerCase());
  }
  console.log(`  [merge] loaded ${subs.length} subdomains from previous run: ${csvPath}`);
  return subs;
}


async function checkCareersPage(subdomain, careersPath) {
  const company = subdomain.split(".")[0];
  const url = `https://${subdomain}${careersPath}`;
  let resp;
  try {
    resp = await fetchWithTimeout(url, { headers: HEADERS, redirect: "follow" });
  } catch {
    return null;
  }
  if (!resp || resp.status !== 200) return null;

  const text = (await resp.text()).toLowerCase();
  const matched = IT_KEYWORD_PATTERNS.filter(([, re]) => re.test(text)).map(([kw]) => kw);
  return {
    company,
    subdomain,
    careers_url: url,
    final_url: resp.url,
    it_likely: matched.length >= 2 ? "Yes" : "No",
    matched_keywords: matched.slice(0, 6).join(", "),
  };
}

// Simple bounded-concurrency worker pool
async function runPool(items, workerCount, fn, onProgress) {
  const results = [];
  let index = 0;
  let done = 0;

  async function worker() {
    while (index < items.length) {
      const i = index++;
      const result = await fn(items[i]);
      if (result) results.push(result);
      done++;
      if (onProgress) onProgress(done, items.length, results.length);
    }
  }

  const workers = Array.from({ length: Math.min(workerCount, items.length) }, worker);
  await Promise.all(workers);
  return results;
}

function toCsv(rows, fieldnames) {
  const escape = (val) => {
    const s = String(val ?? "");
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [fieldnames.join(",")];
  for (const row of rows) {
    lines.push(fieldnames.map((f) => escape(row[f])).join(","));
  }
  return lines.join("\n") + "\n";
}

async function main() {
  const args = parseArgs();

  console.log(`Discovering candidate company subdomains for *.${args.domain} ...`);
  const activeSources = [...args.sources];
  if (args.wordlist) activeSources.push("wordlist");
  if (args.mergeWith) activeSources.push("merge-with-previous");
  if (args.tavilyKey) activeSources.push("tavily");
  if (args.braveKey) activeSources.push("brave");
  console.log(`Active sources: ${activeSources.join(", ")}`);

  const subdomainSets = [];
  if (args.sources.includes("crtsh")) {
    console.log(`Source: crt.sh (Certificate Transparency logs)`);
    subdomainSets.push(await getSubdomainsFromCrtSh(args.domain));
  }
  if (args.sources.includes("commoncrawl")) {
    console.log(`Source: Common Crawl CDX index`);
    subdomainSets.push(await getSubdomainsFromCommonCrawl(args.domain, args.ccMaxPages, args.ccSnapshots));
  }
  if (args.sources.includes("wayback")) {
    console.log(`Source: Wayback Machine CDX index`);
    subdomainSets.push(await getSubdomainsFromWayback(args.domain));
  }
  if (args.tavilyKey || args.braveKey) {
    console.log(`Source: search-engine API (${[args.tavilyKey && "Tavily", args.braveKey && "Brave"].filter(Boolean).join(" + ")})`);
    subdomainSets.push(await getSubdomainsFromSearchApis(args.domain, args.tavilyKey, args.braveKey));
  }
  if (args.wordlist) {
    console.log(`Source: company-name wordlist brute-force`);
    subdomainSets.push(getSubdomainsFromWordlist(args.domain, args.wordlist));
  }
  if (args.mergeWith) {
    console.log(`Source: previous run merge`);
    subdomainSets.push(loadSubdomainsFromPreviousCsv(args.mergeWith));
  }

  const subdomains = Array.from(new Set(subdomainSets.flat())).sort();
  console.log(`\nMerged total: ${subdomains.length} unique candidate company subdomains. Checking ${args.careersPath} pages...`);

  if (subdomains.length === 0) {
    console.log("No candidates found from any source - nothing to check. Exiting.");
    return;
  }

  const results = await runPool(
    subdomains,
    args.workers,
    (sub) => checkCareersPage(sub, args.careersPath),
    (done, total, found) => {
      if (done % 50 === 0 || done === total) {
        console.log(`  checked ${done}/${total} -> ${found} live careers pages so far`);
      }
    }
  );

  results.sort((a, b) => a.company.localeCompare(b.company));

  const fieldnames = ["company", "subdomain", "careers_url", "final_url", "it_likely", "matched_keywords"];
  fs.writeFileSync(args.output, toCsv(results, fieldnames), "utf-8");

  const itCount = results.filter((r) => r.it_likely === "Yes").length;
  console.log(`\nDone. ${results.length} live careers pages written to ${args.output}`);
  console.log(`  -> ${itCount} flagged as likely IT/tech companies (heuristic, please spot-check)`);
}

main().catch((e) => {
  console.error("Fatal error:", e);
  process.exit(1);
});