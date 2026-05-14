"use client";

import { useEffect, useState } from "react";
import { formatDateLabel, formatDateTimeLabel } from "@/lib/date-format";
import type { CompanyRecord, JobRecord, JobStatus, JobsPayload } from "@/lib/types";

type DashboardProps = {
  initialPayload?: JobsPayload | null;
};

type SortKey = "publishedAt" | "company" | "title" | "applyBy";

function sortJobs(items: JobRecord[], sortKey: SortKey) {
  // Le tri privilégie les dates réelles, puis retombe sur entreprise/titre pour rester stable.
  const sorted = [...items];
  sorted.sort((left, right) => {
    const compareDateDesc = (leftDate: string | null, rightDate: string | null) => {
      if (leftDate && rightDate) {
        return rightDate.localeCompare(leftDate);
      }
      if (rightDate) {
        return 1;
      }
      if (leftDate) {
        return -1;
      }
      return 0;
    };

    if (sortKey === "publishedAt") {
      const dateCompare = compareDateDesc(left.publishedAt, right.publishedAt);
      if (dateCompare != 0) {
        return dateCompare;
      }
    }

    if (sortKey === "applyBy") {
      const dateCompare = compareDateDesc(left.applyBy, right.applyBy);
      if (dateCompare != 0) {
        return dateCompare;
      }
    }

    if (sortKey === "company") {
      const companyCompare = left.company.localeCompare(right.company, "fr");
      if (companyCompare != 0) {
        return companyCompare;
      }
    }

    if (sortKey === "title") {
      const titleCompare = left.title.localeCompare(right.title, "fr");
      if (titleCompare != 0) {
        return titleCompare;
      }
    }

    const fallbackCompanyCompare = left.company.localeCompare(right.company, "fr");
    if (fallbackCompanyCompare != 0) {
      return fallbackCompanyCompare;
    }

    return left.title.localeCompare(right.title, "fr");
  });

  return sorted;
}

function collectSourceOptions(payload: JobsPayload | null) {
  return Object.keys(payload?.countsByDirectory ?? {}).sort((left, right) => left.localeCompare(right, "fr"));
}

export function Dashboard({ initialPayload = null }: DashboardProps) {
  // Le dashboard affiche immédiatement le snapshot serveur, puis se met à jour en arrière-plan.
  const [payload, setPayload] = useState<JobsPayload | null>(initialPayload);
  const [loading, setLoading] = useState(!initialPayload);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [source, setSource] = useState("");
  const [company, setCompany] = useState("");
  const [status, setStatus] = useState<JobStatus | "">("");
  const [publishedFilter, setPublishedFilter] = useState("");
  const [applyByFilter, setApplyByFilter] = useState("");
  const [sortKey, setSortKey] = useState<SortKey>("publishedAt");

  useEffect(() => {
    let active = true;

    async function load() {
      try {
        const response = await fetch("/api/jobs", { cache: "no-store" });
        if (!response.ok) {
          throw new Error("La reponse API est invalide.");
        }

        const nextPayload = (await response.json()) as JobsPayload;
        if (!active) {
          return;
        }

        setPayload(nextPayload);
        setError(null);
      } catch (nextError) {
        if (active) {
          setError(nextError instanceof Error ? nextError.message : "Erreur inconnue");
        }
      } finally {
        if (active) {
          setLoading(false);
        }
      }
    }

    load();
    const intervalId = window.setInterval(load, 60000);

    return () => {
      active = false;
      window.clearInterval(intervalId);
    };
  }, []);

  const jobs = payload?.jobs ?? [];
  const companies = payload?.companies ?? [];
  const sourceOptions = collectSourceOptions(payload);
  const companyOptions = companies.map((entry) => entry.name);

  // Les filtres restent côté client pour garder une exploration fluide dans le dashboard.
  const filteredJobs = sortJobs(
    jobs.filter((job) => {
      const haystack = `${job.title} ${job.company} ${job.location} ${job.directory}`.toLowerCase();
      const matchesSearch = !search || haystack.includes(search.toLowerCase());
      const matchesSource = !source || job.directory === source;
      const matchesCompany = !company || job.company === company;
      const matchesStatus = !status || job.status === status;
      const matchesPublished = !publishedFilter || (job.publishedAt ?? "").startsWith(publishedFilter);
      const matchesApplyBy = !applyByFilter || (job.applyBy ?? "").startsWith(applyByFilter);
      return matchesSearch && matchesSource && matchesCompany && matchesStatus && matchesPublished && matchesApplyBy;
    }),
    sortKey
  );

  return (
    <main style={pageStyle}>
      <div style={containerStyle}>
        <section style={heroStyle}>
          <div>
            <div style={eyebrowStyle}>Surveillance quotidienne des pages carrières</div>
            <h1 style={heroTitleStyle}>Sentinelle Jobs</h1>
            <p style={heroTextStyle}>
              L&apos;app récupère des listes d&apos;entreprises technologiques, visite leurs pages carrières,
              conserve les postes liés aux technologies de l&apos;information, puis les affiche dans un
              dashboard filtrable qui se met à jour automatiquement.
            </p>
          </div>
          <div style={heroMetaStyle}>
            <MetaLine label="Derniere synchro" value={payload ? formatDateTimeLabel(payload.generatedAt) : "-"} />
            <MetaLine
              label="Cadence"
              value={payload?.meta ? `Tous les ${payload.meta.refreshCadenceDays} jour(s)` : "Quotidienne"}
            />
            <MetaLine
              label="Prochaine verification"
              value={payload?.meta ? formatDateTimeLabel(payload.meta.nextRefreshDueAt) : "-"}
            />
          </div>
        </section>

        <section style={statsGridStyle}>
          <StatCard label="Entreprises" value={String(payload?.totalCompanies ?? "-")} />
          <StatCard label="Postes visibles" value={String(filteredJobs.length)} />
          <StatCard label="Nouvelles" value={String(payload?.countsByStatus.nouvelle ?? 0)} />
          <StatCard label="Existantes" value={String(payload?.countsByStatus.existante ?? 0)} />
          <StatCard label="Supprimees" value={String(payload?.countsByStatus.supprimee ?? 0)} />
          <StatCard label="Sources" value={String(sourceOptions.length)} />
        </section>

        <section style={panelStyle}>
          <h2 style={sectionTitleStyle}>Filtres</h2>
          <div style={filtersGridStyle}>
            <input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Rechercher un poste, une entreprise ou une source"
              style={inputStyle}
            />
            <select value={source} onChange={(event) => setSource(event.target.value)} style={inputStyle}>
              <option value="">Toutes les sources</option>
              {sourceOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select value={company} onChange={(event) => setCompany(event.target.value)} style={inputStyle}>
              <option value="">Toutes les entreprises</option>
              {companyOptions.map((option) => (
                <option key={option} value={option}>
                  {option}
                </option>
              ))}
            </select>
            <select value={status} onChange={(event) => setStatus(event.target.value as JobStatus | "")} style={inputStyle}>
              <option value="">Tous les statuts</option>
              <option value="nouvelle">Nouvelles</option>
              <option value="existante">Existantes</option>
              <option value="supprimee">Supprimees</option>
            </select>
            <input
              type="date"
              value={publishedFilter}
              onChange={(event) => setPublishedFilter(event.target.value)}
              style={inputStyle}
              title="Date de publication"
            />
            <input
              type="date"
              value={applyByFilter}
              onChange={(event) => setApplyByFilter(event.target.value)}
              style={inputStyle}
              title="Date limite de candidature"
            />
            <select value={sortKey} onChange={(event) => setSortKey(event.target.value as SortKey)} style={inputStyle}>
              <option value="publishedAt">Tri: publication recente</option>
              <option value="applyBy">Tri: date limite</option>
              <option value="company">Tri: entreprise</option>
              <option value="title">Tri: poste</option>
            </select>
          </div>
        </section>

        {loading ? <NoticeCard text="Chargement des offres en cours..." /> : null}
        {error ? <NoticeCard text={error} tone="error" /> : null}
        {!error && payload?.syncError ? (
          <NoticeCard
            text={`Le dernier rafraichissement automatique a echoue. Le dashboard affiche le dernier etat disponible. Detail: ${payload.syncError}`}
            tone="error"
          />
        ) : null}
        {!loading && !error && filteredJobs.length === 0 ? (
          <NoticeCard text="Aucune offre ne correspond aux filtres actuels." />
        ) : null}

        <section style={twoColumnsStyle}>
          <div style={panelStyle}>
            <h2 style={sectionTitleStyle}>Sources suivies</h2>
            <div style={chipsRowStyle}>
              {sourceOptions.map((option) => (
                <InfoChip key={option}>{`${option} · ${payload?.countsByDirectory?.[option] ?? 0}`}</InfoChip>
              ))}
            </div>
          </div>

          <div style={panelStyle}>
            <h2 style={sectionTitleStyle}>Entreprises suivies</h2>
            <CompanyPreview companies={companies.slice(0, 12)} />
          </div>
        </section>

        <section style={jobsListStyle}>
          {filteredJobs.map((job) => (
            <JobCard key={`${job.company}-${job.title}-${job.url}`} job={job} />
          ))}
        </section>
      </div>
    </main>
  );
}

function MetaLine({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div style={metaLabelStyle}>{label}</div>
      <div style={metaValueStyle}>{value}</div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div style={statCardStyle}>
      <div style={statLabelStyle}>{label}</div>
      <strong style={statValueStyle}>{value}</strong>
    </div>
  );
}

function NoticeCard({ text, tone = "neutral" }: { text: string; tone?: "neutral" | "error" }) {
  return (
    <div
      style={{
        ...panelStyle,
        color: tone === "error" ? "var(--del-text)" : "var(--muted)",
        borderColor: tone === "error" ? "rgba(161, 39, 56, 0.25)" : "var(--line)"
      }}
    >
      {text}
    </div>
  );
}

function CompanyPreview({ companies }: { companies: CompanyRecord[] }) {
  return (
    <div style={companyGridStyle}>
      {companies.map((company) => (
        <div key={company.name} style={companyCardStyle}>
          <strong style={{ display: "block" }}>{company.name}</strong>
          <div style={{ color: "var(--muted)", marginTop: 6, fontSize: 14 }}>
            {company.offerCount} offre{company.offerCount > 1 ? "s" : ""}
          </div>
          <div style={chipsRowStyle}>
            {company.sources.map((source) => (
              <InfoChip key={`${company.name}-${source}`}>{source}</InfoChip>
            ))}
            <InfoChip>{company.offerStatus}</InfoChip>
          </div>
        </div>
      ))}
    </div>
  );
}

function JobCard({ job }: { job: JobRecord }) {
  return (
    <article style={jobCardStyle}>
      <div style={jobHeaderStyle}>
        <div>
          <h2 style={jobTitleStyle}>{job.title}</h2>
          <p style={jobMetaTextStyle}>
            {job.company}
            {job.location ? ` · ${job.location}` : ""}
          </p>
        </div>
        <StatusChip status={job.status} />
      </div>

      <div style={chipsRowStyle}>
        <InfoChip>{job.directory}</InfoChip>
        <InfoChip>{job.extraction || "scan"}</InfoChip>
        <InfoChip>{`Publication: ${job.publishedAtLabel ?? formatDateLabel(job.publishedAt)}`}</InfoChip>
        <InfoChip>{`Candidature: ${job.applyByLabel ?? formatDateLabel(job.applyBy)}`}</InfoChip>
      </div>

      <div style={actionsRowStyle}>
        <a href={job.url} target="_blank" rel="noreferrer" style={primaryButtonStyle}>
          Voir l&apos;offre
        </a>
        <a href={job.source} target="_blank" rel="noreferrer" style={secondaryButtonStyle}>
          Source
        </a>
      </div>
    </article>
  );
}

function InfoChip({ children }: { children: React.ReactNode }) {
  return <span style={chipStyle}>{children}</span>;
}

function StatusChip({ status }: { status: JobStatus }) {
  const tone = {
    nouvelle: { background: "var(--new-bg)", color: "var(--new-text)" },
    existante: { background: "var(--ok-bg)", color: "var(--ok-text)" },
    supprimee: { background: "var(--del-bg)", color: "var(--del-text)" }
  }[status];

  return <span style={{ ...chipStyle, background: tone.background, color: tone.color }}>{status}</span>;
}

const pageStyle: React.CSSProperties = {
  padding: "32px 20px 64px"
};

const containerStyle: React.CSSProperties = {
  maxWidth: 1240,
  margin: "0 auto",
  display: "grid",
  gap: 18
};

const heroStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "minmax(0, 1.6fr) minmax(260px, 0.8fr)",
  gap: 18,
  padding: 28,
  borderRadius: 28,
  border: "1px solid var(--line)",
  background: "linear-gradient(135deg, #ffffff 0%, #edf7f7 55%, #e2eff0 100%)"
};

const eyebrowStyle: React.CSSProperties = {
  color: "var(--brand)",
  fontSize: 13,
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase"
};

const heroTitleStyle: React.CSSProperties = {
  margin: "10px 0 0",
  fontSize: "clamp(2.3rem, 4vw, 3.8rem)",
  lineHeight: 1
};

const heroTextStyle: React.CSSProperties = {
  margin: "14px 0 0",
  color: "var(--muted)",
  maxWidth: 760,
  fontSize: 16,
  lineHeight: 1.6
};

const heroMetaStyle: React.CSSProperties = {
  display: "grid",
  gap: 14,
  alignContent: "start",
  padding: 18,
  borderRadius: 22,
  background: "rgba(255, 255, 255, 0.72)",
  border: "1px solid rgba(15, 105, 115, 0.12)"
};

const metaLabelStyle: React.CSSProperties = {
  color: "var(--muted)",
  fontSize: 13
};

const metaValueStyle: React.CSSProperties = {
  marginTop: 4,
  fontWeight: 700
};

const statsGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(170px, 1fr))",
  gap: 12
};

const statCardStyle: React.CSSProperties = {
  padding: 18,
  borderRadius: 18,
  border: "1px solid var(--line)",
  background: "var(--panel)",
  boxShadow: "0 10px 24px rgba(18, 54, 63, 0.05)"
};

const statLabelStyle: React.CSSProperties = {
  color: "var(--muted)",
  fontSize: 14
};

const statValueStyle: React.CSSProperties = {
  display: "block",
  marginTop: 8,
  fontSize: 28
};

const panelStyle: React.CSSProperties = {
  padding: 18,
  borderRadius: 22,
  border: "1px solid var(--line)",
  background: "var(--panel)",
  boxShadow: "0 10px 24px rgba(18, 54, 63, 0.05)"
};

const sectionTitleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 18
};

const filtersGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(180px, 1fr))",
  gap: 12,
  marginTop: 14
};

const inputStyle: React.CSSProperties = {
  width: "100%",
  padding: "14px 16px",
  borderRadius: 14,
  border: "1px solid var(--line)",
  background: "var(--panel-soft)",
  color: "var(--text)"
};

const twoColumnsStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
  gap: 18
};

const companyGridStyle: React.CSSProperties = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(220px, 1fr))",
  gap: 12,
  marginTop: 14
};

const companyCardStyle: React.CSSProperties = {
  padding: 14,
  borderRadius: 16,
  border: "1px solid var(--line)",
  background: "var(--panel-soft)"
};

const jobsListStyle: React.CSSProperties = {
  display: "grid",
  gap: 14
};

const jobCardStyle: React.CSSProperties = {
  padding: 20,
  borderRadius: 22,
  border: "1px solid var(--line)",
  background: "var(--panel)",
  boxShadow: "0 10px 24px rgba(18, 54, 63, 0.05)"
};

const jobHeaderStyle: React.CSSProperties = {
  display: "flex",
  justifyContent: "space-between",
  alignItems: "flex-start",
  gap: 16,
  flexWrap: "wrap"
};

const jobTitleStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 20
};

const jobMetaTextStyle: React.CSSProperties = {
  margin: "8px 0 0",
  color: "var(--muted)"
};

const chipsRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 8,
  flexWrap: "wrap",
  marginTop: 14
};

const chipStyle: React.CSSProperties = {
  display: "inline-flex",
  alignItems: "center",
  padding: "6px 10px",
  borderRadius: 999,
  background: "var(--brand-soft)",
  color: "var(--brand)",
  fontSize: 12,
  fontWeight: 600
};

const actionsRowStyle: React.CSSProperties = {
  display: "flex",
  gap: 10,
  flexWrap: "wrap",
  marginTop: 16
};

const primaryButtonStyle: React.CSSProperties = {
  display: "inline-block",
  textDecoration: "none",
  padding: "10px 14px",
  borderRadius: 999,
  background: "var(--brand)",
  color: "#fff",
  fontWeight: 700
};

const secondaryButtonStyle: React.CSSProperties = {
  ...primaryButtonStyle,
  background: "var(--brand-soft)",
  color: "var(--brand)"
};
