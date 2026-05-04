import { db } from "../src/db/index.ts";
import { app } from "../server.ts";

export function resetDb(): void {
  db.exec("DELETE FROM tasks; DELETE FROM inbox_items; DELETE FROM lists;");
  db.exec(
    "DELETE FROM sqlite_sequence WHERE name IN ('tasks','inbox_items','lists');",
  );
}

export async function postForm(
  path: string,
  fields: Record<string, string> = {},
): Promise<Response> {
  return app.request(path, {
    method: "POST",
    body: new URLSearchParams(fields),
  });
}

export async function get(path: string): Promise<Response> {
  return app.request(path);
}

export async function getText(path: string): Promise<string> {
  const res = await get(path);
  return res.text();
}
