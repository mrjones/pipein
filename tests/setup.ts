import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "pipein-test-"));
process.env.PIPEIN_DB = join(dir, "test.db");
process.env.PIPEIN_INGEST_SECRET = "test-ingest-secret";
// Login: tests authenticate with a real signed session cookie (see helpers.ts).
process.env.PIPEIN_PUBLIC_URL = "https://pipein.test";
process.env.PIPEIN_GOOGLE_CLIENT_ID = "test-client-id";
process.env.PIPEIN_GOOGLE_CLIENT_SECRET = "test-client-secret";
process.env.PIPEIN_ALLOWED_EMAILS = "owner@example.com,partner@example.com";
process.env.PIPEIN_SESSION_SECRET = "test-session-secret";
// Never fall back to a real checkout's data/ files when a test unsets an env var.
process.env.PIPEIN_GOOGLE_OAUTH_FILE = join(dir, "no-google-oauth.json");
process.env.PIPEIN_ALLOWED_EMAILS_FILE = join(dir, "no-allowed-emails");
process.env.PIPEIN_SESSION_SECRET_FILE = join(dir, "session-secret");

process.on("exit", () => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
});
