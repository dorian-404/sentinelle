import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";

// Ce scrapeur s'appuie sur le sitemap SaaSPasse, puis visite chaque fiche startup.
// Les fiches exposent un JSON-LD "SoftwareApplication" qui contient le site officiel.
const SITE_URL = "https://www.saaspasse.com";
const SITEMAP_URL = `${SITE_URL}/sitemap.xml`;
const DEFAULT_OUTPUT = "output/saaspasse-companies-detailed.json";

function parseArgs(argv) {
  const options = {
    output: DEFAULT_OUTPUT,
    limit: Infinity,
    concurrency: 6,
    timeoutMs: 15000,
    verbose: true
  };

  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === "--output") {
      options.output = argv[++index] ?? DEFAULT_OUTPUT;
    } else if (arg === "--limit") {
      options.limit = Number(argv[++index] ?? Number.POSITIVE_INFINITY);
    } else if (arg === "--concurrency") {
      options.concurrency = Number(argv[++index] ?? 6);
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

  if (!Number.isFinite(options.concurrency) || options.concurrency <= 0) {
    options.concurrency = 6;
  }

  return options;
}

function usage() {
  return `
Usage:
  npm run scrape:saaspasse -- [options]

Options:
  --output fichier.json
  --limit N
  --concurrency N
  --timeout MS
  --quiet
`.trim();
}

function log(enabled, message) {
  if (enabled) {
    console.log(message);
  }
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

function normalizeText(value) {
  return (value ?? "")
    .toString()
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim();
}

async function fetchText(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      redirect: "follow",
      headers: {
        "user-agent": "Mozilla/5.0 (compatible; SentinelleSaaSPasseScraper/1.0)"
      },
      signal: controller.signal
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status} sur ${url}`);
    }

    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

function extractStartupUrlsFromSitemap(xml) {
  const urls = [...xml.matchAll(/<loc>(https:\/\/(?:www\.)?saaspasse\.com\/startups\/[^<]+)<\/loc>/g)]
    .map((match) => match[1].replace("https://saaspasse.com", SITE_URL))
    .filter((url) => !normalizeText(url).includes("/startups/undefined"));

  return [...new Set(urls)];
}

function parseJsonLd(html) {
  const blocks = [...html.matchAll(/<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];

  for (const block of blocks) {
    const raw = block[1]?.trim();
    if (!raw) {
      continue;
    }

    try {
      const parsed = JSON.parse(raw);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      for (const item of items) {
        if ((item?.["@type"] ?? "") === "SoftwareApplication") {
          return item;
        }
      }
    } catch {
      continue;
    }
  }

  return null;
}

function extractMetaContent(html, attribute, value) {
  const pattern = new RegExp(`<meta[^>]*${attribute}="${value}"[^>]*content="([^"]+)"`, "i");
  return decodeHtml(html.match(pattern)?.[1] ?? "");
}

function absoluteUrl(url) {
  if (!url) {
    return "";
  }

  try {
    return new URL(url, SITE_URL).toString();
  } catch {
    return "";
  }
}

function buildCompanyRecord({ startupUrl, jsonLd, html }) {
  const sameAs = Array.isArray(jsonLd?.sameAs) ? jsonLd.sameAs[0] : jsonLd?.sameAs;
  const canonical = absoluteUrl(startupUrl);
  const description =
    stripTags(jsonLd?.description ?? "") ||
    extractMetaContent(html, "property", "og:description") ||
    extractMetaContent(html, "name", "description");

  const slug = canonical.split("/").filter(Boolean).at(-1) ?? "";

  return {
    id: `saaspasse:${slug}`,
    name: stripTags(jsonLd?.name ?? "") || slug,
    city: "",
    country: "Canada",
    location: "",
    imageUrl: absoluteUrl(jsonLd?.image ?? ""),
    profileUrl: canonical,
    address: "",
    website: absoluteUrl(sameAs ?? ""),
    phone: "",
    description,
    sectors: ["SaaS"],
    sources: ["SaaSPasse"]
  };
}

async function fetchStartupDetails(startupUrl, options) {
  const html = await fetchText(startupUrl, options.timeoutMs);
  const jsonLd = parseJsonLd(html);
  if (!jsonLd) {
    throw new Error(`JSON-LD introuvable sur ${startupUrl}`);
  }

  const company = buildCompanyRecord({ startupUrl, jsonLd, html });
  if (!company.name || !company.website) {
    throw new Error(`Fiche incomplete sur ${startupUrl}`);
  }

  return company;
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

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log(usage());
    return;
  }

  const sitemap = await fetchText(SITEMAP_URL, options.timeoutMs);
  const startupUrls = extractStartupUrlsFromSitemap(sitemap).slice(0, options.limit);
  log(options.verbose, `Fiches startups reperees: ${startupUrls.length}`);

  const companies = [];
  for (let start = 0; start < startupUrls.length; start += options.concurrency) {
    const batch = startupUrls.slice(start, start + options.concurrency);
    const results = await Promise.all(
      batch.map(async (startupUrl, batchIndex) => {
        const index = start + batchIndex;
        log(options.verbose, `[${index + 1}/${startupUrls.length}] ${startupUrl}`);
        try {
          return await fetchStartupDetails(startupUrl, options);
        } catch (error) {
          log(options.verbose, `  echec: ${error instanceof Error ? error.message : "inconnu"}`);
          return null;
        }
      })
    );

    companies.push(...results.filter(Boolean));
  }

  const payload = dedupeCompanies(companies).sort((left, right) =>
    left.name.localeCompare(right.name, "fr")
  );

  const outputPath = path.resolve(options.output);
  await mkdir(path.dirname(outputPath), { recursive: true });
  await writeFile(outputPath, `${JSON.stringify(payload, null, 2)}\n`, "utf8");

  console.log(`Export termine: ${outputPath}`);
  console.log(`Entreprises exportees: ${payload.length}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exitCode = 1;
});
