import { ok, route } from "@/lib/server/api";
import { bootstrapFor } from "@/lib/server/bootstrap";

/** Bootstrap data for the signed-in app: profile, feature flags and usable models. Never includes secrets. */
export const GET = route({ auth: "user" }, async ({ session }) => ok(await bootstrapFor(session)));
