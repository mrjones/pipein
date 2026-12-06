export interface EmailFromValue {
  address?: string;
  name?: string;
}

export interface EmailFrom {
  value?: EmailFromValue[];
  text?: string;
  html?: string;
}

export interface EmailHeaderLine {
  key?: string;
  line?: string;
}

export interface EmailPayload {
  from?: EmailFrom;
  text?: string;
  html?: string;
  textAsHtml?: string;
  headerLines?: EmailHeaderLine[];
  messageId?: string;
  date?: string;
  // Added by ForwardEmail alongside the mailparser fields. Only what the
  // ingest checks read is typed here; see src/ingest/verify.ts.
  recipients?: string[];
  session?: { recipient?: string };
  dmarc?: { status?: { result?: string; header?: { from?: string } } };
  // ...other mailparser fields ignored
}

export function extractFromText(payload: EmailPayload): string {
  const t = payload.from?.text?.trim();
  if (t) return t;
  const v = payload.from?.value?.[0];
  if (v) {
    if (v.name && v.address) return `${v.name} <${v.address}>`;
    if (v.address) return v.address;
  }
  return "(unknown sender)";
}

export function extractSubject(payload: EmailPayload): string | null {
  for (const h of payload.headerLines ?? []) {
    if (h.key && h.line && h.key.toLowerCase() === "subject") {
      const stripped = h.line.replace(/^subject:\s*/i, "").trim();
      return stripped.length > 0 ? stripped : null;
    }
  }
  return null;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, "")
    .replace(/<\/?(p|div|br|li|h[1-6]|tr|table)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\r/g, "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export function extractBody(payload: EmailPayload): string {
  const text = payload.text?.trim();
  if (text && text.length > 0) return text;
  if (payload.html) {
    const stripped = stripHtml(payload.html);
    if (stripped.length > 0) return stripped;
  }
  return "";
}

export function formatEmailRaw(payload: EmailPayload): string {
  const from = extractFromText(payload);
  const subject = extractSubject(payload) ?? "(no subject)";
  const body = extractBody(payload);
  const parts: string[] = [subject, "", `From: ${from}`];
  if (body) parts.push("", body);
  return parts.join("\n");
}
