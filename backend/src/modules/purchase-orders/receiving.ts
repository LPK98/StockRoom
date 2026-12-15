/**
 * Schema-independent receiving calculations. Keep quantities in thousandths
 * so Decimal(12,3) arithmetic never depends on binary floating point.
 */
export function quantityToMilliunits(quantity: string): bigint {
  const match = /^(\d+)(?:\.(\d{1,3}))?$/.exec(quantity);
  if (!match) throw new RangeError('Quantity must have at most three decimal places');

  const whole = BigInt(match[1]!);
  const fraction = BigInt((match[2] ?? '').padEnd(3, '0') || '0');
  return whole * 1_000n + fraction;
}

export function milliunitsToQuantity(quantity: bigint): string {
  if (quantity < 0n) throw new RangeError('Quantity cannot be negative');
  const whole = quantity / 1_000n;
  const fraction = (quantity % 1_000n).toString().padStart(3, '0');
  return `${whole}.${fraction}`;
}

/** Returns the unreceived amount, clamped to zero for already complete lines. */
export function calculateRemainingQuantity(ordered: string, received: string): string {
  const remaining = quantityToMilliunits(ordered) - quantityToMilliunits(received);
  return milliunitsToQuantity(remaining > 0n ? remaining : 0n);
}

/** Partial and exact completion are valid; only amounts above the remainder fail. */
export function isReceiptWithinRemainingQuantity(
  ordered: string,
  received: string,
  receipt: string,
): boolean {
  return quantityToMilliunits(receipt) <= quantityToMilliunits(calculateRemainingQuantity(ordered, received));
}

/**
 * Status policy is supplied by the schema/API integration once the PO enum and
 * lifecycle are merged. This guard makes receiving fail closed for callers
 * without encoding a speculative status list here.
 */
export function isEligiblePurchaseOrderStatus(status: string, eligibleStatuses: readonly string[]): boolean {
  return eligibleStatuses.includes(status);
}
