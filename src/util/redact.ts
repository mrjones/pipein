// Request lines get logged verbatim, and the ingest webhook may carry its
// secret as `?secret=…`. Blank out the value before anything is printed.
export function redactSecrets(line: string): string {
  return line.replace(/([?&]secret=)[^&\s#]*/gi, "$1[redacted]");
}
