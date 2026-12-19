/**
 * Applies SQL migrations in db/migrations as the schema-owner role
 * (MIGRATION_DATABASE_URL) and grants least-privilege DML to the runtime role
 * (APP_DB_ROLE). The runtime role never owns tables, so RLS always applies.
 */
import fs from "node:fs";
import path from "node:path";
import pg from "pg";

export async function migrate(connectionString: string, appRole: string, log = console.log, appPassword?: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(appRole)) throw new Error("APP_DB_ROLE must be a simple identifier");
  const client = new pg.Client({ connectionString });
  await client.connect();
  try {
    if (appPassword) {
      // Hosted databases give one owner/superuser connection; create (or re-key) the restricted
      // runtime role from it so the app never connects as a role that bypasses RLS.
      const exists = (await client.query("SELECT 1 FROM pg_roles WHERE rolname = $1", [appRole])).rowCount;
      const verb = exists ? "ALTER" : "CREATE";
      const stmt = await client.query(
        "SELECT format('%s ROLE %I LOGIN PASSWORD %L NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE', $1::text, $2::text, $3::text) AS sql",
        [verb, appRole, appPassword],
      );
      await client.query(stmt.rows[0].sql);
      log(`${exists ? "updated" : "created"} runtime role ${appRole}`);
    }
    await client.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
      name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())`);
    const dir = path.join(process.cwd(), "db", "migrations");
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    const done = new Set((await client.query("SELECT name FROM schema_migrations")).rows.map((r) => r.name));
    for (const file of files) {
      if (done.has(file)) continue;
      const sql = fs.readFileSync(path.join(dir, file), "utf8");
      await client.query("BEGIN");
      try {
        await client.query(sql);
        await client.query("INSERT INTO schema_migrations (name) VALUES ($1)", [file]);
        await client.query("COMMIT");
        log(`applied ${file}`);
      } catch (e) {
        await client.query("ROLLBACK");
        throw new Error(`Migration ${file} failed: ${(e as Error).message}`);
      }
    }
    await client.query(`
      REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${appRole};
      GRANT USAGE ON SCHEMA public TO ${appRole};
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO ${appRole};
      REVOKE UPDATE, DELETE ON audit_logs FROM ${appRole};
      REVOKE ALL ON schema_migrations FROM ${appRole};
      GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO ${appRole};
    `);
    // The runtime role must not bypass RLS.
    const r = await client.query("SELECT rolbypassrls, rolsuper FROM pg_roles WHERE rolname = $1", [appRole]);
    if (!r.rows[0]) throw new Error(`Role ${appRole} does not exist. See SETUP.md.`);
    if (r.rows[0].rolbypassrls || r.rows[0].rolsuper) {
      throw new Error(`Role ${appRole} bypasses RLS (superuser or BYPASSRLS). Use a restricted role.`);
    }
    log("migrations complete; grants applied to " + appRole);
  } finally {
    await client.end();
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]).includes("migrate");
if (isMain) {
  const url = process.env.MIGRATION_DATABASE_URL;
  if (!url) {
    console.error("MIGRATION_DATABASE_URL is required (schema owner connection). See SETUP.md.");
    process.exit(1);
  }
  migrate(url, process.env.APP_DB_ROLE || "nexora_app", console.log, process.env.APP_DB_PASSWORD || undefined).catch((e) => {
    console.error(e.message);
    process.exit(1);
  });
}
