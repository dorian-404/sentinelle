import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

// Ce script prend la base AQT enrichie, garde les entreprises TI,
// puis visite leurs pages carrières pour extraire les offres informatiques.
const DEFAULT_INPUT = "output/aqt-companies-detailed.json";
const DEFAULT_OUTPUT = "output/aqt-it-jobs-report.json";
const DEFAULT_SUMMARY = "output/aqt-it-jobs-summary.md";

const IT_SECTOR_KEYWORDS = [
  "applications / logiciels",
  "ia",
  "communications",
  "médias et agence numérique",
  "manufacturier / électronique"
];

const IT_DESCRIPTION_KEYWORDS = [
  "logiciel",
  "logiciels",
  "technologie",
  "technologies",
  "informatique",
  "informatiques",
  "numérique",
  "digitale",
  "digital",
  "données",
  "data",
  "cloud",
  "cyber",
  "cybersécurité",
  "cybersecurite",
  "saas",
  "plateforme",
  "plateforme logicielle",
  "solution logicielle",
  "développement",
  "developpement",
  "développe",
  "developpe",
  "devops",
  "intelligence artificielle",
  "infonuagique",
  "automatisation",
  "application",
  "applications",
  "web",
  "mobile",
  "erp",
  "crm",
  "ti",
  "informatique décisionnelle",
  "intelligence d'affaires"
];

const NON_IT_HINTS = [
  "avocats",
  "notaires",
  "banque",
  "caisse",
  "capital",
  "chambre de commerce",
  "association",
  "centre desjardins",
  "investissement",
  "fiscalité",
  "services juridiques",
  "organisme",
  "obnl"
];

const CAREER_KEYWORDS = [
  "carriere",
  "carrières",
  "carrières",
  "career",
  "careers",
  "emploi",
  "emplois",
  "jobs",
  "job",
  "join-us",
  "joinus",
  "join our team",
  "recrutement",
  "talent",
  "talents",
  "work with us",
  "nous joindre",
  "postes"
];

const ATS_HOST_KEYWORDS = [
  "greenhouse.io",
  "lever.co",
  "workable.com",
  "ashbyhq.com",
  "bamboohr.com",
  "smartrecruiters.com",
  "teamtailor.com",
  "jobvite.com",
  "dayforcehcm.com",
  "icims.com",
  "myworkdaysite.com",
  "workdayjobs.com"
];

const IT_JOB_KEYWORDS = [
  "developer",
  "developpeur",
  "developpeuse",
  "développeur",
  "développeuse",
  "software",
  "engineer",
  "ingenieur",
  "ingénieur",
  "programmer",
  "programmeur",
  "architecte logiciel",
  "architecte de solution",
  "data",
  "analyste",
  "qa",
  "test",
  "sre",
  "devops",
  "cloud",
  "cyber",
  "sécurité",
  "securite",
  "it ",
  "ti ",
  "infrastructure",
  "full stack",
  "frontend",
  "front-end",
  "backend",
  "back-end",
  "mobile",
  "ios",
  "android",
  "machine learning",
  "ml ",
  "ai ",
  "ia ",
  "product manager",
  "gestionnaire de produit",
  "scrum master",
  "product owner",
  "ux",
  "ui",
  "dba",
  "administrateur systèmes",
  "administrateur systemes",
  "administrateur réseau",
  "administrateur reseau",
  "support technique",
  "technicien informatique"
];

const JOB_TITLE_PATTERNS = [
  /\b(developpeur|developpeuse|développeur|développeuse)\b/i,
  /\b(engineer|ingenieur|ingénieur)\b/i,
  /\b(analyste|analyst)\b/i,
  /\b(devops|sre)\b/i,
  /\b(architecte|architect)\b/i,
  /\b(data scientist|data engineer|data analyst)\b/i,
  /\b(qa|quality assurance|testeur|testeuse)\b/i,
  /\b(product owner|product manager|gestionnaire de produit)\b/i,
  /\b(scrum master)\b/i,
  /\b(ux|ui|designer produit|product designer)\b/i,
  /\b(administrateur|administratrice)\b/i,
  /\b(securite|sécurité|cyber)\b/i,
  /\b(full[ -]?stack|front[ -]?end|back[ -]?end|mobile|ios|android)\b/i,
  /\b(technicien|specialiste|spécialiste|consultant|conseiller)\b/i
];

function parseArgs(argv) {
  // Les paramètres contrôlent surtout le volume et la prudence du scan.
  const options = {
    input: DEFAULT_INPUT,
    output: DEFAULT_OUTPUT,
    summary: DEFAULT_SUMMARY,
    limit: Infinity,
    concurrency: 4,
    maxCareerPages: 5,
    timeoutMs: 15000,
    verbose: true
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--input") {
      options.input = argv[++index] ?? DEFAULT_INPUT;
    } else if (arg === "--output") {
      options.output = argv[++index] ?? DEFAULT_OUTPUT;
    } else if (arg === "--summary") {
      options.summary = argv[++index] ?? DEFAULT_SUMMARY;
    } else if (arg === "--limit") {
      options.limit = Number(argv[++index] ?? Number.POSITIVE_INFINITY);
    } else if (arg === "--concurrency") {
      options.concurrency = Number(argv[++index] ?? 4);
    } else if (arg === "--max-career-pages") {
      options.maxCareerPages = Number(argv[++index] ?? 5);
    } else if (arg === "--timeout") {
      options.timeoutMs = Number(argv[++index] ?? 15000);
    } else if (arg === "--quiet") {
      options.verbose = false;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Option non reconnue: ${arg}`);
    }
  }

  if (!Number.isFinite(options.limit) || options.limit <= 0) {
    options.limit = Infinity;
  }

  return options;
}

function usage() {
  return `
Usage:
  node scripts/aqt-jobs-scan.mjs [options]

Options:
  --input fichier.json
  --output rapport.json
  --summary resume.md
  --limit N
  --concurrency N
  --max-career-pages N
  --timeout MS
  --quiet
`.trim();
}

function log(enabled, message) {
  if (enabled) {
    console.log(message);
  }
}

function normalizeText(value) {
  // La normalisation réduit le bruit lors des comparaisons de secteurs, titres et URLs.
  return (value ?? "")
    .toString()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

function decodeHtml(value) {
  if (!value) {
    return "";
  }

  return value
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#0?39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)));
}

function stripTags(value) {
  return decodeHtml(value)
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function isItCompany(company) {
  // On retient les entreprises qui ressemblent réellement à des sociétés TI.
  if ((company.sources ?? []).includes("SaaSPasse")) {
    return true;
  }

  const joined = normalizeText([
    company.name,
    company.description,
    company.website,
    ...(company.sectors ?? [])
  ].join(" | "));

  const hasSector = (company.sectors ?? []).some((sector) =>
    IT_SECTOR_KEYWORDS.some((keyword) => normalizeText(sector).includes(normalizeText(keyword)))
  );
  const hasDescription = IT_DESCRIPTION_KEYWORDS.some((keyword) => joined.includes(normalizeText(keyword)));
  const nonItPenalty = NON_IT_HINTS.some((keyword) => joined.includes(normalizeText(keyword)));
  const techNameBoost = /(tech|data|cloud|logic|soft|cyber|digital|numeriq|system|informat|dev|ai|ia)/.test(joined);

  return (hasSector || hasDescription || techNameBoost) && !nonItPenalty;
}

async function fetchHtml(url, timeoutMs) {
  // Beaucoup de pages carrières ne nécessitent qu'un GET HTML classique.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; SentinelleJobScanner/1.0)"
      },
      signal: controller.signal
    });

    const contentType = response.headers.get("content-type") ?? "";
    if (!response.ok || !contentType.includes("text/html")) {
      return null;
    }

    return {
      url: response.url,
      html: await response.text()
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJson(url, { timeoutMs, method = "GET", body } = {}) {
  // Certains ATS, surtout Workday, exposent une API JSON plus fiable que le HTML.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method,
      redirect: "follow",
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; SentinelleJobScanner/1.0)",
        "content-type": "application/json"
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal
    });

    if (!response.ok) {
      return null;
    }

    return response.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function getOrigin(url) {
  try {
    return new URL(url).origin;
  } catch {
    return "";
  }
}

function extractLinks(baseUrl, html) {
  // On récolte tous les liens de la page d'accueil pour scorer les pages carrières probables.
  const links = [];
  for (const match of html.matchAll(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)) {
    const href = match[1].trim();
    const text = stripTags(match[2]);
    if (!href || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("#")) {
      continue;
    }

    try {
      const absolute = new URL(href, baseUrl).toString();
      links.push({ url: absolute, text });
    } catch {
      continue;
    }
  }
  return links;
}

function scoreCareerLink(link, companyOrigin) {
  // Le score mélange texte du lien, URL et présence d'un ATS connu.
  const haystack = normalizeText(`${link.text} ${link.url}`);
  let score = 0;

  for (const keyword of CAREER_KEYWORDS) {
    if (haystack.includes(normalizeText(keyword))) {
      score += 5;
    }
  }

  for (const hostKeyword of ATS_HOST_KEYWORDS) {
    if (haystack.includes(hostKeyword)) {
      score += 8;
    }
  }

  if (link.url.startsWith(companyOrigin)) {
    score += 2;
  }

  if (/career|emploi|jobs|recruit|talent|workday|greenhouse|lever|bamboo|teamtailor/i.test(link.url)) {
    score += 3;
  }

  return score;
}

function uniqueByUrl(items) {
  const seen = new Set();
  return items.filter((item) => {
    if (seen.has(item.url)) {
      return false;
    }
    seen.add(item.url);
    return true;
  });
}

function extractJsonLdJobs(html, sourceUrl) {
  // Certaines pages métiers exposent déjà des JobPosting structurés en JSON-LD.
  const jobs = [];
  for (const match of html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)) {
    const raw = match[1].trim();
    if (!raw) {
      continue;
    }

    try {
      const data = JSON.parse(raw);
      const nodes = Array.isArray(data) ? data : [data];
      const flat = [];
      for (const node of nodes) {
        if (node?.["@graph"] && Array.isArray(node["@graph"])) {
          flat.push(...node["@graph"]);
        } else {
          flat.push(node);
        }
      }

      for (const node of flat) {
        const type = Array.isArray(node?.["@type"]) ? node["@type"].join(" ") : node?.["@type"];
        if (normalizeText(type).includes("jobposting")) {
          jobs.push({
            title: node.title ?? node.name ?? "",
            location: node.jobLocation?.address?.addressLocality ?? node.jobLocation?.name ?? "",
            url: node.url ?? sourceUrl,
            source: sourceUrl,
            extraction: "jsonld"
          });
        }
      }
    } catch {
      continue;
    }
  }
  return jobs;
}

function extractAnchorJobs(baseUrl, html, sourceUrl) {
  // Fallback léger: un lien dont le texte ressemble à un poste peut déjà être une offre.
  const jobs = [];
  const links = extractLinks(baseUrl, html);
  for (const link of links) {
    const text = link.text.trim();
    if (!isLikelyJobTitle(text)) {
      continue;
    }

    jobs.push({
      title: text,
      location: "",
      url: link.url,
      source: sourceUrl,
      extraction: "anchor"
    });
  }
  return jobs;
}

function extractTextJobs(html, sourceUrl) {
  // Dernier filet de sécurité pour des pages simples sans structure formelle.
  const jobs = [];
  for (const match of html.matchAll(/<(h1|h2|h3|h4|li)[^>]*>([\s\S]*?)<\/\1>/gi)) {
    const text = stripTags(match[2]);
    if (isLikelyJobTitle(text)) {
      jobs.push({
        title: text,
        location: "",
        url: sourceUrl,
        source: sourceUrl,
        extraction: "text"
      });
    }
  }
  return jobs;
}

function dedupeJobs(jobs) {
  const seen = new Set();
  return jobs.filter((job) => {
    const key = `${normalizeText(job.title)}|${job.url}`;
    if (seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function dedupeCompanies(companies) {
  const seen = new Set();
  return companies.filter((company) => {
    const key = normalizeText(`${company.name}|${company.website}`);
    if (!key || seen.has(key)) {
      return false;
    }
    seen.add(key);
    return true;
  });
}

function isCareerLikeUrl(url) {
  const normalized = normalizeText(url);
  return CAREER_KEYWORDS.some((keyword) => normalized.includes(normalizeText(keyword))) ||
    ATS_HOST_KEYWORDS.some((keyword) => normalized.includes(keyword));
}

function isLikelyJobTitle(text) {
  // On demande à la fois un signal IT et une forme de vrai intitulé de poste.
  if (!text || text.length < 6 || text.length > 120) {
    return false;
  }

  const normalized = normalizeText(text);
  const hasItSignal = IT_JOB_KEYWORDS.some((keyword) => normalized.includes(normalizeText(keyword)));
  const hasRoleShape = JOB_TITLE_PATTERNS.some((pattern) => pattern.test(text));
  const banned = /(try it free|quickbooks|api developer portal|mobile apps|ressources|guides|communiquer avec|quincailleries|capital social|strategie cloud|solutions netsuite|time-tracking software|punch clock)/i.test(text);

  return hasItSignal && hasRoleShape && !banned;
}

function getWorkdayApiUrl(url) {
  try {
    const parsed = new URL(url);
    if (!parsed.hostname.includes("workdayjobs.com") && !parsed.hostname.includes("myworkdaysite.com")) {
      return null;
    }

    const tenant = parsed.hostname.split(".")[0];
    const segments = parsed.pathname.split("/").filter(Boolean);
    const site = segments[1] ?? segments[0];
    if (!tenant || !site) {
      return null;
    }

    return `${parsed.origin}/wday/cxs/${tenant}/${site}/jobs`;
  } catch {
    return null;
  }
}

function parseRelativePostedDate(value) {
  // Workday fournit souvent un label relatif qu'on convertit en date ISO pour le tri.
  if (!value) {
    return null;
  }

  const text = normalizeText(value);
  if (!text.startsWith("posted")) {
    return null;
  }

  if (text.includes("today")) {
    return new Date().toISOString().slice(0, 10);
  }

  const match = text.match(/posted\s+(\d+)\+?\s+days?\s+ago/);
  if (!match) {
    return null;
  }

  const daysAgo = Number(match[1]);
  if (!Number.isFinite(daysAgo)) {
    return null;
  }

  const published = new Date();
  published.setHours(0, 0, 0, 0);
  published.setDate(published.getDate() - daysAgo);
  return published.toISOString().slice(0, 10);
}

async function extractWorkdayJobs(url, timeoutMs) {
  // Workday est traité à part car son endpoint JSON est plus stable que le rendu HTML.
  const apiUrl = getWorkdayApiUrl(url);
  if (!apiUrl) {
    return [];
  }

  const payload = await fetchJson(apiUrl, {
    timeoutMs,
    method: "POST",
    body: { limit: 20, offset: 0, searchText: "" }
  });

  const postings = payload?.jobPostings;
  if (!Array.isArray(postings)) {
    return [];
  }

  return postings
    .map((posting) => ({
      title: posting.title ?? "",
      location: posting.locationsText ?? "",
      url: new URL(posting.externalPath ?? "", new URL(url).origin).toString(),
      source: url,
      extraction: "workday",
      postedOn: posting.postedOn ?? "",
      publishedAt: parseRelativePostedDate(posting.postedOn ?? "")
    }))
    .filter((job) => isLikelyJobTitle(job.title));
}

async function discoverCareerPages(company, options) {
  // On part de la page d'accueil et on propose quelques URLs carrières évidentes.
  if (!company.website) {
    return { homepage: null, careerPages: [], errors: ["Aucun site web"] };
  }

  const homepage = await fetchHtml(company.website, options.timeoutMs);
  if (!homepage) {
    return { homepage: null, careerPages: [], errors: ["Site inaccessible ou non HTML"] };
  }

  const origin = getOrigin(homepage.url);
  const linkCandidates = uniqueByUrl(
    extractLinks(homepage.url, homepage.html)
      .map((link) => ({ ...link, score: scoreCareerLink(link, origin) }))
      .filter((link) => link.score > 0)
      .sort((left, right) => right.score - left.score)
  ).slice(0, options.maxCareerPages);

  const directCandidates = [
    "/careers",
    "/career",
    "/carriere",
    "/carrieres",
    "/emplois",
    "/emploi",
    "/jobs"
  ]
    .map((pathname) => {
      try {
        return { url: new URL(pathname, origin).toString(), text: pathname, score: 4 };
      } catch {
        return null;
      }
    })
    .filter(Boolean);

  const careerPages = uniqueByUrl([...linkCandidates, ...directCandidates]).slice(0, options.maxCareerPages);
  return { homepage, careerPages, errors: [] };
}

async function scanCompanyJobs(company, options) {
  // Pour chaque entreprise TI retenue, on parcourt les pages carrières candidates.
  const discovery = await discoverCareerPages(company, options);
  const pagesScanned = [];
  const jobs = [];
  const errors = [...discovery.errors];

  for (const page of discovery.careerPages) {
    const fetched = await fetchHtml(page.url, options.timeoutMs);
    if (!fetched) {
      errors.push(`Page carrière inaccessible: ${page.url}`);
      continue;
    }

    if (!isCareerLikeUrl(fetched.url)) {
      continue;
    }

    pagesScanned.push(fetched.url);
    jobs.push(...await extractWorkdayJobs(fetched.url, options.timeoutMs));
    jobs.push(...extractJsonLdJobs(fetched.html, fetched.url).filter((job) => isLikelyJobTitle(job.title)));
    jobs.push(
      ...extractAnchorJobs(fetched.url, fetched.html, fetched.url).filter(
        (job) => isCareerLikeUrl(job.url) || job.url === fetched.url
      )
    );
    jobs.push(...extractTextJobs(fetched.html, fetched.url));
  }

  return {
    companyId: company.id,
    companyName: company.name,
    website: company.website,
    directory: company.directory ?? company.sources?.[0] ?? "AQT",
    sources: company.sources ?? [company.directory ?? "AQT"],
    pagesScanned,
    jobs: dedupeJobs(jobs),
    errors
  };
}

function buildSummary(scanResults) {
  // Ce résumé markdown sert surtout à l'audit manuel des résultats trouvés.
  const totalCompanies = scanResults.length;
  const companiesWithJobs = scanResults.filter((result) => result.jobs.length > 0);
  const totalJobs = companiesWithJobs.reduce((sum, result) => sum + result.jobs.length, 0);

  const lines = [
    "# Emplois informatiques trouves",
    "",
    `- Entreprises TI analysees: ${totalCompanies}`,
    `- Entreprises avec au moins un emploi TI trouve: ${companiesWithJobs.length}`,
    `- Emplois TI trouves: ${totalJobs}`,
    "",
    "## Detail"
  ];

  for (const result of companiesWithJobs.sort((a, b) => b.jobs.length - a.jobs.length)) {
    lines.push("");
    lines.push(`### ${result.companyName}`);
    lines.push(`- Site: ${result.website || "n/a"}`);
    lines.push(`- Pages scannees: ${result.pagesScanned.length}`);
    for (const job of result.jobs.slice(0, 25)) {
      lines.push(`- ${job.title} (${job.url})`);
    }
    if (result.jobs.length > 25) {
      lines.push(`- ... ${result.jobs.length - 25} autres`);
    }
  }

  return `${lines.join("\n")}\n`;
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const inputPaths = String(options.input)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => path.resolve(value));

  const inputPayloads = await Promise.all(
    inputPaths.map(async (inputPath) => {
      const raw = await readFile(inputPath, "utf8");
      return JSON.parse(raw);
    })
  );

  const companies = dedupeCompanies(inputPayloads.flat().map((company) => ({
    ...company,
    sources: company.sources ?? [company.directory ?? "AQT"]
  })));

  const itCompanies = companies.filter(isItCompany).slice(0, options.limit);
  log(options.verbose, `Entreprises TI retenues: ${itCompanies.length}`);

  const scanResults = [];
  for (let start = 0; start < itCompanies.length; start += options.concurrency) {
    // Le scan est parallélisé par petits lots pour rester raisonnable côté réseau.
    const batch = itCompanies.slice(start, start + options.concurrency);
    const batchResults = await Promise.all(
      batch.map(async (company, batchIndex) => {
        const index = start + batchIndex;
        log(options.verbose, `[${index + 1}/${itCompanies.length}] ${company.name}`);
        const result = await scanCompanyJobs(company, options);
        return {
          ...result,
          matchedSectors: company.sectors ?? [],
          descriptionSnippet: (company.description ?? "").slice(0, 280)
        };
      })
    );
    scanResults.push(...batchResults);
  }

  const outputPath = path.resolve(options.output);
  const summaryPath = path.resolve(options.summary);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await mkdir(path.dirname(summaryPath), { recursive: true });

  await writeFile(outputPath, `${JSON.stringify(scanResults, null, 2)}\n`, "utf8");
  await writeFile(summaryPath, buildSummary(scanResults), "utf8");

  const totalJobs = scanResults.reduce((sum, item) => sum + item.jobs.length, 0);
  const companiesWithJobs = scanResults.filter((item) => item.jobs.length > 0).length;
  console.log(`Analyse terminee: ${scanResults.length} entreprises TI`);
  console.log(`Entreprises avec emplois trouves: ${companiesWithJobs}`);
  console.log(`Emplois trouves: ${totalJobs}`);
  console.log(`Rapport JSON: ${outputPath}`);
  console.log(`Resume Markdown: ${summaryPath}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
