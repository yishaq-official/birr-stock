import test from 'node:test';
import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import { AuthGuard, extractSessionToken, type SessionContext } from '../src/modules/auth/auth.guard.ts';
import { hasPermission, hasRole } from '../src/modules/auth/rbac.ts';
import { AuditService, computeStateDiff } from '../src/modules/audit/audit.service.ts';
import { createAppServer } from '../src/index.ts';

const MOCK_SESSIONS: Record<string, SessionContext> = {
  'tok-admin': {
    session: { id: 'sess-1', token: 'tok-admin', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-admin' },
    user: { id: 'u-admin', name: 'Admin Operator', email: 'admin@birrstock.local', role: 'SUPER_ADMIN' },
  },
  'tok-controller': {
    session: { id: 'sess-2', token: 'tok-controller', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-ctrl' },
    user: { id: 'u-ctrl', name: 'Controller User', email: 'controller@birrstock.local', role: 'INVENTORY_CONTROLLER' },
  },
  'tok-warehouse': {
    session: { id: 'sess-3', token: 'tok-warehouse', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-wh' },
    user: { id: 'u-wh', name: 'Floor Picker', email: 'picker@birrstock.local', role: 'WAREHOUSE_OPERATOR' },
  },
  'tok-banned': {
    session: { id: 'sess-4', token: 'tok-banned', expiresAt: '2099-01-01T00:00:00Z', userId: 'u-ban' },
    user: { id: 'u-ban', name: 'Banned User', email: 'banned@birrstock.local', role: 'SUPER_ADMIN', banned: true },
  },
};

function createMockAuthGuard(): AuthGuard {
  return new AuthGuard(async (cookieHeader) => {
    const token = extractSessionToken(cookieHeader);
    if (!token) return null;
    return MOCK_SESSIONS[token] ?? null;
  });
}

test('extractSessionToken parses default and __Secure Better Auth signed cookies', () => {
  assert.strictEqual(
    extractSessionToken('theme=dark; better-auth.session_token=abc123.sigXYZ'),
    'abc123',
  );
  assert.strictEqual(
    extractSessionToken('__Secure-better-auth.session_token=secureTok.sig999'),
    'secureTok',
  );
  assert.strictEqual(extractSessionToken('other=value'), null);
  assert.strictEqual(extractSessionToken(undefined), null);
});

test('RBAC role and permission checks enforce least privilege', () => {
  assert.strictEqual(hasRole('SUPER_ADMIN', ['SUPER_ADMIN', 'OPERATIONS_ADMIN']), true);
  assert.strictEqual(hasRole('WAREHOUSE_OPERATOR', ['SUPER_ADMIN', 'OPERATIONS_ADMIN']), false);
  assert.strictEqual(hasPermission('WAREHOUSE_OPERATOR', 'costs', 'read'), false);
  assert.strictEqual(hasPermission('WAREHOUSE_OPERATOR', 'fulfillment', 'pick'), true);
  assert.strictEqual(hasPermission('PACK_STATION', 'fulfillment', 'pack'), true);
  assert.strictEqual(hasPermission('INVENTORY_CONTROLLER', 'costs', 'read'), true);
  assert.strictEqual(hasPermission('INVENTORY_CONTROLLER', 'inventory', 'writeoff:approve'), true);
  assert.strictEqual(hasPermission('PROCUREMENT', 'purchaseOrder', 'create'), true);
});

test('computeStateDiff returns only changed keys with before/after values', () => {
  const diff = computeStateDiff(
    { role: 'WAREHOUSE_OPERATOR', name: 'Floor Picker', active: true },
    { role: 'INVENTORY_CONTROLLER', name: 'Floor Picker', active: true },
  );
  assert.deepStrictEqual(diff, {
    role: { before: 'WAREHOUSE_OPERATOR', after: 'INVENTORY_CONTROLLER' },
  });
});

test('HTTP routes enforce Better Auth session, RBAC 403, and record immutable audit logs', async () => {
  const auditService = new AuditService();
  const app = createAppServer({
    authGuard: createMockAuthGuard(),
    auditService,
  });

  await new Promise<void>((resolve) => app.listen(0, resolve));
  const { port } = app.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // 1. Unauthenticated request to /api/v1/costs -> 401
    const unauthRes = await fetch(`${baseUrl}/api/v1/costs`);
    assert.strictEqual(unauthRes.status, 401);

    // 2. Banned user -> 403
    const bannedRes = await fetch(`${baseUrl}/api/v1/auth/me`, {
      headers: { cookie: 'better-auth.session_token=tok-banned.sig' },
    });
    assert.strictEqual(bannedRes.status, 403);

    // 3. WAREHOUSE_OPERATOR blocked from /api/v1/costs -> 403
    const whCostsRes = await fetch(`${baseUrl}/api/v1/costs`, {
      headers: { cookie: 'better-auth.session_token=tok-warehouse.sig' },
    });
    assert.strictEqual(whCostsRes.status, 403);

    // 4. WAREHOUSE_OPERATOR blocked from reading /api/v1/audit-logs -> 403
    const whAuditRes = await fetch(`${baseUrl}/api/v1/audit-logs`, {
      headers: { cookie: 'better-auth.session_token=tok-warehouse.sig' },
    });
    assert.strictEqual(whAuditRes.status, 403);

    // 5. INVENTORY_CONTROLLER allowed to read /api/v1/costs -> 200
    const ctrlCostsRes = await fetch(`${baseUrl}/api/v1/costs`, {
      headers: { cookie: 'better-auth.session_token=tok-controller.sig' },
    });
    assert.strictEqual(ctrlCostsRes.status, 200);

    // 6. Admin records an audit log entry via POST /api/v1/audit-logs
    const auditPostRes = await fetch(`${baseUrl}/api/v1/audit-logs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'better-auth.session_token=tok-admin.sig',
      },
      body: JSON.stringify({
        action: 'USER_ROLE_CHANGED',
        entityType: 'user',
        entityId: 'u-wh',
        previousState: { role: 'WAREHOUSE_OPERATOR' },
        newState: { role: 'INVENTORY_CONTROLLER' },
      }),
    });
    assert.strictEqual(auditPostRes.status, 201);
    const createdPayload = (await auditPostRes.json()) as {
      data: { actorId: string; actorEmail: string; diffJson: Record<string, unknown> };
    };
    assert.strictEqual(createdPayload.data.actorId, 'u-admin');
    assert.strictEqual(createdPayload.data.actorEmail, 'admin@birrstock.local');
    assert.deepStrictEqual(createdPayload.data.diffJson, {
      role: { before: 'WAREHOUSE_OPERATOR', after: 'INVENTORY_CONTROLLER' },
    });

    // 7. Admin reads audit logs back -> contains the recorded entry
    const auditListRes = await fetch(`${baseUrl}/api/v1/audit-logs`, {
      headers: { cookie: 'better-auth.session_token=tok-admin.sig' },
    });
    assert.strictEqual(auditListRes.status, 200);
    const listPayload = (await auditListRes.json()) as { data: unknown[]; total: number };
    assert.strictEqual(listPayload.total, 1);
  } finally {
    await new Promise<void>((resolve, reject) => app.close((err) => (err ? reject(err) : resolve())));
  }
});
