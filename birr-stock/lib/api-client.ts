/**
 * BirrStock Unified API Client
 * Connects Next.js frontend to the Node.js backend.
 */

const API_BASE_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000/api/v1';

export interface ApiResponse<T> {
  data?: T;
  error?: string;
  status: number;
}

export interface ProductBarcode {
  id: string;
  variantId: string;
  barcode: string;
  barcodeType: 'UPC' | 'EAN' | 'CODE128' | 'QR';
  isPrimary: boolean;
}

export interface BundleComponentView {
  componentVariantId: string;
  componentSku: string;
  componentTitle: string;
  quantityMultiplier: number;
}

export interface ProductVariantView {
  id: string;
  productId: string;
  sku: string;
  title: string;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  dimWeightGrams: number;
  unitCostCents: number;
  isBundle: boolean;
  isActive: boolean;
  barcodes: ProductBarcode[];
  bundleComponents: BundleComponentView[];
}

export interface ProductView {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  isActive: boolean;
  variants: ProductVariantView[];
}

export interface PaginatedProductsResponse {
  items: ProductView[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
}

export interface WarehouseView {
  id: string;
  code: string;
  name: string;
  address: { street: string; city: string; country: string; postalCode?: string };
  isActive: boolean;
}

export interface WarehouseBinView {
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
}

export interface WarehouseTreeView {
  warehouse: WarehouseView;
  totalBins: number;
  zones: Array<{
    zone: string;
    aisles: Array<{
      aisle: string;
      racks: Array<{
        rack: string;
        shelves: Array<{
          shelf: string;
          bins: WarehouseBinView[];
        }>;
      }>;
    }>;
  }>;
}

export type LedgerReasonCode =
  | 'PO_RECEIPT'
  | 'BIN_TRANSFER'
  | 'ORDER_PICK'
  | 'CYCLE_COUNT_ADJUST'
  | 'RMA_RESTOCK'
  | 'SCRAP_WRITEOFF'
  | 'MANUAL_ADJUST';

export interface InventoryBalanceView {
  id: string;
  variantId: string;
  warehouseId: string;
  binId: string;
  quantityOnHand: number;
  quantityReserved: number;
  availableToPromise: number;
  updatedAt: string;
  sku?: string;
  variantTitle?: string;
  binCode?: string;
  warehouseCode?: string;
}

export interface InventoryTransactionView {
  id: string;
  variantId: string;
  warehouseId: string;
  binId: string;
  sourceBinId: string | null;
  destinationBinId: string | null;
  deltaQuantity: number;
  reasonCode: LedgerReasonCode;
  referenceType: string | null;
  referenceId: string | null;
  performedBy: string;
  notes: string | null;
  createdAt: string;
  sku?: string;
  binCode?: string;
  sourceBinCode?: string | null;
  destinationBinCode?: string | null;
}

export interface ReconciliationResultView {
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

export type PoStatus =
  | 'DRAFT'
  | 'PENDING_APPROVAL'
  | 'ISSUED'
  | 'PARTIAL_RECEIVED'
  | 'FULLY_RECEIVED'
  | 'CLOSED';

export interface PurchaseOrderLineView {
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
  damageAttachments: Array<{
    id: string;
    photoUrl: string;
    notes: string | null;
    createdAt: string;
  }>;
}

export interface PurchaseOrderView {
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
  notes: string | null;
  lines: PurchaseOrderLineView[];
  landedCosts: Array<{
    id: string;
    costType: 'FREIGHT' | 'CUSTOMS' | 'DUTIES' | 'INSURANCE';
    amountCents: number;
    allocationMethod: 'VALUE' | 'WEIGHT' | 'QUANTITY';
  }>;
}

export async function apiClient<T>(
  endpoint: string,
  options: RequestInit = {}
): Promise<ApiResponse<T>> {
  const url = `${API_BASE_URL}${endpoint.startsWith('/') ? endpoint : `/${endpoint}`}`;

  const headers = {
    'Content-Type': 'application/json',
    ...(options.headers || {}),
  };

  try {
    const response = await fetch(url, {
      credentials: 'include',
      ...options,
      headers,
    });

    const data = await response.json().catch(() => null);

    return {
      data: response.ok ? data : undefined,
      error: response.ok ? undefined : data?.message || response.statusText,
      status: response.status,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Network error';
    return {
      error: message,
      status: 503,
    };
  }
}

export const api = {
  health: () => apiClient<{ status: string; version: string }>('/health'),
  systemInfo: () => apiClient<unknown>('/system/info'),

  // Phase 2: Catalog & Multi-Barcode Registry
  listProducts: (params?: { page?: number; limit?: number; q?: string; category?: string }) => {
    const sp = new URLSearchParams();
    if (params?.page) sp.set('page', String(params.page));
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.q) sp.set('q', params.q);
    if (params?.category) sp.set('category', params.category);
    const qs = sp.toString();
    return apiClient<PaginatedProductsResponse>(`/products${qs ? `?${qs}` : ''}`);
  },
  lookupBarcode: (code: string) =>
    apiClient<{ data: { barcode: ProductBarcode; variant: ProductVariantView; product: ProductView } }>(
      `/barcodes/lookup?code=${encodeURIComponent(code)}`
    ),
  attachBarcode: (payload: {
    variantId: string;
    barcode: string;
    barcodeType: ProductBarcode['barcodeType'];
    isPrimary?: boolean;
  }) =>
    apiClient<{ data: ProductBarcode }>('/barcodes', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Phase 2: Warehouses & Bin Hierarchy
  listWarehouses: () => apiClient<{ data: WarehouseView[]; total: number }>('/warehouses'),
  getWarehouseTree: (warehouseId: string) =>
    apiClient<{ data: WarehouseTreeView }>(`/warehouses/${encodeURIComponent(warehouseId)}/tree`),
  generateBinsBulk: (
    warehouseId: string,
    payload: {
      zone: string;
      aisleStart: number;
      aisleEnd: number;
      racksPerAisle: number;
      shelvesPerRack: number;
      binsPerShelf: number;
      isPickable?: boolean;
    }
  ) =>
    apiClient<{ created: number; skipped: number }>(
      `/warehouses/${encodeURIComponent(warehouseId)}/bins/bulk`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),

  // Phase 3: Immutable Inventory Ledger & Transfers
  listBalances: (params?: { q?: string; warehouseId?: string; variantId?: string }) => {
    const sp = new URLSearchParams();
    if (params?.q) sp.set('q', params.q);
    if (params?.warehouseId) sp.set('warehouseId', params.warehouseId);
    if (params?.variantId) sp.set('variantId', params.variantId);
    const qs = sp.toString();
    return apiClient<{ data: InventoryBalanceView[]; total: number }>(
      `/inventory/balances${qs ? `?${qs}` : ''}`
    );
  },
  listTransactions: (params?: { limit?: number; reasonCode?: LedgerReasonCode; variantId?: string }) => {
    const sp = new URLSearchParams();
    if (params?.limit) sp.set('limit', String(params.limit));
    if (params?.reasonCode) sp.set('reasonCode', params.reasonCode);
    if (params?.variantId) sp.set('variantId', params.variantId);
    const qs = sp.toString();
    return apiClient<{ data: InventoryTransactionView[]; total: number }>(
      `/inventory/transactions${qs ? `?${qs}` : ''}`
    );
  },
  reconcileInventory: () =>
    apiClient<{ data: ReconciliationResultView }>('/inventory/reconcile'),
  adjustStock: (payload: {
    variantId: string;
    warehouseId: string;
    binId: string;
    deltaQuantity: number;
    reasonCode: LedgerReasonCode;
    notes: string;
    referenceId?: string;
  }) =>
    apiClient<{ data?: { balance?: InventoryBalanceView }; status?: string; message?: string }>(
      '/inventory/adjust',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    ),
  transferStock: (payload: {
    variantId: string;
    warehouseId: string;
    sourceBinCode: string;
    destinationBinCode: string;
    quantity: number;
    notes?: string;
  }) =>
    apiClient<{
      data: {
        sourceBalance: InventoryBalanceView;
        destinationBalance: InventoryBalanceView;
      };
    }>('/inventory/transfer', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Phase 4: Inbound Logistics & PO Receiving
  listPurchaseOrders: (status?: PoStatus) =>
    apiClient<{ data: PurchaseOrderView[]; total: number }>(
      `/purchase-orders${status ? `?status=${encodeURIComponent(status)}` : ''}`
    ),
  transitionPoStatus: (poId: string, targetStatus: PoStatus) =>
    apiClient<{ data: PurchaseOrderView }>(`/purchase-orders/${encodeURIComponent(poId)}/transition`, {
      method: 'POST',
      body: JSON.stringify({ targetStatus }),
    }),
  scanReceivePo: (payload: {
    poId: string;
    scannedBarcode: string;
    quantityReceived: number;
    damageFlag?: boolean;
    damageNotes?: string;
    damagePhotoUrl?: string;
  }) =>
    apiClient<{
      data: {
        po: PurchaseOrderView;
        line: PurchaseOrderLineView;
        binCode: string;
        quarantined: boolean;
      };
    }>('/receiving/scan', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  applyLandedCost: (
    poId: string,
    payload: {
      costType: 'FREIGHT' | 'CUSTOMS' | 'DUTIES' | 'INSURANCE';
      amountCents: number;
      allocationMethod: 'VALUE' | 'WEIGHT' | 'QUANTITY';
      notes?: string;
    }
  ) =>
    apiClient<{
      data: {
        po: PurchaseOrderView;
        allocations: Array<{ sku: string; addedPerUnitCents: number; newUnitCostCents: number }>;
      };
    }>(`/purchase-orders/${encodeURIComponent(poId)}/landed-costs`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
