import { Hono } from "hono";
import { deleteCookie, getSignedCookie, setSignedCookie } from "hono/cookie";
import {
  allowedEmails,
  googleClient,
  publicUrl,
  redirectUri,
  sessionSecret,
} from "../auth/config.ts";
import {
  authorizationUrl,
  exchangeCodeForEmail,
  randomToken,
} from "../auth/google.ts";
import { endSession, startSession } from "../auth/session.ts";
import { LoginPage } from "../views/login.tsx";

export const authRouter = new Hono();

// Holds state, PKCE verifier and post-login destination between /auth/google
// and the callback. Signed, short-lived, and Lax so it survives the redirect
// back from Google (a top-level GET).
const FLOW_COOKIE = "pipein_oauth";
const FLOW_MAX_AGE_S = 10 * 60;

// Only same-site relative paths, so ?next= can't bounce you to another site.
export function safeNext(next: string | undefined | null): string {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return "/";
  if (next.startsWith("/\\")) return "/";
  return next;
}

authRouter.get("/login", (c) => {
  const next = safeNext(c.req.query("next"));
  const error = c.req.query("error");
  return c.html(
    <LoginPage
      next={next}
      error={error === "denied" ? "denied" : error ? "failed" : undefined}
      configured={googleClient() !== null}
    />,
  );
});

authRouter.get("/auth/google", async (c) => {
  const client = googleClient();
  if (!client) return c.text("login not configured", 503);
  const state = randomToken();
  const verifier = randomToken();
  const next = safeNext(c.req.query("next"));
  await setSignedCookie(
    c,
    FLOW_COOKIE,
    JSON.stringify({ state, verifier, next }),
    sessionSecret(),
    {
      path: "/auth/google",
      httpOnly: true,
      secure: publicUrl().startsWith("https://"),
      sameSite: "Lax",
      maxAge: FLOW_MAX_AGE_S,
    },
  );
  return c.redirect(
    authorizationUrl(client, redirectUri(), state, verifier),
    302,
  );
});

authRouter.get("/auth/google/callback", async (c) => {
  const client = googleClient();
  if (!client) return c.text("login not configured", 503);

  const raw = await getSignedCookie(c, sessionSecret(), FLOW_COOKIE);
  deleteCookie(c, FLOW_COOKIE, { path: "/auth/google" });
  let flow: { state?: string; verifier?: string; next?: string } = {};
  try {
    flow = raw ? JSON.parse(raw) : {};
  } catch {
    flow = {};
  }

  const code = c.req.query("code");
  const state = c.req.query("state");
  if (!code || !state || !flow.state || !flow.verifier || state !== flow.state) {
    return c.redirect("/login?error=failed", 302);
  }

  const email = await exchangeCodeForEmail(
    client,
    redirectUri(),
    code,
    flow.verifier,
  );
  if (!email) return c.redirect("/login?error=failed", 302);
  if (!allowedEmails().has(email)) {
    console.log("[auth] login refused for", email);
    return c.redirect("/login?error=denied", 302);
  }

  await startSession(c, email);
  return c.redirect(safeNext(flow.next), 302);
});

authRouter.post("/logout", (c) => {
  endSession(c);
  return c.redirect("/login", 302);
});
