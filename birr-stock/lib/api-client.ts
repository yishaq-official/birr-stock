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
};
