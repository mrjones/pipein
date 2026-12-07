import type { FC } from "hono/jsx";
import type { AllowedSenderRow } from "../db/senders.ts";
import { MAX_NAME_LENGTH, type UserRow } from "../db/users.ts";
import { Layout } from "./layout.tsx";

export const SettingsPage: FC<{
  user: UserRow;
  senders: AllowedSenderRow[];
  inboxAddress: string;
  familyAddress: string;
  nameError?: string;
  sendersError?: string;
}> = ({
  user,
  senders,
  inboxAddress,
  familyAddress,
  nameError,
  sendersError,
}) => (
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
      <h2>addresses you send from</h2>
      <p class="hint">
        Email you send from one of these addresses to{" "}
        <code>{inboxAddress}</code> lands in your inbox; to{" "}
        <code>{familyAddress}</code>, in the family inbox. It must pass the
        sender's DMARC check. Email from anywhere else is dropped.
      </p>
      {senders.length === 0 && (
        <p class="warning">
          No addresses: email you send to pipein is being dropped.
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
