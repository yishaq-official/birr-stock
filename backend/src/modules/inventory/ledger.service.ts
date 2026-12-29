import crypto from 'node:crypto';
import type { CatalogService } from '../catalog/catalog.service.ts';
import type { WarehouseService } from '../warehouse/warehouse.service.ts';

export const LEDGER_REASON_CODES = [
  'PO_RECEIPT',
  'BIN_TRANSFER',
  'ORDER_PICK',
  'CYCLE_COUNT_ADJUST',
  'RMA_RESTOCK',
  'SCRAP_WRITEOFF',
  'MANUAL_ADJUST',
] as const;

export type LedgerReasonCode = (typeof LEDGER_REASON_CODES)[number];

export interface InventoryTransactionRecord {
  readonly id: string;
  readonly variantId: string;
  readonly warehouseId: string;
  readonly binId: string;
  readonly sourceBinId: string | null;
  readonly destinationBinId: string | null;
  readonly deltaQuantity: number;
  readonly reasonCode: LedgerReasonCode;
  readonly referenceType: string | null;
  readonly referenceId: string | null;
  readonly performedBy: string;
  readonly notes: string | null;
  readonly createdAt: string;
}

export interface InventoryBalanceRecord {
  id: string;
  variantId: string;
  warehouseId: string;
  binId: string;
  quantityOnHand: number;
  quantityReserved: number;
  availableToPromise: number;
  updatedAt: string;
}

export interface EnrichedBalanceView extends InventoryBalanceRecord {
  sku?: string;
  variantTitle?: string;
  binCode?: string;
  warehouseCode?: string;
}

export interface EnrichedTransactionView extends InventoryTransactionRecord {
  sku?: string;
  binCode?: string;
  sourceBinCode?: string | null;
  destinationBinCode?: string | null;
}

export interface RecordMovementInput {
  variantId: string;
  warehouseId: string;
  binId: string;
  sourceBinId?: string | null;
  destinationBinId?: string | null;
  deltaQuantity: number;
  reasonCode: LedgerReasonCode;
  referenceType?: string | null;
  referenceId?: string | null;
  performedBy: string;
  notes?: string | null;
}

export interface AdjustStockInput {
  variantId: string;
  warehouseId: string;
  binId: string;
  deltaQuantity: number;
  reasonCode: LedgerReasonCode;
  referenceId?: string | null;
  performedBy: string;
  notes: string;
  hasSupervisorApproval?: boolean;
}

export interface TransferStockInput {
  variantId: string;
  warehouseId: string;
  sourceBinId: string;
  destinationBinId: string;
  quantity: number;
  referenceId?: string | null;
  performedBy: string;
  notes?: string | null;
}

export interface ReconciliationResult {
  balanced: boolean;
  checkedBuckets: number;
  totalTransactions: number;
  mismatches: Array<{
    variantId: string;
    binId: string;
    ledgerSum: number;
    materializedOnHand: number;
    delta: number;
  }>;
}

export class LedgerError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export const SUPERVISOR_APPROVAL_THRESHOLD_UNITS = 50;

function balanceKey(variantId: string, binId: string): string {
  return `${variantId}::${binId}`;
}

export function isValidReasonCode(code: unknown): code is LedgerReasonCode {
  return typeof code === 'string' && (LEDGER_REASON_CODES as readonly string[]).includes(code);
}

/**
 * Append-only double-entry Inventory Transaction Ledger with materialized balance snapshots.
 * Mirrors PostgreSQL `inventory_transactions` (immutable trigger) + `inventory_balances`.
 */
export class LedgerService {
  private readonly transactions: InventoryTransactionRecord[] = [];
  private readonly balances = new Map<string, InventoryBalanceRecord>();
  private readonly catalogService?: CatalogService;
  private readonly warehouseService?: WarehouseService;

  constructor(deps?: { catalogService?: CatalogService; warehouseService?: WarehouseService }) {
    this.catalogService = deps?.catalogService;
    this.warehouseService = deps?.warehouseService;
  }

  /**
   * Atomically appends an immutable ledger entry and updates the materialized balance row.
   */
  recordMovement(input: RecordMovementInput): {
    transaction: InventoryTransactionRecord;
    balance: InventoryBalanceRecord;
  } {
    if (!input.variantId?.trim() || !input.warehouseId?.trim() || !input.binId?.trim()) {
      throw new LedgerError('VALIDATION_ERROR', 'variantId, warehouseId, and binId are required.', 400);
    }
    if (!input.performedBy?.trim()) {
      throw new LedgerError('VALIDATION_ERROR', 'performedBy actor ID is required.', 400);
    }
    if (!Number.isInteger(input.deltaQuantity) || input.deltaQuantity === 0) {
      throw new LedgerError('VALIDATION_ERROR', 'deltaQuantity must be a non-zero integer.', 400);
    }
    if (!isValidReasonCode(input.reasonCode)) {
      throw new LedgerError('VALIDATION_ERROR', `Invalid reasonCode "${input.reasonCode}".`, 400);
    }

    const sourceBinId = input.sourceBinId ?? (input.deltaQuantity < 0 ? input.binId : null);
    const destinationBinId = input.destinationBinId ?? (input.deltaQuantity > 0 ? input.binId : null);
    if (!sourceBinId && !destinationBinId) {
      throw new LedgerError('VALIDATION_ERROR', 'Either sourceBinId or destinationBinId must be set.', 400);
    }

    const key = balanceKey(input.variantId, input.binId);
    const existing = this.balances.get(key);
    const currentOnHand = existing?.quantityOnHand ?? 0;
    const currentReserved = existing?.quantityReserved ?? 0;
    const nextOnHand = currentOnHand + input.deltaQuantity;

    if (nextOnHand < 0) {
      throw new LedgerError(
        'INSUFFICIENT_STOCK',
        `Insufficient stock in bin. Current on-hand: ${currentOnHand}, requested delta: ${input.deltaQuantity}.`,
        409,
      );
    }
    if (nextOnHand < currentReserved) {
      throw new LedgerError(
        'RESERVED_STOCK_CONFLICT',
        `Cannot reduce on-hand (${nextOnHand}) below reserved quantity (${currentReserved}).`,
        409,
      );
    }

    const now = new Date().toISOString();
    const tx: InventoryTransactionRecord = Object.freeze({
      id: crypto.randomUUID(),
      variantId: input.variantId,
      warehouseId: input.warehouseId,
      binId: input.binId,
      sourceBinId,
      destinationBinId,
      deltaQuantity: input.deltaQuantity,
      reasonCode: input.reasonCode,
      referenceType: input.referenceType ?? null,
      referenceId: input.referenceId ?? null,
      performedBy: input.performedBy,
      notes: input.notes?.trim() ?? null,
      createdAt: now,
    });

    const updatedBalance: InventoryBalanceRecord = {
      id: existing?.id ?? crypto.randomUUID(),
      variantId: input.variantId,
      warehouseId: input.warehouseId,
      binId: input.binId,
      quantityOnHand: nextOnHand,
      quantityReserved: currentReserved,
      availableToPromise: Math.max(0, nextOnHand - currentReserved),
      updatedAt: now,
    };

    // Commit atomically (in-memory single-threaded turn)
    this.transactions.unshift(tx);
    this.balances.set(key, updatedBalance);

    return {
      transaction: tx,
      balance: { ...updatedBalance },
    };
  }

  /**
   * Manual inventory adjustment with mandatory reason code and supervisor approval gate.
   */
  adjustStock(input: AdjustStockInput): {
    transaction?: InventoryTransactionRecord;
    balance?: InventoryBalanceRecord;
    requiresApproval: boolean;
    message?: string;
  } {
    if (!input.notes?.trim()) {
      throw new LedgerError('VALIDATION_ERROR', 'Adjustment notes are required for auditing.', 400);
    }
    if (!isValidReasonCode(input.reasonCode)) {
      throw new LedgerError('VALIDATION_ERROR', `Invalid reasonCode "${input.reasonCode}".`, 400);
    }

    const needsSupervisor =
      Math.abs(input.deltaQuantity) > SUPERVISOR_APPROVAL_THRESHOLD_UNITS ||
      input.reasonCode === 'SCRAP_WRITEOFF';

    if (needsSupervisor && !input.hasSupervisorApproval) {
      return {
        requiresApproval: true,
        message: `Adjustment exceeds ${SUPERVISOR_APPROVAL_THRESHOLD_UNITS} units or is a SCRAP_WRITEOFF; supervisor approval required.`,
      };
    }

    const result = this.recordMovement({
      variantId: input.variantId,
      warehouseId: input.warehouseId,
      binId: input.binId,
      deltaQuantity: input.deltaQuantity,
      reasonCode: input.reasonCode,
      referenceType: 'MANUAL_ADJUSTMENT',
      referenceId: input.referenceId ?? `ADJ-${Date.now()}`,
      performedBy: input.performedBy,
      notes: input.notes,
    });

    return {
      ...result,
      requiresApproval: false,
    };
  }

  /**
   * Double-entry atomic bin-to-bin transfer:
   * - Appends debit leg (-quantity) on sourceBinId
   * - Appends credit leg (+quantity) on destinationBinId
   * Global sum across both legs is strictly 0.
   */
  transferStock(input: TransferStockInput): {
    debitTransaction: InventoryTransactionRecord;
    creditTransaction: InventoryTransactionRecord;
    sourceBalance: InventoryBalanceRecord;
    destinationBalance: InventoryBalanceRecord;
  } {
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new LedgerError('VALIDATION_ERROR', 'Transfer quantity must be a positive integer.', 400);
    }
    if (input.sourceBinId === input.destinationBinId) {
      throw new LedgerError('VALIDATION_ERROR', 'Source and destination bins must be different.', 400);
    }

    const refId = input.referenceId ?? `TRF-${Date.now()}`;

    // Debit source first; if it throws INSUFFICIENT_STOCK, nothing is written.
    const debit = this.recordMovement({
      variantId: input.variantId,
      warehouseId: input.warehouseId,
      binId: input.sourceBinId,
      sourceBinId: input.sourceBinId,
      destinationBinId: input.destinationBinId,
      deltaQuantity: -input.quantity,
      reasonCode: 'BIN_TRANSFER',
      referenceType: 'BIN_TRANSFER',
      referenceId: refId,
      performedBy: input.performedBy,
      notes: input.notes ?? `Transfer out to bin ${input.destinationBinId}`,
    });

    const credit = this.recordMovement({
      variantId: input.variantId,
      warehouseId: input.warehouseId,
      binId: input.destinationBinId,
      sourceBinId: input.sourceBinId,
      destinationBinId: input.destinationBinId,
      deltaQuantity: input.quantity,
      reasonCode: 'BIN_TRANSFER',
      referenceType: 'BIN_TRANSFER',
      referenceId: refId,
      performedBy: input.performedBy,
      notes: input.notes ?? `Transfer in from bin ${input.sourceBinId}`,
    });

    return {
      debitTransaction: debit.transaction,
      creditTransaction: credit.transaction,
      sourceBalance: debit.balance,
      destinationBalance: credit.balance,
    };
  }

  getBalance(variantId: string, binId: string): InventoryBalanceRecord | null {
    const found = this.balances.get(balanceKey(variantId, binId));
    return found ? { ...found } : null;
  }

  listBalances(filters?: {
    variantId?: string;
    warehouseId?: string;
    binId?: string;
    search?: string;
  }): EnrichedBalanceView[] {
    const search = filters?.search?.trim().toLowerCase() ?? '';
    const binLookup = new Map<string, string>();
    const whLookup = new Map<string, string>();

    if (this.warehouseService) {
      for (const wh of this.warehouseService.listWarehouses()) {
        whLookup.set(wh.id, wh.code);
        for (const bin of this.warehouseService.listBins(wh.id)) {
          binLookup.set(bin.id, bin.binCode);
        }
      }
    }

    return Array.from(this.balances.values())
      .filter((b) => (!filters?.variantId || b.variantId === filters.variantId))
      .filter((b) => (!filters?.warehouseId || b.warehouseId === filters.warehouseId))
      .filter((b) => (!filters?.binId || b.binId === filters.binId))
      .map((b) => {
        const variant = this.catalogService?.getVariant(b.variantId);
        return {
          ...b,
          sku: variant?.sku,
          variantTitle: variant?.title,
          binCode: binLookup.get(b.binId),
          warehouseCode: whLookup.get(b.warehouseId),
        };
      })
      .filter((b) => {
        if (!search) return true;
        return (
          (b.sku ?? '').toLowerCase().includes(search) ||
          (b.variantTitle ?? '').toLowerCase().includes(search) ||
          (b.binCode ?? '').toLowerCase().includes(search)
        );
      })
      .sort((a, b) => (a.sku ?? '').localeCompare(b.sku ?? '') || (a.binCode ?? '').localeCompare(b.binCode ?? ''));
  }

  listTransactions(filters?: {
    variantId?: string;
    binId?: string;
    reasonCode?: LedgerReasonCode;
    limit?: number;
  }): EnrichedTransactionView[] {
    const limit = Math.max(1, Math.min(500, Math.floor(filters?.limit ?? 100)));
    const binLookup = new Map<string, string>();
    if (this.warehouseService) {
      for (const wh of this.warehouseService.listWarehouses()) {
        for (const bin of this.warehouseService.listBins(wh.id)) {
          binLookup.set(bin.id, bin.binCode);
        }
      }
    }

    return this.transactions
      .filter((tx) => (!filters?.variantId || tx.variantId === filters.variantId))
      .filter((tx) => (!filters?.binId || tx.binId === filters.binId))
      .filter((tx) => (!filters?.reasonCode || tx.reasonCode === filters.reasonCode))
      .slice(0, limit)
      .map((tx) =>
        Object.freeze({
          ...tx,
          sku: this.catalogService?.getVariant(tx.variantId)?.sku,
          binCode: binLookup.get(tx.binId),
          sourceBinCode: tx.sourceBinId ? binLookup.get(tx.sourceBinId) ?? null : null,
          destinationBinCode: tx.destinationBinId ? binLookup.get(tx.destinationBinId) ?? null : null,
        }),
      );
  }

  /**
   * Reconciles materialized `inventory_balances` against raw `SUM(delta_quantity)` in `inventory_transactions`.
   */
  reconcileBalances(): ReconciliationResult {
    const ledgerSums = new Map<string, { variantId: string; binId: string; sum: number }>();

    for (const tx of this.transactions) {
      const key = balanceKey(tx.variantId, tx.binId);
      const existing = ledgerSums.get(key);
      if (existing) {
        existing.sum += tx.deltaQuantity;
      } else {
        ledgerSums.set(key, { variantId: tx.variantId, binId: tx.binId, sum: tx.deltaQuantity });
      }
    }

    const allKeys = new Set([...ledgerSums.keys(), ...this.balances.keys()]);
    const mismatches: ReconciliationResult['mismatches'] = [];

    for (const key of allKeys) {
      const ledgerEntry = ledgerSums.get(key);
      const balEntry = this.balances.get(key);
      const sum = ledgerEntry?.sum ?? 0;
      const onHand = balEntry?.quantityOnHand ?? 0;

      if (sum !== onHand) {
        mismatches.push({
          variantId: ledgerEntry?.variantId ?? balEntry!.variantId,
          binId: ledgerEntry?.binId ?? balEntry!.binId,
          ledgerSum: sum,
          materializedOnHand: onHand,
          delta: onHand - sum,
        });
      }
    }

    return {
      balanced: mismatches.length === 0,
      checkedBuckets: allKeys.size,
      totalTransactions: this.transactions.length,
      mismatches,
    };
  }
}

export function seedDefaultInventory(
  ledger: LedgerService,
  catalog: CatalogService,
  warehouseService: WarehouseService,
): LedgerService {
  const warehouses = warehouseService.listWarehouses();
  if (warehouses.length === 0) return ledger;

  const wh = warehouses[0];
  const pickBins = warehouseService.listBins(wh.id, { zone: 'A', pickableOnly: true });
  const products = catalog.listProducts({ limit: 20 }).items;
  const variants = products.flatMap((p) => p.variants).filter((v) => !v.isBundle);

  const seedQuantities = [45, 60, 32, 80];

  for (let i = 0; i < variants.length && i < pickBins.length; i++) {
    const qty = seedQuantities[i % seedQuantities.length];
    ledger.recordMovement({
      variantId: variants[i].id,
      warehouseId: wh.id,
      binId: pickBins[i].id,
      destinationBinId: pickBins[i].id,
      deltaQuantity: qty,
      reasonCode: 'PO_RECEIPT',
      referenceType: 'PURCHASE_ORDER',
      referenceId: 'PO-SEED-001',
      performedBy: 'system-seed',
      notes: 'Initial baseline stock receipt',
    });
  }

  return ledger;
}
