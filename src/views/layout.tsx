import type { FC, PropsWithChildren } from "hono/jsx";
import type { ListRow } from "../db/lists.ts";
import type { UserRow } from "../db/users.ts";
import {
  familyBadgeCount,
  myInboxCount,
  nextVisibleDueDate,
  visibleLists,
} from "../db/visible.ts";
import { dueBadge } from "../util/duebadge.ts";

export type CaptureTo = "mine" | "family";

// `captureTo` picks which inbox the toggle starts on. Plain radios (styled
// as a segmented control) so the Enter-to-submit textarea sends them along.
// `focus` puts the cursor in the box on load (only /inbox asks for it).
const CaptureBar: FC<{ captureTo: CaptureTo; focus: boolean }> = ({
  captureTo,
  focus,
}) => (
  <header class="capture-bar">
    <form class="capture global" method="post" action="/inbox">
      <textarea
        name="raw_content"
        placeholder="capture anything…  (enter to submit)"
        rows={1}
        autocomplete="off"
        autofocus={focus}
        required
        onkeydown="if (event.key === 'Enter' && !event.shiftKey && !event.ctrlKey && !event.metaKey && !event.altKey) { event.preventDefault(); this.form.requestSubmit(); }"
      ></textarea>
      <fieldset class="capture-to">
        <legend>capture to</legend>
        <label>
          <input
            type="radio"
            name="to"
            value="mine"
            checked={captureTo === "mine"}
          />
          <span>mine</span>
        </label>
        <label>
          <input
            type="radio"
            name="to"
            value="family"
            checked={captureTo === "family"}
          />
          <span>family</span>
        </label>
      </fieldset>
      <button type="submit" class="primary">
        capture
      </button>
    </form>
  </header>
);

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

const NavListItems: FC<{ lists: ListRow[]; activePath: string }> = ({
  lists,
  activePath,
}) => (
  <>
    {lists.map((l) => (
      <li
        class={
          activePath === `/lists/${l.id}` ? "nav-item active" : "nav-item"
        }
      >
        <a href={`/lists/${l.id}`}>{l.name}</a>
      </li>
    ))}
  </>
);

const SideNav: FC<{ activePath: string; user: UserRow }> = ({
  activePath,
  user,
}) => {
  const lists = visibleLists(user);
  const unprocessed = myInboxCount(user);
  const familyCount = familyBadgeCount(user, todayIso());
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
        href="/family"
        class={activePath === "/family" ? "nav-item active" : "nav-item"}
      >
        <span>family</span>
        <span class={familyCount > 0 ? "badge active" : "badge"}>
          {familyCount}
        </span>
      </a>
      <a
        href="/me"
        class={activePath === "/me" ? "nav-item active" : "nav-item"}
      >
        <span>my tasks</span>
      </a>
      <a
        href="/due"
        class={activePath === "/due" ? "nav-item active" : "nav-item"}
      >
        <span>due</span>
        {(() => {
          const next = nextVisibleDueDate(user, todayIso());
          if (!next) return null;
          const b = dueBadge(next);
          return (
            <span class={b.overdue ? "badge overdue" : "badge"}>{b.text}</span>
          );
        })()}
      </a>
      <hr />
      {lists.mine.length === 0 && lists.family.length === 0 ? (
        <ul class="nav-lists">
          <li class="nav-empty">no lists yet</li>
        </ul>
      ) : (
        <>
          {lists.mine.length > 0 && (
            <ul class="nav-lists">
              <NavListItems lists={lists.mine} activePath={activePath} />
            </ul>
          )}
          {lists.family.length > 0 && (
            <>
              <p class="nav-label">family</p>
              <ul class="nav-lists family">
                <NavListItems lists={lists.family} activePath={activePath} />
              </ul>
            </>
          )}
        </>
      )}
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

const MobileTopbar: FC<{ activePath: string; user: UserRow }> = ({
  activePath,
  user,
}) => {
  const unprocessed = myInboxCount(user);
  const familyCount = familyBadgeCount(user, todayIso());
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
      <a
        href="/family"
        class={
          activePath === "/family" ? "topbar-inbox active" : "topbar-inbox"
        }
      >
        family{" "}
        <span class={familyCount > 0 ? "badge active" : "badge"}>
          {familyCount}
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
// `captureTo` defaults to family on /family and to mine everywhere else;
// family list pages pass "family". `focusCapture` autofocuses the capture
// box; only /inbox sets it (not via activePath, which the process page
// shares).
export const Layout: FC<
  PropsWithChildren<{
    title?: string;
    activePath?: string;
    user: UserRow;
    captureTo?: CaptureTo;
    focusCapture?: boolean;
  }>
> = ({
  title,
  activePath = "",
  user,
  captureTo,
  focusCapture = false,
  children,
}) => (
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
      <CaptureBar
        captureTo={captureTo ?? (activePath === "/family" ? "family" : "mine")}
        focus={focusCapture}
      />
      <MobileTopbar activePath={activePath} user={user} />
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
