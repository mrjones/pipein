import { beforeEach, describe, expect, test } from "bun:test";
import { app } from "../server.ts";
import { listInboxItems } from "../src/db/inbox.ts";
import { addAllowedSender } from "../src/db/senders.ts";
import { userByEmail } from "../src/db/users.ts";
import {
  FE_IP,
  FLAKY_IP,
  OWNER,
  PARTNER,
  SPOOF_IP,
  STRANGER_IP,
  get,
  getTextAs,
  resetDb,
} from "./helpers.ts";

const SECRET = "test-ingest-secret"; // matches tests/setup.ts

beforeEach(() => {
  resetDb();
  addAllowedSender("alice@example.com");
  addAllowedSender("x@y.com");
});

// What ForwardEmail adds around the mailparser fields: the envelope
// recipient and a DMARC pass for the From domain. Tests can override.
function asForwardEmail(body: unknown): unknown {
  if (typeof body !== "object" || body === null) return body;
  const b = body as { from?: { value?: { address?: string }[] } };
  const sender = b.from?.value?.[0]?.address ?? "";
  return {
    recipients: ["inbox@pipein.test"],
    session: { recipient: "inbox@pipein.test" },
    dmarc: {
      status: { result: "pass", header: { from: sender.split("@")[1] } },
    },
    ...b,
  };
}

function postEmail(
  body: unknown,
  init: {
    secretIn?: "header" | "query" | "none";
    secret?: string;
    ip?: string;
  } = {},
): Promise<Response> {
  const where = init.secretIn ?? "header";
  const secret = init.secret ?? SECRET;
  const path =
    where === "query"
      ? `/ingest/email?secret=${encodeURIComponent(secret)}`
      : "/ingest/email";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Forwarded-For": init.ip ?? FE_IP,
  };
  if (where === "header") headers["X-Pipein-Secret"] = secret;
  return app.request(path, {
    method: "POST",
    headers,
    body: JSON.stringify(asForwardEmail(body)),
  });
}

const samplePayload = {
  from: {
    value: [{ address: "alice@example.com", name: "Alice" }],
    text: "Alice <alice@example.com>",
  },
  text: "Bring chips and we need a venue.",
  headerLines: [
    { key: "from", line: "From: Alice <alice@example.com>" },
    { key: "subject", line: "Subject: Plan birthday party" },
  ],
};

describe("auth", () => {
  test("rejects missing secret", async () => {
    const res = await postEmail(samplePayload, { secretIn: "none" });
    expect(res.status).toBe(401);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("rejects wrong secret in header", async () => {
    const res = await postEmail(samplePayload, {
      secretIn: "header",
      secret: "WRONG",
    });
    expect(res.status).toBe(401);
  });

  test("rejects wrong secret in query", async () => {
    const res = await postEmail(samplePayload, {
      secretIn: "query",
      secret: "WRONG",
    });
    expect(res.status).toBe(401);
  });

  test("accepts secret via header", async () => {
    const res = await postEmail(samplePayload, { secretIn: "header" });
    expect(res.status).toBe(200);
  });

  test("accepts secret via query", async () => {
    const res = await postEmail(samplePayload, { secretIn: "query" });
    expect(res.status).toBe(200);
  });

  test("returns 503 when no secret is configured (env unset, file unreadable)", async () => {
    const savedEnv = process.env.PIPEIN_INGEST_SECRET;
    const savedFile = process.env.PIPEIN_INGEST_SECRET_FILE;
    delete process.env.PIPEIN_INGEST_SECRET;
    process.env.PIPEIN_INGEST_SECRET_FILE = "/nonexistent/pipein-no-secret";
    try {
      const res = await postEmail(samplePayload, { secretIn: "header" });
      expect(res.status).toBe(503);
    } finally {
      if (savedEnv !== undefined) process.env.PIPEIN_INGEST_SECRET = savedEnv;
      if (savedFile !== undefined) {
        process.env.PIPEIN_INGEST_SECRET_FILE = savedFile;
      } else {
        delete process.env.PIPEIN_INGEST_SECRET_FILE;
      }
    }
  });

  test("falls back to reading PIPEIN_INGEST_SECRET_FILE when env var is unset", async () => {
    const tmpFile = `/tmp/pipein-ingest-secret-${Date.now()}`;
    Bun.write(tmpFile, "from-file-secret\n");
    const savedEnv = process.env.PIPEIN_INGEST_SECRET;
    const savedFile = process.env.PIPEIN_INGEST_SECRET_FILE;
    delete process.env.PIPEIN_INGEST_SECRET;
    process.env.PIPEIN_INGEST_SECRET_FILE = tmpFile;
    try {
      // Wait a tick for the write to flush.
      await Bun.sleep(20);
      const wrong = await postEmail(samplePayload, {
        secretIn: "header",
        secret: "WRONG",
      });
      expect(wrong.status).toBe(401);
      const ok = await postEmail(samplePayload, {
        secretIn: "header",
        secret: "from-file-secret",
      });
      expect(ok.status).toBe(200);
    } finally {
      if (savedEnv !== undefined) process.env.PIPEIN_INGEST_SECRET = savedEnv;
      if (savedFile !== undefined) {
        process.env.PIPEIN_INGEST_SECRET_FILE = savedFile;
      } else {
        delete process.env.PIPEIN_INGEST_SECRET_FILE;
      }
    }
  });
});

describe("happy path", () => {
  test("creates an inbox item with source='email' and formatted raw_content", async () => {
    const res = await postEmail(samplePayload);
    expect(res.status).toBe(200);
    const json = (await res.json()) as { ok: boolean; id: number };
    expect(json.ok).toBe(true);
    expect(typeof json.id).toBe("number");

    const items = listInboxItems("unprocessed");
    expect(items).toHaveLength(1);
    expect(items[0]!.source).toBe("email");
    const raw = items[0]!.raw_content;
    const lines = raw.split("\n");
    expect(lines[0]).toBe("Plan birthday party");
    expect(lines[2]).toBe("From: Alice <alice@example.com>");
    expect(raw).toContain("Bring chips and we need a venue.");
  });

  test("first line of raw_content is the subject (works with accept-quickly)", async () => {
    await postEmail(samplePayload);
    const item = listInboxItems("unprocessed")[0]!;
    const firstLine = item.raw_content.split(/\r?\n/, 1)[0];
    expect(firstLine).toBe("Plan birthday party");
  });

  test("uses (no subject) placeholder when subject header missing", async () => {
    await postEmail({
      from: { value: [{ address: "x@y.com" }], text: "x@y.com" },
      text: "no-subject body",
    });
    const item = listInboxItems("unprocessed")[0]!;
    expect(item.raw_content.split("\n")[0]).toBe("(no subject)");
  });

  test("falls back to stripped html when text is missing", async () => {
    await postEmail({
      from: { value: [{ address: "x@y.com" }], text: "x@y.com" },
      headerLines: [{ key: "subject", line: "Subject: HTML only" }],
      html: "<p>only html <b>here</b></p>",
    });
    const item = listInboxItems("unprocessed")[0]!;
    expect(item.raw_content).toContain("only html here");
    expect(item.raw_content).not.toContain("<p>");
    expect(item.raw_content).not.toContain("<b>");
  });

  test("inbox listing shows the new email item", async () => {
    await postEmail(samplePayload);
    const res = await get("/inbox");
    const html = await res.text();
    expect(html).toContain("Plan birthday party");
  });
});

describe("validation", () => {
  test("rejects malformed JSON", async () => {
    const res = await app.request("/ingest/email", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Pipein-Secret": SECRET,
        "X-Forwarded-For": FE_IP,
      },
      body: "not-json",
    });
    expect(res.status).toBe(400);
  });

  test("rejects missing from", async () => {
    const res = await postEmail({
      text: "no sender",
      headerLines: [{ key: "subject", line: "Subject: x" }],
    });
    expect(res.status).toBe(400);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("accepts payload with from.value but no from.text", async () => {
    const res = await postEmail({
      from: { value: [{ address: "alice@example.com" }] },
      headerLines: [{ key: "subject", line: "Subject: x" }],
      text: "body",
    });
    expect(res.status).toBe(200);
    const item = listInboxItems("unprocessed")[0]!;
    expect(item.raw_content).toContain("alice@example.com");
  });
});

describe("source check (Layer A)", () => {
  test("accepts mail from a forward-confirmed ForwardEmail MX", async () => {
    const res = await postEmail(samplePayload, { ip: FE_IP });
    expect(res.status).toBe(200);
    expect(listInboxItems("unprocessed")).toHaveLength(1);
  });

  test("rejects an IP with no reverse DNS", async () => {
    const res = await postEmail(samplePayload, { ip: STRANGER_IP });
    expect(res.status).toBe(403);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("rejects an IP whose PTR claims to be ForwardEmail but doesn't resolve back", async () => {
    const res = await postEmail(samplePayload, { ip: SPOOF_IP });
    expect(res.status).toBe(403);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("only trusts the last X-Forwarded-For hop (the one Apache added)", async () => {
    // A client can prepend whatever it likes; Apache appends the real peer.
    const res = await postEmail(samplePayload, {
      ip: `${FE_IP}, ${STRANGER_IP}`,
    });
    expect(res.status).toBe(403);
  });

  test("a DNS failure returns 503 so ForwardEmail retries", async () => {
    const res = await postEmail(samplePayload, { ip: FLAKY_IP });
    expect(res.status).toBe(503);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("rejects mail addressed to someone else's domain", async () => {
    const res = await postEmail({
      ...samplePayload,
      recipients: ["alias@attacker.example"],
      session: { recipient: "alias@attacker.example" },
    });
    expect(res.status).toBe(403);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("rejects when any grouped recipient is off-domain", async () => {
    const res = await postEmail({
      ...samplePayload,
      recipients: ["inbox@pipein.test", "alias@attacker.example"],
    });
    expect(res.status).toBe(403);
  });

  test("rejects a payload with no recipient information", async () => {
    const res = await postEmail({
      ...samplePayload,
      recipients: [],
      session: {},
    });
    expect(res.status).toBe(403);
  });
});

describe("sender check (Layer B)", () => {
  test("drops mail from a sender not on the list, with a 200", async () => {
    const res = await postEmail({
      ...samplePayload,
      from: { value: [{ address: "spammer@example.org" }] },
      dmarc: { status: { result: "pass", header: { from: "example.org" } } },
    });
    expect(res.status).toBe(200);
    expect(((await res.json()) as { dropped?: boolean }).dropped).toBe(true);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("drops an allowed address when DMARC didn't pass (forged From)", async () => {
    for (const result of ["fail", "none", "temperror"]) {
      const res = await postEmail({
        ...samplePayload,
        dmarc: { status: { result, header: { from: "example.com" } } },
      });
      expect(res.status).toBe(200);
    }
    const missing = await postEmail({ ...samplePayload, dmarc: undefined });
    expect(missing.status).toBe(200);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("drops when DMARC passed for a different domain than the From", async () => {
    const res = await postEmail({
      ...samplePayload,
      dmarc: { status: { result: "pass", header: { from: "attacker.example" } } },
    });
    expect(res.status).toBe(200);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });

  test("sender matching is case-insensitive", async () => {
    const res = await postEmail({
      ...samplePayload,
      from: { value: [{ address: "Alice@Example.COM" }] },
      dmarc: { status: { result: "pass", header: { from: "example.com" } } },
    });
    expect(res.status).toBe(200);
    expect(listInboxItems("unprocessed")).toHaveLength(1);
  });

  test("with no allowed senders, everything is dropped", async () => {
    resetDb();
    const res = await postEmail(samplePayload);
    expect(res.status).toBe(200);
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });
});

// Interim rule until slice 4 gives each allowed sender a user: every
// ingested email goes to the first allowlisted user's private inbox.
describe("which inbox an email lands in (interim)", () => {
  async function withAllowlist(emails: string, fn: () => Promise<void>) {
    const saved = process.env.PIPEIN_ALLOWED_EMAILS;
    process.env.PIPEIN_ALLOWED_EMAILS = emails;
    try {
      await fn();
    } finally {
      process.env.PIPEIN_ALLOWED_EMAILS = saved;
    }
  }

  test("goes to the first allowlisted user's private inbox", async () => {
    // No one has logged in yet: ingest creates the user row itself.
    expect(userByEmail(OWNER)).toBeNull();
    expect((await postEmail(samplePayload)).status).toBe(200);
    const [item] = listInboxItems("unprocessed");
    expect(item!.user_id).toBe(userByEmail(OWNER)!.id);
    expect(await getTextAs(OWNER, "/inbox")).toContain("Plan birthday party");
    expect(await getTextAs(PARTNER, "/inbox")).not.toContain(
      "Plan birthday party",
    );
    expect(await getTextAs(PARTNER, "/family")).not.toContain(
      "Plan birthday party",
    );
  });

  test("follows the allowlist order, not who sent it", async () => {
    await withAllowlist(`${PARTNER},${OWNER}`, async () => {
      expect((await postEmail(samplePayload)).status).toBe(200);
    });
    const [item] = listInboxItems("unprocessed");
    expect(item!.user_id).toBe(userByEmail(PARTNER)!.id);
  });

  test("with no login allowlist, nothing is stored and ForwardEmail retries", async () => {
    await withAllowlist("", async () => {
      expect((await postEmail(samplePayload)).status).toBe(503);
    });
    expect(listInboxItems("unprocessed")).toHaveLength(0);
  });
});
