import { describe, expect, test } from "bun:test";
import {
  extractBody,
  extractFromText,
  extractSubject,
  formatEmailRaw,
  stripHtml,
} from "../src/util/parseEmail.ts";

describe("extractFromText", () => {
  test("uses the pre-rendered text when present", () => {
    expect(
      extractFromText({ from: { text: "Alice <alice@example.com>" } }),
    ).toBe("Alice <alice@example.com>");
  });

  test("falls back to value[0] name + address", () => {
    expect(
      extractFromText({
        from: { value: [{ name: "Bob", address: "bob@example.com" }] },
      }),
    ).toBe("Bob <bob@example.com>");
  });

  test("falls back to address alone when no name", () => {
    expect(
      extractFromText({ from: { value: [{ address: "x@example.com" }] } }),
    ).toBe("x@example.com");
  });

  test("returns placeholder when nothing useful", () => {
    expect(extractFromText({})).toBe("(unknown sender)");
    expect(extractFromText({ from: {} })).toBe("(unknown sender)");
  });
});

describe("extractSubject", () => {
  test("reads subject from headerLines (case-insensitive key)", () => {
    expect(
      extractSubject({
        headerLines: [
          { key: "from", line: "From: x@y.com" },
          { key: "subject", line: "Subject: Plan party" },
        ],
      }),
    ).toBe("Plan party");
  });

  test("strips Subject: prefix even with mixed case", () => {
    expect(
      extractSubject({
        headerLines: [{ key: "Subject", line: "SUBJECT: Hello" }],
      }),
    ).toBe("Hello");
  });

  test("returns null when subject header is missing", () => {
    expect(
      extractSubject({
        headerLines: [{ key: "from", line: "From: x@y.com" }],
      }),
    ).toBeNull();
  });

  test("returns null for empty subject", () => {
    expect(
      extractSubject({
        headerLines: [{ key: "subject", line: "Subject: " }],
      }),
    ).toBeNull();
  });
});

describe("stripHtml", () => {
  test("removes simple tags", () => {
    expect(stripHtml("<p>hello <b>world</b></p>")).toBe("hello world");
  });

  test("converts block-level tags into newlines", () => {
    const out = stripHtml("<p>line one</p><p>line two</p>");
    expect(out.split(/\n+/)).toEqual(["line one", "line two"]);
  });

  test("strips style and script blocks", () => {
    expect(
      stripHtml("<style>.x{}</style>visible<script>x()</script>"),
    ).toBe("visible");
  });

  test("decodes common entities", () => {
    expect(stripHtml("&amp;&lt;&gt;&quot;&#39;&nbsp;X")).toBe('&<>"\' X');
  });
});

describe("extractBody", () => {
  test("prefers text over html", () => {
    expect(
      extractBody({ text: "plain", html: "<p>html</p>" }),
    ).toBe("plain");
  });

  test("falls back to stripped html when text is missing", () => {
    expect(extractBody({ html: "<p>hello world</p>" })).toBe("hello world");
  });

  test("returns empty string when both are absent", () => {
    expect(extractBody({})).toBe("");
  });

  test("treats whitespace-only text as missing and falls back to html", () => {
    expect(extractBody({ text: "   \n  ", html: "<p>fallback</p>" })).toBe(
      "fallback",
    );
  });
});

describe("formatEmailRaw", () => {
  test("subject on first line, then From, then body", () => {
    const out = formatEmailRaw({
      from: { text: "Alice <a@x.com>" },
      headerLines: [{ key: "subject", line: "Subject: Plan party" }],
      text: "Bring chips.",
    });
    expect(out).toBe(
      ["Plan party", "", "From: Alice <a@x.com>", "", "Bring chips."].join(
        "\n",
      ),
    );
  });

  test("uses (no subject) when subject header missing", () => {
    const out = formatEmailRaw({
      from: { text: "x@y.com" },
      text: "hi",
    });
    expect(out.split("\n")[0]).toBe("(no subject)");
  });

  test("first line becomes a usable accept-quickly title", () => {
    // Smoke check on the integration with the rest of the inbox flow.
    const out = formatEmailRaw({
      from: { text: "x@y.com" },
      headerLines: [{ key: "subject", line: "Subject: Buy gift" }],
      text: "ok",
    });
    expect(out.split(/\r?\n/, 1)[0]).toBe("Buy gift");
  });
});
