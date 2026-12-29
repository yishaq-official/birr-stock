import crypto from 'node:crypto';
import { CatalogError } from '../catalog/catalog.service.ts';

export interface WarehouseRecord {
  id: string;
  code: string;
  name: string;
  address: {
    street: string;
    city: string;
    country: string;
    postalCode?: string;
  };
  isActive: boolean;
  createdAt: string;
}

export interface WarehouseBinRecord {
  id: string;
  warehouseId: string;
  zone: string;
  aisle: string;
  rack: string;
  shelf: string;
  binCode: string;
  isPickable: boolean;
  isDock: boolean;
  isQuarantine: boolean;
  isDamaged: boolean;
  temperatureControlled: boolean;
  maxWeightGrams: number | null;
  pickPriority: number;
  createdAt: string;
}

export interface CreateWarehouseInput {
  code: string;
  name: string;
  address: WarehouseRecord['address'];
}

export interface BulkGenerateBinsInput {
  warehouseId: string;
  zone: string;
  aisleStart: number;
  aisleEnd: number;
  racksPerAisle: number;
  shelvesPerRack: number;
  binsPerShelf: number;
  isPickable?: boolean;
  isDock?: boolean;
  isQuarantine?: boolean;
  isDamaged?: boolean;
  temperatureControlled?: boolean;
  maxWeightGrams?: number | null;
}

export interface BinTreeNode {
  warehouse: WarehouseRecord;
  totalBins: number;
  zones: Array<{
    zone: string;
    aisles: Array<{
      aisle: string;
      racks: Array<{
        rack: string;
        shelves: Array<{
          shelf: string;
          bins: WarehouseBinRecord[];
        }>;
      }>;
    }>;
  }>;
}

function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export class WarehouseService {
  private readonly warehouses = new Map<string, WarehouseRecord>();
  private readonly warehousesByCode = new Map<string, string>();
  private readonly bins = new Map<string, WarehouseBinRecord>();
  private readonly binByCode = new Map<string, string>();
  private readonly binsByWarehouse = new Map<string, string[]>();

  createWarehouse(input: CreateWarehouseInput): WarehouseRecord {
    const code = input.code?.trim().toUpperCase();
    const name = input.name?.trim();
    if (!code || !name) {
      throw new CatalogError('VALIDATION_ERROR', 'Warehouse code and name are required.', 400);
    }
    if (this.warehousesByCode.has(code)) {
      throw new CatalogError('CONFLICT', `Warehouse code "${code}" already exists.`, 409);
    }

    const record: WarehouseRecord = {
      id: crypto.randomUUID(),
      code,
      name,
      address: input.address,
      isActive: true,
      createdAt: new Date().toISOString(),
    };

    this.warehouses.set(record.id, record);
    this.warehousesByCode.set(code, record.id);
    this.binsByWarehouse.set(record.id, []);
    return { ...record };
  }

  listWarehouses(): WarehouseRecord[] {
    return Array.from(this.warehouses.values()).map((w) => ({ ...w }));
  }

  getWarehouse(warehouseId: string): WarehouseRecord | null {
    const found = this.warehouses.get(warehouseId);
    return found ? { ...found } : null;
  }

  lookupBinByCode(binCode: string): WarehouseBinRecord | null {
    const id = this.binByCode.get(binCode.trim().toUpperCase());
    if (!id) return null;
    const bin = this.bins.get(id);
    return bin ? { ...bin } : null;
  }

  /**
   * Generates bin coordinates in S-shape pick order:
   * Format: `<WH_CODE>-Z<ZONE>-A<AA>-R<RR>-S<SS>-B<BB>`
   * Even aisles reverse rack ordering so pickers minimize backtracking.
   */
  generateBinsBulk(input: BulkGenerateBinsInput): { created: number; skipped: number; bins: WarehouseBinRecord[] } {
    const warehouse = this.warehouses.get(input.warehouseId);
    if (!warehouse) {
      throw new CatalogError('NOT_FOUND', `Warehouse ${input.warehouseId} not found.`, 404);
    }

    const zone = input.zone?.trim().toUpperCase();
    if (!zone) {
      throw new CatalogError('VALIDATION_ERROR', 'Zone identifier is required.', 400);
    }

    if (
      input.aisleStart < 1 ||
      input.aisleEnd < input.aisleStart ||
      input.racksPerAisle < 1 ||
      input.shelvesPerRack < 1 ||
      input.binsPerShelf < 1
    ) {
      throw new CatalogError('VALIDATION_ERROR', 'Invalid range parameters for bulk bin generation.', 400);
    }

    const estimated =
      (input.aisleEnd - input.aisleStart + 1) *
      input.racksPerAisle *
      input.shelvesPerRack *
      input.binsPerShelf;
    if (estimated > 5000) {
      throw new CatalogError('VALIDATION_ERROR', 'Bulk generation capped at 5,000 bins per call.', 400);
    }

    const createdBins: WarehouseBinRecord[] = [];
    let skipped = 0;
    const existingList = this.binsByWarehouse.get(warehouse.id) ?? [];
    const now = new Date().toISOString();

    for (let aisleNum = input.aisleStart; aisleNum <= input.aisleEnd; aisleNum++) {
      const aisleLabel = `A${pad2(aisleNum)}`;
      const isEvenAisle = aisleNum % 2 === 0;

      for (let rackStep = 0; rackStep < input.racksPerAisle; rackStep++) {
        const rackNum = isEvenAisle ? input.racksPerAisle - rackStep : rackStep + 1;
        const rackLabel = `R${pad2(rackNum)}`;

        for (let shelfNum = 1; shelfNum <= input.shelvesPerRack; shelfNum++) {
          const shelfLabel = `S${pad2(shelfNum)}`;

          for (let binNum = 1; binNum <= input.binsPerShelf; binNum++) {
            const binCode = `${warehouse.code}-Z${zone}-${aisleLabel}-${rackLabel}-${shelfLabel}-B${pad2(binNum)}`;
            if (this.binByCode.has(binCode)) {
              skipped++;
              continue;
            }

            const pickPriority =
              aisleNum * 10000 +
              rackStep * 100 +
              shelfNum * 10 +
              binNum;

            const record: WarehouseBinRecord = {
              id: crypto.randomUUID(),
              warehouseId: warehouse.id,
              zone: `Z${zone}`,
              aisle: aisleLabel,
              rack: rackLabel,
              shelf: shelfLabel,
              binCode,
              isPickable: input.isPickable ?? true,
              isDock: input.isDock ?? false,
              isQuarantine: input.isQuarantine ?? false,
              isDamaged: input.isDamaged ?? false,
              temperatureControlled: input.temperatureControlled ?? false,
              maxWeightGrams: input.maxWeightGrams ?? null,
              pickPriority,
              createdAt: now,
            };

            this.bins.set(record.id, record);
            this.binByCode.set(binCode, record.id);
            existingList.push(record.id);
            createdBins.push({ ...record });
          }
        }
      }
    }

    this.binsByWarehouse.set(warehouse.id, existingList);
    return { created: createdBins.length, skipped, bins: createdBins };
  }

  listBins(warehouseId: string, filter?: { zone?: string; pickableOnly?: boolean; search?: string }): WarehouseBinRecord[] {
    if (!this.warehouses.has(warehouseId)) {
      throw new CatalogError('NOT_FOUND', `Warehouse ${warehouseId} not found.`, 404);
    }
    const ids = this.binsByWarehouse.get(warehouseId) ?? [];
    const zoneFilter = filter?.zone?.trim().toUpperCase();
    const search = filter?.search?.trim().toUpperCase();

    return ids
      .map((id) => this.bins.get(id))
      .filter((b): b is WarehouseBinRecord => Boolean(b))
      .filter((b) => (!zoneFilter || b.zone === zoneFilter || b.zone === `Z${zoneFilter}`))
      .filter((b) => (!filter?.pickableOnly || (b.isPickable && !b.isQuarantine && !b.isDamaged)))
      .filter((b) => (!search || b.binCode.includes(search)))
      .sort((a, b) => a.zone.localeCompare(b.zone) || a.pickPriority - b.pickPriority)
      .map((b) => ({ ...b }));
  }

  getWarehouseTree(warehouseId: string): BinTreeNode {
    const warehouse = this.warehouses.get(warehouseId);
    if (!warehouse) {
      throw new CatalogError('NOT_FOUND', `Warehouse ${warehouseId} not found.`, 404);
    }

    const bins = this.listBins(warehouseId);
    const zoneMap = new Map<string, Map<string, Map<string, Map<string, WarehouseBinRecord[]>>>>();

    for (const bin of bins) {
      if (!zoneMap.has(bin.zone)) zoneMap.set(bin.zone, new Map());
      const aisleMap = zoneMap.get(bin.zone)!;
      if (!aisleMap.has(bin.aisle)) aisleMap.set(bin.aisle, new Map());
      const rackMap = aisleMap.get(bin.aisle)!;
      if (!rackMap.has(bin.rack)) rackMap.set(bin.rack, new Map());
      const shelfMap = rackMap.get(bin.rack)!;
      if (!shelfMap.has(bin.shelf)) shelfMap.set(bin.shelf, []);
      shelfMap.get(bin.shelf)!.push(bin);
    }

    const zones = Array.from(zoneMap.entries()).map(([zone, aisleMap]) => ({
      zone,
      aisles: Array.from(aisleMap.entries()).map(([aisle, rackMap]) => ({
        aisle,
        racks: Array.from(rackMap.entries()).map(([rack, shelfMap]) => ({
          rack,
          shelves: Array.from(shelfMap.entries()).map(([shelf, shelfBins]) => ({
            shelf,
            bins: shelfBins,
          })),
        })),
      })),
    }));

    return {
      warehouse: { ...warehouse },
      totalBins: bins.length,
      zones,
    };
  }
}

export function seedDefaultWarehouse(warehouseService: WarehouseService): WarehouseService {
  const wh = warehouseService.createWarehouse({
    code: 'WH1',
    name: 'Addis Main Fulfillment Center',
    address: {
      street: 'Bole Sub-City Logistics Park',
      city: 'Addis Ababa',
      country: 'ET',
      postalCode: '1000',
    },
  });

  // Zone A: 10 aisles x 5 racks x 5 shelves x 2 bins = 500 pickable bins
  warehouseService.generateBinsBulk({
    warehouseId: wh.id,
    zone: 'A',
    aisleStart: 1,
    aisleEnd: 10,
    racksPerAisle: 5,
    shelvesPerRack: 5,
    binsPerShelf: 2,
    isPickable: true,
    maxWeightGrams: 25_000,
  });

  // Receiving Dock & Quarantine Holding Zones
  warehouseService.generateBinsBulk({
    warehouseId: wh.id,
    zone: 'DOCK',
    aisleStart: 1,
    aisleEnd: 1,
    racksPerAisle: 1,
    shelvesPerRack: 1,
    binsPerShelf: 4,
    isPickable: false,
    isDock: true,
  });

  warehouseService.generateBinsBulk({
    warehouseId: wh.id,
    zone: 'QC',
    aisleStart: 1,
    aisleEnd: 1,
    racksPerAisle: 1,
    shelvesPerRack: 2,
    binsPerShelf: 2,
    isPickable: false,
    isQuarantine: true,
  });

  return warehouseService;
}
