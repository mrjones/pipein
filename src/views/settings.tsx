import type { FC } from "hono/jsx";
import type { AllowedSenderRow } from "../db/senders.ts";
import { MAX_NAME_LENGTH, type UserRow } from "../db/users.ts";
import { Layout } from "./layout.tsx";

export const SettingsPage: FC<{
  user: UserRow;
  senders: AllowedSenderRow[];
  inboxAddress: string;
  nameError?: string;
  sendersError?: string;
}> = ({ user, senders, inboxAddress, nameError, sendersError }) => (
  <Layout title="settings" activePath="/settings" user={user}>
    <h1>settings</h1>
    <section class="settings-name">
      <h2>your name</h2>
      <p class="hint">
        What pipein calls you. You log in as{" "}
        <code>{user.email}</code>.
      </p>
      <form method="post" action="/settings/name" class="inline">
        <input
          type="text"
          name="name"
          value={user.name}
          maxlength={MAX_NAME_LENGTH}
          autocomplete="off"
          required
        />
        <button type="submit">save</button>
      </form>
      {nameError && <p class="warning">{nameError}</p>}
    </section>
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
      {sendersError && <p class="warning">{sendersError}</p>}
    </section>
  </Layout>
);
