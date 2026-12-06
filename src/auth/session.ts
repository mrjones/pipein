import type { Context } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import { publicUrl, sessionSecret } from "./config.ts";

export const SESSION_COOKIE = "pipein_session";
const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_MAX_AGE_MS = 90 * DAY_MS;
// A session is re-issued (pushing its expiry out again) once it is this old,
// so regular use keeps you logged in without a Set-Cookie on every request.
const RENEW_AFTER_MS = DAY_MS;

export type Session = { email: string; issuedAt: number };

function cookieOptions() {
  return {
    path: "/",
    httpOnly: true,
    secure: publicUrl().startsWith("https://"),
    sameSite: "Lax" as const,
    maxAge: SESSION_MAX_AGE_MS / 1000,
  };
}

export function encodeSession(s: Session): string {
  return `${s.email}|${s.issuedAt}`;
}

function decodeSession(value: string): Session | null {
  const sep = value.lastIndexOf("|");
  if (sep <= 0) return null;
  const email = value.slice(0, sep);
  const issuedAt = Number(value.slice(sep + 1));
  if (!Number.isFinite(issuedAt)) return null;
  return { email, issuedAt };
}

export async function startSession(c: Context, email: string): Promise<void> {
  await setSignedCookie(
    c,
    SESSION_COOKIE,
    encodeSession({ email, issuedAt: Date.now() }),
    sessionSecret(),
    cookieOptions(),
  );
}

export function endSession(c: Context): void {
  deleteCookie(c, SESSION_COOKIE, { path: "/" });
}

// Returns the session if the cookie is present, correctly signed, and not
// expired. Expiry is checked here as well as by the browser's Max-Age, so a
// copied cookie stops working after 90 days.
export async function readSession(c: Context): Promise<Session | null> {
  const value = await getSignedCookie(c, sessionSecret(), SESSION_COOKIE);
  if (!value) return null;
  const s = decodeSession(value);
  if (!s) return null;
  const age = Date.now() - s.issuedAt;
  if (age < 0 || age > SESSION_MAX_AGE_MS) return null;
  return s;
}

export async function renewIfStale(c: Context, s: Session): Promise<void> {
  if (Date.now() - s.issuedAt > RENEW_AFTER_MS) {
    await startSession(c, s.email);
  }
}
