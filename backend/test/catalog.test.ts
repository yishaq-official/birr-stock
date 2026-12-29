import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import {
  CatalogError,
  CatalogService,
  calculateDimWeightGrams,
  seedDefaultCatalog,
} from '../src/modules/catalog/catalog.service.ts';
import { WarehouseService, seedDefaultWarehouse } from '../src/modules/warehouse/warehouse.service.ts';
import { AuthGuard, extractSessionToken, type SessionContext } from '../src/modules/auth/auth.guard.ts';
import { createAppServer } from '../src/index.ts';

const MOCK_SESSIONS: Record<string, SessionContext> = {
  'tok-admin': {
    session: { id: 'sess-1', token: 'tok-admin', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-admin' },
    user: { id: 'u-admin', name: 'Admin', email: 'admin@birrstock.local', role: 'SUPER_ADMIN' },
  },
  'tok-wh': {
    session: { id: 'sess-2', token: 'tok-wh', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-wh' },
    user: { id: 'u-wh', name: 'Picker', email: 'picker@birrstock.local', role: 'WAREHOUSE_OPERATOR' },
  },
};

function mockAuthGuard() {
  return new AuthGuard(async (cookieHeader) => {
    const token = extractSessionToken(cookieHeader);
    return token ? MOCK_SESSIONS[token] ?? null : null;
  });
}

test('CatalogService creates product with 3 variants and computes DIM weight', () => {
  const catalog = new CatalogService();
  const product = catalog.createProduct({
    title: 'Enterprise Polo Shirt',
    category: 'Apparel',
    variants: [
      { sku: 'POLO-S', title: 'Small', weightGrams: 250, lengthMm: 300, widthMm: 220, heightMm: 30, unitCostCents: 1200 },
      { sku: 'POLO-M', title: 'Medium', weightGrams: 270, lengthMm: 310, widthMm: 230, heightMm: 32, unitCostCents: 1200 },
      { sku: 'POLO-L', title: 'Large', weightGrams: 300, lengthMm: 320, widthMm: 240, heightMm: 35, unitCostCents: 1250 },
    ],
  });

  assert.strictEqual(product.variants.length, 3);
  assert.strictEqual(calculateDimWeightGrams(300, 220, 30), 396);
  assert.strictEqual(product.variants[0].dimWeightGrams, 396);

  // Duplicate SKU must fail with 409 CONFLICT
  assert.throws(
    () => catalog.createVariant({ productId: product.id, sku: 'polo-s', title: 'Dup Small' }),
    (err: unknown) => err instanceof CatalogError && err.code === 'CONFLICT',
  );
});

test('Multi-barcode registry maps 3 distinct barcodes to the same variantId in O(1)', () => {
  const catalog = new CatalogService();
  const product = catalog.createProduct({
    title: 'Barcode Scanner Holster',
    variants: [{ sku: 'HLST-01', title: 'Standard Black' }],
  });
  const variant = product.variants[0];

  catalog.attachBarcode({ variantId: variant.id, barcode: '012345678905', barcodeType: 'UPC' });
  catalog.attachBarcode({ variantId: variant.id, barcode: '4006381333931', barcodeType: 'EAN' });
  catalog.attachBarcode({ variantId: variant.id, barcode: 'BRS-HLST-0001', barcodeType: 'CODE128' });

  const start = performance.now();
  const r1 = catalog.lookupByBarcode('012345678905');
  const r2 = catalog.lookupByBarcode('4006381333931');
  const r3 = catalog.lookupByBarcode('brs-hlst-0001'); // case-insensitive
  const elapsedMs = performance.now() - start;

  assert.strictEqual(r1?.variant.id, variant.id);
  assert.strictEqual(r2?.variant.id, variant.id);
  assert.strictEqual(r3?.variant.id, variant.id);
  assert.ok(elapsedMs < 15, `Expected lookup < 15ms, got ${elapsedMs}ms`);
});

test('Virtual bundle BOM prevents self/circular dependencies and computes dynamic ATP', () => {
  const catalog = new CatalogService();
  const p = catalog.createProduct({
    title: 'Components & Bundles',
    variants: [
      { sku: 'COMP-A', title: 'Component A' },
      { sku: 'COMP-B', title: 'Component B' },
      { sku: 'BUNDLE-1', title: 'Bundle 1', isBundle: true },
      { sku: 'BUNDLE-2', title: 'Bundle 2', isBundle: true },
    ],
  });

  const [compA, compB, bundle1, bundle2] = p.variants;

  // Direct self-reference blocked
  assert.throws(
    () =>
      catalog.addBundleComponent({
        bundleVariantId: bundle1.id,
        componentVariantId: bundle1.id,
        quantityMultiplier: 1,
      }),
    (err: unknown) => err instanceof CatalogError && err.code === 'CIRCULAR_DEPENDENCY',
  );

  // Transitive cycle B1 -> B2 -> B1 blocked
  catalog.addBundleComponent({ bundleVariantId: bundle1.id, componentVariantId: bundle2.id, quantityMultiplier: 1 });
  assert.throws(
    () =>
      catalog.addBundleComponent({
        bundleVariantId: bundle2.id,
        componentVariantId: bundle1.id,
        quantityMultiplier: 1,
      }),
    (err: unknown) => err instanceof CatalogError && err.code === 'CIRCULAR_DEPENDENCY',
  );

  // ATP formula: Bundle-2 = 2x A + 1x B; A=10 (5), B=3 (3) -> min = 3
  catalog.addBundleComponent({ bundleVariantId: bundle2.id, componentVariantId: compA.id, quantityMultiplier: 2 });
  catalog.addBundleComponent({ bundleVariantId: bundle2.id, componentVariantId: compB.id, quantityMultiplier: 1 });

  const atp = catalog.calculateBundleAtp(bundle2.id, {
    [compA.id]: 10,
    [compB.id]: 3,
  });
  assert.strictEqual(atp, 3);
  // Nested bundle1 = 1x bundle2 -> also 3
  assert.strictEqual(
    catalog.calculateBundleAtp(bundle1.id, { [compA.id]: 10, [compB.id]: 3 }),
    3,
  );
});

test('WarehouseService generates 500+ Zone A bins in S-shape order and builds 6-level tree', () => {
  const whService = seedDefaultWarehouse(new WarehouseService());
  const warehouses = whService.listWarehouses();
  assert.strictEqual(warehouses.length, 1);

  const wh = warehouses[0];
  const zoneABins = whService.listBins(wh.id, { zone: 'A', pickableOnly: true });
  assert.strictEqual(zoneABins.length, 500);

  // Even aisle (A02) starts at rack R05 (S-shape routing to minimize backtracking)
  const firstA02 = zoneABins.find((b) => b.aisle === 'A02');
  assert.strictEqual(firstA02?.rack, 'R05');

  const tree = whService.getWarehouseTree(wh.id);
  assert.strictEqual(tree.warehouse.code, 'WH1');
  assert.ok(tree.zones.length >= 3); // ZA, ZDOCK, ZQC
  assert.strictEqual(tree.zones[0].aisles.length, 10);
});

test('HTTP Phase 2 endpoints enforce RBAC, lookup barcodes, and serve warehouse tree', async () => {
  const app = createAppServer({
    authGuard: mockAuthGuard(),
    catalogService: seedDefaultCatalog(new CatalogService()),
    warehouseService: seedDefaultWarehouse(new WarehouseService()),
  });

  await new Promise<void>((resolve) => app.listen(0, resolve));
  const { port } = app.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Operator can read catalog and lookup barcodes
    const barcodeRes = await fetch(`${baseUrl}/api/v1/barcodes/lookup?code=BRS-HD-BLK-S`, {
      headers: { cookie: 'better-auth.session_token=tok-wh.sig' },
    });
    assert.strictEqual(barcodeRes.status, 200);
    const barcodeData = (await barcodeRes.json()) as { data: { variant: { sku: string } } };
    assert.strictEqual(barcodeData.data.variant.sku, 'HD-BLK-S');

    // 2. Operator cannot create products (403)
    const forbiddenCreate = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-wh.sig' },
      body: JSON.stringify({ title: 'Unauthorized Product' }),
    });
    assert.strictEqual(forbiddenCreate.status, 403);

    // 3. Admin creates product with 3 variants
    const createRes = await fetch(`${baseUrl}/api/v1/products`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-admin.sig' },
      body: JSON.stringify({
        title: 'Thermal Label Roll',
        category: 'Supplies',
        variants: [
          { sku: 'LBL-4X6-500', title: '500 Labels', weightGrams: 750, lengthMm: 120, widthMm: 120, heightMm: 105 },
          { sku: 'LBL-4X6-1000', title: '1000 Labels', weightGrams: 1400, lengthMm: 150, widthMm: 150, heightMm: 105 },
          { sku: 'LBL-2X1-1000', title: '2x1 Barcode Roll', weightGrams: 320, lengthMm: 95, widthMm: 95, heightMm: 55 },
        ],
      }),
    });
    assert.strictEqual(createRes.status, 201);
    const created = (await createRes.json()) as { data: { id: string; variants: unknown[] } };
    assert.strictEqual(created.data.variants.length, 3);

    // 4. Warehouse tree endpoint returns 508 seeded bins
    const whRes = await fetch(`${baseUrl}/api/v1/warehouses`, {
      headers: { cookie: 'better-auth.session_token=tok-wh.sig' },
    });
    assert.strictEqual(whRes.status, 200);
    const whPayload = (await whRes.json()) as { data: Array<{ id: string }> };
    const treeRes = await fetch(`${baseUrl}/api/v1/warehouses/${whPayload.data[0].id}/tree`, {
      headers: { cookie: 'better-auth.session_token=tok-wh.sig' },
    });
    assert.strictEqual(treeRes.status, 200);
    const treePayload = (await treeRes.json()) as { data: { totalBins: number } };
    assert.strictEqual(treePayload.data.totalBins, 508);

    // 5. Soft-archive product
    const archiveRes = await fetch(`${baseUrl}/api/v1/products/${created.data.id}`, {
      method: 'DELETE',
      headers: { cookie: 'better-auth.session_token=tok-admin.sig' },
    });
    assert.strictEqual(archiveRes.status, 200);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((err) => (err ? reject(err) : resolve())));
  }
});
