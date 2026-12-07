import { Hono } from "hono";
import {
  allLists,
  createList,
  deleteList,
  getList,
  renameList,
  reorderLists,
} from "../db/lists.ts";
import { ListsFragment, ManageListsPage } from "../views/lists.tsx";

export const listsRouter = new Hono();

listsRouter.get("/lists", (c) => {
  if (c.req.query("fragment") === "1") {
    return c.html(<ListsFragment lists={allLists()} />);
  }
  return c.html(<ManageListsPage user={c.get("user")} lists={allLists()} />);
});

listsRouter.post("/lists", async (c) => {
  const form = await c.req.formData();
  const name = String(form.get("name") ?? "").trim();
  if (name.length === 0) return c.text("name required", 400);
  createList(name);
  return c.html(<ListsFragment lists={allLists()} />);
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
  return c.html(<ListsFragment lists={allLists()} editingId={id} />);
});

listsRouter.post("/lists/:id/rename", async (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  if (!getList(id)) return c.text("not found", 404);
  const form = await c.req.formData();
  const name = String(form.get("name") ?? "").trim();
  if (name.length === 0) return c.text("name required", 400);
  renameList(id, name);
  return c.html(<ListsFragment lists={allLists()} />);
});

listsRouter.post("/lists/:id/delete", (c) => {
  const id = Number(c.req.param("id"));
  if (!Number.isInteger(id)) return c.text("bad id", 400);
  deleteList(id);
  return c.html(<ListsFragment lists={allLists()} />);
});
