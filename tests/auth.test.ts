import {
  afterEach,
  beforeEach,
  describe,
  expect,
  setSystemTime,
  spyOn,
  test,
} from "bun:test";
import { app } from "../server.ts";
import { emailFromIdToken, pkceChallenge } from "../src/auth/google.ts";
import { listInboxItems } from "../src/db/inbox.ts";
import { createList } from "../src/db/lists.ts";
import { safeNext } from "../src/routes/auth.tsx";
import { redactSecrets } from "../src/util/redact.ts";
import { OWNER, request, resetDb, sessionCookieFor } from "./helpers.ts";

const CLIENT_ID = "test-client-id"; // matches tests/setup.ts
const DAY_MS = 24 * 60 * 60 * 1000;

beforeEach(() => {
  resetDb();
});

afterEach(() => {
  setSystemTime();
});

function cookieHeader(res: Response): string {
  return res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

function fakeIdToken(claims: Record<string, unknown>): string {
  const enc = (o: unknown) =>
    Buffer.from(JSON.stringify(o)).toString("base64url");
  return `${enc({ alg: "RS256" })}.${enc(claims)}.sig`;
}

function goodClaims(email = OWNER): Record<string, unknown> {
  return {
    iss: "https://accounts.google.com",
    aud: CLIENT_ID,
    exp: Math.floor(Date.now() / 1000) + 3600,
    email,
    email_verified: true,
  };
}

describe("logged out", () => {
  test("page GETs redirect to login, remembering where you were", async () => {
    const res = await app.request("/inbox?x=1");
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/login?next=%2Finbox%3Fx%3D1");
  });

  test("HTMX requests get 401 with HX-Redirect", async () => {
    const res = await app.request("/lists/1/edit", {
      headers: { "HX-Request": "true" },
    });
    expect(res.status).toBe(401);
    expect(res.headers.get("HX-Redirect")).toBe("/login");
  });

  test("POSTs are refused and change nothing", async () => {
    const res = await app.request("/inbox", {
      method: "POST",
      body: new URLSearchParams({ raw_content: "sneaky" }),
    });
    expect(res.status).toBe(401);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("login page doesn't show list names", async () => {
    createList("Secret Plans");
    const html = await (await app.request("/login")).text();
    expect(html).toContain("sign in with Google");
    expect(html).not.toContain("Secret Plans");
  });

  test("static files and /health are public", async () => {
    expect((await app.request("/static/style.css")).status).toBe(200);
    expect((await app.request("/health")).status).toBe(200);
  });
});

describe("sessions", () => {
  test("a valid session gets in", async () => {
    const res = await request("/inbox");
    expect(res.status).toBe(200);
  });

  test("a session for an address not on the allowlist is refused", async () => {
    const res = await app.request("/inbox", {
      headers: { Cookie: await sessionCookieFor("stranger@example.com") },
    });
    expect(res.status).toBe(302);
  });

  test("a tampered cookie is refused", async () => {
    const good = await sessionCookieFor(OWNER);
    const forged = good.replace(
      encodeURIComponent(OWNER),
      encodeURIComponent("owner@example.co"),
    );
    expect(forged).not.toBe(good);
    const res = await app.request("/inbox", { headers: { Cookie: forged } });
    expect(res.status).toBe(302);
  });

  test("a session older than 90 days is refused", async () => {
    setSystemTime(new Date(Date.now() - 91 * DAY_MS));
    const old = await sessionCookieFor(OWNER);
    setSystemTime();
    const res = await app.request("/inbox", { headers: { Cookie: old } });
    expect(res.status).toBe(302);
  });

  test("a session over a day old is renewed; a fresh one isn't", async () => {
    setSystemTime(new Date(Date.now() - 2 * DAY_MS));
    const old = await sessionCookieFor(OWNER);
    setSystemTime();
    const renewed = await app.request("/inbox", { headers: { Cookie: old } });
    expect(renewed.status).toBe(200);
    expect(renewed.headers.get("Set-Cookie")).toContain("pipein_session=");

    const fresh = await request("/inbox");
    expect(fresh.headers.get("Set-Cookie")).toBeNull();
  });

  test("session cookie is HttpOnly, Secure and SameSite=Lax", async () => {
    setSystemTime(new Date(Date.now() - 2 * DAY_MS));
    const old = await sessionCookieFor(OWNER);
    setSystemTime();
    const res = await app.request("/inbox", { headers: { Cookie: old } });
    const sc = res.headers.get("Set-Cookie") ?? "";
    expect(sc).toContain("HttpOnly");
    expect(sc).toContain("Secure");
    expect(sc).toContain("SameSite=Lax");
  });

  test("logout clears the session cookie", async () => {
    const res = await request("/logout", { method: "POST" });
    expect(res.status).toBe(302);
    expect(res.headers.get("Location")).toBe("/login");
    expect(res.headers.get("Set-Cookie")).toMatch(/pipein_session=;.*Max-Age=0/);
  });

  test("fails closed when no account is allowed", async () => {
    const saved = process.env.PIPEIN_ALLOWED_EMAILS;
    delete process.env.PIPEIN_ALLOWED_EMAILS;
    try {
      const res = await request("/inbox");
      expect(res.status).toBe(503);
    } finally {
      process.env.PIPEIN_ALLOWED_EMAILS = saved;
    }
  });
});

describe("Google login flow", () => {
  async function startFlow(next = "/lists") {
    const res = await app.request(`/auth/google?next=${encodeURIComponent(next)}`);
    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location")!);
    return { location, cookie: cookieHeader(res) };
  }

  function mockGoogle(idToken: string | null, status = 200) {
    return spyOn(globalThis, "fetch").mockImplementation((async () =>
      new Response(JSON.stringify(idToken ? { id_token: idToken } : {}), {
        status,
        headers: { "Content-Type": "application/json" },
      })) as unknown as typeof fetch);
  }

  test("redirects to Google with our client, redirect URI, state and PKCE", async () => {
    const { location } = await startFlow();
    expect(location.origin + location.pathname).toBe(
      "https://accounts.google.com/o/oauth2/v2/auth",
    );
    const p = location.searchParams;
    expect(p.get("client_id")).toBe(CLIENT_ID);
    expect(p.get("redirect_uri")).toBe(
      "https://pipein.test/auth/google/callback",
    );
    expect(p.get("scope")).toBe("openid email");
    expect(p.get("code_challenge_method")).toBe("S256");
    expect(p.get("state")?.length).toBeGreaterThan(20);
  });

  test("a successful callback logs you in and sends you on", async () => {
    const { location, cookie } = await startFlow("/lists");
    const fetchSpy = mockGoogle(fakeIdToken(goodClaims()));
    try {
      const state = location.searchParams.get("state")!;
      const res = await app.request(
        `/auth/google/callback?code=abc&state=${state}`,
        { headers: { Cookie: cookie } },
      );
      expect(res.status).toBe(302);
      expect(res.headers.get("Location")).toBe("/lists");

      // We sent Google the verifier matching the challenge we advertised.
      const body = fetchSpy.mock.calls[0]![1]!.body as URLSearchParams;
      expect(body.get("code")).toBe("abc");
      expect(pkceChallenge(body.get("code_verifier")!)).toBe(
        location.searchParams.get("code_challenge")!,
      );

      const session = cookieHeader(res);
      const inbox = await app.request("/inbox", {
        headers: { Cookie: session },
      });
      expect(inbox.status).toBe(200);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("a mismatched state is rejected without calling Google", async () => {
    const { cookie } = await startFlow();
    const fetchSpy = mockGoogle(fakeIdToken(goodClaims()));
    try {
      const res = await app.request("/auth/google/callback?code=abc&state=nope", {
        headers: { Cookie: cookie },
      });
      expect(res.headers.get("Location")).toBe("/login?error=failed");
      expect(res.headers.get("Set-Cookie") ?? "").not.toContain(
        "pipein_session=",
      );
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("a Google account not on the allowlist is denied", async () => {
    const { location, cookie } = await startFlow();
    const fetchSpy = mockGoogle(fakeIdToken(goodClaims("stranger@example.com")));
    try {
      const state = location.searchParams.get("state")!;
      const res = await app.request(
        `/auth/google/callback?code=abc&state=${state}`,
        { headers: { Cookie: cookie } },
      );
      expect(res.headers.get("Location")).toBe("/login?error=denied");
      expect(res.headers.get("Set-Cookie") ?? "").not.toContain(
        "pipein_session=",
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });

  test("a failed token exchange doesn't log you in", async () => {
    const { location, cookie } = await startFlow();
    const fetchSpy = mockGoogle(null, 400);
    try {
      const state = location.searchParams.get("state")!;
      const res = await app.request(
        `/auth/google/callback?code=abc&state=${state}`,
        { headers: { Cookie: cookie } },
      );
      expect(res.headers.get("Location")).toBe("/login?error=failed");
    } finally {
      fetchSpy.mockRestore();
    }
  });
});

describe("ID token checks", () => {
  test("accepts a token minted for us", () => {
    expect(emailFromIdToken(fakeIdToken(goodClaims()), CLIENT_ID)).toBe(OWNER);
  });

  test.each([
    ["wrong audience", { aud: "someone-else" }],
    ["wrong issuer", { iss: "https://evil.example" }],
    ["expired", { exp: Math.floor(Date.now() / 1000) - 10 }],
    ["unverified email", { email_verified: false }],
  ])("rejects %s", (_name, override) => {
    const token = fakeIdToken({ ...goodClaims(), ...override });
    expect(emailFromIdToken(token, CLIENT_ID)).toBeNull();
  });

  test("rejects garbage", () => {
    expect(emailFromIdToken("not-a-jwt", CLIENT_ID)).toBeNull();
  });
});

describe("post-login redirect", () => {
  test.each([
    ["/lists/3", "/lists/3"],
    ["//evil.example/x", "/"],
    ["/\\evil.example", "/"],
    ["https://evil.example", "/"],
    ["", "/"],
  ])("safeNext(%p) → %p", (input, expected) => {
    expect(safeNext(input)).toBe(expected);
  });
});

describe("ingest secret hygiene", () => {
  test("redactSecrets blanks secret query values", () => {
    expect(redactSecrets("POST /ingest/email?secret=abc123&x=1 200")).toBe(
      "POST /ingest/email?secret=[redacted]&x=1 200",
    );
  });

  test("the request log never contains the ingest secret", async () => {
    const logSpy = spyOn(console, "log").mockImplementation(() => {});
    try {
      await app.request("/ingest/email?secret=test-ingest-secret", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ from: { text: "a@example.com" }, text: "hi" }),
      });
      const logged = logSpy.mock.calls.flat().join("\n");
      expect(logged).toContain("/ingest/email");
      expect(logged).not.toContain("test-ingest-secret");
    } finally {
      logSpy.mockRestore();
    }
  });
});
