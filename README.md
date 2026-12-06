# pipein

A personal inbox-and-lists task app. Capture anything quickly (typed, or by
forwarding an email), then sort it into lists later when you have a calm
moment. Built with Bun, Hono, SQLite and HTMX.

`PLAN.md` is the design document and status tracker; `CLAUDE.md` is the
working agreement for changing it.

## Running locally

```sh
bun install
bun test
bun run dev            # http://localhost:16916
```

Every page needs a Google login (see below). With no login configured, pages
return 503.

## Configuration

Each setting is an env var, or a file under `data/` (gitignored).

| Setting | Env var | File fallback |
| --- | --- | --- |
| Public base URL (OAuth redirect, cookie `Secure`) | `PIPEIN_PUBLIC_URL` | — (default `http://localhost:16916`) |
| Google OAuth client | `PIPEIN_GOOGLE_CLIENT_ID`, `PIPEIN_GOOGLE_CLIENT_SECRET` | `data/google-oauth.json` `{"client_id","client_secret"}` |
| Who may log in | `PIPEIN_ALLOWED_EMAILS` (comma-separated) | `data/allowed-emails` (one per line) |
| Session signing key | `PIPEIN_SESSION_SECRET` | `data/session-secret` (generated if missing) |
| Email-ingest secret | `PIPEIN_INGEST_SECRET` | `data/ingest-secret` |
| Listen address | `PIPEIN_HOST`, `PIPEIN_PORT` | — (default `127.0.0.1:16916`) |
| Database | `PIPEIN_DB` | — (default `data/pipein.db`) |

The Google OAuth client is a "Web application" client with redirect URI
`<PIPEIN_PUBLIC_URL>/auth/google/callback` and scopes `openid email`.

## Deploying

`deploy/pipein.service` is a systemd user unit; `deploy/apache-pipein.conf`
and `deploy/install-apache.sh` put Apache with a Let's Encrypt certificate
in front. Email capture is described in `email-ingestion.md`.

## License

MIT, see `LICENSE`.
