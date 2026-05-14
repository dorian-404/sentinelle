import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { NextResponse } from "next/server";

const execFileAsync = promisify(execFile);

export async function GET() {
  try {
    // L'API délègue toute la logique métier au backend Python:
    // refresh quotidien, lecture SQLite et fallback sur le snapshot local.
    const { stdout } = await execFileAsync("python3", ["backend/jobs_backend.py", "payload", "--refresh-if-stale"], {
      cwd: process.cwd(),
      maxBuffer: 1024 * 1024 * 20
    });

    const payload = JSON.parse(stdout);

    return NextResponse.json(payload, {
      headers: {
        "cache-control": "no-store"
      }
    });
  } catch (error) {
    return NextResponse.json(
      {
        error: "Impossible de charger les donnees de jobs.",
        detail: error instanceof Error ? error.message : "unknown"
      },
      { status: 500 }
    );
  }
}
