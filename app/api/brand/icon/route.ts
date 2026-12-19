import { NextResponse } from "next/server";
import { route } from "@/lib/server/api";
import { getStoredIcon } from "@/lib/server/brand";
import { notFound } from "@/lib/server/errors";

export const dynamic = "force-dynamic";

/** Serves the admin-uploaded assistant icon. Hardened so an SVG opened directly can never run script. */
export const GET = route({ auth: "none" }, async () => {
  const icon = await getStoredIcon();
  if (!icon) throw notFound();
  return new NextResponse(new Uint8Array(icon.body), {
    headers: {
      "Content-Type": icon.mime,
      "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "public, max-age=86400",
      "Content-Disposition": "inline; filename=\"assistant-icon\"",
    },
  });
});
