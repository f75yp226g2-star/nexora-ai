/**
 * Startup check for ENCRYPTION_KEY (run by scripts/docker-start.sh before the server starts).
 * Prints the result to stderr without ever printing the key. Exit codes: 0 usable, 2 unusable.
 */
import { parseEncryptionKey } from "../lib/encryption-key";

const r = parseEncryptionKey(process.env.ENCRYPTION_KEY);
if (!r.ok) {
  console.error(`[start] ${r.error}`);
  process.exit(2);
}
console.error(`[start] ENCRYPTION_KEY ok (${r.format === "cleaned" ? "accepted after removing quotes/spaces/prefix" : r.format})`);
if (r.warning) console.error(`[start] WARNING: ${r.warning}`);
