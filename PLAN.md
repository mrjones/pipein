# Project Plan

> Read this file at the start of every session. See `CLAUDE.md` for the working agreement.

## What we're building

A personal TODO app, highly customized to personal preference, not for distribution. It started single-user (the author); it is growing into the task system for one family (see "Family mode" below). Two parallel goals:

1. Build the app and use it daily.
2. Experiment with this disciplined "vibe coding" workflow.

### Core thesis

Most TODO apps fail because the friction of *capturing* a task is too high — so the user reverts to scraps of paper. This app is built around two ideas:

- **(A) Capture is frictionless and contextual.** Many input paths (text, email-forward, share-sheet, voice, fast-launch) so an idea goes from head to app in hundreds of milliseconds. No metadata required at capture time.
- **(B) Curation is asynchronous.** Frictionless capture means low-quality input. All captures land in an **Inbox** for later processing. The user curates inbox items at a calm moment — refining text, splitting/dropping, attaching to a list, setting due dates.
- **(C) Lists & tasks are conventional.** Once curated, items become tasks on user-managed lists, with due dates and "done" state. The app can aggregate and surface upcoming due tasks.
- **(D) Long-tail features come later.** Recurring tasks, calendar integration, LLM-assisted curation, etc. are explicitly deferred until the core loop works.

## Concepts

### Inbox item
A raw capture. Has minimal structure. Lives in the Inbox until processed.

- Produces **0..N tasks** when curated (an email about a party might create both "buy gift" and "attend party"; some captures get dropped entirely).
- Each task created from an inbox item links back to it, so the original raw content is reachable for context.
- The Inbox is a **first-class concept**, not a default list.

### Task
A concrete actionable item, attached to exactly one list. Has a title, optional metadata, a done state, and an ordered position within its list.

### List
A user-named collection of tasks. Flat (no nesting, no tags) for now. Tasks within a list are user-orderable.

## Schemas (product-level, not implementation)

### Inbox item
- `id`
- `created_at`
- `source` — enum: `text` | `email` | `share` | `voice` (MVP only populates `text`, but the field exists)
- `raw_content` — the captured text/blob
- `status` — `unprocessed` | `processed`. (We previously had a third `dropped` state; it was coalesced into `processed` since the two were functionally identical from the UI's perspective. "Processed" now covers both "I curated this into tasks" and "I read it, no task needed.")

### Task
- `id`
- `title` (required)
- `description` (optional)
- `due_date` (optional)
- `snooze_until` (optional) — calendar date. While `today < snooze_until`, the task is "snoozed" and hidden from list views and `/due` by default. Expiration is automatic (the filter just looks at today's date), no daily job.
- `list_id` — which list this task belongs to
- `done` (bool)
- `created_at`
- `done_at`
- `origin_inbox_id` (optional) — link back to the inbox item that produced it
- `owner_id` (optional) — who has picked it up; only used on family lists (see "Family mode")
- ordering within a list — *placement of this field (on the task vs. a join table) is an implementation question, deferred*

### List
- `id`
- `name`

**Deferred for post-MVP:** priority, tags, source_image, source_audio, recurring, snooze, list ordering, list nesting/grouping.

## Architecture

### Shape
Client-server. One server, one SQLite file, one web frontend. No SPA, no separate API/UI build pipelines. Native Android client is post-MVP; web works on phone + laptop in the meantime.

### Stack
- **Runtime:** Bun. Runs TypeScript directly, ships SQLite (`bun:sqlite`) and an HTTP server built-in. No bundler/transpiler step on the server.
- **Server framework:** Hono with JSX templates. Routes return server-rendered HTML.
- **Storage:** SQLite, single file under `data/`. We start here and only revisit if a real need (e.g., Postgres-only feature) emerges.
- **Frontend interactivity:** HTMX. Server returns HTML fragments; client swaps them in. No SPA, no client-side framework, no JSON API for the UI.
- **Drag-to-reorder:** Sortable.js, loaded as a single `<script>` tag from `public/`.
- **Client build step:** none. Static assets (htmx, sortable, css) are served straight from `public/`.

### Repo layout (monorepo)
```
/
├── CLAUDE.md
├── PLAN.md
├── package.json
├── tsconfig.json
├── server.ts            # entry point
├── src/
│   ├── routes/          # HTTP handlers
│   ├── views/           # JSX templates returning HTML
│   └── db/              # schema + queries
├── public/              # htmx.min.js, sortable.min.js, css
└── data/                # sqlite file (gitignored)
```

### Deployment
- **Host:** this machine, served at `https://pipein.mrjon.es` (once "Going public" step 1 lands).
- **Port:** **16916** on `127.0.0.1` only; Apache terminates TLS and proxies to it.
- **Process:** [done] systemd *user* unit `deploy/pipein.service` (linked into `~/.config/systemd/user/`, enabled, linger on). `Restart=always`, starts at boot. Restart after a code change: `systemctl --user restart pipein`. Logs: `journalctl --user -u pipein`.
- **TLS:** Apache + certbot, see "Going public".
- **Auth:** not in MVP. Same caveat as TLS — the user has committed not to put anything sensitive in until both are in place.
- **Backups:** deferred. SQLite file is one `cp` away whenever we want one.

### Data model (concrete SQL)

```sql
CREATE TABLE lists (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  name        TEXT    NOT NULL,
  created_at  TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE inbox_items (
  id           INTEGER PRIMARY KEY AUTOINCREMENT,
  source       TEXT    NOT NULL CHECK (source IN ('text','email','share','voice')),
  raw_content  TEXT    NOT NULL,
  status       TEXT    NOT NULL CHECK (status IN ('unprocessed','processed','dropped'))
                       DEFAULT 'unprocessed',
  created_at   TEXT    NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT
);

CREATE TABLE tasks (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  list_id          INTEGER NOT NULL REFERENCES lists(id) ON DELETE CASCADE,
  title            TEXT    NOT NULL,
  description      TEXT,
  due_date         TEXT,                       -- ISO 'YYYY-MM-DD', nullable
  done             INTEGER NOT NULL DEFAULT 0, -- 0/1
  done_at          TEXT,                       -- set when done flips to 1
  position         REAL    NOT NULL,           -- ordering within list_id
  origin_inbox_id  INTEGER REFERENCES inbox_items(id) ON DELETE SET NULL,
  created_at       TEXT    NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX idx_tasks_list   ON tasks(list_id, position);
CREATE INDEX idx_tasks_done   ON tasks(list_id, done, done_at);
CREATE INDEX idx_inbox_status ON inbox_items(status, created_at);
```

#### Reasoning

- **`position` on `tasks`, not a join table.** A task belongs to exactly one list, so a join table would model a many-to-many that doesn't exist.
- **`position REAL`.** Drag-to-reorder is cheap: insert between `1.0` and `2.0` as `1.5`. After many moves we run a periodic "renormalize" that rewrites positions for one list — runs on demand, not in the hot path.
- **Times as ISO-8601 `TEXT`** (UTC, via `datetime('now')`). Sorts correctly, human-readable in the sqlite CLI. No epoch integers.
- **`due_date` is a date string `YYYY-MM-DD`**, no time component — due dates are calendar dates, sidesteps timezone confusion.
- **`done INTEGER 0/1`** because SQLite has no real boolean.
- **`done_at`** is set when `done` flips 0→1, cleared if it flips back. Powers a "recently completed" view if a list accumulates too many done tasks.
- **`ON DELETE CASCADE` on `tasks.list_id`**: deleting a list deletes its tasks.
- **`ON DELETE SET NULL` on `tasks.origin_inbox_id`**: surviving tasks just lose the back-pointer if the inbox item is hard-deleted. (Normal flow uses `status='dropped'`, not deletion.)
- **No `updated_at`, no soft-delete, no list-name uniqueness.** YAGNI; revisit if a real need shows up. Renaming a list is safe — tasks reference `id`, not `name`.
- **`raw_content` is `TEXT`** for MVP. Audio/image captures will need a different column or a separate table; deferred.

### Testing

We rely on **integration tests** as the primary safety net (with unit tests as a fine-grained complement when useful).

- **Runner:** `bun test`. Test files in `tests/*.test.ts`.
- **Drive the real app:** tests call `app.request(path, init)` — Hono's in-process equivalent of curl. Real routes, real SQL, real HTML rendering, no network round-trip. A small `tests/boot.test.ts` does spin up `Bun.serve` on a random port to verify the actual boot path.
- **DB isolation:** `tests/setup.ts` (loaded via `bunfig.toml`'s `preload`) creates a tempdir SQLite file before any imports run; `resetDb()` truncates all tables in `beforeEach`.
- **Helpers:** `tests/helpers.ts` exposes `postForm`, `get`, `getText`, `resetDb` (all as the owner), plus `requestAs`, `postFormAs`, `getTextAs` to act as another allowlisted user (`PARTNER`).
- **Migrations** that need real data are written against a `Database` handle (`src/db/migrations.ts`) so a test can build the old schema with rows in an in-memory database and run them (`tests/migration.test.ts`).
- **Discipline:** every behavior change ships with a test. See the "Testing rule" in `CLAUDE.md`. The current suite has already caught one UI bug ("show completed" link visibility) — keep that signal alive.

### Navigation & layout

- **Routes:** `/` redirects to `/inbox`. The inbox is the conceptual home. List management lives at `/lists` (create, delete, reorder). Individual lists at `/lists/:id`. Edit task at `/tasks/:id/edit`. Process inbox item at `/inbox/:id`. Cross-list due-date view at `/due`. Family page at `/family`. My tasks at `/me`.
- **Chrome on every page:**
  - **Global capture bar** (sticky at top, full-width). Always visible — central to the "frictionless capture" thesis. After submit, redirects back to the originating page (via `Referer`), so capture never yanks the user out of context.
  - **Sidenav (desktop)** on the left: brand, inbox link with unprocessed badge, family link with badge, "my tasks" link, due link, my lists then family lists (each in stored order), "manage lists" subtle link at the bottom. Active page is highlighted.
  - **Mobile (<768px):** sidenav becomes a drawer (slides in from the left, with backdrop). A topbar shows the inbox and family links with badges + a hamburger button that toggles the drawer. Inbox stays one tap away on every page.
- **Active highlighting:** the current path matches `activePath` passed by each route handler. Sub-pages map up: `/inbox/:id` → highlights inbox (family, for a family item); `/lists/:id` → highlights that list; `/tasks/:id/edit` → highlights the parent list.
- **Crumbs:** dropped on most pages (sidenav makes them redundant). Kept on `/inbox/:id` (process page) since processing is a sub-flow not in the nav.

### Why these choices (short version)
- **Bun over Node:** removes the TS toolchain and SQLite-driver setup; one less thing to fight.
- **HTMX over SPA framework:** for a single-user list app, the server-rendered + fragment-swap model is dramatically simpler to build and maintain. The places HTMX struggles (heavy interactive UIs) aren't where this app lives.
- **SQLite over Postgres:** zero ops, plenty of capacity for a single user.
- **This machine over GKE:** GKE's cognitive overhead has been explicitly named as a cost; matches the personal-app ethos.

## MVP scope

Smallest version the author will actually use daily:

- [done] Text-based capture: `/inbox` page with a textarea; `POST /inbox` creates an `inbox_items` row with `source='text'`, `status='unprocessed'`. Home page shows an inbox link with unprocessed badge.
- [done] Inbox view: `/inbox` lists unprocessed items; each links to its process page and offers two quick actions per row — **accept** (a `<select>` of lists; picking one creates a task with title from first line, marks the inbox item processed) and **discard** (renamed from "mark processed"; same underlying `POST /inbox/:id/process`). Hard delete was removed; everything stays in the DB as `status='processed'`.
- [done] Inbox processing: `/inbox/:id` shows raw content + tasks already created from this item + form to add another (title, list dropdown, optional due date). Each created task is a real, live task linked via `origin_inbox_id`. Three buttons in this order: **add task & discard** (`POST /inbox/:id/tasks?finish=1`), **add task & don't discard** (`POST /inbox/:id/tasks`), **discard (no task)** (`POST /inbox/:id/process`). Naturally supports 0..N tasks per inbox item. Underlying route paths and DB `status='processed'` are unchanged — only the user-facing labels say "discard". Inbox-derived tasks (both quick-accept and process-page) land at the **top** of the target list (`createTask({ atTop: true })` — `MIN(position) - 1`); direct creation via the list-page "add task" form still goes to the bottom.
- [done] Multiple user-managed lists: create, rename (inline on `/lists`), delete, drag-to-reorder (Sortable.js, persisted to `lists.position` REAL).
- [done] Task on a list. Create (title), toggle done, delete, edit (title/description/due_date) at `/tasks/:id/edit`. Due dates render as a badge on the row.
- [done] Reorder tasks within a list. Drag handle on each row; `POST /tasks/order` rewrites positions in a transaction. Sortable.js init script generalized via `[data-sortable] + data-reorder-url`.
- [done] Tasks marked done stay on the list, crossed off; show/hide completed via `?show_done=1`.
- [done] Snooze. Each task may have a `snooze_until` date. Snoozed tasks are hidden from the list page and `/due` and the sidenav next-due badge by default; revealed on the list page via `?show_snoozed=1`. Rows render with a "snoozed until YYYY-MM-DD" badge and slight dimming. Snooze expires automatically (filter is "snooze_until > today"). Edited via the "snooze until" input on the task edit page.
- [done] Task → inbox item link. Preserved on creation via `/inbox/:id/tasks` and `/inbox/:id/accept`, and surfaced on the edit task page as a read-only "Originally captured…" card with the full `raw_content`. Survives the inbox item being discarded (status='processed'), since the row stays in the DB.
- [done] Due dates surface as: (a) a badge on the row in list view, (b) a dedicated `/due` page (linked from the sidenav) that aggregates active tasks across all lists, sorted ascending by `due_date`, with overdue rows badged red. Tasks without a due date or done tasks are excluded.

### Explicitly out of MVP
- Email-forward capture, share-sheet capture, voice capture, fast-launch.
- Push notifications for due tasks.
- Recurring tasks, snooze, priority, tags, calendar integration, LLM-assisted curation.

## Email-forward ingest (planned, two phases)

> **Runbook:** see `email-ingestion.md` at the repo root for the detailed
> setup, DNS records, secret rotation procedure, and diagnostic steps.

Goal: realize one of the originally-planned input modalities — forward an email to a custom address, it lands in the inbox as a new `inbox_items` row with `source='email'`. Push-based, low latency, works from any email client on any device including phone.

### Phase A — receiver [done]

- **Endpoint:** `POST /ingest/email`. Secret resolution: `PIPEIN_INGEST_SECRET` env var first, otherwise read from `PIPEIN_INGEST_SECRET_FILE` (default path: `data/ingest-secret`, permissions `600`). Read on every request, so rotation = edit the file, no restart. Secret carrier: `X-Pipein-Secret` header or `?secret=` query (whichever the provider supports). Neither configured → `503`; wrong secret → `401`.
- **Request body (JSON):** designed to match ForwardEmail's actual mailparser-shaped webhook payload directly, so Phase B is pure DNS/config and no adapter is needed. Recognized fields: `from: { value: [{ address, name }], text }`, `text`, `html`, `headerLines: [{ key, line }]` (subject lives here, not at top level).
- **Body resolution:** prefer `text`; fall back to a regex-stripped version of `html`. No HTML rendering.
- **Storage:** formatted blob into existing `raw_content` column (no schema change). Subject goes on the **first line** so the inbox listing preview and the accept-quickly title pull the right thing:
  ```
  Plan birthday party

  From: Alice <alice@example.com>

  Hey can you bring chips? Also we need a venue.
  ```
- **Validation:** require some sender info (`from.text` or `from.value[0].address`), reject malformed JSON.
- **Tests:** unit tests on `src/util/parseEmail.ts` for `extractFromText`, `extractSubject`, `stripHtml`, `extractBody`, `formatEmailRaw`. Integration tests on the endpoint cover both auth carriers (header + query), missing/wrong secret, env-var-unset 503, malformed JSON, missing-from rejection, and the happy paths (text, html-fallback, no-subject).
- **Production note:** the server reads the secret from `data/ingest-secret` (file mode 600) when no env var is set. So `bun run server.ts` "just works" on this machine without any env wrangling. Rotate by overwriting the file.

### Phase B — provider hookup (DNS + provider config)

Connect a real inbound-email service so emails sent to e.g. `inbox@mrjon.es` arrive at our endpoint.

- **Provider pick:** **ForwardEmail.net** (free webhook plan, custom domain, signed JSON to webhook).
- **DNS:** add 2 MX records at Gandi pointing to `mx1.forwardemail.net` / `mx2.forwardemail.net`. No DNS migration needed (Gandi keeps being authoritative).
- **Webhook:** ForwardEmail POSTs to `/ingest/email?secret=…`, configured by a TXT record on `pipein.mrjon.es` (see `email-ingestion.md`). Moves to the `https://pipein.mrjon.es` URL with "Going public".
- **Verification:** signed-JSON HMAC validation if ForwardEmail provides it; otherwise rely on the shared-secret header.

#### Provider research notes (so future-us doesn't re-do this work)

| Service | Free for inbound? | Custom address? | DNS work | Notes |
|---|---|---|---|---|
| ForwardEmail.net | yes (webhook plan) | yes (e.g. `inbox@mrjon.es`) | 2 MX records at Gandi | smaller/less-known company; signed JSON. **Picked.** |
| CloudMailin | yes, 200/mo | no — `*@cloudmailin.net` | none | viable fallback if ForwardEmail goes away. |
| Mailgun | 100/day on Foundation | yes (custom MX) | minimal | may require credit card. |
| Postmark | **no** for inbound | n/a | n/a | locked behind Pro tier (~$15/mo). Initial recommendation; corrected after checking. |
| SendGrid Inbound Parse | **no** | n/a | n/a | free tier retired May 2025. |
| Cloudflare Email Routing | yes | yes | requires CF as DNS provider | excluded — we don't want to migrate DNS off Gandi. |
| Gmail API + label (pull) | yes | n/a | OAuth setup | rejected: pull-based + Google Cloud Console bureaucracy is poor fit. |

### Future, deferred

- **LLM-suggested tasks** on the process page: pass the email body to an LLM, render a "suggested tasks" list above the manual add-task form (each suggestion is one click to materialize as a task). Walk before run — ship Phase A/B with no LLM first.
- **Schema normalization:** if/when we want to query/sort/filter by sender or subject, promote `from`/`subject`/`received_at` to dedicated columns. Until then, the formatted `raw_content` blob is sufficient.
- **Other capture paths** (share-sheet, voice, fast-launch) — separate slices, separate `source` values.

## Going public: HTTPS + Google login [done]

Goal: publish the repo on GitHub publicly. Before that, the running app must not be readable by strangers: today it's plain HTTP on a public port with no login.

### Steps
1. **HTTPS at `pipein.mrjon.es`** [done 2026-12-06]
   - Gandi A record `pipein.mrjon.es → 104.237.145.159` (the subdomain already has ForwardEmail MX records).
   - Apache already fronts `fin.mrjon.es` the same way, with certbot certs. Add a `pipein.mrjon.es` vhost that proxies to `127.0.0.1:16916` (`deploy/apache-pipein.conf`, installed by `deploy/install-apache.sh`), then `certbot --apache -d pipein.mrjon.es`. (Supersedes the old "Caddy" idea: Apache is already on 80/443.)
   - pipein binds to `127.0.0.1` by default (`PIPEIN_HOST` overrides), so `:16916` is no longer publicly reachable.
   - ForwardEmail webhook → `https://pipein.mrjon.es/ingest/email`.
2. **Google login** [done 2026-12-06 — deployed; OAuth client in GCP project `mrjones-pipein`]
   - Hand-rolled OAuth 2.0 authorization-code flow with PKCE + `state`; no new dependency. `GET /login` (page with a "sign in with Google" button) → `GET /auth/google` → Google → `GET /auth/google/callback`. The ID token comes straight from Google's token endpoint over TLS, so we check its claims (`aud`, `iss`, `exp`, `email_verified`) without verifying the signature, as Google's docs allow for that case.
   - **Allowlist:** only listed emails may log in. Default is just the owner. Lives outside the repo.
   - **Session:** HMAC-signed cookie (`HttpOnly`, `SameSite=Lax`, `Secure` when the public URL is https), 90 days, renewed on use (re-issued when older than a day). Rotating the session secret logs everyone out.
   - **Public routes:** `/login`, `/auth/*`, `/static/*`, `/health` (now just `{ok:true}`, no counts), `/ingest/email` (keeps its own secret). Everything else needs a session: page GETs redirect to `/login?next=…`, HTMX requests get `401` + `HX-Redirect`, other requests get `401`.
   - **Fails closed:** if OAuth isn't configured, protected routes return `503`.
   - **Logout:** `POST /logout`, linked from the sidenav.
   - **Config** (env var first, else a file in `data/`, which is gitignored):
     - `PIPEIN_PUBLIC_URL` — e.g. `https://pipein.mrjon.es`; the OAuth redirect URI is `${PIPEIN_PUBLIC_URL}/auth/google/callback`. Set in the systemd unit.
     - `PIPEIN_GOOGLE_CLIENT_ID` / `PIPEIN_GOOGLE_CLIENT_SECRET`, else `data/google-oauth.json` (`{"client_id": …, "client_secret": …}`).
     - `PIPEIN_ALLOWED_EMAILS` (comma-separated), else `data/allowed-emails` (one per line).
     - `PIPEIN_SESSION_SECRET`, else `data/session-secret`, generated (mode 600) on first use if missing.
   - The Google Cloud OAuth client can't be created through an API; it's a Console step for the user (consent screen: External, scopes `openid email`; Web client; redirect URI above).
3. **Ingest-secret hygiene** [done, except the open issue below]
   - The request logger redacts `secret=` query values (it was writing the real secret into the log).
   - Constant-time secret comparison.
   - `data/server.log` deleted; logs now go to the journal (redacted). Apache's pipein vhost logs paths without query strings. ForwardEmail TXT rule now points at `https://pipein.mrjon.es/ingest/email`.
   - Public-secret problem resolved by "Email ingest verification" below.
4. **Publish** [done 2026-12-07 — https://github.com/mrjones/pipein]
   - [done] Old host:port dropped from docs; README + MIT license (license choice to confirm).
   - [done] Pushed to the public repo.

## Email ingest verification [done 2026-12-07 — confirmed with a real delivery from mx2]

Problem: on ForwardEmail's free plan the webhook URL (secret included) is in a public DNS TXT record, and `inbox@pipein.mrjon.es` is in this public repo. So anyone can (1) POST to the webhook directly, (2) point their own ForwardEmail domain at our webhook, or (3) just email the inbox address. The secret stays as one extra check, but no longer carries the weight. Two layers replace it:

### Layer A — the request really came from ForwardEmail
- **Source IP:** the last entry of `X-Forwarded-For` (appended by Apache; pipein only listens on loopback, so it's always behind Apache). Falls back to the socket address when there's no header (local dev).
- **Forward-confirmed reverse DNS:** the IP's PTR must be `mx1.forwardemail.net` or `mx2.forwardemail.net`, *and* that name's A/AAAA records must include the IP (anyone can set their own PTR to claim to be `mx1`; only ForwardEmail controls the forward record). Positive results cached for an hour.
- **Recipient:** every address in the payload's `recipients` (and `session.recipient`) must be on our domain, the hostname of `PIPEIN_PUBLIC_URL` (`pipein.mrjon.es`). ForwardEmail fills these from the SMTP envelope, so a stranger pointing *their* domain at our webhook fails here.
- Failure → `403`. DNS lookup error → `503` so ForwardEmail retries rather than dropping mail.

### Layer B — the email really came from an allowed sender
- The From address (`from.value[0].address`) must be on the **allowed senders** list (since family mode slice 4: someone's list, and that someone must still be on the login allowlist), *and* `dmarc.status.result` must be `"pass"` with `dmarc.status.header.from` equal to that address's domain. DMARC pass means SPF or DKIM passed *aligned* with the From domain, so a forged From fails. (Gmail DKIM-signs, so mail sent or forwarded from Gmail passes.)
- Not allowed → `200` with no inbox item (so ForwardEmail doesn't retry junk for days), logged as dropped with the sender and reason.
- Empty list → all email is dropped (fail closed).

### Allowed senders setting
- Stored in the DB (`allowed_senders` table: `email` primary key, lowercased; `created_at`; since family mode slice 4, `user_id`), not in the repo.
- **`/settings` page**, linked from the sidenav: lists the addresses with a remove button, plus an add form. Basic `x@y.z` validation, dedupes. Warns when the list is empty. Plain form POSTs with redirect back. Since slice 4 each person sees and edits only their own addresses ("addresses you send from"; see "Email" under "Family mode").
- The login allowlist stays in `data/allowed-emails` (deliberately not editable from the UI: a stolen session shouldn't be able to grant itself more access).
- Later, maybe: a "recently dropped" list on the settings page, so adding a new sender is one click.

## Family mode: several users, private + family [done — slices 1–4]

Goal: pipein becomes the task system for one family. Each person keeps private lists; anyone can capture into a shared family inbox; family tasks get an owner so it's clear what's picked up and what isn't.

Each part says which slice built it.

### Model — two new ideas plus a users table

1. **Lists and inbox items belong to one person or to the family.** `lists.user_id` and `inbox_items.user_id`, nullable, referencing `users(id)`; empty means family. A task is private or family purely because of the list it's on — tasks have no flag of their own. [done — slice 2]
2. **A task can have an owner.** `tasks.owner_id`, nullable, one person or nobody. It only matters on family to-do lists; on a private list the owner is implicitly the list's person, and a collection has no owners (usability round 1), so the column stays empty on both. [done — slice 3; see "Owners" below]
3. **Users.** `users` table: `email` (unique, lowercased), `name`, `created_at`.

Existing lists and inbox items all become the author's private ones. [done — slice 2; see "Mine vs family" below]

### Decisions

- **One family.** No households, roles, memberships, or invitations. "Family" means everyone who can log in.
- **Noise, not privacy (for now).** Other people's private lists and inbox items are left out of the nav, dashboards, `/due`, dropdowns and badges, but nothing stops a logged-in user opening one by URL. To keep a later move to real privacy cheap, every "what does this user see" query goes through one module that takes the current user (`src/db/visible.ts`); enforcement later means adding checks where rows are loaded by id. (A test documents that the partner can open the owner's private list by URL.)
- **Assigning = creating a task with an owner.** Inbox items never have an owner.
- **Several family lists are supported**, though one may be all that's used.
- **One owner per task.** No shared ownership, comments, activity history, or notifications.

### Users [done — slice 1]

- The login allowlist (`data/allowed-emails`) stays the only way to add a person. A `users` row is created for each allowlisted address at startup and again on every logged-in request (the allowlist file can change without a restart, and the check only writes when someone is missing), so a new person can be given tasks before they first sign in.
- `name` defaults to the part of the email before the `@`; editable on `/settings` ("your name", `POST /settings/name`). Trimmed; empty or over 40 characters is rejected with a 400 and a message (not silently truncated). You can only rename yourself: the form carries no user id.
- Removing someone from the allowlist stops their login; their row and tasks stay.
- **Current user in code:** `requireLogin` puts the `users` row on the Hono context; route handlers read it with `c.get("user")` (typed via Hono's `ContextVariableMap`, declared in `src/auth/middleware.ts`). Unset on public paths. Page components take a `user` prop and pass it to `Layout`, which requires it; the sidenav shows "signed in as <name>" above log out.
- **Tests:** `tests/setup.ts` allowlists `owner@example.com` and `partner@example.com`; `tests/helpers.ts` exports `OWNER`, `PARTNER`, and `requestAs` / `postFormAs` / `getTextAs` for acting as a given user (`request` / `postForm` / `getText` stay the owner).
- Migration: existing lists, inbox items and allowed senders go to the first address in the allowlist (the author). Copy `data/pipein.db` aside before running it. (Lists and inbox items: done in slice 2, below. Allowed senders: done in slice 4, see "Email".)

### Mine vs family [done — slice 2]

- **Columns:** `lists.user_id`, `inbox_items.user_id` (nullable, `REFERENCES users(id)`). In `schema.sql` for fresh databases.
- **Migration** (`migrateMineVsFamily` in `src/db/migrations.ts`, run from `src/db/index.ts` with the first allowlisted address): for each table, if `user_id` is missing, add it and give every existing row to that user (creating their row with the default name if needed), all in one transaction. The column's existence is the "already ran" marker, so on later startups an empty `user_id` is a genuine family row and is left alone. If there are rows to hand out and no allowlist, it throws and rolls back: the server refuses to start rather than make everything family. Written against a `Database` handle; `tests/migration.test.ts` runs it on a hand-built pre-slice-2 database. **Before deploying:** copy `data/pipein.db` aside and check the author's address is first in `data/allowed-emails`.
- **Visibility module** `src/db/visible.ts`, every function taking the current user: `myLists`, `familyLists`, `visibleLists` (`{mine, family}`), `filingTargets(user, item)`, `myInboxItems`, `familyInboxItems`, `myInboxCount`, `familyInboxCount`, `visibleDueTasks`, `nextVisibleDueDate`. The sidenav, topbar, `/lists`, `/inbox`, `/family`, `/due`, the process page and the quick-accept dropdowns all use it. The unscoped `allLists` / `listInboxItems` / `unprocessedCount` remain for tests only. Loading one list, task or inbox item by id is not restricted.
- **`/due` and the due badge:** tasks on my lists and family lists (narrowed by owner in slice 3, below).
- **Lists:** sidenav shows my lists, then family lists under a small "family" label (no label when there are none). `/lists` shows two groups, "mine" and "family", each its own Sortable container (reorder within a group; `POST /lists/order` is unchanged). The create form has a "family" checkbox (`family=1`); without it the list is the creator's. Each row has "make family" / "make mine" (`POST /lists/:id/move`, `to=family|mine`, HTMX fragment like the other list actions); "mine" means the current user's, and the list goes to the end of its new group.
- **Capture bar:** "mine | family" radios (`to=mine|family`) styled as a segmented control; no new JavaScript, Enter still submits. Defaults to mine; family on `/family` and on family list pages (`Layout`'s `captureTo` prop). `POST /inbox` with no `to` means mine; anything else but `mine`/`family` is a 400. Still redirects back to the capturing page.
- **Inbox:** `/inbox` and its badge are my private items only.
- **Move:** every inbox row and the process page have "move to family" / "move to mine" (`POST /inbox/:id/move`, `to=family|mine`, 303 back to the Referer). "Mine" means the current user's.
- **`/family`:** linked from the sidenav and the mobile topbar, with a badge counting unprocessed family items. Section 1, "family inbox": the same rows and quick actions as `/inbox`, but quick-accept offers family lists only. With no family lists it says so and links to `/lists`. Slice 3 added the other two sections and unowned tasks to the badge (see "Owners").
- **Process page:** a private item's dropdown has my lists and family lists (as `<optgroup>`s when both exist); a family item's has family lists only, and its crumb and highlighted nav item are "family". Filing a family item onto a private list is refused with a 400 (accept and add-task alike); other targets aren't checked. Accepting, discarding or finishing a family item lands on `/family`; a private one on `/inbox` as before.
- **Email (interim, replaced by slice 4):** until slice 4, every ingested email went to the private inbox of the first allowlisted address, whoever sent it. See "Email" below for what replaced it.
- **Tests:** `tests/family.test.ts` (as both `OWNER` and `PARTNER`) and `tests/migration.test.ts`.

### Owners [done — slice 3; narrowed to to-do lists in usability round 1]

Since usability round 1, slice 1, everything below applies to family **to-do lists** only: a collection (see "Usability round 1") behaves like a private list as far as owners go, and its tasks stay off `/me`, the `/family` owner sections and the family badge. `/due` and the due badge still include collections.

- **Column:** `tasks.owner_id`, nullable, `REFERENCES users(id)`. In `schema.sql` for fresh databases; `migrateTaskOwners` (`src/db/migrations.ts`, run from `src/db/index.ts`) adds it to older ones, no backfill (every existing task is either on a private list, where it stays empty, or starts unowned). `tests/migration.test.ts` runs it on a hand-built pre-slice-3 database. **Before deploying:** copy `data/pipein.db` aside as usual; the migration only adds a column.
- **The rule "owners only on family to-do lists"** lives in one place: `clearDisallowedOwners(listId)` in `src/db/tasks.ts` (named `clearPrivateOwners` before usability round 1), one `UPDATE` that empties `owner_id` on that list's tasks if the list is private or a collection. Every write that could break the rule calls it afterwards: `createTask` (when given an owner), `setTaskOwner`, `setListOwner` and `setListKind` (each in the same transaction as the list change). So filing onto a private list or a collection drops the owner, switching a list to private or to a collection clears its tasks' owners, and switching to family or to a to-do list leaves them unowned. `takesOwners(list)` in `src/db/lists.ts` is the same rule for a loaded list, used to decide whether to show owner tags and fields. There is no "move a task to another list" yet; when there is, it must call `clearDisallowedOwners` too.
- **Validation:** an owner field must be empty (nobody) or an existing user's id (`ownerFromForm` in `src/db/users.ts`); anything else is a 400, checked before anything is written.
- **Process page:** an "owner (family to-do lists only)" dropdown (`owner_id`: "nobody" plus each person by name, default nobody) whenever a family to-do list is among the filing targets. No JavaScript: if the chosen list is private or a collection the server drops the owner. Quick-accept is unchanged and makes an unowned task.
- **Task edit page:** an owner dropdown for a task on a family to-do list. A form without the field (private list, collection) leaves the owner alone.
- **`POST /tasks/:id/owner`** (`owner_id` = a user id, or empty for nobody; missing is a 400): one-click give, take and release. Plain form POST, 303 back to the Referer (fallback `/family`). On a private list or a collection the owner is ignored. Anyone can give any family task to anyone (one family, no roles).
- **Family to-do list pages** show each task's owner after the title: the name, or a muted "no owner" (also in the HTMX fragments). Private list pages and collections show none.
- **People:** "everyone a task can be given to" is `familyMembers` (every `users` row, oldest account first). Someone removed from the login allowlist keeps their row, so they still appear in owner dropdowns and give buttons.
- **"Active"** = not done and not snoozed (snooze elapsed counts), the rule `/due` always used. Due date not required except on `/due`.
- **`/family`** sections 2 and 3: "no owner (N)" lists active unowned family tasks with one "give to <name>" button per person; then one "<name> (N)" group per person who has any active family tasks, each row with "release". Rows reuse `/due`'s cross-list row (tick box, title → edit page, list tag, due badge; no delete), ordered by list (nav order) then position.
- **Family badge** (sidenav and mobile topbar) = unprocessed family inbox items + active family tasks with no owner (`familyBadgeCount`).
- **`/me`** ("my tasks" in the sidenav, so in the mobile drawer too): active tasks on my private lists plus active family tasks that are mine or nobody's, grouped by list in nav order (my lists, then family lists marked "family"). Unowned family tasks show a muted "no owner" and a "take it" button; rows tick off like on `/due` and land back on `/me`. No badge. (Since usability round 1, slice 2: ticking is an HTMX swap with a view transition, and a "done this week" section follows; see there.)
- **`/due` and the due badge:** the same set as `/me`, restricted to tasks with a due date, plus collections' tasks with a due date (since usability round 1). A family task someone else owns no longer shows.
- **Visibility module:** `familyMembers`, `unownedFamilyTasks`, `unownedFamilyTaskCount`, `familyTasksByOwner`, `familyBadgeCount`, `myTasks` added to `src/db/visible.ts`; `visibleDueTasks` and `nextVisibleDueDate` narrowed. The "mine or nobody's" condition is one SQL fragment (`MY_TASK`) shared by `/me`, `/due` and the due badge; "on a to-do list" is another (`TODO_LIST`), used by `myTasks`, `unownedFamilyTasks`, `unownedFamilyTaskCount` and `familyTasksByOwner` (so the family badge too), not by `/due`.
- **Tests:** `tests/owners.test.ts` (as both `OWNER` and `PARTNER`) and the `migrateTaskOwners` block in `tests/migration.test.ts`.

### Capture

- **Capture bar:** a "mine | family" toggle. Defaults to mine; defaults to family on the family page and on family list pages. [done — slice 2]
- **Email:** `family@pipein.mrjon.es` → family inbox. Any other address on the domain (today: `inbox@`) → the sender's private inbox. If a message is addressed to both, family wins. [done — slice 4]
- **Senders belong to users:** `allowed_senders.user_id`. The verified From address tells us who sent it. Each person manages their own addresses on `/settings`; a new user's login address is added automatically. [done — slice 4]
- **DNS:** one more ForwardEmail TXT record for the `family` alias, added by hand at Gandi (exact record in `email-ingestion.md`). [documented — slice 4; the record itself is a manual step at deploy]
- **Wrong inbox:** each inbox item has a "move to family" / "move to mine" button. [done — slice 2]

### Email [done — slice 4]

- **Column:** `allowed_senders.user_id`, nullable, `REFERENCES users(id)`. The address stays the primary key, so one address belongs to exactly one person. In `schema.sql` for fresh databases.
- **Migration** (`migrateSenderUsers` in `src/db/migrations.ts`, run from `src/db/index.ts` after the others): same pattern as `migrateMineVsFamily`. If `user_id` is missing, add it and give every existing address to the first allowlisted address (creating that user if needed), in one transaction; the column's existence is the "already ran" marker. With addresses to hand out and no allowlist it throws and rolls back, so the server refuses to start. The two migrations share the "find or create the owner" step. `tests/migration.test.ts` runs it on a hand-built pre-slice-4 database.
- **Who sent it:** the verified From address (after the existing secret, ForwardEmail-source, recipient-domain and DMARC checks, unchanged and in the same order) is looked up in `allowed_senders`; its row's user is the sender. No row → dropped as before. A row whose user is no longer on the login allowlist (`data/allowed-emails`, read on every request) → dropped the same way (`200`, `dropped: true`, a log line with the reason): taking someone off the allowlist cuts off their email as well as their login. A row with an empty `user_id` can't arise after the migration and would be treated as no row.
- **Which inbox:** one small pure function (`inboxUserId` in `src/ingest/verify.ts`): if any envelope recipient (`recipients` or `session.recipient`, the fields the domain check reads) has the local part `family`, case-insensitive and exactly that, the family inbox; otherwise the sender's own. The answer is still `200` on success.
- **`/settings`:** "addresses you send from" shows and edits only the current user's rows; the hint names both `inbox@` and `family@`. Adding an address you already have is a no-op; one that is someone else's is refused with a 400 and "That address already belongs to <name>" (nothing changes). Removing only deletes your own row: posting someone else's address does nothing. Like the name form, the forms carry no user id.
- **Login address:** when a `users` row is first created (`ensureUser`, so also `syncUsers` at startup and on each logged-in request), their login address is added as their sender in the same transaction, unless it is already in the table (whoever's it is). Only at creation: if they remove it, later syncs do not put it back (they can add it again by hand). People whose row already existed before slice 4 do not get it added (see "Before deploying").
- **No double delivery handling:** each webhook is routed on its own recipients, with no de-duplication. Not needed in practice: ForwardEmail sends one webhook for a message to both `inbox@` and `family@` (see "Confirmed end to end").
- **Before deploying:** copy `data/pipein.db` aside as usual. On first start the migration gives every existing allowed sender to the author (first address in `data/allowed-emails`). Then: each other person adds the addresses they send from on `/settings` (their login address is *not* added for them, because their user row already exists; if one of their addresses was on the old shared list, it now belongs to the author, who removes it first); and add the `family` TXT record at Gandi (see `email-ingestion.md`).
- **Tests:** a "which inbox" block and `inboxUserId` unit tests in `tests/ingest.test.ts` (asserting through `/inbox` and `/family` as each user), per-user senders in `tests/settings.test.ts`, and the `migrateSenderUsers` block in `tests/migration.test.ts`. `tests/helpers.ts` has `addSenderFor(user, address)`.
- **Confirmed end to end (2026-12-07):** with the `family` TXT record added at Gandi, a real email to `inbox@` landed in the author's private inbox and one to `family@` landed in the family inbox. One message addressed to both aliases arrived as a single webhook and became one family item, so ForwardEmail does not deliver once per alias and no de-duplication is needed. Still not seen with real mail: mail from a second person.

### Views

- **Family page (`/family`)** — doubles as the family inbox; there is no separate family inbox page.
  1. Unprocessed family inbox items, with the same quick actions as the private inbox (accept offers family lists only). [done — slice 2]
  2. Active family tasks with no owner, each with one-click "give to <name>" buttons. [done — slice 3]
  3. Active family tasks per person, each with "release". [done — slice 3]
  - Sidenav badge on "family" = items in (1) + tasks in (2): everything still needing an owner. [done — slice 3]
- **My view (`/me`)** — active tasks on my private lists, plus family tasks that are mine or have no owner (the latter marked, with "take it"). `/due` and the sidenav due badge use the same set. [done — slice 3]
- **Inbox (`/inbox`)** — my private inbox only. [done — slice 2]
- **Process page** — a private item can be filed to any of my lists or a family list; a family item to family lists only [done — slice 2]. An owner dropdown appears when a family list is among the targets [done — slice 3].
- **Lists** — sidenav shows my lists, then family lists. Creating a list has a "family" option; `/lists` can switch a list between mine and family [done — slice 2]. Going family leaves its tasks unowned; going private clears owners. Family list pages show every task with its owner; the task edit page has an owner field [done — slice 3]. Since usability round 1, owners are for family to-do lists only, not collections.

### Slices (each ships with tests)

1. [done] **Users.** Table, allowlist sync, current user available to every route, name on `/settings`, "signed in as" in the sidenav. No other visible change.
2. [done] **Mine vs family.** Columns + migration, nav/dropdown filtering, family lists, list switch, capture toggle, move button, family inbox section on `/family`. Interim (until slice 4): ingested email went to the first allowlisted user.
3. [done] **Owners.** `tasks.owner_id`, owner on process/edit pages, the rest of `/family`, `/me`, `/due` filtering.
4. [done] **Email.** `family@` routing, senders per user, DNS record (in the runbook; added by hand), runbook update. Replaced slice 2's interim rule.

### Later, not designed

- Real privacy (see "Noise, not privacy").
- E-paper dashboard in the house: a read-only rendering of `/family`. Will need a way in that isn't a Google login.
- Capture from an iPhone: the web share-target route doesn't exist on iOS; the equivalent is an iOS Shortcut that posts to pipein.
- Notifications when something is assigned.

## Usability round 1: capture focus, to-do lists vs collections, satisfying completion [done — slices 1–2; agreed 2026-12-08]

Feedback from real use. Two slices, each with tests.

### Slice 1 [done] — capture focus, button, to-do lists vs collections

- **Capture focus:** the capture box has `autofocus` on `/inbox` (the page `/` lands on), so "open the app, type" needs no click. Nowhere else: list pages, `/lists`, `/family`, `/me`, `/due`, `/settings` and the process page are for reading and ticking. `Layout` takes a `focusCapture` prop and only `InboxPage` sets it (not derived from `activePath`, because the process page for a private item also highlights inbox). The `/` shortcut in `public/init.js` is unchanged. On a phone this opens the keyboard every time; accepted for now. If it gets annoying: a separate bookmarkable `/capture` that focuses, with `/` left alone (not built).
- **Capture button:** "capture" and the list page's "add" (task) button carry `class="primary"`: accent background, white text, accent border; hover darkens with `filter: brightness(0.9)` (no new colour variable), `:focus-visible` gets an accent outline. So the box is the only outlined white rectangle. Every other button is unchanged; row actions (delete, release, give to …) stay quiet.
- **To-do list vs collection:** a list is one or the other. A to-do list is work to get through; a collection is anything else (movies to watch). Column `lists.kind`, `TEXT NOT NULL DEFAULT 'todo' CHECK (kind IN ('todo','collection'))`, in `schema.sql` for fresh databases; `migrateListKind` (`src/db/migrations.ts`, run from `src/db/index.ts` after the others) adds it to older ones, the column's existence being the "already ran" marker. The default makes every existing and new list a to-do list; the create form is unchanged.
- **Flipping:** each row on `/lists` has "make collection" / "make to-do list" next to "make mine / make family" (`POST /lists/:id/kind`, `to=todo|collection`, same HTMX fragment as the other list actions; anything else is a 400, an unknown list a 404). The list keeps its place. Collections show a small muted "collection" label after their name on `/lists` and in the `<h1>` of their own list page (`.kind-tag`). `setListKind` in `src/db/lists.ts`.
- **One rule:** owners, "my tasks" (`/me`), the family page's "no owner" and per-person sections, and the family badge apply only to to-do lists. In SQL that is one fragment, `TODO_LIST` in `src/db/visible.ts`, used by `myTasks`, `unownedFamilyTasks`, `unownedFamilyTaskCount` and `familyTasksByOwner` (`familyBadgeCount` goes through `unownedFamilyTaskCount`). Everything else is the same for both kinds: ticking off, due dates, `/due` and its badge (`visibleDueTasks` / `nextVisibleDueDate` unchanged), filing inbox items, mine vs family, reordering, the sidenav.
- **Owners on collections:** a task on a collection never has an owner, the same way a task on a private list never has one. The single rule grew and was renamed: `clearPrivateOwners` → `clearDisallowedOwners` (clears owners if the list is private *or* a collection), and `setListKind` calls it in the same transaction as the flip, so turning a family to-do list into a collection clears its tasks' owners; turning it back leaves them unowned. An owner posted for a task on a collection is ignored, as for a private list. `takesOwners(list)` (family and to-do) decides where owner tags (list pages and their fragments), the edit page's owner field and the process page's dropdown appear; the dropdown is labelled "owner (family to-do lists only)" and shown only if a family to-do list is among the targets. See "Owners" under Family mode.
- **Before deploying:** copy `data/pipein.db` aside as usual. The migration only adds a column with a default; nothing is rewritten.
- **Not verified here:** the button colours and the label styling are CSS only; tests check the classes and markup, not the look. Autofocus is checked as an attribute, not in a browser.
- **Tests:** `tests/collections.test.ts` (as both `OWNER` and `PARTNER`), the capture focus and primary-button tests in `tests/inbox.test.ts` ("layout chrome"), and the `migrateListKind` block in `tests/migration.test.ts`.

### Slice 2 [done] — satisfying completion

- **Who ticked it:** column `tasks.done_by`, nullable, `REFERENCES users(id)`, in `schema.sql` for fresh databases. `toggleDone(id, userId)` (the toggle route is the only path that marks a task done) sets it to the logged-in user on tick and clears it with `done_at` on untick. `migrateDoneBy` (`src/db/migrations.ts`, run from `src/db/index.ts` after the others) adds it to older databases in one transaction, the column's existence being the "already ran" marker, and attributes tasks already done: on a private list to the list's person, on a family list to the task's owner if it had one, otherwise nobody. Not-done tasks stay empty. No allowlist needed.
- **The window, defined once:** `DONE_THIS_WEEK` in `src/db/tasks.ts`, an SQL fragment: done, and `done_at` within the last 7×24 hours (`datetime('now', '-7 days')`, compared as UTC text), rolling. A done task with no `done_at` counts as older, never as this week. Used by the list page and `/me`.
- **List pages (to-do lists and collections):** under the active (and, if shown, snoozed) tasks, a "done this week (N)" section, newest first (ties by position), shown whenever it isn't empty. Done rows are crossed off, can be unticked (the undo for a stray tick), opened and deleted, and are not draggable: they sit in their own `<ul>` with no `data-sortable` and a spacer where the drag handle would be, so their tick boxes line up. "No tasks yet." only when there are neither active nor done tasks to show. `tasksForList` now returns only not-done tasks; done ones come from `doneTasksForList(listId, all)`.
- **Done by:** on a family to-do list (`takesOwners`) a done row says "done by <name>" in place of the owner tag; a done row with nobody recorded (done before this existed, unowned) shows neither. Private lists and collections show no name.
- **"show completed":** still means everything ever completed on the list. With `show_done=1` the done section lists every completed task, newest first, headed "completed (N)". The link is offered only when the list has completed tasks older than the window (`hasOlderDoneTasks`); with `show_done=1` it reads "hide older". The snoozed section and its toggle are unchanged.
- **`/me`:** a "done this week (N)" section at the bottom: to-do tasks (not collections) that *I* ticked (`done_by` = me) in the window, across lists, newest first, each crossed off with its list's name and an untick button. A family task shows only for whoever ticked it, whoever owned it. Hidden when empty; shown even with no active tasks ("Nothing on your plate." stays for the empty active part). Query: `myDoneThisWeek(user)` in `src/db/visible.ts`.
- **The tick flourish:** `public/init.js` has one delegated click listener on `document` (capture phase): clicking a `.check` in a `li.task` that isn't `.done` adds `.ticking` to the row at once. It delays nothing; the request goes out as before. CSS: the check is always there as the button's `::after` at opacity 0; `.done` and `.ticking` rows fill the circle with the accent colour, show the check (opacity) and give it a 200ms scale pop (`@keyframes tick-pop`); the title is struck through and muted (a one-off colour/decoration change). Server-rendered done rows match the flourish's end state, on list pages and on `/me`, `/due` and `/family` alike (all use the `.check` button). If an HTMX request fails, `.ticking` is taken off again (`htmx:afterRequest` with `successful` false).
- **The move:** list-page tick buttons swap `#tasks-area` with `hx-swap="outerHTML transition:true"` (HTMX 2.0.4's view-transition modifier; browsers without view transitions just swap). Every row on list pages and `/me` carries `style="view-transition-name: task-<id>"`. Adding and deleting still swap without a transition. `/due` and `/family` stay plain form POSTs with a full reload (flourish only, no transition names).
- **`/me` over HTMX:** the active and done parts sit in `<div id="my-tasks">`. Each row's tick form keeps its plain `action` (no JavaScript: POST, 303 back, as before) and adds `hx-post`, `hx-target="#my-tasks"`, `hx-select="#my-tasks"` and the same `transition:true` swap. The toggle route answers with the `#tasks-area` fragment only for an HTMX request whose `HX-Target` header is `tasks-area` (what the list page's buttons send); anything else, including `/me`'s HTMX request, gets the redirect back, which the browser's XHR follows and from which HTMX picks `#my-tasks`. "take it" stays a plain form POST.
- **CSS for the transition:** `:root { view-transition-name: none; }` so the page itself isn't captured and doesn't cross-fade, only named rows move; `::view-transition { pointer-events: none; }` so the page stays clickable while it plays; `::view-transition-group(*)` lasts 200ms. Under `prefers-reduced-motion: reduce` neither the flourish nor the view transition animates (end states apply at once).
- **Sortable:** re-initialises after the swap as before (`htmx:afterSettle`, the `data-sortable-init` guard). Only the active list is sortable, so a reorder now posts only active and shown snoozed tasks' ids; done tasks keep their old positions, which nothing reads any more except as a tiebreak.
- **Before deploying:** copy `data/pipein.db` aside as usual. On first start the migration adds `done_by` and attributes already-done tasks as above; nothing else is rewritten. Tasks done on family lists with no owner show no "done by" and, since nobody ticked them as far as the database knows, don't appear on anyone's `/me`.
- **Not verified here:** there is no browser on the server, so tests cover markup, classes, data and the presence of the CSS/JS rules, not how the animation looks or feels. The author tunes by eye: the pop, the slide (does the row glide into "done this week" and the gap close, and back on untick), no page flash, the page clickable mid-transition, no drag regressions on list pages, and reduced motion. With `show_done=1` on a list with very many completed tasks every row is a named transition element; if ticking feels slow there, that is the place to look.
- **Tests:** `tests/completion.test.ts` (as both `OWNER` and `PARTNER`; `backdateDone(taskId, days)` in `tests/helpers.ts` moves `done_at` back), the `migrateDoneBy` block in `tests/migration.test.ts`, and deliberate updates to existing tests: the "show completed" test in `tests/tasks.test.ts` now checks that a task done now is under "done this week" with no link (the link only for older ones is covered in `completion.test.ts`); list-page HTMX toggles in tests send `HX-Target: tasks-area` as the browser does; `/me` tests in `tests/owners.test.ts` check the active part, the done task now being under "done this week"; the `row()` test helper allows the new `style` attribute.
- **Not built:** a family-wide "done this week" (a candidate for the e-paper dashboard), streaks, counts over time.

## Backlog (operational)

- **TLS.** See "Going public" above.
- **Persistent process management.** [done] `deploy/pipein.service` systemd user unit; survives reboots and crashes. The ingest secret still comes from `data/ingest-secret`, so no env file is needed. Code changes need a manual `systemctl --user restart pipein`; there's no auto-reload.

## Implementation status

| Area | Status | Notes |
| ---- | ------ | ----- |
| Product definition | [done] | This document. |
| Tech stack & architecture | [done] | Bun + Hono + SQLite + HTMX, deployed behind Apache at `pipein.mrjon.es`. |
| Data model (concrete) | [done] | SQL schema above. `position` lives on `tasks` as `REAL`. |
| Project bootstrap | [done] | `package.json`, `tsconfig.json`, `.gitignore`, schema migration, minimal Hono server on port 16916. |
| Integration test harness | [done] | `bun test`, in-process via `app.request`, isolated tempfile DB, real-port smoke test. 419 tests, all green. |
| Email-forward ingest, Phase A | [done] | `POST /ingest/email`, shared-secret auth (header or query), mailparser-shaped JSON, subject on first line of `raw_content`. |
| Email-forward ingest, Phase B | [done] | ForwardEmail.net MX + webhook TXT record at Gandi; see `email-ingestion.md`. |
| HTTPS + Google login | [done] | See "Going public". |
| Email ingest verification | [done] | ForwardEmail source check + allowed senders (`/settings`). |
| Family mode | [done] | Design agreed 2026-12-07; four slices, all done: users, mine vs family, owners, email. The `family` TXT record at Gandi is a manual deploy step. |
| Usability round 1 | [done] | Agreed 2026-12-08; two slices, both done: capture focus + button + to-do lists vs collections; satisfying completion (done_by, "done this week" on list pages and `/me`, tick flourish, view-transition move). The animation has not been seen in a browser yet. |
| MVP build | [in progress] | See checklist below. |

## Open questions

- **Due-date UX:** beyond showing it on the task, do we want an aggregated "upcoming" view in MVP, or defer that?
- **Done-task visibility default:** settled in usability round 1, slice 2: the last 7 days' are shown ("done this week"), older ones behind "show completed".
- **Auth + TLS:** see "Going public".
