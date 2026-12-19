import { z } from "zod";
import { body, ok, route } from "@/lib/server/api";
import { asSystem, one } from "@/lib/server/db";
import { enforce } from "@/lib/server/rate-limit";
import { issueEmailToken } from "@/lib/server/users";
import { captureError } from "@/lib/server/log";
import { emailSchema } from "@/lib/validation";

const schema = z.object({ email: emailSchema });

/** Always answers the same way, so it cannot be used to discover which emails have accounts. */
export const POST = route({ auth: "none" }, async ({ req, ip }) => {
  await enforce(`forgot:ip:${ip}`, 10, 3600);
  const { email } = await body(req, schema);
  await enforce(`forgot:email:${email}`, 3, 3600);
  const user = await asSystem((tx) =>
    one<{ id: string; email: string; locale: string; status: string }>(
      tx, "SELECT id, email, locale, status FROM users WHERE lower(email) = $1", [email],
    ),
  );
  if (user && user.status === "active") {
    issueEmailToken(user.id, user.email, user.locale, "reset").catch((e) => captureError("email.reset", e));
  }
  return ok();
});
