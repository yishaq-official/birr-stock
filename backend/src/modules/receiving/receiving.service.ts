import crypto from 'node:crypto';
import type { CatalogService } from '../catalog/catalog.service.ts';
import type { WarehouseService } from '../warehouse/warehouse.service.ts';
import type { LedgerService } from '../inventory/ledger.service.ts';

export const PO_STATUSES = [
  'DRAFT',
  'PENDING_APPROVAL',
  'ISSUED',
  'PARTIAL_RECEIVED',
  'FULLY_RECEIVED',
  'CLOSED',
] as const;

export type PoStatus = (typeof PO_STATUSES)[number];
export type LandedCostType = 'FREIGHT' | 'CUSTOMS' | 'DUTIES' | 'INSURANCE';
export type AllocationMethod = 'VALUE' | 'WEIGHT' | 'QUANTITY';

export const PO_APPROVAL_THRESHOLD_CENTS = 1_000_000; // $10,000.00

const ALLOWED_TRANSITIONS: Record<PoStatus, readonly PoStatus[]> = {
  DRAFT: ['PENDING_APPROVAL', 'ISSUED'],
  PENDING_APPROVAL: ['ISSUED', 'DRAFT'],
  ISSUED: ['PARTIAL_RECEIVED', 'FULLY_RECEIVED'],
  PARTIAL_RECEIVED: ['PARTIAL_RECEIVED', 'FULLY_RECEIVED'],
  FULLY_RECEIVED: ['CLOSED'],
  CLOSED: [],
};

export interface VendorRecord {
  id: string;
  code: string;
  name: string;
  contactEmail: string | null;
  leadTimeDays: number;
  isActive: boolean;
  createdAt: string;
}

export interface DamageAttachmentRecord {
  id: string;
  poLineId: string;
  photoUrl: string;
  notes: string | null;
  uploadedBy: string;
  createdAt: string;
}

export interface PurchaseOrderLineRecord {
  id: string;
  poId: string;
  variantId: string;
  sku: string;
  variantTitle: string;
  weightGrams: number;
  quantityOrdered: number;
  quantityReceived: number;
  quantityDamaged: number;
  unitCostCents: number;
  allocatedLandedCostPerUnitCents: number;
  damageAttachments: DamageAttachmentRecord[];
}

export interface LandedCostRecord {
  id: string;
  poId: string;
  costType: LandedCostType;
  amountCents: number;
  allocationMethod: AllocationMethod;
  notes: string | null;
  createdAt: string;
}

export interface PurchaseOrderRecord {
  id: string;
  poNumber: string;
  vendorId: string;
  vendorName: string;
  warehouseId: string;
  warehouseCode: string;
  status: PoStatus;
  totalCostCents: number;
  expectedDate: string | null;
  approvedBy: string | null;
  createdBy: string;
  notes: string | null;
  lines: PurchaseOrderLineRecord[];
  landedCosts: LandedCostRecord[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateVendorInput {
  code: string;
  name: string;
  contactEmail?: string | null;
  leadTimeDays?: number;
}

export interface CreatePoInput {
  vendorId: string;
  warehouseId: string;
  expectedDate?: string | null;
  notes?: string | null;
  createdBy: string;
  lines: Array<{
    variantId: string;
    quantityOrdered: number;
    unitCostCents: number;
  }>;
}

export interface ScanReceiveInput {
  poId: string;
  scannedBarcode: string;
  quantityReceived: number;
  damageFlag?: boolean;
  damageNotes?: string | null;
  damagePhotoUrl?: string | null;
  performedBy: string;
}

export interface ApplyLandedCostInput {
  poId: string;
  costType: LandedCostType;
  amountCents: number;
  allocationMethod: AllocationMethod;
  notes?: string | null;
}

export class ReceivingError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

export class ReceivingService {
  private readonly vendors = new Map<string, VendorRecord>();
  private readonly vendorByCode = new Map<string, string>();
  private readonly purchaseOrders = new Map<string, PurchaseOrderRecord>();
  private poSequence = 1001;
  private readonly catalogService: CatalogService;
  private readonly warehouseService: WarehouseService;
  private readonly ledgerService: LedgerService;

  constructor(deps: {
    catalogService: CatalogService;
    warehouseService: WarehouseService;
    ledgerService: LedgerService;
  }) {
    this.catalogService = deps.catalogService;
    this.warehouseService = deps.warehouseService;
    this.ledgerService = deps.ledgerService;
  }

  // ---- Vendors ----
  createVendor(input: CreateVendorInput): VendorRecord {
    const code = input.code?.trim().toUpperCase();
    const name = input.name?.trim();
    if (!code || !name) {
      throw new ReceivingError('VALIDATION_ERROR', 'Vendor code and name are required.', 400);
    }
    if (this.vendorByCode.has(code)) {
      throw new ReceivingError('CONFLICT', `Vendor code "${code}" already exists.`, 409);
    }
    const vendor: VendorRecord = {
      id: crypto.randomUUID(),
      code,
      name,
      contactEmail: input.contactEmail?.trim() ?? null,
      leadTimeDays: Math.max(1, Math.round(input.leadTimeDays ?? 7)),
      isActive: true,
      createdAt: new Date().toISOString(),
    };
    this.vendors.set(vendor.id, vendor);
    this.vendorByCode.set(code, vendor.id);
    return { ...vendor };
  }

  listVendors(): VendorRecord[] {
    return Array.from(this.vendors.values()).map((v) => ({ ...v }));
  }

  // ---- Purchase Orders ----
  createPurchaseOrder(input: CreatePoInput): PurchaseOrderRecord {
    const vendor = this.vendors.get(input.vendorId);
    if (!vendor) {
      throw new ReceivingError('NOT_FOUND', `Vendor ${input.vendorId} not found.`, 404);
    }
    const warehouse = this.warehouseService.getWarehouse(input.warehouseId);
    if (!warehouse) {
      throw new ReceivingError('NOT_FOUND', `Warehouse ${input.warehouseId} not found.`, 404);
    }
    if (!input.lines?.length) {
      throw new ReceivingError('VALIDATION_ERROR', 'At least one PO line item is required.', 400);
    }

    const poId = crypto.randomUUID();
    const now = new Date().toISOString();
    const lines: PurchaseOrderLineRecord[] = input.lines.map((line) => {
      const variant = this.catalogService.getVariant(line.variantId);
      if (!variant) {
        throw new ReceivingError('NOT_FOUND', `Variant ${line.variantId} not found.`, 404);
      }
      if (!Number.isInteger(line.quantityOrdered) || line.quantityOrdered <= 0) {
        throw new ReceivingError('VALIDATION_ERROR', 'quantityOrdered must be a positive integer.', 400);
      }
      if (!Number.isFinite(line.unitCostCents) || line.unitCostCents < 0) {
        throw new ReceivingError('VALIDATION_ERROR', 'unitCostCents must be non-negative.', 400);
      }
      return {
        id: crypto.randomUUID(),
        poId,
        variantId: variant.id,
        sku: variant.sku,
        variantTitle: variant.title,
        weightGrams: variant.weightGrams,
        quantityOrdered: line.quantityOrdered,
        quantityReceived: 0,
        quantityDamaged: 0,
        unitCostCents: Math.round(line.unitCostCents),
        allocatedLandedCostPerUnitCents: 0,
        damageAttachments: [],
      };
    });

    const totalCostCents = lines.reduce((sum, l) => sum + l.quantityOrdered * l.unitCostCents, 0);
    const po: PurchaseOrderRecord = {
      id: poId,
      poNumber: `PO-2026-${this.poSequence++}`,
      vendorId: vendor.id,
      vendorName: vendor.name,
      warehouseId: warehouse.id,
      warehouseCode: warehouse.code,
      status: 'DRAFT',
      totalCostCents,
      expectedDate: input.expectedDate ?? null,
      approvedBy: null,
      createdBy: input.createdBy,
      notes: input.notes?.trim() ?? null,
      lines,
      landedCosts: [],
      createdAt: now,
      updatedAt: now,
    };

    this.purchaseOrders.set(po.id, po);
    return structuredClone(po);
  }

  listPurchaseOrders(status?: PoStatus): PurchaseOrderRecord[] {
    return Array.from(this.purchaseOrders.values())
      .filter((po) => !status || po.status === status)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((po) => structuredClone(po));
  }

  getPurchaseOrder(poId: string): PurchaseOrderRecord | null {
    const found = this.purchaseOrders.get(poId);
    return found ? structuredClone(found) : null;
  }

  transitionStatus(
    poId: string,
    targetStatus: PoStatus,
    actor: { id: string; canApprove: boolean },
  ): PurchaseOrderRecord {
    const po = this.purchaseOrders.get(poId);
    if (!po) {
      throw new ReceivingError('NOT_FOUND', `Purchase order ${poId} not found.`, 404);
    }

    const allowed = ALLOWED_TRANSITIONS[po.status];
    if (!allowed.includes(targetStatus)) {
      throw new ReceivingError(
        'INVALID_STATE_TRANSITION',
        `Cannot transition PO from ${po.status} to ${targetStatus}.`,
        409,
      );
    }

    // Enforce $10,000 approval threshold when moving to ISSUED
    if (targetStatus === 'ISSUED' && po.totalCostCents > PO_APPROVAL_THRESHOLD_CENTS) {
      if (po.status === 'DRAFT' || !actor.canApprove) {
        throw new ReceivingError(
          'APPROVAL_REQUIRED',
          `PO total ($${(po.totalCostCents / 100).toFixed(2)}) exceeds $10,000 threshold; submit to PENDING_APPROVAL and approve with an authorized role.`,
          403,
        );
      }
      po.approvedBy = actor.id;
    }

    po.status = targetStatus;
    po.updatedAt = new Date().toISOString();
    return structuredClone(po);
  }

  // ---- Dock Receiving & Damage Handling ----
  scanReceive(input: ScanReceiveInput): {
    po: PurchaseOrderRecord;
    line: PurchaseOrderLineRecord;
    binCode: string;
    quarantined: boolean;
  } {
    const po = this.purchaseOrders.get(input.poId);
    if (!po) {
      throw new ReceivingError('NOT_FOUND', `Purchase order ${input.poId} not found.`, 404);
    }
    if (po.status !== 'ISSUED' && po.status !== 'PARTIAL_RECEIVED') {
      throw new ReceivingError(
        'INVALID_STATE_TRANSITION',
        `PO ${po.poNumber} must be ISSUED or PARTIAL_RECEIVED to scan deliveries (current: ${po.status}).`,
        409,
      );
    }
    if (!Number.isInteger(input.quantityReceived) || input.quantityReceived <= 0) {
      throw new ReceivingError('VALIDATION_ERROR', 'quantityReceived must be a positive integer.', 400);
    }

    const lookup = this.catalogService.lookupByBarcode(input.scannedBarcode);
    if (!lookup) {
      throw new ReceivingError('NOT_FOUND', `Unrecognized barcode "${input.scannedBarcode}".`, 404);
    }

    const line = po.lines.find((l) => l.variantId === lookup.variant.id);
    if (!line) {
      throw new ReceivingError(
        'UNEXPECTED_ITEM',
        `SKU "${lookup.variant.sku}" is not listed on PO ${po.poNumber}.`,
        409,
      );
    }

    const totalAccounted = line.quantityReceived + line.quantityDamaged + input.quantityReceived;
    if (totalAccounted > line.quantityOrdered) {
      throw new ReceivingError(
        'OVER_RECEIVE_NOT_ALLOWED',
        `Receiving ${input.quantityReceived} units exceeds expected balance (${line.quantityOrdered - line.quantityReceived - line.quantityDamaged} remaining).`,
        409,
      );
    }

    const allBins = this.warehouseService.listBins(po.warehouseId);
    const targetBin = input.damageFlag
      ? allBins.find((b) => b.isQuarantine || b.isDamaged)
      : allBins.find((b) => b.isDock);

    if (!targetBin) {
      throw new ReceivingError(
        'MISSING_BIN',
        `No ${input.damageFlag ? 'quarantine' : 'dock receiving'} bin configured in warehouse ${po.warehouseCode}.`,
        500,
      );
    }

    // Record immutable ledger entry
    this.ledgerService.recordMovement({
      variantId: line.variantId,
      warehouseId: po.warehouseId,
      binId: targetBin.id,
      destinationBinId: targetBin.id,
      deltaQuantity: input.quantityReceived,
      reasonCode: 'PO_RECEIPT',
      referenceType: 'PURCHASE_ORDER',
      referenceId: po.poNumber,
      performedBy: input.performedBy,
      notes: input.damageFlag
        ? `DAMAGED_QUARANTINE: ${input.damageNotes || 'Flagged damaged at dock'}`
        : `Dock receiving for ${po.poNumber}`,
    });

    if (input.damageFlag) {
      line.quantityDamaged += input.quantityReceived;
      if (input.damagePhotoUrl) {
        line.damageAttachments.push({
          id: crypto.randomUUID(),
          poLineId: line.id,
          photoUrl: input.damagePhotoUrl,
          notes: input.damageNotes ?? null,
          uploadedBy: input.performedBy,
          createdAt: new Date().toISOString(),
        });
      }
    } else {
      line.quantityReceived += input.quantityReceived;
    }

    const allComplete = po.lines.every(
      (l) => l.quantityReceived + l.quantityDamaged >= l.quantityOrdered,
    );
    po.status = allComplete ? 'FULLY_RECEIVED' : 'PARTIAL_RECEIVED';
    po.updatedAt = new Date().toISOString();

    return {
      po: structuredClone(po),
      line: structuredClone(line),
      binCode: targetBin.binCode,
      quarantined: Boolean(input.damageFlag),
    };
  }

  attachDamagePhoto(input: {
    poId: string;
    poLineId: string;
    photoUrl: string;
    notes?: string | null;
    uploadedBy: string;
  }): DamageAttachmentRecord {
    const po = this.purchaseOrders.get(input.poId);
    if (!po) {
      throw new ReceivingError('NOT_FOUND', `Purchase order ${input.poId} not found.`, 404);
    }
    const line = po.lines.find((l) => l.id === input.poLineId);
    if (!line) {
      throw new ReceivingError('NOT_FOUND', `PO line ${input.poLineId} not found.`, 404);
    }
    const photoUrl = input.photoUrl?.trim();
    if (!photoUrl || (!photoUrl.startsWith('http://') && !photoUrl.startsWith('https://') && !photoUrl.startsWith('data:image/'))) {
      throw new ReceivingError('VALIDATION_ERROR', 'Valid image URL or data URI is required.', 400);
    }
    const attachment: DamageAttachmentRecord = {
      id: crypto.randomUUID(),
      poLineId: line.id,
      photoUrl,
      notes: input.notes?.trim() ?? null,
      uploadedBy: input.uploadedBy,
      createdAt: new Date().toISOString(),
    };
    line.damageAttachments.push(attachment);
    po.updatedAt = new Date().toISOString();
    return { ...attachment };
  }

  // ---- Landed Cost Pro-Rata Allocation ----
  applyLandedCost(input: ApplyLandedCostInput): {
    po: PurchaseOrderRecord;
    landedCost: LandedCostRecord;
    allocations: Array<{ variantId: string; sku: string; addedPerUnitCents: number; newUnitCostCents: number }>;
  } {
    const po = this.purchaseOrders.get(input.poId);
    if (!po) {
      throw new ReceivingError('NOT_FOUND', `Purchase order ${input.poId} not found.`, 404);
    }
    if (!Number.isInteger(input.amountCents) || input.amountCents <= 0) {
      throw new ReceivingError('VALIDATION_ERROR', 'amountCents must be a positive integer.', 400);
    }

    const activeLines = po.lines.map((line) => ({
      line,
      units: line.quantityReceived > 0 ? line.quantityReceived : line.quantityOrdered,
    }));

    const basisWeight = (entry: { line: PurchaseOrderLineRecord; units: number }): number => {
      if (input.allocationMethod === 'WEIGHT') {
        return Math.max(1, entry.line.weightGrams) * entry.units;
      }
      if (input.allocationMethod === 'VALUE') {
        return Math.max(1, entry.line.unitCostCents) * entry.units;
      }
      return entry.units;
    };

    const totalBasis = activeLines.reduce((sum, entry) => sum + basisWeight(entry), 0);
    const landedCost: LandedCostRecord = {
      id: crypto.randomUUID(),
      poId: po.id,
      costType: input.costType,
      amountCents: input.amountCents,
      allocationMethod: input.allocationMethod,
      notes: input.notes?.trim() ?? null,
      createdAt: new Date().toISOString(),
    };
    po.landedCosts.push(landedCost);

    const allocations = activeLines.map((entry) => {
      const shareRatio = basisWeight(entry) / totalBasis;
      const lineShareCents = input.amountCents * shareRatio;
      const addedPerUnitCents = Math.round(lineShareCents / entry.units);

      entry.line.allocatedLandedCostPerUnitCents += addedPerUnitCents;
      const newUnitCostCents = entry.line.unitCostCents + entry.line.allocatedLandedCostPerUnitCents;
      this.catalogService.updateVariantUnitCost(entry.line.variantId, newUnitCostCents);

      return {
        variantId: entry.line.variantId,
        sku: entry.line.sku,
        addedPerUnitCents,
        newUnitCostCents,
      };
    });

    po.updatedAt = new Date().toISOString();
    return {
      po: structuredClone(po),
      landedCost: { ...landedCost },
      allocations,
    };
  }
}

export function seedDefaultReceiving(
  receiving: ReceivingService,
  catalog: CatalogService,
  warehouseService: WarehouseService,
): ReceivingService {
  const vendor = receiving.createVendor({
    code: 'VND-ETH-TEXTILES',
    name: 'Abyssinia Apparel & Supplies Ltd.',
    contactEmail: 'dispatch@abyssinia-apparel.example',
    leadTimeDays: 5,
  });

  const wh = warehouseService.listWarehouses()[0];
  const products = catalog.listProducts({ limit: 10 }).items;
  const variants = products.flatMap((p) => p.variants).filter((v) => !v.isBundle);

  if (wh && variants.length >= 2) {
    const po = receiving.createPurchaseOrder({
      vendorId: vendor.id,
      warehouseId: wh.id,
      expectedDate: '2026-12-30',
      notes: 'Q4 replenishment shipment',
      createdBy: 'system-seed',
      lines: [
        { variantId: variants[0].id, quantityOrdered: 10, unitCostCents: 1850 },
        { variantId: variants[1].id, quantityOrdered: 15, unitCostCents: 1850 },
      ],
    });
    receiving.transitionStatus(po.id, 'ISSUED', { id: 'system-seed', canApprove: true });
  }

  return receiving;
}
