import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { logger } from "hono/logger";
import { db } from "./src/db/index.ts";
import { inboxRouter } from "./src/routes/inbox.tsx";
import { ingestRouter } from "./src/routes/ingest.tsx";
import { listsRouter } from "./src/routes/lists.tsx";
import { tasksRouter } from "./src/routes/tasks.tsx";

const PORT = Number(process.env.PIPEIN_PORT ?? 16916);

export const app = new Hono();

app.use(logger());

app.use(
  "/static/*",
  serveStatic({
    root: "./public",
    rewriteRequestPath: (path) => path.replace(/^\/static/, ""),
  }),
);

app.route("/", listsRouter);
app.route("/", tasksRouter);
app.route("/", inboxRouter);
app.route("/", ingestRouter);

app.get("/health", (c) => {
  const counts = db
    .query<
      { lists: number; inbox: number; tasks: number },
      []
    >(
      "SELECT (SELECT COUNT(*) FROM lists) AS lists, (SELECT COUNT(*) FROM inbox_items) AS inbox, (SELECT COUNT(*) FROM tasks) AS tasks",
    )
    .get();
  return c.json(counts);
});

if (import.meta.main) {
  console.log(`pipein listening on http://localhost:${PORT}`);
}

export default {
  port: PORT,
  fetch: app.fetch,
};
