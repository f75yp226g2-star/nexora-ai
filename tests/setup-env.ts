// Test environment. Integration tests use a separate database (nexora_test) so
// development data is never touched. Override with TEST_DATABASE_URL /
// TEST_MIGRATION_DATABASE_URL in CI.
import crypto from "node:crypto";

const env = process.env as Record<string, string | undefined>;
env.NODE_ENV = "test";
env.APP_URL ??= "http://localhost:3000";
env.DATABASE_URL = env.TEST_DATABASE_URL ?? "postgres://nexora_app:devapp@localhost:5432/nexora_test";
env.MIGRATION_DATABASE_URL = env.TEST_MIGRATION_DATABASE_URL ?? "postgres://nexora_owner:devowner@localhost:5432/nexora_test";
env.APP_DB_ROLE ??= "nexora_app";
env.ENCRYPTION_KEY ??= crypto.randomBytes(32).toString("base64");
env.UPLOAD_DIR = `/tmp/nexora-test-uploads-${process.pid}`;
for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GOOGLE_API_KEY", "GEMINI_API_KEY", "TAVILY_API_KEY", "BRAVE_SEARCH_API_KEY", "SMTP_URL", "CLAMAV_HOST"]) delete env[k];
