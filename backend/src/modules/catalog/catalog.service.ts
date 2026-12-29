import crypto from 'node:crypto';

export type BarcodeType = 'UPC' | 'EAN' | 'CODE128' | 'QR';

export interface ProductRecord {
  id: string;
  title: string;
  description: string | null;
  category: string | null;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductVariantRecord {
  id: string;
  productId: string;
  sku: string;
  title: string;
  weightGrams: number;
  lengthMm: number;
  widthMm: number;
  heightMm: number;
  unitCostCents: number;
  isBundle: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface ProductBarcodeRecord {
  id: string;
  variantId: string;
  barcode: string;
  barcodeType: BarcodeType;
  isPrimary: boolean;
  createdAt: string;
}

export interface BundleComponentRecord {
  id: string;
  bundleVariantId: string;
  componentVariantId: string;
  quantityMultiplier: number;
}

export interface EnrichedVariant extends ProductVariantRecord {
  barcodes: ProductBarcodeRecord[];
  bundleComponents: Array<{
    componentVariantId: string;
    componentSku: string;
    componentTitle: string;
    quantityMultiplier: number;
  }>;
  dimWeightGrams: number;
}

export interface EnrichedProduct extends ProductRecord {
  variants: EnrichedVariant[];
}

export interface CreateProductInput {
  title: string;
  description?: string | null;
  category?: string | null;
  variants?: CreateVariantInput[];
}

export interface CreateVariantInput {
  productId?: string;
  sku: string;
  title: string;
  weightGrams?: number;
  lengthMm?: number;
  widthMm?: number;
  heightMm?: number;
  unitCostCents?: number;
  isBundle?: boolean;
  barcodes?: Array<{ barcode: string; barcodeType?: BarcodeType; isPrimary?: boolean }>;
}

export interface AttachBarcodeInput {
  variantId: string;
  barcode: string;
  barcodeType?: BarcodeType;
  isPrimary?: boolean;
}

export interface AddBundleComponentInput {
  bundleVariantId: string;
  componentVariantId: string;
  quantityMultiplier: number;
}

export interface BarcodeLookupResult {
  barcode: ProductBarcodeRecord;
  variant: EnrichedVariant;
  product: ProductRecord;
}

export class CatalogError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(code: string, message: string, statusCode = 400) {
    super(message);
    this.code = code;
    this.statusCode = statusCode;
  }
}

const VALID_BARCODE_TYPES: readonly BarcodeType[] = ['UPC', 'EAN', 'CODE128', 'QR'];

/**
 * Dimensional weight in grams using standard metric factor (5000 cm^3/kg).
 */
export function calculateDimWeightGrams(lengthMm: number, widthMm: number, heightMm: number): number {
  if (lengthMm <= 0 || widthMm <= 0 || heightMm <= 0) return 0;
  const volumeCm3 = (lengthMm / 10) * (widthMm / 10) * (heightMm / 10);
  return Math.ceil((volumeCm3 / 5000) * 1000);
}

export class CatalogService {
  private readonly products = new Map<string, ProductRecord>();
  private readonly variants = new Map<string, ProductVariantRecord>();
  private readonly variantsBySku = new Map<string, string>(); // normalized SKU -> variantId
  private readonly variantsByProduct = new Map<string, string[]>();
  private readonly barcodes = new Map<string, ProductBarcodeRecord>();
  private readonly barcodeIndex = new Map<string, string>(); // normalized barcode -> barcodeId
  private readonly barcodesByVariant = new Map<string, string[]>();
  private readonly bundleComponents = new Map<string, BundleComponentRecord[]>(); // bundleVariantId -> components

  createProduct(input: CreateProductInput): EnrichedProduct {
    const title = input.title?.trim();
    if (!title) {
      throw new CatalogError('VALIDATION_ERROR', 'Product title is required.', 400);
    }

    const now = new Date().toISOString();
    const product: ProductRecord = {
      id: crypto.randomUUID(),
      title,
      description: input.description?.trim() ?? null,
      category: input.category?.trim() ?? null,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    this.products.set(product.id, product);
    this.variantsByProduct.set(product.id, []);

    if (input.variants?.length) {
      try {
        for (const variantInput of input.variants) {
          this.createVariant({ ...variantInput, productId: product.id });
        }
      } catch (err) {
        // Roll back created product and any partially added variants for atomicity
        this.rollbackProduct(product.id);
        throw err;
      }
    }

    return this.enrichProduct(product);
  }

  private rollbackProduct(productId: string): void {
    const variantIds = this.variantsByProduct.get(productId) ?? [];
    for (const variantId of variantIds) {
      const variant = this.variants.get(variantId);
      if (variant) {
        this.variantsBySku.delete(variant.sku.toUpperCase());
      }
      const barcodeIds = this.barcodesByVariant.get(variantId) ?? [];
      for (const barcodeId of barcodeIds) {
        const bc = this.barcodes.get(barcodeId);
        if (bc) this.barcodeIndex.delete(bc.barcode.toUpperCase());
        this.barcodes.delete(barcodeId);
      }
      this.barcodesByVariant.delete(variantId);
      this.variants.delete(variantId);
    }
    this.variantsByProduct.delete(productId);
    this.products.delete(productId);
  }

  createVariant(input: CreateVariantInput): EnrichedVariant {
    const productId = input.productId?.trim();
    if (!productId || !this.products.has(productId)) {
      throw new CatalogError('NOT_FOUND', `Parent product ${productId ?? '(missing)'} not found.`, 404);
    }

    const sku = input.sku?.trim();
    const title = input.title?.trim();
    if (!sku || !title) {
      throw new CatalogError('VALIDATION_ERROR', 'Variant sku and title are required.', 400);
    }

    const normalizedSku = sku.toUpperCase();
    if (this.variantsBySku.has(normalizedSku)) {
      throw new CatalogError('CONFLICT', `SKU "${sku}" already exists.`, 409);
    }

    const dimensions = {
      weightGrams: Number(input.weightGrams ?? 0),
      lengthMm: Number(input.lengthMm ?? 0),
      widthMm: Number(input.widthMm ?? 0),
      heightMm: Number(input.heightMm ?? 0),
      unitCostCents: Number(input.unitCostCents ?? 0),
    };

    for (const [key, value] of Object.entries(dimensions)) {
      if (!Number.isFinite(value) || value < 0) {
        throw new CatalogError('VALIDATION_ERROR', `${key} must be a non-negative number.`, 400);
      }
    }

    const now = new Date().toISOString();
    const variant: ProductVariantRecord = {
      id: crypto.randomUUID(),
      productId,
      sku,
      title,
      weightGrams: Math.round(dimensions.weightGrams),
      lengthMm: Math.round(dimensions.lengthMm),
      widthMm: Math.round(dimensions.widthMm),
      heightMm: Math.round(dimensions.heightMm),
      unitCostCents: Math.round(dimensions.unitCostCents),
      isBundle: Boolean(input.isBundle),
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    this.variants.set(variant.id, variant);
    this.variantsBySku.set(normalizedSku, variant.id);
    this.barcodesByVariant.set(variant.id, []);
    const siblings = this.variantsByProduct.get(productId) ?? [];
    siblings.push(variant.id);
    this.variantsByProduct.set(productId, siblings);

    if (input.barcodes?.length) {
      try {
        for (const bc of input.barcodes) {
          this.attachBarcode({
            variantId: variant.id,
            barcode: bc.barcode,
            barcodeType: bc.barcodeType,
            isPrimary: bc.isPrimary,
          });
        }
      } catch (err) {
        // Roll back variant & attached barcodes
        const attached = this.barcodesByVariant.get(variant.id) ?? [];
        for (const id of attached) {
          const rec = this.barcodes.get(id);
          if (rec) this.barcodeIndex.delete(rec.barcode.toUpperCase());
          this.barcodes.delete(id);
        }
        this.barcodesByVariant.delete(variant.id);
        this.variants.delete(variant.id);
        this.variantsBySku.delete(normalizedSku);
        this.variantsByProduct.set(productId, siblings.filter((id) => id !== variant.id));
        throw err;
      }
    }

    return this.enrichVariant(variant);
  }

  attachBarcode(input: AttachBarcodeInput): ProductBarcodeRecord {
    const variant = this.variants.get(input.variantId);
    if (!variant) {
      throw new CatalogError('NOT_FOUND', `Variant ${input.variantId} not found.`, 404);
    }

    const barcodeValue = input.barcode?.trim();
    if (!barcodeValue || barcodeValue.length < 3) {
      throw new CatalogError('VALIDATION_ERROR', 'Barcode must be at least 3 characters.', 400);
    }

    const normalized = barcodeValue.toUpperCase();
    if (this.barcodeIndex.has(normalized)) {
      throw new CatalogError('CONFLICT', `Barcode "${barcodeValue}" is already assigned.`, 409);
    }

    const barcodeType: BarcodeType = input.barcodeType ?? 'UPC';
    if (!VALID_BARCODE_TYPES.includes(barcodeType)) {
      throw new CatalogError('VALIDATION_ERROR', `Unsupported barcode type "${barcodeType}".`, 400);
    }

    const existingIds = this.barcodesByVariant.get(variant.id) ?? [];
    const isPrimary = input.isPrimary ?? existingIds.length === 0;

    if (isPrimary) {
      for (const id of existingIds) {
        const existing = this.barcodes.get(id);
        if (existing) existing.isPrimary = false;
      }
    }

    const record: ProductBarcodeRecord = {
      id: crypto.randomUUID(),
      variantId: variant.id,
      barcode: barcodeValue,
      barcodeType,
      isPrimary,
      createdAt: new Date().toISOString(),
    };

    this.barcodes.set(record.id, record);
    this.barcodeIndex.set(normalized, record.id);
    existingIds.push(record.id);
    this.barcodesByVariant.set(variant.id, existingIds);

    return { ...record };
  }

  lookupByBarcode(code: string): BarcodeLookupResult | null {
    const normalized = code?.trim().toUpperCase();
    if (!normalized) return null;

    const barcodeId = this.barcodeIndex.get(normalized);
    if (!barcodeId) return null;

    const barcode = this.barcodes.get(barcodeId);
    if (!barcode) return null;

    const variant = this.variants.get(barcode.variantId);
    if (!variant) return null;

    const product = this.products.get(variant.productId);
    if (!product) return null;

    return {
      barcode: { ...barcode },
      variant: this.enrichVariant(variant),
      product: { ...product },
    };
  }

  addBundleComponent(input: AddBundleComponentInput): BundleComponentRecord {
    const bundle = this.variants.get(input.bundleVariantId);
    if (!bundle) {
      throw new CatalogError('NOT_FOUND', `Bundle variant ${input.bundleVariantId} not found.`, 404);
    }
    if (!bundle.isBundle) {
      throw new CatalogError('VALIDATION_ERROR', `Variant "${bundle.sku}" is not flagged as a bundle.`, 400);
    }

    const component = this.variants.get(input.componentVariantId);
    if (!component) {
      throw new CatalogError('NOT_FOUND', `Component variant ${input.componentVariantId} not found.`, 404);
    }

    if (bundle.id === component.id) {
      throw new CatalogError('CIRCULAR_DEPENDENCY', 'A bundle cannot contain itself.', 409);
    }

    const qty = Number(input.quantityMultiplier);
    if (!Number.isInteger(qty) || qty <= 0) {
      throw new CatalogError('VALIDATION_ERROR', 'quantityMultiplier must be a positive integer.', 400);
    }

    // Prevent transitive cycles: check if component already depends on bundle
    if (this.hasTransitiveDependency(component.id, bundle.id)) {
      throw new CatalogError(
        'CIRCULAR_DEPENDENCY',
        `Adding "${component.sku}" to "${bundle.sku}" would create a circular BOM dependency.`,
        409,
      );
    }

    const existing = this.bundleComponents.get(bundle.id) ?? [];
    const duplicate = existing.find((c) => c.componentVariantId === component.id);
    if (duplicate) {
      duplicate.quantityMultiplier = qty;
      return { ...duplicate };
    }

    const record: BundleComponentRecord = {
      id: crypto.randomUUID(),
      bundleVariantId: bundle.id,
      componentVariantId: component.id,
      quantityMultiplier: qty,
    };

    existing.push(record);
    this.bundleComponents.set(bundle.id, existing);
    return { ...record };
  }

  private hasTransitiveDependency(startVariantId: string, targetVariantId: string): boolean {
    const visited = new Set<string>();
    const stack = [startVariantId];

    while (stack.length > 0) {
      const current = stack.pop()!;
      if (current === targetVariantId) return true;
      if (visited.has(current)) continue;
      visited.add(current);

      const children = this.bundleComponents.get(current) ?? [];
      for (const child of children) {
        if (!visited.has(child.componentVariantId)) {
          stack.push(child.componentVariantId);
        }
      }
    }
    return false;
  }

  /**
   * Dynamically calculates virtual bundle ATP from component ATP values.
   * Supports nested virtual bundles recursively.
   * Formula: min(floor(componentAtp / quantityMultiplier))
   */
  calculateBundleAtp(
    bundleVariantId: string,
    stockAtpByVariantId: ReadonlyMap<string, number> | Record<string, number>,
    visiting = new Set<string>(),
  ): number {
    const variant = this.variants.get(bundleVariantId);
    if (!variant) {
      throw new CatalogError('NOT_FOUND', `Variant ${bundleVariantId} not found.`, 404);
    }

    const getDirectAtp = (id: string): number => {
      if (stockAtpByVariantId instanceof Map) {
        return Math.max(0, Math.floor(stockAtpByVariantId.get(id) ?? 0));
      }
      return Math.max(0, Math.floor(stockAtpByVariantId[id] ?? 0));
    };

    if (!variant.isBundle) {
      return getDirectAtp(variant.id);
    }

    if (visiting.has(bundleVariantId)) {
      throw new CatalogError('CIRCULAR_DEPENDENCY', 'Circular dependency detected in bundle BOM.', 409);
    }

    const components = this.bundleComponents.get(bundleVariantId) ?? [];
    if (components.length === 0) return 0;

    visiting.add(bundleVariantId);
    let minBundles = Number.POSITIVE_INFINITY;

    for (const comp of components) {
      const compAtp = this.calculateBundleAtp(comp.componentVariantId, stockAtpByVariantId, visiting);
      const possible = Math.floor(compAtp / comp.quantityMultiplier);
      if (possible < minBundles) minBundles = possible;
    }

    visiting.delete(bundleVariantId);
    return Number.isFinite(minBundles) ? minBundles : 0;
  }

  getProduct(productId: string): EnrichedProduct | null {
    const product = this.products.get(productId);
    return product ? this.enrichProduct(product) : null;
  }

  getVariant(variantId: string): EnrichedVariant | null {
    const variant = this.variants.get(variantId);
    return variant ? this.enrichVariant(variant) : null;
  }

  updateVariantUnitCost(variantId: string, unitCostCents: number): EnrichedVariant {
    const variant = this.variants.get(variantId);
    if (!variant) {
      throw new CatalogError('NOT_FOUND', `Variant ${variantId} not found.`, 404);
    }
    if (!Number.isFinite(unitCostCents) || unitCostCents < 0) {
      throw new CatalogError('VALIDATION_ERROR', 'unitCostCents must be a non-negative number.', 400);
    }
    variant.unitCostCents = Math.round(unitCostCents);
    variant.updatedAt = new Date().toISOString();
    return this.enrichVariant(variant);
  }

  /**
   * Soft-archive product (FR-101: active catalog records with ledger history are never hard-deleted).
   */
  archiveProduct(productId: string): ProductRecord {
    const product = this.products.get(productId);
    if (!product) {
      throw new CatalogError('NOT_FOUND', `Product ${productId} not found.`, 404);
    }
    product.isActive = false;
    product.updatedAt = new Date().toISOString();
    const variantIds = this.variantsByProduct.get(productId) ?? [];
    for (const id of variantIds) {
      const v = this.variants.get(id);
      if (v) {
        v.isActive = false;
        v.updatedAt = product.updatedAt;
      }
    }
    return { ...product };
  }

  listProducts(options: {
    page?: number;
    limit?: number;
    query?: string;
    category?: string;
    includeArchived?: boolean;
  } = {}): {
    items: EnrichedProduct[];
    total: number;
    page: number;
    limit: number;
    totalPages: number;
  } {
    const page = Math.max(1, Math.floor(options.page ?? 1));
    const limit = Math.max(1, Math.min(100, Math.floor(options.limit ?? 20)));
    const q = options.query?.trim().toLowerCase() ?? '';
    const category = options.category?.trim().toLowerCase() ?? '';

    const filtered: EnrichedProduct[] = [];
    for (const product of this.products.values()) {
      if (!options.includeArchived && !product.isActive) continue;
      if (category && (product.category ?? '').toLowerCase() !== category) continue;

      const enriched = this.enrichProduct(product);
      if (q) {
        const matchesProduct =
          product.title.toLowerCase().includes(q) ||
          (product.category ?? '').toLowerCase().includes(q) ||
          (product.description ?? '').toLowerCase().includes(q);
        const matchesVariant = enriched.variants.some(
          (v) =>
            v.sku.toLowerCase().includes(q) ||
            v.title.toLowerCase().includes(q) ||
            v.barcodes.some((b) => b.barcode.toLowerCase().includes(q)),
        );
        if (!matchesProduct && !matchesVariant) continue;
      }

      filtered.push(enriched);
    }

    const total = filtered.length;
    const totalPages = Math.max(1, Math.ceil(total / limit));
    const offset = (page - 1) * limit;

    return {
      items: filtered.slice(offset, offset + limit),
      total,
      page,
      limit,
      totalPages,
    };
  }

  private enrichProduct(product: ProductRecord): EnrichedProduct {
    const variantIds = this.variantsByProduct.get(product.id) ?? [];
    const variants = variantIds
      .map((id) => this.variants.get(id))
      .filter((v): v is ProductVariantRecord => Boolean(v))
      .map((v) => this.enrichVariant(v));

    return { ...product, variants };
  }

  private enrichVariant(variant: ProductVariantRecord): EnrichedVariant {
    const barcodeIds = this.barcodesByVariant.get(variant.id) ?? [];
    const barcodes = barcodeIds
      .map((id) => this.barcodes.get(id))
      .filter((b): b is ProductBarcodeRecord => Boolean(b))
      .map((b) => ({ ...b }));

    const rawComponents = this.bundleComponents.get(variant.id) ?? [];
    const bundleComponents = rawComponents.map((c) => {
      const target = this.variants.get(c.componentVariantId);
      return {
        componentVariantId: c.componentVariantId,
        componentSku: target?.sku ?? 'UNKNOWN',
        componentTitle: target?.title ?? 'Unknown Component',
        quantityMultiplier: c.quantityMultiplier,
      };
    });

    return {
      ...variant,
      barcodes,
      bundleComponents,
      dimWeightGrams: calculateDimWeightGrams(variant.lengthMm, variant.widthMm, variant.heightMm),
    };
  }
}

export function seedDefaultCatalog(catalog: CatalogService): CatalogService {
  const hoodie = catalog.createProduct({
    title: 'BirrStock Classic Fleece Hoodie',
    description: 'Heavyweight cotton blend pullover hoodie.',
    category: 'Apparel',
    variants: [
      {
        sku: 'HD-BLK-S',
        title: 'Black / Small',
        weightGrams: 520,
        lengthMm: 320,
        widthMm: 260,
        heightMm: 45,
        unitCostCents: 1850,
        barcodes: [
          { barcode: '850001001011', barcodeType: 'UPC', isPrimary: true },
          { barcode: 'BRS-HD-BLK-S', barcodeType: 'CODE128' },
        ],
      },
      {
        sku: 'HD-BLK-M',
        title: 'Black / Medium',
        weightGrams: 560,
        lengthMm: 330,
        widthMm: 270,
        heightMm: 48,
        unitCostCents: 1850,
        barcodes: [{ barcode: '850001001028', barcodeType: 'UPC', isPrimary: true }],
      },
      {
        sku: 'HD-BLK-L',
        title: 'Black / Large',
        weightGrams: 610,
        lengthMm: 340,
        widthMm: 280,
        heightMm: 50,
        unitCostCents: 1950,
        barcodes: [{ barcode: '850001001035', barcodeType: 'UPC', isPrimary: true }],
      },
    ],
  });

  const cap = catalog.createProduct({
    title: 'Embroidered Warehouse Cap',
    description: 'Low-profile twill cap.',
    category: 'Accessories',
    variants: [
      {
        sku: 'CP-NVY-OS',
        title: 'Navy / One Size',
        weightGrams: 120,
        lengthMm: 200,
        widthMm: 180,
        heightMm: 110,
        unitCostCents: 650,
        barcodes: [{ barcode: '850001002018', barcodeType: 'UPC', isPrimary: true }],
      },
    ],
  });

  const bundleProduct = catalog.createProduct({
    title: 'Starter Kit Bundle (2x Cap + 1x Hoodie M)',
    description: 'Virtual BOM bundle assembled at pack time.',
    category: 'Bundles',
    variants: [
      {
        sku: 'BND-START-01',
        title: 'Starter Kit Virtual Bundle',
        weightGrams: 800,
        lengthMm: 360,
        widthMm: 290,
        heightMm: 120,
        unitCostCents: 3150,
        isBundle: true,
        barcodes: [{ barcode: '850001099018', barcodeType: 'UPC', isPrimary: true }],
      },
    ],
  });

  const hoodieM = hoodie.variants.find((v) => v.sku === 'HD-BLK-M')!;
  const capOs = cap.variants[0];
  const bundleV = bundleProduct.variants[0];

  catalog.addBundleComponent({
    bundleVariantId: bundleV.id,
    componentVariantId: capOs.id,
    quantityMultiplier: 2,
  });
  catalog.addBundleComponent({
    bundleVariantId: bundleV.id,
    componentVariantId: hoodieM.id,
    quantityMultiplier: 1,
  });

  return catalog;
}
