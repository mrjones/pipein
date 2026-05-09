# Email ingestion

How forwarding an email to `inbox@pipein.mrjon.es` ends up as a row in
the pipein inbox. This file is a runbook — if you're staring at it
six months from now wondering how anything works, start at the top.

## What you get

Send (or forward) an email to **`inbox@pipein.mrjon.es`** and within
seconds it appears as a new item in the pipein inbox at
`http://linode.mrjon.es:16916/inbox`. Subject becomes the first line
(so quick-accept gives a useful task title); sender and body follow.

## How it works

```
Email client
    │
    │  send to inbox@pipein.mrjon.es
    ▼
Sender's MTA does an MX lookup on pipein.mrjon.es
    │
    │  finds mx1.forwardemail.net / mx2.forwardemail.net
    ▼
ForwardEmail.net SMTP servers receive the message
    │
    │  read the TXT record `forward-email=…` on pipein.mrjon.es
    │  to learn what to do with mail addressed to `inbox`
    ▼
The rule says "POST as JSON to <our webhook URL>"
    │
    │  HTTPS/HTTP POST with mailparser-shape JSON
    ▼
linode.mrjon.es:16916/ingest/email?secret=<x>
    │
    │  src/routes/ingest.tsx
    │   - reads secret from env var or data/ingest-secret
    │   - parses ForwardEmail's mailparser JSON via src/util/parseEmail.ts
    │   - INSERTs row into inbox_items with source='email'
    ▼
Item visible at /inbox, ready to accept-quickly into a list
```

## One-time setup (already done — for reference / rebuilding)

### 1. ForwardEmail account

- Sign up at https://forwardemail.net (free plan).
- Add the domain `pipein.mrjon.es` (the **subdomain** of `mrjon.es`,
  not the apex). The free plan does **not** expose a UI for webhook
  rules — you configure forwarding via DNS TXT records (see step 3).
- Free plan also gives no HMAC signing of the webhook, so we rely on
  a long random secret in the URL. See "Secret management" below.

### 2. DNS at Gandi (on `pipein.mrjon.es`, the subdomain)

In the Gandi DNS panel for `mrjon.es`, add records with the **name
field set to `pipein`** (Gandi appends `.mrjon.es` automatically — do
**not** type the FQDN). All these records live on the subdomain;
nothing on the apex changes.

| Type | Name     | TTL  | Value                                        |
| ---- | -------- | ---- | -------------------------------------------- |
| MX   | `pipein` | 1800 | `10 mx1.forwardemail.net.`                   |
| MX   | `pipein` | 1800 | `10 mx2.forwardemail.net.`                   |
| TXT  | `pipein` | 1800 | `forward-email-site-verification=…`          |
| TXT  | `pipein` | 1800 | `forward-email=inbox:<webhook-url>`          |

Notes:
- The two MX records have the same priority (`10`); sender MTAs pick
  one, fall back to the other if it's down.
- The verification TXT is given to you by ForwardEmail when you add
  the domain. It's how they confirm you control the domain.
- The **forwarding rule** TXT is the bit that says "anything addressed
  to `inbox@pipein.mrjon.es` should be POSTed to this URL." The exact
  syntax came from ForwardEmail's docs; if you ever need to recreate
  it, copy from their dashboard rather than this file. The pattern
  is roughly `forward-email=<local-part>:<destination>` where the
  destination can be another email address **or** an `http(s)://` URL.
- Watch for typos. ForwardEmail will silently fail to deliver if the
  rule TXT is malformed — there's no friendly error. If you see no
  inbox rows after sending mail, re-check this record character by
  character.
- **Use plaintext rules, not "Enhanced Privacy" / encrypted aliases.**
  On the paid plan, ForwardEmail will offer to encrypt your alias
  rules into an opaque TXT blob managed via their dashboard. Do not
  use this — the encryption key is tied to the paid account, so if
  you ever drop back to free, encrypted aliases break and email
  capture stops silently. Disable Enhanced Privacy / encrypted
  aliases in the FE domain settings, then keep your plain
  `forward-email=inbox:<url>` records as DNS source-of-truth.

### 3. Webhook URL

Currently:

```
http://linode.mrjon.es:16916/ingest/email?secret=<value-from-data/ingest-secret>
```

Plain HTTP for now. TLS is on the backlog (see PLAN.md → Backlog →
TLS); when that lands, we'll flip the URL to `https://…` (no port)
and update the TXT record accordingly.

### 4. Server-side secret

The pipein server expects to find the same secret that's embedded in
the TXT record. Resolution order on every request:

1. `PIPEIN_INGEST_SECRET` env var, if set.
2. The file at `PIPEIN_INGEST_SECRET_FILE` (default: `data/ingest-secret`).

In production we use the **file** approach so `bun run server.ts` Just
Works without env wrangling. The file:

- Path: `data/ingest-secret`
- Mode: `600` (user read/write only)
- Contents: the raw secret on a single line; trailing newline OK
- Gitignored: yes (the entire `data/` dir is)

If neither the env var nor the file is configured, the endpoint
returns `503 ingest not configured` — the server is "fail closed".

## Verifying the setup

```sh
# 1. Server-side: confirm the secret is wired up
curl -s -o /dev/null -w "%{http_code}\n" \
  -X POST -H "Content-Type: application/json" \
  -H "X-Pipein-Secret: $(cat data/ingest-secret)" \
  -d '{"from":{"text":"smoke@test"},"text":"test","headerLines":[{"key":"subject","line":"Subject: smoke"}]}' \
  http://localhost:16916/ingest/email
# Expect: 201
```

Then send a real email from any account to `inbox@pipein.mrjon.es`
and refresh `/inbox`. If it doesn't show up within ~30 seconds:

- Check the sending account's outbox/sent folder — did it actually go?
- Check pipein's server logs (the foreground `bun run` window) for
  any 401/400/503 from /ingest/email.
- Re-verify the TXT record by `dig +short txt pipein.mrjon.es` — the
  rule should be present and exactly match what ForwardEmail expects.
- ForwardEmail retries on non-200 for several days; transient outages
  recover automatically once the server's healthy again.

## Operational tasks

### Rotate the secret

Need to change the secret in **two** places (atomically-ish):

1. **Generate a new secret:**
   ```sh
   openssl rand -hex 32
   ```
2. **Update the server-side file:**
   ```sh
   echo "<new-secret>" > data/ingest-secret
   chmod 600 data/ingest-secret
   ```
   No server restart needed — the file is read on every request.
3. **Update the DNS TXT record** at Gandi to use the new secret in
   the webhook URL. (`forward-email=inbox:http://…?secret=<new>`).
   DNS changes propagate within minutes typically; ForwardEmail will
   re-read the rule on the next inbound message.

During the propagation window, mails delivered with the **old** rule
will hit the endpoint with the old secret, get a `401`, and
ForwardEmail will retry until the new TXT propagates and the next
attempt uses the new secret. So no email is lost — they're just
delayed during rotation.

If you want to be cautious, you can briefly accept *both* secrets:
add an env var `PIPEIN_INGEST_SECRET=<old>` (env wins over file) and
write the new secret to the file simultaneously. Server reads env
first, so old secret keeps working. But honestly: the retry
behavior makes this overkill.

### Change the webhook URL (e.g. when TLS lands)

1. Update the TXT record at Gandi with the new URL
   (e.g. `forward-email=inbox:https://pipein.mrjon.es/ingest/email?secret=…`).
2. No server-side change needed — the receiver doesn't care about
   the URL it's hit at, only that the secret matches.

### Diagnose missed mail

Order of suspicion:

1. **DNS:** `dig +short mx pipein.mrjon.es` should return both
   `mx1.forwardemail.net.` and `mx2.forwardemail.net.`.
   `dig +short txt pipein.mrjon.es` should include the rule.
2. **Server reachability:** `curl http://linode.mrjon.es:16916/inbox`
   from another machine. If the server's down, ForwardEmail retries
   for days but the inbox sees nothing in the meantime.
3. **Auth:** server logs returning `401` mean the secret in the TXT
   record doesn't match `data/ingest-secret`. (After a rotation gone
   wrong, this is the prime suspect.)
4. **Validation:** `400` means the JSON didn't have a recognizable
   sender. ForwardEmail's payload shape can change; if this happens,
   the parser in `src/util/parseEmail.ts` likely needs an update.
5. **Status code 200, *not* 201.** ForwardEmail strictly treats any
   non-200 response as an error (their docs: *"non-200 responses are
   stored in error logs"*). If our endpoint ever returns `201
   Created` (HTTP-semantically correct for an insert) FE bounces the
   email back to the sender as `550 201 Created Error` —
   `UND_ERR_RESPONSE` in their logs. Always return `200` from
   `/ingest/email`. There's a code comment about this in
   `src/routes/ingest.tsx`; don't "fix" it back to 201.

## Code reference

| Concern               | Path                              |
| --------------------- | --------------------------------- |
| Endpoint handler      | `src/routes/ingest.tsx`           |
| JSON → blob parser    | `src/util/parseEmail.ts`          |
| Inbox-item insert     | `src/db/inbox.ts` `createInboxItem` |
| Integration tests     | `tests/ingest.test.ts`            |
| Parser unit tests     | `tests/parseEmail.test.ts`        |
| Secret file           | `data/ingest-secret` (mode 600)   |
