# Working Agreement

This project is being built collaboratively ("vibe coded") with a moderately disciplined process. The rules below are the workflow contract — they apply to every session.

## The process

1. **Discuss before coding.** When a new feature, change, or design question comes up, talk it through first. Ask clarifying questions instead of assuming. Iterate until we agree.
2. **Document the agreement.** Once we've settled on something, write it into `PLAN.md` so the plan survives context loss or a new session.
3. **Then code.** Implementation follows the plan. As code lands, update `PLAN.md` to mark sections done vs. TBD. If the plan changes mid-implementation, update `PLAN.md` first, then change the code.

## Session start

At the start of every session, read `PLAN.md` before doing anything else. It is the source of truth for what we're building, what's done, and what's next.

## Keeping `PLAN.md` honest

- Mark sections clearly: `[done]`, `[in progress]`, `[TBD]`.
- If you discover the plan is wrong or incomplete, stop and raise it — don't quietly diverge.
- The plan describes intent and decisions, not a code dump. Keep it readable.

## Testing rule

**Every behavior change ships with an integration test.** This is non-negotiable; it's how we trade ad-hoc curl checks for a permanent regression suite.

- Tests live in `tests/` and run with `bun test`.
- They drive the real Hono app via `app.request(path, init)` (see `tests/helpers.ts`) — same routes, same DB, same templates as production.
- A separate `tests/boot.test.ts` boots a real `Bun.serve` on a random port to catch boot-path regressions.
- Each test run uses an isolated SQLite tempfile (see `tests/setup.ts`, wired via `bunfig.toml`'s `preload`). `resetDb()` clears all rows in `beforeEach`.
- When a test fails, treat it as a real signal — it has already caught at least one UI bug (the "show completed" link visibility).
- **Do not** add a feature, fix a bug, or change a route without adding or updating a test. Run `bun test` before declaring work done.
