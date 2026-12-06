import type { FC } from "hono/jsx";
import type { AllowedSenderRow } from "../db/senders.ts";
import { Layout } from "./layout.tsx";

export const SettingsPage: FC<{
  senders: AllowedSenderRow[];
  inboxAddress: string;
  error?: string;
}> = ({ senders, inboxAddress, error }) => (
  <Layout title="settings" activePath="/settings">
    <h1>settings</h1>
    <section class="settings-senders">
      <h2>allowed email senders</h2>
      <p class="hint">
        Email to <code>{inboxAddress}</code> becomes an inbox item only if
        it's from one of these addresses and passes the sender's DMARC check.
        Anything else is dropped.
      </p>
      {senders.length === 0 && (
        <p class="warning">
          No senders allowed: all incoming email is being dropped.
        </p>
      )}
      <ul class="senders">
        {senders.map((s) => (
          <li>
            <span class="email">{s.email}</span>
            <form
              method="post"
              action="/settings/senders/remove"
              class="inline"
            >
              <input type="hidden" name="email" value={s.email} />
              <button type="submit" class="danger">
                remove
              </button>
            </form>
          </li>
        ))}
      </ul>
      <form method="post" action="/settings/senders" class="inline">
        <input
          type="text"
          name="email"
          inputmode="email"
          placeholder="name@example.com"
          autocomplete="off"
          required
        />
        <button type="submit">add</button>
      </form>
      {error && <p class="warning">{error}</p>}
    </section>
  </Layout>
);
