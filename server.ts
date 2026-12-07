import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { logger } from "hono/logger";
import { allowedEmails } from "./src/auth/config.ts";
import { requireLogin } from "./src/auth/middleware.ts";
import { syncUsers } from "./src/db/users.ts";
import { authRouter } from "./src/routes/auth.tsx";
import { inboxRouter } from "./src/routes/inbox.tsx";
import { ingestRouter } from "./src/routes/ingest.tsx";
import { listsRouter } from "./src/routes/lists.tsx";
import { settingsRouter } from "./src/routes/settings.tsx";
import { tasksRouter } from "./src/routes/tasks.tsx";
import { redactSecrets } from "./src/util/redact.ts";

const PORT = Number(process.env.PIPEIN_PORT ?? 16916);
// Loopback by default: in production a reverse proxy terminates TLS in front.
const HOSTNAME = process.env.PIPEIN_HOST ?? "127.0.0.1";

// Everyone on the login allowlist gets a users row, logged in yet or not.
syncUsers(allowedEmails());

export const app = new Hono();

app.use(logger((line, ...rest) => console.log(redactSecrets(line), ...rest)));
app.use(requireLogin);

app.use(
  "/static/*",
  serveStatic({
    root: "./public",
    rewriteRequestPath: (path) => path.replace(/^\/static/, ""),
  }),
);

app.route("/", authRouter);
app.route("/", listsRouter);
app.route("/", tasksRouter);
app.route("/", inboxRouter);
app.route("/", ingestRouter);
app.route("/", settingsRouter);

// Public, so it says nothing about the data.
app.get("/health", (c) => c.json({ ok: true }));

if (import.meta.main) {
  console.log(`pipein listening on http://${HOSTNAME}:${PORT}`);
}

export default {
  port: PORT,
  hostname: HOSTNAME,
  fetch: app.fetch,
};
