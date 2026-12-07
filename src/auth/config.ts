import { randomBytes } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

// Login configuration. Each value comes from an env var if set, otherwise
// from a file under data/ (gitignored). Read on every call, like the ingest
// secret, so editing a file takes effect without a restart.

export type GoogleClient = { clientId: string; clientSecret: string };

function readFile(path: string): string | null {
  try {
    const raw = readFileSync(path, "utf8").trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

// e.g. "https://pipein.mrjon.es". Used to build the OAuth redirect URI and
// to decide whether the session cookie is marked Secure.
export function publicUrl(): string {
  const url = process.env.PIPEIN_PUBLIC_URL ?? "http://localhost:16916";
  return url.replace(/\/+$/, "");
}

export function redirectUri(): string {
  return `${publicUrl()}/auth/google/callback`;
}

export function googleClient(): GoogleClient | null {
  const envId = process.env.PIPEIN_GOOGLE_CLIENT_ID;
  const envSecret = process.env.PIPEIN_GOOGLE_CLIENT_SECRET;
  if (envId && envSecret) return { clientId: envId, clientSecret: envSecret };
  const raw = readFile(
    process.env.PIPEIN_GOOGLE_OAUTH_FILE ?? "data/google-oauth.json",
  );
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as {
      client_id?: string;
      client_secret?: string;
    };
    if (!parsed.client_id || !parsed.client_secret) return null;
    return { clientId: parsed.client_id, clientSecret: parsed.client_secret };
  } catch {
    return null;
  }
}

export function allowedEmails(): Set<string> {
  const raw =
    process.env.PIPEIN_ALLOWED_EMAILS ??
    readFile(process.env.PIPEIN_ALLOWED_EMAILS_FILE ?? "data/allowed-emails") ??
    "";
  return new Set(
    raw
      .split(/[\s,]+/)
      .map((e) => e.trim().toLowerCase())
      .filter((e) => e.length > 0),
  );
}

// The first address in the login allowlist: the author. Existing data went
// to this person when family mode arrived, and (until senders belong to
// users) so does ingested email.
export function firstAllowedEmail(): string | null {
  const [first] = allowedEmails();
  return first ?? null;
}

// Signing key for session cookies. Generated on first use if there is no
// env var and no file, so a fresh checkout needs no manual step for it.
export function sessionSecret(): string {
  const fromEnv = process.env.PIPEIN_SESSION_SECRET;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  const path = process.env.PIPEIN_SESSION_SECRET_FILE ?? "data/session-secret";
  const existing = readFile(path);
  if (existing) return existing;
  const fresh = randomBytes(32).toString("hex");
  writeFileSync(path, `${fresh}\n`, { mode: 0o600 });
  return fresh;
}

// Login is usable only when there's a client to log in with and at least
// one account allowed in. Otherwise protected routes fail closed.
export function loginConfigured(): boolean {
  return googleClient() !== null && allowedEmails().size > 0;
}
