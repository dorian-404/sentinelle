#!/usr/bin/env python3

from __future__ import annotations

import argparse
import json
import sqlite3
import subprocess
from collections import Counter
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any


# Chemins utiles du pipeline conservé:
# listes détaillées AQT/SaaSPasse -> rapport d'emplois -> base SQLite -> payload consommé par Next.js.
ROOT = Path(__file__).resolve().parent.parent
DB_PATH = ROOT / "data" / "sentinelle.sqlite3"
JOBS_JSON_PATH = ROOT / "jobs" / "jobs-data.json"
AQT_COMPANIES_PATH = ROOT / "output" / "aqt-companies-detailed.json"
SAASPASSE_COMPANIES_PATH = ROOT / "output" / "saaspasse-companies-detailed.json"
AQT_JOBS_REPORT_PATH = ROOT / "output" / "aqt-it-jobs-report.json"
SAASPASSE_JOBS_REPORT_PATH = ROOT / "output" / "saaspasse-it-jobs-report.json"

# Quelques titres/liens bruités reviennent souvent sur des pages marketing ou d'agrégation.
TITLE_BLOCKLIST = [
    "article",
    "aditya:",
    "tytti:",
    "application mobile",
    "en savoir plus",
    "services ",
    "connaissances ",
    "conseiller l",
    "contribuer ",
    "experience ",
    "expérience ",
    "ajouter ",
    "aider ",
    "design ux/ui",
    "cyber threat assessment",
    "mobile provider",
    "cyber glossary",
    "assess your networks",
    "fais partie",
    "devops ta carriere",
    "devops ta carrière",
    "suivant ",
]

URL_BLOCKLIST = [
    "linkedin.com/jobs/search",
    "jobillico.com/recherche-emploi",
]


def normalize_text(value: Any) -> str:
    # On normalise agressivement les chaînes pour dédupliquer sans être sensible aux accents.
    text = (value or "").strip().lower()
    replacements = {
        "à": "a",
        "â": "a",
        "ä": "a",
        "ç": "c",
        "é": "e",
        "è": "e",
        "ê": "e",
        "ë": "e",
        "î": "i",
        "ï": "i",
        "ô": "o",
        "ö": "o",
        "ù": "u",
        "û": "u",
        "ü": "u",
        "ÿ": "y",
        "œ": "oe",
    }
    for source, target in replacements.items():
        text = text.replace(source, target)
    return " ".join(text.split())


def normalize_date(value: Any) -> str | None:
    # Le dashboard manipule des dates simples YYYY-MM-DD pour filtrer et trier facilement.
    if not value:
        return None
    raw = str(value).strip()
    if not raw:
        return None
    try:
        if len(raw) == 10 and raw[4] == "-" and raw[7] == "-":
            datetime.strptime(raw, "%Y-%m-%d")
            return raw
        parsed = datetime.fromisoformat(raw.replace("Z", "+00:00"))
        return parsed.date().isoformat()
    except ValueError:
        return None


def read_json(path: Path, default: Any) -> Any:
    if not path.exists():
        return default
    return json.loads(path.read_text(encoding="utf-8"))


def run_command(args: list[str]) -> None:
    # On capture la sortie pour renvoyer des erreurs lisibles à l'API Next.
    result = subprocess.run(args, cwd=ROOT, check=False, capture_output=True, text=True)
    if result.returncode == 0:
        return

    detail = (result.stderr or result.stdout or "").strip()
    if detail:
        raise RuntimeError(detail)
    raise RuntimeError(f"Command failed: {' '.join(args)}")


def should_refresh_file(path: Path, max_age_days: int) -> bool:
    # Les bases d'entreprises bougent moins vite que les offres.
    if not path.exists():
        return True
    age_seconds = datetime.now().timestamp() - path.stat().st_mtime
    return age_seconds > max_age_days * 24 * 60 * 60


def is_useful_job(job: dict[str, Any]) -> bool:
    # On rejette quelques faux positifs déjà observés dans les scans AQT.
    title = (job.get("title") or "").strip()
    url = (job.get("url") or "").strip()
    if not title or not url:
        return False

    normalized_title = normalize_text(title)
    if any(normalized_title.startswith(prefix) for prefix in TITLE_BLOCKLIST):
        return False

    normalized_url = normalize_text(url)
    if any(fragment in normalized_url for fragment in URL_BLOCKLIST):
        return False

    return True


def company_key(name: str) -> str:
    return normalize_text(name)


def job_key(company: str, title: str, url: str) -> str:
    return f"{company_key(company)}|{normalize_text(title)}|{url.strip()}"


def ensure_schema(conn: sqlite3.Connection) -> None:
    # La base garde à la fois l'état courant et l'historique minimal des synchronisations.
    conn.executescript(
        """
        PRAGMA journal_mode = WAL;

        CREATE TABLE IF NOT EXISTS sync_runs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          started_at TEXT NOT NULL,
          completed_at TEXT,
          status TEXT NOT NULL,
          total_companies INTEGER NOT NULL DEFAULT 0,
          total_jobs INTEGER NOT NULL DEFAULT 0,
          detail TEXT
        );

        CREATE TABLE IF NOT EXISTS companies (
          company_key TEXT PRIMARY KEY,
          name TEXT NOT NULL,
          website TEXT NOT NULL DEFAULT '',
          location TEXT NOT NULL DEFAULT '',
          description TEXT NOT NULL DEFAULT '',
          sources_json TEXT NOT NULL DEFAULT '[]',
          updated_at TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS jobs (
          job_key TEXT PRIMARY KEY,
          company_key TEXT NOT NULL,
          company TEXT NOT NULL,
          title TEXT NOT NULL,
          location TEXT NOT NULL DEFAULT '',
          url TEXT NOT NULL,
          source TEXT NOT NULL DEFAULT '',
          extraction TEXT NOT NULL DEFAULT '',
          directory TEXT NOT NULL DEFAULT 'AQT',
          published_at TEXT,
          apply_by TEXT,
          published_at_label TEXT,
          apply_by_label TEXT,
          first_seen_at TEXT NOT NULL,
          last_seen_at TEXT NOT NULL,
          last_sync_id INTEGER,
          status TEXT NOT NULL,
          is_active INTEGER NOT NULL DEFAULT 1,
          FOREIGN KEY (company_key) REFERENCES companies(company_key),
          FOREIGN KEY (last_sync_id) REFERENCES sync_runs(id)
        );

        CREATE INDEX IF NOT EXISTS jobs_company_idx ON jobs(company_key);
        CREATE INDEX IF NOT EXISTS jobs_status_idx ON jobs(status, is_active);
        CREATE INDEX IF NOT EXISTS jobs_published_idx ON jobs(published_at);
        """
    )
    conn.commit()


def load_source_data() -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    # Les seules sources conservées sont:
    # - la liste AQT enrichie
    # - la liste SaaSPasse enrichie
    # - les rapports de scan des pages carrières
    aqt_companies = read_json(AQT_COMPANIES_PATH, [])
    saaspasse_companies = read_json(SAASPASSE_COMPANIES_PATH, [])
    jobs_report = [
        *read_json(AQT_JOBS_REPORT_PATH, []),
        *read_json(SAASPASSE_JOBS_REPORT_PATH, []),
    ]
    return aqt_companies, saaspasse_companies, jobs_report


def build_jobs(report_rows: list[dict[str, Any]]) -> list[dict[str, Any]]:
    # On aplati les offres par entreprise puis on les déduplique avant insertion en base.
    deduped: dict[str, dict[str, Any]] = {}
    for company in report_rows:
        company_name = (company.get("companyName") or "").strip()
        for job in company.get("jobs") or []:
            if not is_useful_job(job):
                continue
            record = {
                "company": company_name,
                "title": (job.get("title") or "").strip(),
                "location": (job.get("location") or "").strip(),
                "url": (job.get("url") or "").strip(),
                "source": (job.get("source") or "").strip(),
                "extraction": (job.get("extraction") or "").strip(),
                "directory": company.get("directory") or (company.get("sources") or ["AQT"])[0],
                "publishedAt": normalize_date(job.get("publishedAt") or job.get("postedAt") or job.get("postedOn")),
                "applyBy": normalize_date(job.get("applyBy") or job.get("deadline")),
                "publishedAtLabel": job.get("postedAt") or job.get("postedOn"),
                "applyByLabel": job.get("applyBy") or job.get("deadline"),
            }
            key = job_key(record["company"], record["title"], record["url"])
            previous = deduped.get(key)
            if not previous:
                deduped[key] = record
                continue
            if (record["publishedAt"] or "") > (previous.get("publishedAt") or ""):
                deduped[key] = record

    return sorted(
        deduped.values(),
        key=lambda item: (
            item.get("publishedAt") or "",
            normalize_text(item.get("company")),
            normalize_text(item.get("title")),
        ),
        reverse=True,
    )


def upsert_companies(
    conn: sqlite3.Connection,
    now_iso: str,
    aqt_companies: list[dict[str, Any]],
    saaspasse_companies: list[dict[str, Any]],
    jobs: list[dict[str, Any]],
) -> None:
    registry: dict[str, dict[str, Any]] = {}

    def ensure_company(name: str, website: str = "", location: str = "", description: str = "", source: str = ""):
        # On fusionne les informations AQT et les informations rencontrées dans les offres.
        key = company_key(name)
        if not key:
            return
        current = registry.get(key)
        if not current:
            registry[key] = {
                "company_key": key,
                "name": name,
                "website": website or "",
                "location": location or "",
                "description": description or "",
                "sources": [source] if source else [],
            }
            return
        if website and not current["website"]:
            current["website"] = website
        if location and not current["location"]:
            current["location"] = location
        if description and not current["description"]:
            current["description"] = description
        if source and source not in current["sources"]:
            current["sources"].append(source)

    for company in aqt_companies:
        ensure_company(
            name=company.get("name") or "",
            website=company.get("website") or "",
            location=company.get("location") or "",
            description=company.get("description") or "",
            source="AQT",
        )

    for company in saaspasse_companies:
        ensure_company(
            name=company.get("name") or "",
            website=company.get("website") or "",
            location=company.get("location") or "",
            description=company.get("description") or "",
            source="SaaSPasse",
        )

    for job in jobs:
        ensure_company(
            name=job["company"],
            location=job.get("location") or "",
            source=job.get("directory") or "AQT",
        )

    for company in registry.values():
        conn.execute(
            """
            INSERT INTO companies (company_key, name, website, location, description, sources_json, updated_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(company_key) DO UPDATE SET
              name = excluded.name,
              website = CASE
                WHEN companies.website = '' THEN excluded.website
                ELSE companies.website
              END,
              location = CASE
                WHEN companies.location = '' THEN excluded.location
                ELSE companies.location
              END,
              description = CASE
                WHEN companies.description = '' THEN excluded.description
                ELSE companies.description
              END,
              sources_json = excluded.sources_json,
              updated_at = excluded.updated_at
            """,
            (
                company["company_key"],
                company["name"],
                company["website"],
                company["location"],
                company["description"],
                json.dumps(sorted(company["sources"]), ensure_ascii=False),
                now_iso,
            ),
        )

    # Si une entreprise a disparu du périmètre AQT courant, on la retire du registre.
    company_keys = sorted(registry.keys())
    if company_keys:
        placeholders = ", ".join("?" for _ in company_keys)
        conn.execute(
            f"""
            DELETE FROM companies
            WHERE company_key NOT IN ({placeholders})
              AND company_key NOT IN (SELECT DISTINCT company_key FROM jobs)
            """,
            company_keys,
        )
    else:
        conn.execute(
            """
            DELETE FROM companies
            WHERE company_key NOT IN (SELECT DISTINCT company_key FROM jobs)
            """
        )


@dataclass
class SyncResult:
    sync_id: int
    total_companies: int
    total_jobs: int


def sync_database(force_refresh: bool = False, reuse_existing: bool = False) -> SyncResult:
    # Un sync complet:
    # 1. met à jour la liste AQT si nécessaire
    # 2. lance le scan des pages carrières
    # 3. enregistre l'état dans SQLite
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    now = datetime.now(timezone.utc)
    now_iso = now.isoformat()

    if not reuse_existing:
        if force_refresh or should_refresh_file(AQT_COMPANIES_PATH, 7):
            try:
                run_command(["node", "scripts/aqt-scraper.mjs", "--output", "output/aqt-companies-detailed.json"])
            except Exception:  # noqa: BLE001
                if not AQT_COMPANIES_PATH.exists():
                    raise

        if force_refresh or should_refresh_file(SAASPASSE_COMPANIES_PATH, 7):
            try:
                run_command(["node", "scripts/saaspasse-scraper.mjs", "--output", "output/saaspasse-companies-detailed.json"])
            except Exception:  # noqa: BLE001
                if not SAASPASSE_COMPANIES_PATH.exists():
                    raise

        run_command(
            [
                "node",
                "scripts/aqt-jobs-scan.mjs",
                "--input",
                "output/aqt-companies-detailed.json",
                "--concurrency",
                "4",
                "--output",
                "output/aqt-it-jobs-report.json",
                "--summary",
                "output/aqt-it-jobs-summary.md",
            ]
        )

        run_command(
            [
                "node",
                "scripts/aqt-jobs-scan.mjs",
                "--input",
                "output/saaspasse-companies-detailed.json",
                "--concurrency",
                "6",
                "--output",
                "output/saaspasse-it-jobs-report.json",
                "--summary",
                "output/saaspasse-it-jobs-summary.md",
            ]
        )

    aqt_companies, saaspasse_companies, jobs_report = load_source_data()
    jobs = build_jobs(jobs_report)

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    ensure_schema(conn)
    existing_job_count = conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0]

    if len(jobs) == 0 and existing_job_count > 0:
        conn.close()
        raise RuntimeError("Le scraping a retourne 0 offre; l'etat precedent est conserve.")

    sync_id = conn.execute(
        """
        INSERT INTO sync_runs (started_at, status)
        VALUES (?, 'running')
        """,
        (now_iso,),
    ).lastrowid

    try:
        upsert_companies(conn, now_iso, aqt_companies, saaspasse_companies, jobs)

        existing_rows = conn.execute(
            "SELECT job_key, is_active, first_seen_at FROM jobs"
        ).fetchall()
        existing_map = {row["job_key"]: row for row in existing_rows}
        is_baseline_sync = len(existing_rows) == 0
        seen_now: set[str] = set()

        for job in jobs:
            key = job_key(job["company"], job["title"], job["url"])
            seen_now.add(key)
            existing = existing_map.get(key)
            if existing is None:
                status = "existante" if is_baseline_sync else "nouvelle"
                first_seen_at = now_iso
            elif int(existing["is_active"]) == 1:
                status = "existante"
                first_seen_at = existing["first_seen_at"]
            else:
                status = "nouvelle"
                first_seen_at = existing["first_seen_at"]

            conn.execute(
                """
                INSERT INTO jobs (
                  job_key, company_key, company, title, location, url, source, extraction,
                  directory, published_at, apply_by, published_at_label, apply_by_label,
                  first_seen_at, last_seen_at, last_sync_id, status, is_active
                )
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                ON CONFLICT(job_key) DO UPDATE SET
                  company_key = excluded.company_key,
                  company = excluded.company,
                  title = excluded.title,
                  location = excluded.location,
                  url = excluded.url,
                  source = excluded.source,
                  extraction = excluded.extraction,
                  directory = excluded.directory,
                  published_at = excluded.published_at,
                  apply_by = excluded.apply_by,
                  published_at_label = excluded.published_at_label,
                  apply_by_label = excluded.apply_by_label,
                  last_seen_at = excluded.last_seen_at,
                  last_sync_id = excluded.last_sync_id,
                  status = excluded.status,
                  is_active = 1
                """,
                (
                    key,
                    company_key(job["company"]),
                    job["company"],
                    job["title"],
                    job["location"],
                    job["url"],
                    job["source"],
                    job["extraction"],
                    job["directory"],
                    job["publishedAt"],
                    job["applyBy"],
                    job["publishedAtLabel"],
                    job["applyByLabel"],
                    first_seen_at,
                    now_iso,
                    sync_id,
                    status,
                ),
            )

        for row in existing_rows:
            key = row["job_key"]
            if key in seen_now or int(row["is_active"]) == 0:
                continue
            conn.execute(
                """
                UPDATE jobs
                SET is_active = 0,
                    status = 'supprimee',
                    last_sync_id = ?,
                    last_seen_at = ?
                WHERE job_key = ?
                """,
                (sync_id, now_iso, key),
            )

        total_companies = conn.execute("SELECT COUNT(*) FROM companies").fetchone()[0]
        total_jobs = conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0]

        conn.execute(
            """
            UPDATE sync_runs
            SET completed_at = ?, status = 'completed', total_companies = ?, total_jobs = ?
            WHERE id = ?
            """,
            (datetime.now(timezone.utc).isoformat(), total_companies, total_jobs, sync_id),
        )
        conn.commit()
    except Exception as error:  # noqa: BLE001
        conn.execute(
            """
            UPDATE sync_runs
            SET completed_at = ?, status = 'failed', detail = ?
            WHERE id = ?
            """,
            (datetime.now(timezone.utc).isoformat(), str(error), sync_id),
        )
        conn.commit()
        conn.close()
        raise

    payload = build_payload(conn)
    write_payload_files(payload)
    conn.close()
    return SyncResult(sync_id=sync_id, total_companies=total_companies, total_jobs=total_jobs)


def latest_sync_info(conn: sqlite3.Connection) -> sqlite3.Row | None:
    # Le dernier sync suffit pour savoir si la journée a déjà été traitée.
    return conn.execute(
        """
        SELECT id, started_at, completed_at, status
        FROM sync_runs
        ORDER BY id DESC
        LIMIT 1
        """
    ).fetchone()


def compute_next_refresh_due(completed_at: str | None, refresh_days: int) -> str | None:
    # Le dashboard affiche explicitement la prochaine échéance de vérification quotidienne.
    if not completed_at:
        return None

    try:
        completed = datetime.fromisoformat(completed_at.replace("Z", "+00:00"))
    except ValueError:
        return None

    return (completed + timedelta(days=refresh_days)).isoformat()


def should_sync_today(conn: sqlite3.Connection) -> bool:
    # On force au moins un scrape quotidien pour rafraîchir les dates et les statuts.
    info = latest_sync_info(conn)
    if info is None:
        return True
    completed_at = info["completed_at"]
    if not completed_at:
        return True
    try:
        completed_day = datetime.fromisoformat(completed_at.replace("Z", "+00:00")).date()
    except ValueError:
        return True
    return completed_day != datetime.now().astimezone().date()


def build_payload(conn: sqlite3.Connection) -> dict[str, Any]:
    # Le payload retourné expose l'état courant des jobs et les métadonnées de rafraîchissement.
    jobs_rows = conn.execute(
        """
        SELECT company, title, location, url, source, extraction, status, directory,
               published_at, apply_by, published_at_label, apply_by_label, last_seen_at
        FROM jobs
        ORDER BY
          CASE WHEN published_at IS NULL OR published_at = '' THEN 1 ELSE 0 END,
          published_at DESC,
          company COLLATE NOCASE ASC,
          title COLLATE NOCASE ASC
        """
    ).fetchall()

    jobs = [
        {
            "company": row["company"],
            "title": row["title"],
            "location": row["location"],
            "url": row["url"],
            "source": row["source"],
            "extraction": row["extraction"],
            "status": row["status"],
            "directory": row["directory"],
            "publishedAt": row["published_at"],
            "applyBy": row["apply_by"],
            "publishedAtLabel": row["published_at_label"],
            "applyByLabel": row["apply_by_label"],
            "lastSeenAt": row["last_seen_at"],
        }
        for row in jobs_rows
    ]

    company_rows = conn.execute(
        """
        SELECT c.company_key, c.name, c.website, c.location, c.description, c.sources_json,
               COALESCE(SUM(CASE WHEN j.is_active = 1 THEN 1 ELSE 0 END), 0) AS active_offer_count
        FROM companies c
        LEFT JOIN jobs j ON j.company_key = c.company_key
        GROUP BY c.company_key, c.name, c.website, c.location, c.description, c.sources_json
        ORDER BY c.name COLLATE NOCASE ASC
        """
    ).fetchall()

    companies = [
        {
            "name": row["name"],
            "website": row["website"],
            "location": row["location"],
            "description": row["description"],
            "sources": json.loads(row["sources_json"] or "[]"),
            "offerCount": int(row["active_offer_count"]),
            "offerStatus": "offres actives" if int(row["active_offer_count"]) > 0 else "aucune offre",
        }
        for row in company_rows
    ]

    counts = Counter(job["status"] for job in jobs)
    counts_by_directory = Counter(job["directory"] for job in jobs)
    sync_info = latest_sync_info(conn)
    generated_at = sync_info["completed_at"] if sync_info and sync_info["completed_at"] else datetime.now(timezone.utc).isoformat()
    refresh_days = 1

    return {
        "generatedAt": generated_at,
        "totalJobs": len(jobs),
        "totalCompanies": len(companies),
        "countsByStatus": {
            "nouvelle": counts.get("nouvelle", 0),
            "existante": counts.get("existante", 0),
            "supprimee": counts.get("supprimee", 0),
        },
        "countsByDirectory": dict(counts_by_directory),
        "meta": {
            "refreshCadence": "daily",
            "refreshCadenceDays": refresh_days,
            "lastCompletedSyncAt": sync_info["completed_at"] if sync_info else None,
            "nextRefreshDueAt": compute_next_refresh_due(sync_info["completed_at"], refresh_days) if sync_info else None,
        },
        "jobs": jobs,
        "companies": companies,
    }


def write_payload_files(payload: dict[str, Any]) -> None:
    # On garde un snapshot JSON local pour le rendu initial et le dépannage.
    JOBS_JSON_PATH.parent.mkdir(parents=True, exist_ok=True)
    JOBS_JSON_PATH.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")


def payload_command(refresh_if_stale: bool = False, force_refresh: bool = False) -> dict[str, Any]:
    # Cette commande est appelée par l'API Next pour obtenir l'état le plus récent possible.
    DB_PATH.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    ensure_schema(conn)
    has_data = conn.execute("SELECT COUNT(*) FROM jobs").fetchone()[0] > 0
    needs_sync = force_refresh or not has_data or (refresh_if_stale and should_sync_today(conn))
    conn.close()

    sync_error = None
    if needs_sync:
        try:
            sync_database(force_refresh=force_refresh)
        except Exception as error:  # noqa: BLE001
            sync_error = str(error)

    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    ensure_schema(conn)
    payload = build_payload(conn)
    conn.close()

    if payload["totalJobs"] == 0 and JOBS_JSON_PATH.exists():
        fallback = read_json(JOBS_JSON_PATH, payload)
        if sync_error:
            fallback["syncError"] = sync_error
        return fallback

    if sync_error:
        payload["syncError"] = sync_error
    return payload


def parse_args() -> argparse.Namespace:
    # Deux modes suffisent:
    # - sync: met à jour la base
    # - payload: renvoie l'état lisible par le front
    parser = argparse.ArgumentParser(description="Backend vivant des offres Sentinelle")
    subparsers = parser.add_subparsers(dest="command", required=True)

    sync_parser = subparsers.add_parser("sync", help="Lance un sync complet")
    sync_parser.add_argument("--force-refresh", action="store_true")
    sync_parser.add_argument("--reuse-existing", action="store_true")

    payload_parser = subparsers.add_parser("payload", help="Retourne le payload dashboard")
    payload_parser.add_argument("--refresh-if-stale", action="store_true")
    payload_parser.add_argument("--force-refresh", action="store_true")

    return parser.parse_args()


def main() -> int:
    args = parse_args()

    if args.command == "sync":
        result = sync_database(force_refresh=args.force_refresh, reuse_existing=args.reuse_existing)
        print(
            json.dumps(
                {
                    "ok": True,
                    "syncId": result.sync_id,
                    "totalCompanies": result.total_companies,
                    "totalJobs": result.total_jobs,
                },
                ensure_ascii=False,
            )
        )
        return 0

    if args.command == "payload":
        payload = payload_command(
            refresh_if_stale=args.refresh_if_stale,
            force_refresh=args.force_refresh,
        )
        print(json.dumps(payload, ensure_ascii=False))
        return 0

    return 1


if __name__ == "__main__":
    raise SystemExit(main())
