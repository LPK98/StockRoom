
export type MovementType =
  | 'RECEIVING'
  | 'ISSUING'
  | 'TRANSFER_OUT'
  | 'TRANSFER_IN'
  | 'ADJUSTMENT_IN'
  | 'ADJUSTMENT_OUT';

export interface StockMovement {
  companyId: string;
  siteId: string;
  itemId: string;
  batchNumber: string;
  expiryDate: string;
  movementType: MovementType;
  quantity: number;
}

export interface StockBalance {
  companyId: string;
  siteId: string;
  itemId: string;
  batchNumber: string;
  expiryDate: string;
  quantity: number;
}

const INCOMING_MOVEMENTS: MovementType[] = [
  'RECEIVING',
  'TRANSFER_IN',
  'ADJUSTMENT_IN',
];

const OUTGOING_MOVEMENTS: MovementType[] = [
  'ISSUING',
  'TRANSFER_OUT',
  'ADJUSTMENT_OUT',
];

export function calculateStockOnHand(
  movements: StockMovement[],
): StockBalance[] {
  const balances = new Map<string, StockBalance>();

  for (const movement of movements) {
    if (!Number.isFinite(movement.quantity) || movement.quantity <= 0) {
      throw new Error('Movement quantity must be greater than zero.');
    }

const key = JSON.stringify([
  movement.companyId,
  movement.siteId,
  movement.itemId,
  movement.batchNumber,
  movement.expiryDate,
]);    
    const balance = balances.get(key) ?? {
      companyId: movement.companyId,
      siteId: movement.siteId,
      itemId: movement.itemId,
      batchNumber: movement.batchNumber,
      expiryDate: movement.expiryDate,
      quantity: 0,
    };

    if (INCOMING_MOVEMENTS.includes(movement.movementType)) {
      balance.quantity += movement.quantity;
    } else if (OUTGOING_MOVEMENTS.includes(movement.movementType)) {
      balance.quantity -= movement.quantity;
    }

    balances.set(key, balance);
  }

  return Array.from(balances.values());
}

export interface FefoAllocation {
  batchNumber: string;
  expiryDate: string;
  quantity: number;
}

export function planFefoIssue(
  batches: StockBalance[],
  requestedQuantity: number,
  asOfDate: string,
): FefoAllocation[] {
  if (!Number.isFinite(requestedQuantity) || requestedQuantity <= 0) {
    throw new Error('Requested quantity must be greater than zero.');
  }

  const eligibleBatches = batches
    .filter(
      (batch) =>
        batch.quantity > 0 &&
        batch.expiryDate >= asOfDate,
    )
    .sort((a, b) =>
      a.expiryDate.localeCompare(b.expiryDate),
    );

  let remaining = requestedQuantity;
  const allocations: FefoAllocation[] = [];

  for (const batch of eligibleBatches) {
    if (remaining <= 0) break;

    const allocated = Math.min(batch.quantity, remaining);

    allocations.push({
      batchNumber: batch.batchNumber,
      expiryDate: batch.expiryDate,
      quantity: allocated,
    });

    remaining -= allocated;
  }

  if (remaining > 0) {
    throw new Error('Insufficient unexpired stock to fulfil this issue.');
  }

  return allocations;
}
