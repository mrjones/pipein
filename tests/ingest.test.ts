import { beforeEach, describe, expect, test } from "bun:test";
import { app } from "../server.ts";
import { listInboxItems } from "../src/db/inbox.ts";
import { resetDb } from "./helpers.ts";

const SECRET = "test-ingest-secret"; // matches tests/setup.ts

beforeEach(() => {
  resetDb();
});

function postEmail(
  body: unknown,
  init: { secretIn?: "header" | "query" | "none"; secret?: string } = {},
): Promise<Response> {
  const where = init.secretIn ?? "header";
  const secret = init.secret ?? SECRET;
  const path =
    where === "query"
      ? `/ingest/email?secret=${encodeURIComponent(secret)}`
      : "/ingest/email";
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (where === "header") headers["X-Pipein-Secret"] = secret;
  return app.request(path, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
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
      from: { text: "x@y.com" },
      text: "no-subject body",
    });
    const item = listInboxItems("unprocessed")[0]!;
    expect(item.raw_content.split("\n")[0]).toBe("(no subject)");
  });

  test("falls back to stripped html when text is missing", async () => {
    await postEmail({
      from: { text: "x@y.com" },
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
    const res = await app.request("/inbox");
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
