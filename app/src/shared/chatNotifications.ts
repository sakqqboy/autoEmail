interface IncomingSummary {
  tcgUserId: string
  unread: number
  lastIncomingId?: number | null
  lastSentAt: string
  lastWasMine: boolean
}

export function newUnreadMessages<T extends IncomingSummary>(rows: T[], seen: Map<string, number | string> | null): T[] {
  if (!seen) return []
  return rows.filter((row) => row.unread > 0 && (row.lastIncomingId
    ? row.lastIncomingId > (Number(seen.get(row.tcgUserId)) || 0)
    : !row.lastWasMine && row.lastSentAt !== seen.get(row.tcgUserId)))
}
