import { beforeEach, describe, expect, test } from "bun:test";
import { app } from "../server.ts";
import { allLists } from "../src/db/lists.ts";
import { get, getText, postForm, resetDb } from "./helpers.ts";

beforeEach(() => {
  resetDb();
});

describe("manage lists page (/lists)", () => {
  test("renders empty state when no lists exist", async () => {
    const html = await getText("/lists");
    expect(html).toContain("No lists yet");
    expect(html).toContain('id="lists-area"');
  });

  test("includes htmx, sortable, and stylesheet", async () => {
    const html = await getText("/lists");
    expect(html).toContain("/static/htmx.min.js");
    expect(html).toContain("/static/sortable.min.js");
    expect(html).toContain("/static/style.css");
  });
});

describe("GET /", () => {
  test("redirects to /inbox", async () => {
    const res = await get("/");
    expect(res.status).toBe(302);
    expect(res.headers.get("location")).toBe("/inbox");
  });
});

describe("POST /lists", () => {
  test("creates a list and returns the swap fragment", async () => {
    const res = await postForm("/lists", { name: "Errands" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="lists-area"');
    expect(html).toContain("Errands");
    expect(allLists().map((l) => l.name)).toEqual(["Errands"]);
  });

  test("rejects empty name", async () => {
    const res = await postForm("/lists", { name: "  " });
    expect(res.status).toBe(400);
    expect(allLists()).toEqual([]);
  });

  test("trims whitespace around the name", async () => {
    await postForm("/lists", { name: "  Home  " });
    expect(allLists().map((l) => l.name)).toEqual(["Home"]);
  });

  test("manage page shows multiple lists in creation order", async () => {
    await postForm("/lists", { name: "First" });
    await postForm("/lists", { name: "Second" });
    const html = await getText("/lists");
    const firstIdx = html.indexOf('href="/lists/1"');
    const secondIdx = html.indexOf('href="/lists/2"');
    expect(firstIdx).toBeGreaterThan(-1);
    expect(secondIdx).toBeGreaterThan(firstIdx);
  });
});

describe("rename a list", () => {
  test("GET /lists/:id/edit returns the fragment with that row in edit mode", async () => {
    await postForm("/lists", { name: "Errands" });
    const id = allLists()[0]!.id;
    const res = await get(`/lists/${id}/edit`);
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="lists-area"');
    expect(html).toContain('class="rename-inline"');
    expect(html).toContain(`hx-post="/lists/${id}/rename"`);
    expect(html).toContain('value="Errands"');
    // cancel button reuses the fragment endpoint
    expect(html).toContain('hx-get="/lists?fragment=1"');
  });

  test("GET /lists/:id/edit returns 404 for unknown list", async () => {
    const res = await get("/lists/9999/edit");
    expect(res.status).toBe(404);
  });

  test("POST /lists/:id/rename updates the name and returns the fragment", async () => {
    await postForm("/lists", { name: "Errands" });
    const id = allLists()[0]!.id;
    const res = await postForm(`/lists/${id}/rename`, { name: "Groceries" });
    expect(res.status).toBe(200);
    const html = await res.text();
    expect(html).toContain('id="lists-area"');
    expect(html).toContain("Groceries");
    expect(html).not.toContain("Errands");
    expect(allLists()[0]!.name).toBe("Groceries");
  });

  test("POST /lists/:id/rename trims whitespace", async () => {
    await postForm("/lists", { name: "Old" });
    const id = allLists()[0]!.id;
    await postForm(`/lists/${id}/rename`, { name: "  New name  " });
    expect(allLists()[0]!.name).toBe("New name");
  });

  test("POST /lists/:id/rename rejects empty name", async () => {
    await postForm("/lists", { name: "Old" });
    const id = allLists()[0]!.id;
    const res = await postForm(`/lists/${id}/rename`, { name: "  " });
    expect(res.status).toBe(400);
    expect(allLists()[0]!.name).toBe("Old");
  });

  test("POST /lists/:id/rename returns 404 for unknown list", async () => {
    const res = await postForm("/lists/9999/rename", { name: "x" });
    expect(res.status).toBe(404);
  });

  test("sidenav reflects the renamed list on subsequent pages", async () => {
    await postForm("/lists", { name: "OldName" });
    const id = allLists()[0]!.id;
    await postForm(`/lists/${id}/rename`, { name: "NewName" });
    const html = await getText("/inbox");
    expect(html).toContain("NewName");
    expect(html).not.toContain("OldName");
  });

  test("GET /lists?fragment=1 returns just the lists fragment", async () => {
    await postForm("/lists", { name: "A" });
    const html = await getText("/lists?fragment=1");
    expect(html).toContain('id="lists-area"');
    // No <html> chrome — pure fragment.
    expect(html).not.toContain("<html");
    expect(html).toContain("A");
  });
});

describe("POST /lists/:id/delete", () => {
  test("deletes the list", async () => {
    await postForm("/lists", { name: "Doomed" });
    const id = allLists()[0]!.id;
    const res = await postForm(`/lists/${id}/delete`);
    expect(res.status).toBe(200);
    expect(allLists()).toEqual([]);
  });

  test("rejects non-numeric id", async () => {
    const res = await postForm("/lists/not-a-number/delete");
    expect(res.status).toBe(400);
  });
});

describe("POST /lists/order", () => {
  test("reorders lists by the provided id sequence", async () => {
    await postForm("/lists", { name: "A" });
    await postForm("/lists", { name: "B" });
    await postForm("/lists", { name: "C" });
    const ids = allLists().map((l) => l.id);
    expect(allLists().map((l) => l.name)).toEqual(["A", "B", "C"]);

    const res = await postForm("/lists/order", {});
    // helper above doesn't support repeated keys; do it manually:
    const reordered = await app.request("/lists/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `id=${ids[2]}&id=${ids[0]}&id=${ids[1]}`,
    });
    expect(reordered.status).toBe(204);
    expect(allLists().map((l) => l.name)).toEqual(["C", "A", "B"]);

    expect(res.status).toBe(400); // empty body rejected
  });

  test("manage page renders lists in their stored order", async () => {
    await postForm("/lists", { name: "First" });
    await postForm("/lists", { name: "Second" });
    const ids = allLists().map((l) => l.id);
    await app.request("/lists/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: `id=${ids[1]}&id=${ids[0]}`,
    });
    const html = await getText("/lists");
    // Find the lists area to avoid matching list names that also appear in the sidenav.
    const start = html.indexOf('id="lists-area"');
    const slice = html.substring(start);
    const firstIdx = slice.indexOf("First");
    const secondIdx = slice.indexOf("Second");
    expect(secondIdx).toBeGreaterThan(-1);
    expect(secondIdx).toBeLessThan(firstIdx);
  });

  test("rejects empty id list", async () => {
    const res = await app.request("/lists/order", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "",
    });
    expect(res.status).toBe(400);
  });
});

describe("manage page list rows", () => {
  test("each row has data-id and a drag handle", async () => {
    await postForm("/lists", { name: "Errands" });
    const id = allLists()[0]!.id;
    const html = await getText("/lists");
    expect(html).toContain(`data-id="${id}"`);
    expect(html).toContain('class="drag"');
    expect(html).toContain('data-sortable="lists"');
  });
});

describe("GET /static/*", () => {
  test("serves htmx", async () => {
    const res = await get("/static/htmx.min.js");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("javascript");
  });

  test("serves stylesheet", async () => {
    const res = await get("/static/style.css");
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("css");
  });
});
