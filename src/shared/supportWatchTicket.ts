export interface SupportWatchTicket {
  studentId: string;
  expiresAt: number;
}

export type SupportWatchTicketStore = Map<string, SupportWatchTicket>;

/** Store a short-lived, opaque ticket without retaining student contact details. */
export function issueSupportWatchTicket(
  store: SupportWatchTicketStore,
  token: string,
  studentId: string,
  now = Date.now(),
  ttlMs = 60_000,
  maxEntries = 5_000
): boolean {
  for (const [key, ticket] of store) {
    if (ticket.expiresAt <= now) store.delete(key);
  }
  if (!token || token.length > 128 || !studentId || store.size >= maxEntries) return false;
  store.set(token, { studentId, expiresAt: now + ttlMs });
  return true;
}

/** Tickets are consumed once, even when expired or invalid. */
export function consumeSupportWatchTicket(
  store: SupportWatchTicketStore,
  token: string,
  now = Date.now()
): string | null {
  if (!token || token.length > 128) return null;
  const ticket = store.get(token);
  store.delete(token);
  return ticket && ticket.expiresAt > now ? ticket.studentId : null;
}
