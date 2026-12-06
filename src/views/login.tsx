import type { FC } from "hono/jsx";

// Deliberately not wrapped in Layout: the sidenav shows list names and inbox
// counts, which a logged-out visitor shouldn't see.
export const LoginPage: FC<{
  next: string;
  error?: "denied" | "failed";
  configured: boolean;
}> = ({ next, error, configured }) => (
  <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>log in · pipein</title>
      <link rel="icon" type="image/svg+xml" href="/static/favicon.svg" />
      <link rel="stylesheet" href="/static/style.css" />
    </head>
    <body>
      <main class="login">
        <p class="brand">pipein</p>
        {error === "denied" && (
          <p class="login-error">That Google account isn't allowed in.</p>
        )}
        {error === "failed" && (
          <p class="login-error">Login didn't complete. Try again.</p>
        )}
        {configured ? (
          <a class="login-button" href={`/auth/google?next=${encodeURIComponent(next)}`}>
            sign in with Google
          </a>
        ) : (
          <p class="login-error">Login isn't configured on this server.</p>
        )}
      </main>
    </body>
  </html>
);
