// User-name rules, kept apart from users.ts so the startup migration in
// index.ts can use them without importing a module that imports `db`.

export const MAX_NAME_LENGTH = 40;

// "alice@example.com" → "alice".
export function defaultName(email: string): string {
  return email.split("@", 1)[0]!.slice(0, MAX_NAME_LENGTH) || email;
}
