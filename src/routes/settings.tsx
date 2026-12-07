import type { Context } from "hono";
import { Hono } from "hono";
import {
  addAllowedSender,
  allowedSenders,
  removeAllowedSender,
} from "../db/senders.ts";
import { MAX_NAME_LENGTH, renameUser } from "../db/users.ts";
import { inboxDomain } from "../ingest/verify.ts";
import { SettingsPage } from "../views/settings.tsx";

export const settingsRouter = new Hono();

function page(c: Context, errors: { name?: string; senders?: string } = {}) {
  return (
    <SettingsPage
      user={c.get("user")}
      senders={allowedSenders()}
      inboxAddress={`inbox@${inboxDomain()}`}
      nameError={errors.name}
      sendersError={errors.senders}
    />
  );
}

settingsRouter.get("/settings", (c) => c.html(page(c)));

// Renames the logged-in user. There's no id in the form: you can only
// rename yourself.
settingsRouter.post("/settings/name", async (c) => {
  const form = await c.req.formData();
  const name = String(form.get("name") ?? "").trim();
  if (name.length === 0) {
    return c.html(page(c, { name: "Your name can't be empty." }), 400);
  }
  if (name.length > MAX_NAME_LENGTH) {
    return c.html(
      page(c, {
        name: `Your name can be at most ${MAX_NAME_LENGTH} characters.`,
      }),
      400,
    );
  }
  renameUser(c.get("user").id, name);
  return c.redirect("/settings", 303);
});

settingsRouter.post("/settings/senders", async (c) => {
  const form = await c.req.formData();
  const email = String(form.get("email") ?? "");
  if (!addAllowedSender(email)) {
    return c.html(
      page(c, { senders: `"${email}" isn't a valid email address.` }),
      400,
    );
  }
  return c.redirect("/settings", 303);
});

settingsRouter.post("/settings/senders/remove", async (c) => {
  const form = await c.req.formData();
  removeAllowedSender(String(form.get("email") ?? ""));
  return c.redirect("/settings", 303);
});
