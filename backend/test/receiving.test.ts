import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { CatalogService, seedDefaultCatalog } from '../src/modules/catalog/catalog.service.ts';
import { WarehouseService, seedDefaultWarehouse } from '../src/modules/warehouse/warehouse.service.ts';
import { LedgerService } from '../src/modules/inventory/ledger.service.ts';
import { ReceivingError, ReceivingService, seedDefaultReceiving } from '../src/modules/receiving/receiving.service.ts';
import { AuthGuard, extractSessionToken, type SessionContext } from '../src/modules/auth/auth.guard.ts';
import { createAppServer } from '../src/index.ts';

const MOCK_SESSIONS: Record<string, SessionContext> = {
  'tok-admin': {
    session: { id: 's1', token: 'tok-admin', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-admin' },
    user: { id: 'u-admin', name: 'Admin', email: 'admin@birrstock.local', role: 'SUPER_ADMIN' },
  },
  'tok-proc': {
    session: { id: 's2', token: 'tok-proc', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-proc' },
    user: { id: 'u-proc', name: 'Buyer', email: 'buyer@birrstock.local', role: 'PROCUREMENT' },
  },
  'tok-wh': {
    session: { id: 's3', token: 'tok-wh', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-wh' },
    user: { id: 'u-wh', name: 'Receiver', email: 'receiver@birrstock.local', role: 'WAREHOUSE_OPERATOR' },
  },
};

function mockAuthGuard() {
  return new AuthGuard(async (cookieHeader) => {
    const token = extractSessionToken(cookieHeader);
    return token ? MOCK_SESSIONS[token] ?? null : null;
  });
}

test('PO state machine blocks invalid jumps and enforces $10,000 approval threshold', () => {
  const catalog = seedDefaultCatalog(new CatalogService());
  const warehouse = seedDefaultWarehouse(new WarehouseService());
  const ledger = new LedgerService({ catalogService: catalog, warehouseService: warehouse });
  const receiving = new ReceivingService({ catalogService: catalog, warehouseService: warehouse, ledgerService: ledger });

  const vendor = receiving.createVendor({ code: 'VND-1', name: 'Big Supplier' });
  const wh = warehouse.listWarehouses()[0];
  const variants = catalog.listProducts().items.flatMap((p) => p.variants).filter((v) => !v.isBundle);

  // High-value PO: 1,000 units x $15.00 = $15,000 (> $10,000)
  const po = receiving.createPurchaseOrder({
    vendorId: vendor.id,
    warehouseId: wh.id,
    createdBy: 'u-proc',
    lines: [
      { variantId: variants[0].id, quantityOrdered: 400, unitCostCents: 1500 },
      { variantId: variants[1].id, quantityOrdered: 600, unitCostCents: 1500 },
    ],
  });
  assert.strictEqual(po.totalCostCents, 1_500_000);

  // Invalid jump: DRAFT -> CLOSED rejected
  assert.throws(
    () => receiving.transitionStatus(po.id, 'CLOSED', { id: 'u-admin', canApprove: true }),
    (err: unknown) => err instanceof ReceivingError && err.code === 'INVALID_STATE_TRANSITION',
  );

  // High-value DRAFT -> ISSUED directly rejected (must go via PENDING_APPROVAL + approver)
  assert.throws(
    () => receiving.transitionStatus(po.id, 'ISSUED', { id: 'u-proc', canApprove: false }),
    (err: unknown) => err instanceof ReceivingError && err.code === 'APPROVAL_REQUIRED',
  );

  // Submit -> PENDING_APPROVAL, buyer blocked from approving, admin succeeds
  receiving.transitionStatus(po.id, 'PENDING_APPROVAL', { id: 'u-proc', canApprove: false });
  assert.throws(
    () => receiving.transitionStatus(po.id, 'ISSUED', { id: 'u-proc', canApprove: false }),
    (err: unknown) => err instanceof ReceivingError && err.code === 'APPROVAL_REQUIRED',
  );
  const issued = receiving.transitionStatus(po.id, 'ISSUED', { id: 'u-admin', canApprove: true });
  assert.strictEqual(issued.status, 'ISSUED');
  assert.strictEqual(issued.approvedBy, 'u-admin');
});

test('Landed cost allocation distributes $500 freight across 1,000 units = +$0.50/unit', () => {
  const catalog = seedDefaultCatalog(new CatalogService());
  const warehouse = seedDefaultWarehouse(new WarehouseService());
  const ledger = new LedgerService({ catalogService: catalog, warehouseService: warehouse });
  const receiving = new ReceivingService({ catalogService: catalog, warehouseService: warehouse, ledgerService: ledger });

  const vendor = receiving.createVendor({ code: 'VND-2', name: 'Freight Test Co' });
  const wh = warehouse.listWarehouses()[0];
  const variants = catalog.listProducts().items.flatMap((p) => p.variants).filter((v) => !v.isBundle);

  const po = receiving.createPurchaseOrder({
    vendorId: vendor.id,
    warehouseId: wh.id,
    createdBy: 'u-proc',
    lines: [
      { variantId: variants[0].id, quantityOrdered: 400, unitCostCents: 1000 },
      { variantId: variants[1].id, quantityOrdered: 600, unitCostCents: 1000 },
    ],
  });

  const landed = receiving.applyLandedCost({
    poId: po.id,
    costType: 'FREIGHT',
    amountCents: 50_000, // $500.00
    allocationMethod: 'VALUE',
  });

  assert.strictEqual(landed.allocations[0].addedPerUnitCents, 50); // +$0.50
  assert.strictEqual(landed.allocations[1].addedPerUnitCents, 50); // +$0.50
  assert.strictEqual(catalog.getVariant(variants[0].id)?.unitCostCents, 1050);
  assert.strictEqual(catalog.getVariant(variants[1].id)?.unitCostCents, 1050);
});

test('HTTP Phase 4 dock receiving scans partial receipt, routes damaged item to quarantine, and attaches photo', async () => {
  const catalogService = seedDefaultCatalog(new CatalogService());
  const warehouseService = seedDefaultWarehouse(new WarehouseService());
  const ledgerService = new LedgerService({ catalogService, warehouseService });
  const receivingService = seedDefaultReceiving(
    new ReceivingService({ catalogService, warehouseService, ledgerService }),
    catalogService,
    warehouseService,
  );
  const app = createAppServer({
    authGuard: mockAuthGuard(),
    catalogService,
    warehouseService,
    ledgerService,
    receivingService,
  });

  await new Promise<void>((resolve) => app.listen(0, resolve));
  const { port } = app.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    const poListRes = await fetch(`${baseUrl}/api/v1/purchase-orders`, {
      headers: { cookie: 'better-auth.session_token=tok-wh.sig' },
    });
    assert.strictEqual(poListRes.status, 200);
    const { data: orders } = (await poListRes.json()) as {
      data: Array<{ id: string; lines: Array<{ id: string; sku: string }> }>;
    };
    const po = orders[0];

    // 1. Scan 5 good units of a 10-unit line (HD-BLK-S barcode = 850001001011) -> PARTIAL_RECEIVED in DOCK bin
    const recvRes = await fetch(`${baseUrl}/api/v1/receiving/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-wh.sig' },
      body: JSON.stringify({
        poId: po.id,
        scannedBarcode: '850001001011',
        quantityReceived: 5,
      }),
    });
    assert.strictEqual(recvRes.status, 201);
    const recvPayload = (await recvRes.json()) as {
      data: { po: { status: string }; binCode: string; quarantined: boolean };
    };
    assert.strictEqual(recvPayload.data.po.status, 'PARTIAL_RECEIVED');
    assert.ok(recvPayload.data.binCode.includes('ZDOCK'));
    assert.strictEqual(recvPayload.data.quarantined, false);

    // 2. Scan 2 damaged units with photo -> routed to QUARANTINE bin
    const dmgRes = await fetch(`${baseUrl}/api/v1/receiving/scan`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-wh.sig' },
      body: JSON.stringify({
        poId: po.id,
        scannedBarcode: '850001001011',
        quantityReceived: 2,
        damageFlag: true,
        damageNotes: 'Crushed carton corner',
        damagePhotoUrl: 'https://cdn.birrstock.local/damage/po-1001-line1.jpg',
      }),
    });
    assert.strictEqual(dmgRes.status, 201);
    const dmgPayload = (await dmgRes.json()) as {
      data: { line: { damageAttachments: unknown[]; quantityDamaged: number }; binCode: string; quarantined: boolean };
    };
    assert.strictEqual(dmgPayload.data.quarantined, true);
    assert.ok(dmgPayload.data.binCode.includes('ZQC'));
    assert.strictEqual(dmgPayload.data.line.quantityDamaged, 2);
    assert.strictEqual(dmgPayload.data.line.damageAttachments.length, 1);

    // 3. Reconcile ledger -> strictly balanced!
    assert.strictEqual(ledgerService.reconcileBalances().balanced, true);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((err) => (err ? reject(err) : resolve())));
  }
});
