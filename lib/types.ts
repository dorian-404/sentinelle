// Types partagés entre le backend Python, l'API Next et le dashboard React.

export type JobStatus = "nouvelle" | "existante" | "supprimee";

export type JobRecord = {
  company: string;
  title: string;
  location: string;
  url: string;
  source: string;
  extraction: string;
  status: JobStatus;
  directory: string;
  publishedAt: string | null;
  applyBy: string | null;
  publishedAtLabel: string | null;
  applyByLabel: string | null;
  lastSeenAt?: string | null;
};

export type CompanyRecord = {
  name: string;
  website: string;
  location: string;
  description: string;
  sources: string[];
  offerCount: number;
  offerStatus: string;
};

export type DashboardMeta = {
  refreshCadence: "daily";
  refreshCadenceDays: number;
  lastCompletedSyncAt: string | null;
  nextRefreshDueAt: string | null;
};

export type JobsPayload = {
  generatedAt: string;
  totalJobs: number;
  totalCompanies: number;
  countsByStatus: Record<JobStatus, number>;
  countsByDirectory: Record<string, number>;
  syncError?: string;
  meta: DashboardMeta;
  jobs: JobRecord[];
  companies: CompanyRecord[];
};
