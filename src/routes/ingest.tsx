import { timingSafeEqual } from "node:crypto";
import { readFileSync } from "node:fs";
import { Hono } from "hono";
import { getConnInfo } from "hono/bun";
import { firstAllowedEmail } from "../auth/config.ts";
import { createInboxItem } from "../db/inbox.ts";
import { ensureUser } from "../db/users.ts";
import {
  checkForwardEmailSource,
  checkSender,
  inboxDomain,
  recipientsOk,
  sourceIp,
} from "../ingest/verify.ts";
import { type EmailPayload, formatEmailRaw } from "../util/parseEmail.ts";

export const ingestRouter = new Hono();

// Resolve the ingest secret on every request. Env var wins; otherwise read
// from a file (default: data/ingest-secret). Reading per-request is cheap
// and lets the user rotate the secret without restarting.
function resolveSecret(): string | null {
  const fromEnv = process.env.PIPEIN_INGEST_SECRET;
  if (fromEnv && fromEnv.length > 0) return fromEnv;
  const path = process.env.PIPEIN_INGEST_SECRET_FILE ?? "data/ingest-secret";
  try {
    const raw = readFileSync(path, "utf8").trim();
    return raw.length > 0 ? raw : null;
  } catch {
    return null;
  }
}

// Constant-time comparison so response timing doesn't leak how much of a
// guessed secret was right.
function sameSecret(provided: string, expected: string): boolean {
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

function authorized(c: Parameters<Parameters<typeof ingestRouter.post>[1]>[0]):
  | { ok: true }
  | { ok: false; status: 401 | 503; message: string } {
  const expected = resolveSecret();
  if (!expected) {
    return { ok: false, status: 503, message: "ingest not configured" };
  }
  const provided =
    c.req.header("X-Pipein-Secret") ?? c.req.query("secret") ?? "";
  if (!sameSecret(provided, expected)) {
    return { ok: false, status: 401, message: "unauthorized" };
  }
  return { ok: true };
}

ingestRouter.post("/ingest/email", async (c) => {
  console.log("[ingest/email] hit", {
    ua: c.req.header("user-agent") ?? "(none)",
    ct: c.req.header("content-type") ?? "(none)",
    len: c.req.header("content-length") ?? "(none)",
    secretIn: c.req.header("X-Pipein-Secret")
      ? "header"
      : c.req.query("secret")
        ? "query"
        : "none",
    from: c.req.header("x-forwarded-for") ?? "(direct)",
  });
  const auth = authorized(c);
  if (!auth.ok) {
    console.log("[ingest/email] auth failed:", auth.status, auth.message);
    return c.text(auth.message, auth.status);
  }

  let payload: EmailPayload;
  try {
    payload = await c.req.json();
  } catch {
    return c.text("malformed JSON", 400);
  }

  // Require some indication of sender so we can render a useful row.
  const hasFrom =
    !!payload.from?.text?.trim() || !!payload.from?.value?.[0]?.address;
  if (!hasFrom) return c.text("missing from", 400);

  // Layer A: the request came from ForwardEmail, for mail sent to us.
  let socketAddress: string | undefined;
  try {
    socketAddress = getConnInfo(c).remote.address;
  } catch {
    socketAddress = undefined; // no socket (in-process requests)
  }
  const ip = sourceIp(c.req.header("x-forwarded-for"), socketAddress);
  const source = ip ? await checkForwardEmailSource(ip) : "rejected";
  if (source === "dns-error") {
    // Transient: a non-200 makes ForwardEmail retry later.
    console.log("[ingest/email] DNS error checking", ip);
    return c.text("try again later", 503);
  }
  if (source === "rejected") {
    console.log("[ingest/email] rejected: not from ForwardEmail:", ip);
    return c.text("forbidden", 403);
  }
  if (!recipientsOk(payload, inboxDomain())) {
    console.log("[ingest/email] rejected: recipient not on", inboxDomain());
    return c.text("forbidden", 403);
  }

  // Layer B: the email came from an allowed sender. Answer 200 either way
  // so ForwardEmail doesn't retry mail we've decided to drop.
  const sender = checkSender(payload);
  if (!sender.ok) {
    console.log(
      "[ingest/email] dropped:",
      sender.sender ?? "(no address)",
      "-",
      sender.reason,
    );
    return c.json({ ok: true, dropped: true }, 200);
  }

  const raw = formatEmailRaw(payload);
  if (raw.trim().length === 0) return c.text("empty payload", 400);

  // INTERIM (family mode, until slice 4 gives each allowed sender a user):
  // every ingested email goes to the private inbox of the first allowlisted
  // address, whoever sent it. Slice 4 replaces this with the sender's own
  // inbox, and family@ with the family inbox.
  const ownerEmail = firstAllowedEmail();
  if (!ownerEmail) {
    console.log("[ingest/email] no login allowlist: nobody to deliver to");
    return c.text("ingest not configured", 503);
  }
  const item = createInboxItem("email", raw, ensureUser(ownerEmail).id);
  // Return 200 (not 201). ForwardEmail's webhook delivery treats *anything*
  // other than 200 as an error and may retry or bounce, even though 201
  // Created is HTTP-semantically correct for an insert.
  return c.json({ ok: true, id: item.id }, 200);
});
