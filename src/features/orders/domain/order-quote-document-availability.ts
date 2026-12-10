/** Matches the actual quote printing rules; drafts and renegotiation are not yet issuable. */
export function isPrintableQuoteStatus(status: string | null | undefined): boolean {
  return status === "awaiting_approval" || status === "approved" || status === "rejected";
}
