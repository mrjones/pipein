import type { FC, PropsWithChildren } from "hono/jsx";
import { unprocessedCount } from "../db/inbox.ts";
import { allLists } from "../db/lists.ts";
import { nextDueDate } from "../db/tasks.ts";
import type { UserRow } from "../db/users.ts";
import { dueBadge } from "../util/duebadge.ts";

const CaptureBar: FC = () => (
  <header class="capture-bar">
    <form class="capture global" method="post" action="/inbox">
      <textarea
        name="raw_content"
        placeholder="capture anything…  (enter to submit)"
        rows={1}
        autocomplete="off"
        required
        onkeydown="if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); this.form.requestSubmit(); }"
      ></textarea>
      <button type="submit">capture</button>
    </form>
  </header>
);

const SideNav: FC<{ activePath: string; user: UserRow }> = ({
  activePath,
  user,
}) => {
  const lists = allLists();
  const unprocessed = unprocessedCount();
  const isInbox = activePath === "/inbox";
  const isManage = activePath === "/lists";
  return (
    <aside class="sidenav" id="sidenav">
      <p class="brand">pipein</p>
      <a href="/inbox" class={isInbox ? "nav-item active" : "nav-item"}>
        <span>inbox</span>
        <span class={unprocessed > 0 ? "badge active" : "badge"}>
          {unprocessed}
        </span>
      </a>
      <a
        href="/due"
        class={activePath === "/due" ? "nav-item active" : "nav-item"}
      >
        <span>due</span>
        {(() => {
          const today = new Date().toISOString().slice(0, 10);
          const next = nextDueDate(today);
          if (!next) return null;
          const b = dueBadge(next);
          return (
            <span class={b.overdue ? "badge overdue" : "badge"}>{b.text}</span>
          );
        })()}
      </a>
      <hr />
      <ul class="nav-lists">
        {lists.length === 0 ? (
          <li class="nav-empty">no lists yet</li>
        ) : (
          lists.map((l) => (
            <li
              class={
                activePath === `/lists/${l.id}`
                  ? "nav-item active"
                  : "nav-item"
              }
            >
              <a href={`/lists/${l.id}`}>{l.name}</a>
            </li>
          ))
        )}
      </ul>
      <a
        href="/lists"
        class={isManage ? "nav-item subtle active" : "nav-item subtle"}
      >
        manage lists
      </a>
      <a
        href="/settings"
        class={activePath === "/settings" ? "nav-item subtle active" : "nav-item subtle"}
      >
        settings
      </a>
      <p class="signed-in">
        signed in as <span class="user-name">{user.name}</span>
      </p>
      <form method="post" action="/logout" class="logout">
        <button type="submit" class="nav-item subtle">log out</button>
      </form>
    </aside>
  );
};

const MobileTopbar: FC<{ activePath: string }> = ({ activePath }) => {
  const unprocessed = unprocessedCount();
  return (
    <nav class="topbar">
      <a
        href="/inbox"
        class={activePath === "/inbox" ? "topbar-inbox active" : "topbar-inbox"}
      >
        inbox{" "}
        <span class={unprocessed > 0 ? "badge active" : "badge"}>
          {unprocessed}
        </span>
      </a>
      <button
        type="button"
        class="hamburger"
        aria-label="menu"
        onclick="document.getElementById('sidenav').classList.toggle('open'); document.getElementById('sidenav-backdrop').classList.toggle('open');"
      >
        ☰
      </button>
    </nav>
  );
};

// `user` is the logged-in user (c.get("user") in a route handler).
export const Layout: FC<
  PropsWithChildren<{ title?: string; activePath?: string; user: UserRow }>
> = ({ title, activePath = "", user, children }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>{title ? `${title} · pipein` : "pipein"}</title>
      <link rel="icon" type="image/svg+xml" href="/static/favicon.svg" />
      <link rel="stylesheet" href="/static/style.css" />
      <script src="/static/htmx.min.js" defer></script>
      <script src="/static/sortable.min.js" defer></script>
      <script src="/static/init.js" defer></script>
    </head>
    <body>
      <CaptureBar />
      <MobileTopbar activePath={activePath} />
      <div
        class="sidenav-backdrop"
        id="sidenav-backdrop"
        onclick="document.getElementById('sidenav').classList.remove('open'); this.classList.remove('open');"
      ></div>
      <div class="layout">
        <SideNav activePath={activePath} user={user} />
        <main>{children}</main>
      </div>
    </body>
  </html>
);
