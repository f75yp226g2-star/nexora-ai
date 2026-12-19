/**
 * Creates an administrator, or promotes an existing account.
 *   npm run create-admin -- admin@example.com
 * The password is read from NEXORA_ADMIN_PASSWORD or prompted (hidden) on a TTY.
 * There is deliberately no "first user becomes admin" rule.
 */
import readline from "node:readline";
import { hashPassword } from "@/lib/server/crypto";
import { asSystem, one, pool } from "@/lib/server/db";
import { audit } from "@/lib/server/log";
import { emailSchema, isStrongPassword } from "@/lib/validation";

function promptHidden(q: string): Promise<string> {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    const out = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WriteStream };
    let asked = false;
    out._writeToOutput = (s: string) => {
      if (!asked) { out.output.write(s); asked = true; } else if (s.includes("\n")) out.output.write("\n");
    };
    rl.question(q, (a) => { rl.close(); resolve(a); });
  });
}

async function main() {
  const parsed = emailSchema.safeParse(process.argv[2] ?? "");
  if (!parsed.success) throw new Error("Usage: npm run create-admin -- <email>");
  const email = parsed.data;

  const existing = await asSystem((tx) =>
    one<{ id: string; role: string; status: string }>(tx, "SELECT id, role, status FROM users WHERE lower(email) = lower($1)", [email]),
  );
  if (existing?.role === "admin" && existing.status === "active") {
    console.log(`${email} is already an admin`);
    return;
  }
  if (existing) {
    await asSystem(async (tx) => {
      await tx.query("UPDATE users SET role = 'admin', status = 'active', email_verified_at = COALESCE(email_verified_at, now()) WHERE id = $1", [existing.id]);
      await audit(tx, { actorId: null, action: "admin.promote_cli", targetType: "user", targetId: existing.id });
    });
    console.log(`promoted existing account ${email} to admin`);
    return;
  }

  let password = process.env.NEXORA_ADMIN_PASSWORD ?? "";
  if (!password) {
    if (!process.stdin.isTTY) throw new Error("Set NEXORA_ADMIN_PASSWORD or run in an interactive terminal.");
    password = await promptHidden("Password (min 10 chars, letters and digits): ");
  }
  if (!isStrongPassword(password)) throw new Error("Password must be at least 10 characters and contain letters and digits.");
  const hash = await hashPassword(password);
  await asSystem(async (tx) => {
    const u = await one<{ id: string }>(
      tx,
      "INSERT INTO users (email, password_hash, display_name, role, email_verified_at) VALUES ($1, $2, 'Admin', 'admin', now()) RETURNING id",
      [email, hash],
    );
    await audit(tx, { actorId: null, action: "admin.create_cli", targetType: "user", targetId: u!.id });
  });
  console.log(`created admin ${email}`);
}

main()
  .catch((e) => {
    console.error(e instanceof Error ? e.message : e);
    process.exitCode = 1;
  })
  .finally(() => pool().end());
