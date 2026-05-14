import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// Ce script construit la base d'entreprises AQT à partir de l'annuaire public.
const BASE_URL = "https://portail.aqt.ca";
const SEARCH_PATH = "/fr/annuaire-entreprises/recherche";
const DEFAULT_OUTPUT = "output/aqt-companies-detailed.json";

function parseArgs(argv) {
  // On garde peu d'options: juste de quoi filtrer et ralentir légèrement le crawl.
  const options = {
    keyword: "",
    company: "",
    pageDelayMs: 250,
    detailDelayMs: 150,
    details: true,
    output: DEFAULT_OUTPUT,
    format: "json",
    limit: Infinity,
    verbose: true
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];

    if (arg === "--keyword") {
      options.keyword = argv[++index] ?? "";
    } else if (arg === "--company") {
      options.company = argv[++index] ?? "";
    } else if (arg === "--output") {
      options.output = argv[++index] ?? DEFAULT_OUTPUT;
    } else if (arg === "--format") {
      options.format = (argv[++index] ?? "json").toLowerCase();
    } else if (arg === "--limit") {
      options.limit = Number(argv[++index] ?? Number.POSITIVE_INFINITY);
    } else if (arg === "--page-delay") {
      options.pageDelayMs = Number(argv[++index] ?? 250);
    } else if (arg === "--detail-delay") {
      options.detailDelayMs = Number(argv[++index] ?? 150);
    } else if (arg === "--summary-only") {
      options.details = false;
    } else if (arg === "--quiet") {
      options.verbose = false;
    } else if (arg === "--help" || arg === "-h") {
      options.help = true;
    } else {
      throw new Error(`Option non reconnue: ${arg}`);
    }
  }

  if (!["json", "csv"].includes(options.format)) {
    throw new Error("--format doit valoir json ou csv");
  }

  if (!Number.isFinite(options.limit) || options.limit <= 0) {
    options.limit = Infinity;
  }

  return options;
}

function usage() {
  return `
Usage:
  npm run scrape:aqt -- [options]

Options:
  --keyword "texte"       Filtre sur le champ "Mots-clés"
  --company "nom"         Filtre sur le champ "Raison sociale"
  --output "fichier"      Fichier de sortie
  --format json|csv       Format de sortie
  --limit N               Limite le nombre d'entreprises exportées
  --summary-only          N'extrait pas les fiches détaillées
  --page-delay MS         Pause entre les pages de résultats
  --detail-delay MS       Pause entre les fiches entreprise
  --quiet                 Réduit les logs
`.trim();
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function decodeHtml(value) {
  // Plusieurs champs AQT sont encodés en HTML dans les cartes et les fiches détail.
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
    .replace(/<[^>]+>/g, " ")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function absoluteUrl(url) {
  if (!url) {
    return "";
  }

  return url.startsWith("http") ? url : `${BASE_URL}${url}`;
}

class CookieJar {
  constructor() {
    this.cookies = new Map();
  }

  addFromResponse(response) {
    const setCookies = response.headers.getSetCookie?.() ?? [];
    for (const entry of setCookies) {
      const [pair] = entry.split(";");
      const [name, ...valueParts] = pair.split("=");
      if (!name) {
        continue;
      }
      this.cookies.set(name.trim(), valueParts.join("=").trim());
    }
  }

  header() {
    return [...this.cookies.entries()]
      .map(([name, value]) => `${name}=${value}`)
      .join("; ");
  }
}

class AqtClient {
  constructor({ verbose }) {
    this.verbose = verbose;
    this.cookieJar = new CookieJar();
    this.secret = "";
    this.totalPages = 1;
  }

  log(message) {
    if (this.verbose) {
      console.log(message);
    }
  }

  async request(url, { method = "GET", body, headers = {} } = {}) {
    // L'annuaire AQT attend une session cohérente entre la page de recherche et les POST suivants.
    const response = await fetch(url, {
      method,
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; SentinelleAqtScraper/1.0)",
        cookie: this.cookieJar.header(),
        ...headers
      },
      body,
      redirect: "follow"
    });

    this.cookieJar.addFromResponse(response);

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} sur ${url}`);
    }

    return response.text();
  }

  async init() {
    // Le formulaire AQT embarque un secret anti-CSRF réutilisé ensuite dans les recherches.
    const html = await this.request(`${BASE_URL}${SEARCH_PATH}`);
    const secretMatch = html.match(/name="secret_xss"\s+value="([^"]+)"/);
    if (!secretMatch) {
      throw new Error("Impossible de récupérer secret_xss sur la page AQT.");
    }

    this.secret = secretMatch[1];
  }

  buildSearchBody({ page = 1, keyword = "", company = "" } = {}) {
    const params = new URLSearchParams();
    params.set("secret_xss", this.secret);
    params.set("result", "1");
    params.set("annuaire_mode", "default");
    params.set("annuaire_type", "entreprise");
    params.set("annuaire_as_no", "");
    params.set("keyword", keyword);
    params.set("AdresseEntreprise", company);
    params.set("page", String(page));
    params.set("sort", "");
    params.set("change_filters", "1");
    params.set("map_visible", "false");
    return params;
  }

  parseTotalPages(html) {
    const matches = [...html.matchAll(/data-page="(\d+)"/g)].map((match) => Number(match[1]));
    return matches.length ? Math.max(...matches) : 1;
  }

  parseCards(html) {
    // Les résultats sont extraits carte par carte, puis enrichis plus tard si demandé.
    const cards = [...html.matchAll(/<div class="col-md-4">[\s\S]*?<div class="card p-2 py-3 text-center\s+(\d+)"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/g)];

    return cards.map((match) => {
      const block = match[0];
      const id = match[1];
      const links = [...block.matchAll(/href="([^"]*\/fr\/annuaire-entreprises\/societe\/[^"]+)"/g)].map((entry) => entry[1]);
      const nameMatch = block.match(/<h5 class="mb-0">[\s\S]*?<a[^>]*>\s*([\s\S]*?)\s*<\/a>/);
      const locationMatch = block.match(/<small>[\s\S]*?fa-map-marker-alt[\s\S]*?<\/i>\s*([\s\S]*?)\s*<\/small>/);
      const imgMatch = block.match(/<img src="([^"]+)"/);
      const location = stripTags(locationMatch?.[1] ?? "");
      const [city = "", country = ""] = location
        .split(",")
        .map((part) => part.trim())
        .filter(Boolean);

      return {
        id,
        name: stripTags(nameMatch?.[1] ?? ""),
        city,
        country,
        location,
        imageUrl: absoluteUrl(imgMatch?.[1] ?? ""),
        profileUrl: absoluteUrl(links[0] ?? ""),
        sources: ["AQT"]
      };
    });
  }

  async fetchResultsPage({ page = 1, keyword = "", company = "" } = {}) {
    const html = await this.request(`${BASE_URL}${SEARCH_PATH}`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        origin: BASE_URL,
        referer: `${BASE_URL}${SEARCH_PATH}`
      },
      body: this.buildSearchBody({ page, keyword, company })
    });

    const totalPages = this.parseTotalPages(html);
    const companies = this.parseCards(html);
    return { html, totalPages, companies };
  }

  async fetchCompanyDetails(profileUrl) {
    // Les fiches détaillées apportent le site web et la description, utiles pour le filtrage TI.
    const html = await this.request(profileUrl, {
      headers: {
        referer: `${BASE_URL}${SEARCH_PATH}`
      }
    });

    const addressMatch = html.match(/<div class="adresse info-row">[\s\S]*?<span>([\s\S]*?)<\/span>/);
    const websiteMatch = html.match(/<div class="web info-row">[\s\S]*?<a href="([^"]+)"/);
    const phoneMatch = html.match(/<div class="tel info-row">[\s\S]*?<a[^>]*>([\s\S]*?)<\/a>/);
    const descriptionMatch = html.match(/<div class="title">Description de l&#0?39;entreprise \(mission\)\s*:\s*<\/div>\s*<p class="champ_supp_p">([\s\S]*?)<\/p>/);
    const sectorsBlockMatch = html.match(/<div class="title">Secteur d&#0?39;activité\s*:\s*<\/div>\s*<ul>([\s\S]*?)<\/ul>/);
    const sectors = sectorsBlockMatch
      ? [...sectorsBlockMatch[1].matchAll(/<li>([\s\S]*?)<\/li>/g)].map((match) => stripTags(match[1])).filter(Boolean)
      : [];

    return {
      address: stripTags(addressMatch?.[1] ?? ""),
      website: absoluteUrl(websiteMatch?.[1] ?? ""),
      phone: stripTags(phoneMatch?.[1] ?? ""),
      description: stripTags(descriptionMatch?.[1] ?? ""),
      sectors,
      sources: ["AQT"]
    };
  }
}

function dedupeById(companies) {
  // Une même entreprise peut ressortir plusieurs fois selon les pages ou les filtres.
  const seen = new Set();
  return companies.filter((company) => {
    if (seen.has(company.id)) {
      return false;
    }
    seen.add(company.id);
    return true;
  });
}

function toCsvRows(companies) {
  // Le CSV reste utile pour audit manuel, mais le pipeline principal consomme le JSON détaillé.
  const headers = [
    "id",
    "name",
    "city",
    "country",
    "location",
    "address",
    "website",
    "phone",
    "sectors",
    "profileUrl",
    "imageUrl",
    "description"
  ];

  const escape = (value) => {
    const normalized = Array.isArray(value) ? value.join(" | ") : (value ?? "");
    const text = String(normalized).replace(/\r?\n/g, " ").trim();
    return `"${text.replace(/"/g, '""')}"`;
  };

  const lines = [
    headers.join(","),
    ...companies.map((company) =>
      headers.map((header) => escape(company[header])).join(",")
    )
  ];

  return lines.join("\n");
}

async function main() {
  const options = parseArgs(process.argv.slice(2));

  if (options.help) {
    console.log(usage());
    return;
  }

  const client = new AqtClient({ verbose: options.verbose });
  await client.init();

  const allCompanies = [];
  let page = 1;
  let totalPages = 1;

  while (page <= totalPages && allCompanies.length < options.limit) {
    // On parcourt l'annuaire page par page pour obtenir la liste complète visible en mode public.
    client.log(`Chargement page ${page}/${totalPages}...`);
    const result = await client.fetchResultsPage({
      page,
      keyword: options.keyword,
      company: options.company
    });

    totalPages = result.totalPages;

    if (!result.companies.length) {
      break;
    }

    allCompanies.push(...result.companies);
    page += 1;

    if (page <= totalPages) {
      await sleep(options.pageDelayMs);
    }
  }

  let companies = dedupeById(allCompanies).slice(0, options.limit);
  client.log(`${companies.length} entreprises repérées dans les résultats.`);

  if (options.details) {
    // Le second passage enrichit chaque entreprise avec les champs utiles au scan des carrières.
    for (let index = 0; index < companies.length; index += 1) {
      const company = companies[index];
      client.log(`Fiche ${index + 1}/${companies.length}: ${company.name}`);
      const details = await client.fetchCompanyDetails(company.profileUrl);
      companies[index] = { ...company, ...details };

      if (index < companies.length - 1) {
        await sleep(options.detailDelayMs);
      }
    }
  }

  const outputPath = path.resolve(options.output);
  await mkdir(path.dirname(outputPath), { recursive: true });

  const content =
    options.format === "csv"
      ? toCsvRows(companies)
      : `${JSON.stringify(companies, null, 2)}\n`;

  await writeFile(outputPath, content, "utf8");

  console.log(`Export terminé: ${outputPath}`);
  console.log(`Entreprises exportées: ${companies.length}`);
  console.log(`Format: ${options.format}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
