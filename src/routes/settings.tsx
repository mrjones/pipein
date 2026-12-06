import { Hono } from "hono";
import {
  addAllowedSender,
  allowedSenders,
  removeAllowedSender,
} from "../db/senders.ts";
import { inboxDomain } from "../ingest/verify.ts";
import { SettingsPage } from "../views/settings.tsx";

export const settingsRouter = new Hono();

function page(error?: string) {
  return (
    <SettingsPage
      senders={allowedSenders()}
      inboxAddress={`inbox@${inboxDomain()}`}
      error={error}
    />
  );
}

settingsRouter.get("/settings", (c) => c.html(page()));

settingsRouter.post("/settings/senders", async (c) => {
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "");
  if (!addAllowedSender(email)) {
    return c.html(page(`"${email}" isn't a valid email address.`), 400);
  }
  return c.redirect("/settings", 303);
});

settingsRouter.post("/settings/senders/remove", async (c) => {
  const form = await c.req.formData();
  removeAllowedSender(String(form.get("email") ?? ""));
  return c.redirect("/settings", 303);
});
