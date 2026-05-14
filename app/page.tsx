import { readFile } from "node:fs/promises";
import path from "node:path";
import { Dashboard } from "@/components/dashboard";
import type { JobsPayload } from "@/lib/types";

async function readInitialPayload(): Promise<JobsPayload | null> {
  try {
    // Le rendu initial lit un snapshot local pour éviter une page vide
    // pendant que le refresh dynamique de l'API se fait en arrière-plan.
    const filePath = path.join(process.cwd(), "jobs", "jobs-data.json");
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

export default async function HomePage() {
  const initialPayload = await readInitialPayload();
  return <Dashboard initialPayload={initialPayload} />;
}
