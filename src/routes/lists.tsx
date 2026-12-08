import type { Context } from "hono";
import { Hono } from "hono";
import {
  createList,
  deleteList,
  getList,
  renameList,
  reorderLists,
  setListKind,
  setListOwner,
} from "../db/lists.ts";
import { visibleLists } from "../db/visible.ts";
import { ListsFragment, ManageListsPage } from "../views/lists.tsx";

export const listsRouter = new Hono();

function fragment(c: Context, editingId?: number) {
  return (
    <ListsFragment lists={visibleLists(c.get("user"))} editingId={editingId} />
  );
}

listsRouter.get("/lists", (c) => {
  if (c.req.query("fragment") === "1") return c.html(fragment(c));
  const user = c.get("user");
  return c.html(<ManageListsPage user={user} lists={visibleLists(user)} />);
});

// `family=1` makes a family list; otherwise it's the creator's.
listsRouter.post("/lists", async (c) => {
  const form = await c.req.formData();
  const name = String(form.get("name") ?? "").trim();
  if (name.length === 0) return c.text("name required", 400);
  const family = String(form.get("family") ?? "") === "1";
  createList(name, family ? null : c.get("user").id);
  return c.html(fragment(c));
});

listsRouter.post("/lists/order", async (c) => {
  const form = await c.req.formData();
  const ids = form
    .getAll("id")
    .map((v) => Number(v))
    .filter((n) => Number.isInteger(n));
  if (ids.length === 0) return c.text("no ids", 400);
  reorderLists(ids);
  return new Response(null, { status: 204 });
});

listsRouter.get("/lists/:id/edit", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  if (!getList(id)) return c.text("not found", 404);
  return c.html(fragment(c, id));
});

listsRouter.post("/lists/:id/rename", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  if (!getList(id)) return c.text("not found", 404);
  const form = await c.req.formData();
  const name = String(form.get("name") ?? "").trim();
  if (name.length === 0) return c.text("name required", 400);
  renameList(id, name);
  return c.html(fragment(c));
});

// Switches a list between family (`to=family`) and the current user's own
// (`to=mine`). It moves to the end of its new group.
listsRouter.post("/lists/:id/move", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const list = getList(id);
  if (!list) return c.text("not found", 404);
  const form = await c.req.formData();
  const to = String(form.get("to") ?? "");
  if (to !== "mine" && to !== "family") return c.text("bad to", 400);
  const userId = to === "family" ? null : c.get("user").id;
  if (list.user_id !== userId) setListOwner(id, userId);
  return c.html(fragment(c));
});

// Makes a list a to-do list (`to=todo`) or a collection
// (`to=collection`). Becoming a collection clears its tasks' owners.
listsRouter.post("/lists/:id/kind", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  const list = getList(id);
  if (!list) return c.text("not found", 404);
  const form = await c.req.formData();
  const to = String(form.get("to") ?? "");
  if (to !== "todo" && to !== "collection") return c.text("bad to", 400);
  if (list.kind !== to) setListKind(id, to);
  return c.html(fragment(c));
});

listsRouter.post("/lists/:id/delete", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  deleteList(id);
  return c.html(fragment(c));
});
