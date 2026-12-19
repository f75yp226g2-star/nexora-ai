import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { enforce } from "@/lib/server/rate-limit";
import { captureError } from "@/lib/server/log";

const schema = z.object({ message: z.string().max(2000), stack: z.string().max(8000).optional(), path: z.string().max(500).optional() });

/** Browser error reporting (from the React error boundary). Rate-limited per IP. */
export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  await enforce(`client-error:${ip}`, 20, 3600);
  const input = await body(req, schema);
  const err = new Error(input.message);
  err.stack = input.stack;
  await captureError("client", err, { path: input.path });
  return ok();
});
