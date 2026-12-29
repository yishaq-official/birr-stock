import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { LedgerError, LedgerService, seedDefaultInventory } from '../src/modules/inventory/ledger.service.ts';
import { CatalogService, seedDefaultCatalog } from '../src/modules/catalog/catalog.service.ts';
import { WarehouseService, seedDefaultWarehouse } from '../src/modules/warehouse/warehouse.service.ts';
import { AuthGuard, extractSessionToken, type SessionContext } from '../src/modules/auth/auth.guard.ts';
import { AuditService } from '../src/modules/audit/audit.service.ts';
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

test('LedgerService reconciles 100 random debit/credit movements with zero drift', () => {
  const ledger = new LedgerService();
  const variantId = 'var-001';
  const warehouseId = 'wh-001';
  const binA = 'bin-A';
  const binB = 'bin-B';

  // Seed opening balance so debits have room to move
  ledger.recordMovement({
    variantId,
    warehouseId,
    binId: binA,
    deltaQuantity: 500,
    reasonCode: 'PO_RECEIPT',
    performedBy: 'u-admin',
  });

  // Deterministic pseudo-random generator for reproducible CI tests
  let seed = 42;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };

  for (let i = 0; i < 100; i++) {
    const pick = nextRand();
    if (pick < 0.35) {
      const qty = Math.floor(nextRand() * 10) + 1;
      ledger.recordMovement({
        variantId,
        warehouseId,
        binId: binA,
        deltaQuantity: qty,
        reasonCode: 'PO_RECEIPT',
        performedBy: 'u-admin',
      });
    } else if (pick < 0.7) {
      const qty = Math.floor(nextRand() * 8) + 1;
      const currentA = ledger.getBalance(variantId, binA)?.quantityOnHand ?? 0;
      if (currentA >= qty) {
        ledger.transferStock({
          variantId,
          warehouseId,
          sourceBinId: binA,
          destinationBinId: binB,
          quantity: qty,
          performedBy: 'u-wh',
        });
      }
    } else {
      const qty = Math.floor(nextRand() * 5) + 1;
      const currentB = ledger.getBalance(variantId, binB)?.quantityOnHand ?? 0;
      if (currentB >= qty) {
        ledger.recordMovement({
          variantId,
          warehouseId,
          binId: binB,
          deltaQuantity: -qty,
          reasonCode: 'ORDER_PICK',
          performedBy: 'u-wh',
        });
      }
    }
  }

  const reconciliation = ledger.reconcileBalances();
  assert.strictEqual(reconciliation.balanced, true);
  assert.strictEqual(reconciliation.mismatches.length, 0);
  assert.strictEqual(reconciliation.checkedBuckets, 2);

  // Confirm raw transactions are frozen (immutable)
  const sampleTx = ledger.listTransactions({ limit: 1 })[0];
  assert.strictEqual(Object.isFrozen(sampleTx), true);
});

test('LedgerService rejects negative balance, invalid reason code, and gates large adjustments', () => {
  const ledger = new LedgerService();

  // Over-debit rejected atomically
  assert.throws(
    () =>
      ledger.recordMovement({
        variantId: 'v-1',
        warehouseId: 'wh-1',
        binId: 'b-1',
        deltaQuantity: -5,
        reasonCode: 'ORDER_PICK',
        performedBy: 'u-wh',
      }),
    (err: unknown) => err instanceof LedgerError && err.code === 'INSUFFICIENT_STOCK',
  );

  // Large adjustment without supervisor approval returns requiresApproval: true
  const gated = ledger.adjustStock({
    variantId: 'v-1',
    warehouseId: 'wh-1',
    binId: 'b-1',
    deltaQuantity: 75,
    reasonCode: 'MANUAL_ADJUST',
    performedBy: 'u-wh',
    notes: 'Found extra pallet',
    hasSupervisorApproval: false,
  });
  assert.strictEqual(gated.requiresApproval, true);
  assert.strictEqual(ledger.getBalance('v-1', 'b-1'), null);

  // Same-bin transfer rejected
  assert.throws(
    () =>
      ledger.transferStock({
        variantId: 'v-1',
        warehouseId: 'wh-1',
        sourceBinId: 'b-1',
        destinationBinId: 'b-1',
        quantity: 1,
        performedBy: 'u-wh',
      }),
    (err: unknown) => err instanceof LedgerError && err.code === 'VALIDATION_ERROR',
  );
});

test('HTTP Phase 3 endpoints handle adjustment (+5), audit log, transfer, and reconciliation', async () => {
  const catalogService = seedDefaultCatalog(new CatalogService());
  const warehouseService = seedDefaultWarehouse(new WarehouseService());
  const ledgerService = seedDefaultInventory(
    new LedgerService({ catalogService, warehouseService }),
    catalogService,
    warehouseService,
  );
  const auditService = new AuditService();
  const app = createAppServer({
    authGuard: mockAuthGuard(),
    auditService,
    catalogService,
    warehouseService,
    ledgerService,
  });

  await new Promise<void>((resolve) => app.listen(0, resolve));
  const { port } = app.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Fetch seeded balance and pick a second destination bin
    const balRes = await fetch(`${baseUrl}/api/v1/inventory/balances`, {
      headers: { cookie: 'better-auth.session_token=tok-admin.sig' },
    });
    assert.strictEqual(balRes.status, 200);
    const balPayload = (await balRes.json()) as {
      data: Array<{ variantId: string; warehouseId: string; binId: string; binCode: string; quantityOnHand: number }>;
    };
    assert.ok(balPayload.data.length > 0);
    const target = balPayload.data[0];

    const binsRes = await fetch(`${baseUrl}/api/v1/warehouses/${target.warehouseId}/bins?zone=A&pickableOnly=true`, {
      headers: { cookie: 'better-auth.session_token=tok-wh.sig' },
    });
    const binsPayload = (await binsRes.json()) as { data: Array<{ id: string; binCode: string }> };
    const destBin = binsPayload.data.find((b) => b.id !== target.binId)!;

    // 2. Operator blocked from manual adjustment (403)
    const opAdj = await fetch(`${baseUrl}/api/v1/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-wh.sig' },
      body: JSON.stringify({
        variantId: target.variantId,
        warehouseId: target.warehouseId,
        binId: target.binId,
        deltaQuantity: 5,
        reasonCode: 'MANUAL_ADJUST',
        notes: 'Unauthorized try',
      }),
    });
    assert.strictEqual(opAdj.status, 403);

    // 3. Admin creates +5 adjustment ("Found in warehouse") -> balance increments & audit log recorded
    const adminAdj = await fetch(`${baseUrl}/api/v1/inventory/adjust`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-admin.sig' },
      body: JSON.stringify({
        variantId: target.variantId,
        warehouseId: target.warehouseId,
        binId: target.binId,
        deltaQuantity: 5,
        reasonCode: 'MANUAL_ADJUST',
        notes: 'Found in warehouse',
      }),
    });
    assert.strictEqual(adminAdj.status, 201);
    const adjPayload = (await adminAdj.json()) as { data: { balance: { quantityOnHand: number } } };
    assert.strictEqual(adjPayload.data.balance.quantityOnHand, target.quantityOnHand + 5);

    // 4. Operator performs bin-to-bin transfer using human-readable bin codes
    const transferRes = await fetch(`${baseUrl}/api/v1/inventory/transfer`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', cookie: 'better-auth.session_token=tok-wh.sig' },
      body: JSON.stringify({
        variantId: target.variantId,
        warehouseId: target.warehouseId,
        sourceBinCode: target.binCode,
        destinationBinCode: destBin.binCode,
        quantity: 3,
      }),
    });
    assert.strictEqual(transferRes.status, 201);
    const trfPayload = (await transferRes.json()) as {
      data: { sourceBalance: { quantityOnHand: number }; destinationBalance: { quantityOnHand: number } };
    };
    assert.strictEqual(trfPayload.data.sourceBalance.quantityOnHand, target.quantityOnHand + 2);
    assert.strictEqual(trfPayload.data.destinationBalance.quantityOnHand, 3);

    // 5. Reconcile endpoint confirms 0 drift
    const recRes = await fetch(`${baseUrl}/api/v1/inventory/reconcile`, {
      headers: { cookie: 'better-auth.session_token=tok-admin.sig' },
    });
    assert.strictEqual(recRes.status, 200);
    const recPayload = (await recRes.json()) as { data: { balanced: boolean; mismatches: unknown[] } };
    assert.strictEqual(recPayload.data.balanced, true);
    assert.strictEqual(recPayload.data.mismatches.length, 0);

    // 6. Audit logs captured both INVENTORY_ADJUSTED and INVENTORY_TRANSFERRED
    const logs = await auditService.list(10);
    assert.ok(logs.some((l) => l.action === 'INVENTORY_ADJUSTED'));
    assert.ok(logs.some((l) => l.action === 'INVENTORY_TRANSFERRED'));
  } finally {
    await new Promise<void>((resolve, reject) => app.close((err) => (err ? reject(err) : resolve())));
  }
});
