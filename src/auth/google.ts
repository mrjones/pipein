import { createHash, randomBytes } from "node:crypto";
import type { GoogleClient } from "./config.ts";

// Google OAuth 2.0 authorization-code flow with PKCE, hand-rolled to avoid a
// dependency. https://developers.google.com/identity/openid-connect/openid-connect

const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
export const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const ISSUERS = new Set(["accounts.google.com", "https://accounts.google.com"]);

function base64url(buf: Buffer): string {
  return buf.toString("base64url");
}

export function randomToken(): string {
  return base64url(randomBytes(32));
}

export function pkceChallenge(verifier: string): string {
  return base64url(createHash("sha256").update(verifier).digest());
}

export function authorizationUrl(
  client: GoogleClient,
  redirectUri: string,
  state: string,
  verifier: string,
): string {
  const params = new URLSearchParams({
    client_id: client.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: "openid email",
    state,
    code_challenge: pkceChallenge(verifier),
    code_challenge_method: "S256",
    prompt: "select_account",
  });
  return `${AUTH_ENDPOINT}?${params}`;
}

// Exchanges the authorization code for tokens and returns the verified email
// from the ID token, or null if anything is off.
//
// The ID token arrives directly from Google's token endpoint over TLS, in
// response to a request authenticated with our client secret, so Google's
// docs allow trusting it without checking its signature. We still check the
// claims that say it was minted for us, recently, for a verified address.
export async function exchangeCodeForEmail(
  client: GoogleClient,
  redirectUri: string,
  code: string,
  verifier: string,
): Promise<string | null> {
  const res = await fetch(TOKEN_ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      code,
      client_id: client.clientId,
      client_secret: client.clientSecret,
      redirect_uri: redirectUri,
      grant_type: "authorization_code",
      code_verifier: verifier,
    }),
  });
  if (!res.ok) {
    console.log("[auth] token exchange failed:", res.status);
    return null;
  }
  const body = (await res.json()) as { id_token?: string };
  if (!body.id_token) return null;
  return emailFromIdToken(body.id_token, client.clientId);
}

export function emailFromIdToken(
  idToken: string,
  clientId: string,
): string | null {
  const parts = idToken.split(".");
  if (parts.length !== 3) return null;
  let claims: {
    iss?: string;
    aud?: string;
    exp?: number;
    email?: string;
    email_verified?: boolean | string;
  };
  try {
    claims = JSON.parse(Buffer.from(parts[1]!, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!claims.iss || !ISSUERS.has(claims.iss)) return null;
  if (claims.aud !== clientId) return null;
  if (typeof claims.exp !== "number" || claims.exp * 1000 < Date.now()) {
    return null;
  }
  if (claims.email_verified !== true && claims.email_verified !== "true") {
    return null;
  }
  if (!claims.email) return null;
  return claims.email.toLowerCase();
}
