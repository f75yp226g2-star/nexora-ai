/**
 * Runs once when the server starts. Checks ENCRYPTION_KEY up front so a bad value shows in the
 * deploy logs immediately (with the exact reason), not only when someone uploads a file.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { parseEncryptionKey } = await import("./lib/encryption-key");
  const r = parseEncryptionKey(process.env.ENCRYPTION_KEY);
  const log = (level: string, msg: string) => console[level === "error" ? "error" : "warn"](JSON.stringify({ ts: new Date().toISOString(), level, msg, source: "startup" }));
  if (!r.ok) log("error", `${r.error} Until this is fixed, uploads, profile pictures and saved provider keys fail with "storage_misconfigured".`);
  else if (r.warning) log("warn", r.warning);
}
