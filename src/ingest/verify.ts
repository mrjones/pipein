import { promises as dnsPromises } from "node:dns";
import { allowedEmails, publicUrl } from "../auth/config.ts";
import { senderUser } from "../db/senders.ts";
import type { UserRow } from "../db/users.ts";
import type { EmailPayload } from "../util/parseEmail.ts";

// Checks that an /ingest/email request is real mail from an allowed sender.
// See "Email ingest verification" in PLAN.md for why each check exists.

const FORWARDEMAIL_HOSTS = new Set([
  "mx1.forwardemail.net",
  "mx2.forwardemail.net",
]);

export type Resolver = {
  reverse(ip: string): Promise<string[]>;
  // A and AAAA records for a hostname.
  addresses(host: string): Promise<string[]>;
};

const NOT_FOUND = new Set(["ENOTFOUND", "ENODATA", "NXDOMAIN"]);

function isNotFound(err: unknown): boolean {
  return NOT_FOUND.has((err as { code?: string })?.code ?? "");
}

const systemResolver: Resolver = {
  reverse: (ip) => dnsPromises.reverse(ip),
  async addresses(host) {
    const lookups = await Promise.allSettled([
      dnsPromises.resolve4(host),
      dnsPromises.resolve6(host),
    ]);
    const found = lookups.flatMap((r) =>
      r.status === "fulfilled" ? r.value : [],
    );
    const hardFailure = lookups.find(
      (r) => r.status === "rejected" && !isNotFound(r.reason),
    );
    if (found.length === 0 && hardFailure?.status === "rejected") {
      throw hardFailure.reason;
    }
    return found;
  },
};

let resolver: Resolver = systemResolver;
const confirmed = new Map<string, number>(); // ip -> expiry (ms)
const CACHE_MS = 60 * 60 * 1000;

// Tests swap in a fake resolver; passing nothing restores the real one.
export function setResolverForTests(r?: Resolver): void {
  resolver = r ?? systemResolver;
  confirmed.clear();
}

// The client's IP. pipein only listens on loopback behind Apache, which
// appends the real peer address as the *last* X-Forwarded-For entry; any
// earlier entries came from the client and can't be trusted.
export function sourceIp(
  forwardedFor: string | undefined,
  socketAddress: string | undefined,
): string | null {
  const hops = (forwardedFor ?? "")
    .split(",")
    .map((h) => h.trim())
    .filter((h) => h.length > 0);
  return hops.at(-1) ?? socketAddress ?? null;
}

export type SourceCheck = "ok" | "rejected" | "dns-error";

// Forward-confirmed reverse DNS: the IP's PTR names a ForwardEmail MX, and
// that name resolves back to the IP. Anyone can make their own IP's PTR say
// "mx1.forwardemail.net"; only ForwardEmail controls the forward record.
export async function checkForwardEmailSource(ip: string): Promise<SourceCheck> {
  const until = confirmed.get(ip);
  if (until && until > Date.now()) return "ok";
  try {
    const names = (await resolver.reverse(ip)).map((n) =>
      n.toLowerCase().replace(/\.$/, ""),
    );
    for (const name of names) {
      if (!FORWARDEMAIL_HOSTS.has(name)) continue;
      const addrs = await resolver.addresses(name);
      if (addrs.includes(ip)) {
        confirmed.set(ip, Date.now() + CACHE_MS);
        return "ok";
      }
    }
    return "rejected";
  } catch (err) {
    return isNotFound(err) ? "rejected" : "dns-error";
  }
}

// The domain mail must have been addressed to: our public hostname.
export function inboxDomain(): string {
  return new URL(publicUrl()).hostname.toLowerCase();
}

// ForwardEmail fills `recipients` / `session.recipient` from the SMTP
// envelope, so someone pointing their own domain at our webhook fails here.
function envelopeRecipients(payload: EmailPayload): string[] {
  return [...(payload.recipients ?? []), payload.session?.recipient ?? ""]
    .map((r) => r.trim().toLowerCase())
    .filter((r) => r.length > 0);
}

export function recipientsOk(payload: EmailPayload, domain: string): boolean {
  const all = envelopeRecipients(payload);
  return all.length > 0 && all.every((r) => r.endsWith(`@${domain}`));
}

// Which inbox an accepted email goes to, as an inbox_items.user_id: null
// (the family inbox) if any recipient is family@, otherwise the sender's
// own. So mail to both family@ and inbox@ is one family item.
export function inboxUserId(
  payload: EmailPayload,
  senderId: number,
): number | null {
  const toFamily = envelopeRecipients(payload).some(
    (r) => r.slice(0, r.lastIndexOf("@")) === "family",
  );
  return toFamily ? null : senderId;
}

export type SenderCheck =
  | { ok: true; sender: string; user: UserRow }
  | { ok: false; sender: string | null; reason: string };

// The From address must be someone's allowed sender, that someone must
// still be on the login allowlist, and DMARC must have passed for its
// domain (SPF or DKIM aligned with the From domain), so a forged From fails.
export function checkSender(payload: EmailPayload): SenderCheck {
  const sender = payload.from?.value?.[0]?.address?.trim().toLowerCase();
  if (!sender) return { ok: false, sender: null, reason: "no from address" };
  const domain = sender.slice(sender.lastIndexOf("@") + 1);
  const dmarc = payload.dmarc?.status;
  if (dmarc?.result !== "pass") {
    return { ok: false, sender, reason: `dmarc=${dmarc?.result ?? "missing"}` };
  }
  if (dmarc.header?.from?.toLowerCase() !== domain) {
    return { ok: false, sender, reason: "dmarc domain mismatch" };
  }
  const user = senderUser(sender);
  if (!user) {
    return { ok: false, sender, reason: "sender not allowed" };
  }
  // Taking someone off the login allowlist cuts off their email too.
  if (!allowedEmails().has(user.email)) {
    return {
      ok: false,
      sender,
      reason: "sender's user is not on the login allowlist",
    };
  }
  return { ok: true, sender, user };
}
