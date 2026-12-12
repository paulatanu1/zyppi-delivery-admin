/**
 * A UPI ID as staff see it (audit N1, zyppi-APP functions/src/riders/model.ts
 * maskUpi): the first two letters of the handle, dots, the bank part
 * ("rahul@okaxis" → "ra••••@okaxis"). Payout summaries written since
 * Batch 3 carry `upiMasked` (and `upiId: null`); older ones still have the
 * full `upiId`, which is masked here the same way. The full ID is only in
 * private/payout (finance).
 */
export function maskUpi(upiId: string | null | undefined): string | null {
  const v = typeof upiId === 'string' ? upiId.trim() : '';
  if (!v) return null;
  const at = v.lastIndexOf('@');
  const handle = at > 0 ? v.slice(0, at) : v;
  const bank = at > 0 ? v.slice(at) : '';
  return `${handle.slice(0, handle.length > 2 ? 2 : 1)}••••${bank}`;
}

/** The masked UPI ID of a payout summary (`upiMasked`, else a masked `upiId`). */
export function shownUpi(
  p: { upiMasked?: string | null; upiId?: string | null } | null | undefined,
) {
  if (!p) return null;
  return p.upiMasked || maskUpi(p.upiId);
}
