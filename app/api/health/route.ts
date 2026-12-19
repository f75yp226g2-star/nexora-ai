import { NextResponse } from "next/server";
import { pool } from "@/lib/server/db";

export const dynamic = "force-dynamic";

/** Liveness/readiness probe for load balancers. Reveals nothing beyond up/down. */
export async function GET() {
  try {
    await pool().query("SELECT 1");
    return NextResponse.json({ status: "ok" }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return NextResponse.json({ status: "degraded" }, { status: 503, headers: { "Cache-Control": "no-store" } });
  }
}
