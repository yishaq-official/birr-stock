import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config/index.ts';
import { HealthController } from './modules/health/health.controller.ts';
import { AuthGuard, type SessionContext } from './modules/auth/auth.guard.ts';
import { AuditService } from './modules/audit/audit.service.ts';
import {
  CatalogError,
  CatalogService,
  seedDefaultCatalog,
  type BarcodeType,
  type CreateProductInput,
  type CreateVariantInput,
} from './modules/catalog/catalog.service.ts';
import {
  WarehouseService,
  seedDefaultWarehouse,
  type BulkGenerateBinsInput,
  type CreateWarehouseInput,
} from './modules/warehouse/warehouse.service.ts';

export interface AppServerOptions {
  authGuard?: AuthGuard;
  auditService?: AuditService;
  catalogService?: CatalogService;
  warehouseService?: WarehouseService;
}

function sendJson(res: http.ServerResponse, statusCode: number, body: unknown): void {
  res.writeHead(statusCode, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body, null, 2));
}

function getClientIp(req: http.IncomingMessage): string | null {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.length > 0) {
    return forwarded.split(',')[0].trim();
  }
  return req.socket.remoteAddress ?? null;
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', (chunk: Buffer) => {
      raw += chunk.toString('utf8');
      if (raw.length > 1024 * 1024) {
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      if (!raw) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>);
      } catch {
        reject(new Error('Invalid JSON payload'));
      }
    });
    req.on('error', reject);
  });
}

function mapAuthErrorStatus(error?: 'UNAUTHORIZED' | 'FORBIDDEN' | 'AUTH_SERVICE_UNAVAILABLE'): number {
  if (error === 'FORBIDDEN') return 403;
  if (error === 'AUTH_SERVICE_UNAVAILABLE') return 503;
  return 401;
}

function handleDomainError(res: http.ServerResponse, err: unknown): void {
  if (err instanceof CatalogError) {
    sendJson(res, err.statusCode, { error: err.code, message: err.message });
    return;
  }
  sendJson(res, 500, {
    error: 'InternalServerError',
    message: err instanceof Error ? err.message : 'Unexpected server error',
  });
}

export function createAppServer(options: AppServerOptions = {}): http.Server {
  const healthController = new HealthController();
  const authGuard = options.authGuard ?? new AuthGuard();
  const auditService = options.auditService ?? new AuditService();
  const catalogService = options.catalogService ?? seedDefaultCatalog(new CatalogService());
  const warehouseService = options.warehouseService ?? seedDefaultWarehouse(new WarehouseService());

  return http.createServer(async (req, res) => {
    // CORS Headers (credentials enabled for Better Auth HTTP-only cookies)
    res.setHeader('Access-Control-Allow-Origin', config.corsOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }

    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    const pathname = url.pathname;
    const cookieHeader = req.headers.cookie;

    // Public Health Endpoints
    if (req.method === 'GET' && (pathname === '/health' || pathname === '/api/v1/health')) {
      sendJson(res, 200, healthController.getHealth());
      return;
    }

    if (req.method === 'GET' && pathname === '/api/v1/system/info') {
      sendJson(res, 200, {
        name: 'BirrStock IMS API',
        version: '0.2.0',
        nodeVersion: process.version,
        authProvider: 'better-auth',
        modules: ['auth', 'audit', 'catalog', 'warehouse', 'inventory', 'orders', 'receiving', 'rma', 'sync'],
        uptime: process.uptime(),
      });
      return;
    }

    // Authenticated Identity Endpoint
    if (req.method === 'GET' && pathname === '/api/v1/auth/me') {
      const authResult = await authGuard.requireSession(cookieHeader);
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), {
          error: authResult.error,
          message: authResult.message,
        });
        return;
      }
      sendJson(res, 200, { user: authResult.context.user });
      return;
    }

    // RBAC-Protected Financial Cost Endpoint (blocked for WAREHOUSE_OPERATOR & PACK_STATION)
    if (req.method === 'GET' && pathname === '/api/v1/costs') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'costs', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), {
          error: authResult.error,
          message: authResult.message,
        });
        return;
      }
      sendJson(res, 200, {
        currency: 'USD',
        items: [],
        accessedBy: authResult.context.user.email,
      });
      return;
    }

    // Immutable Audit Log Endpoints
    if (req.method === 'GET' && pathname === '/api/v1/audit-logs') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'audit', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), {
          error: authResult.error,
          message: authResult.message,
        });
        return;
      }
      const limitParam = Number(url.searchParams.get('limit') ?? '50');
      const limit = Number.isFinite(limitParam) ? limitParam : 50;
      const logs = await auditService.list(limit);
      sendJson(res, 200, { data: logs, total: logs.length });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/audit-logs') {
      const authResult = await authGuard.requireSession(cookieHeader);
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), {
          error: authResult.error,
          message: authResult.message,
        });
        return;
      }
      let body: Record<string, unknown>;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        sendJson(res, 400, {
          error: 'BadRequest',
          message: err instanceof Error ? err.message : 'Invalid request body',
        });
        return;
      }

      if (
        typeof body.action !== 'string' ||
        typeof body.entityType !== 'string' ||
        typeof body.entityId !== 'string'
      ) {
        sendJson(res, 400, {
          error: 'BadRequest',
          message: 'action, entityType, and entityId are required strings.',
        });
        return;
      }

      const actor: SessionContext['user'] = authResult.context.user;
      const entry = await auditService.record({
        actor,
        action: body.action,
        entityType: body.entityType,
        entityId: body.entityId,
        previousState: (body.previousState as Record<string, unknown> | null) ?? null,
        newState: (body.newState as Record<string, unknown> | null) ?? null,
        ipAddress: getClientIp(req),
        userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
      });
      sendJson(res, 201, { data: entry });
      return;
    }

    // ------------------------------------------------------------------
    // Phase 2: Product Master Data, Barcodes & Virtual Bundles (BOM)
    // ------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/api/v1/products') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      const result = catalogService.listProducts({
        page: Number(url.searchParams.get('page') ?? '1'),
        limit: Number(url.searchParams.get('limit') ?? '20'),
        query: url.searchParams.get('q') ?? undefined,
        category: url.searchParams.get('category') ?? undefined,
        includeArchived: url.searchParams.get('includeArchived') === 'true',
      });
      sendJson(res, 200, result);
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/products') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'adjust');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = (await readJsonBody(req)) as unknown as CreateProductInput;
        const product = catalogService.createProduct(body);
        await auditService.record({
          actor: authResult.context.user,
          action: 'PRODUCT_CREATED',
          entityType: 'product',
          entityId: product.id,
          newState: { title: product.title, category: product.category, variantCount: product.variants.length },
          ipAddress: getClientIp(req),
          userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        });
        sendJson(res, 201, { data: product });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    const productDetailMatch = pathname.match(/^\/api\/v1\/products\/([^/]+)$/);
    if (productDetailMatch && req.method === 'GET') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      const product = catalogService.getProduct(decodeURIComponent(productDetailMatch[1]));
      if (!product) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: 'Product not found.' });
        return;
      }
      sendJson(res, 200, { data: product });
      return;
    }

    if (productDetailMatch && req.method === 'DELETE') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'adjust');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const archived = catalogService.archiveProduct(decodeURIComponent(productDetailMatch[1]));
        await auditService.record({
          actor: authResult.context.user,
          action: 'PRODUCT_ARCHIVED',
          entityType: 'product',
          entityId: archived.id,
          previousState: { isActive: true },
          newState: { isActive: false },
          ipAddress: getClientIp(req),
          userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        });
        sendJson(res, 200, { data: archived });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/variants') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'adjust');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = (await readJsonBody(req)) as unknown as CreateVariantInput;
        const variant = catalogService.createVariant(body);
        await auditService.record({
          actor: authResult.context.user,
          action: 'VARIANT_CREATED',
          entityType: 'product_variant',
          entityId: variant.id,
          newState: { sku: variant.sku, productId: variant.productId, isBundle: variant.isBundle },
          ipAddress: getClientIp(req),
          userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        });
        sendJson(res, 201, { data: variant });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    const variantDetailMatch = pathname.match(/^\/api\/v1\/variants\/([^/]+)$/);
    if (variantDetailMatch && req.method === 'GET') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      const variant = catalogService.getVariant(decodeURIComponent(variantDetailMatch[1]));
      if (!variant) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: 'Variant not found.' });
        return;
      }
      sendJson(res, 200, { data: variant });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/barcodes') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'adjust');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const record = catalogService.attachBarcode({
          variantId: String(body.variantId ?? ''),
          barcode: String(body.barcode ?? ''),
          barcodeType: (body.barcodeType as BarcodeType | undefined) ?? 'UPC',
          isPrimary: typeof body.isPrimary === 'boolean' ? body.isPrimary : undefined,
        });
        sendJson(res, 201, { data: record });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    if (req.method === 'GET' && pathname === '/api/v1/barcodes/lookup') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      const code = url.searchParams.get('code') ?? '';
      if (!code.trim()) {
        sendJson(res, 400, { error: 'VALIDATION_ERROR', message: 'Query parameter "code" is required.' });
        return;
      }
      const lookup = catalogService.lookupByBarcode(code);
      if (!lookup) {
        sendJson(res, 404, { error: 'NOT_FOUND', message: `No variant found for barcode "${code}".` });
        return;
      }
      sendJson(res, 200, { data: lookup });
      return;
    }

    const bundleComponentMatch = pathname.match(/^\/api\/v1\/bundles\/([^/]+)\/components$/);
    if (bundleComponentMatch && req.method === 'POST') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'adjust');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const record = catalogService.addBundleComponent({
          bundleVariantId: decodeURIComponent(bundleComponentMatch[1]),
          componentVariantId: String(body.componentVariantId ?? ''),
          quantityMultiplier: Number(body.quantityMultiplier),
        });
        sendJson(res, 201, { data: record });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    const bundleAtpMatch = pathname.match(/^\/api\/v1\/bundles\/([^/]+)\/atp$/);
    if (bundleAtpMatch && req.method === 'POST') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = await readJsonBody(req);
        const stockMap = (body.componentAtp as Record<string, number> | undefined) ?? {};
        const atp = catalogService.calculateBundleAtp(decodeURIComponent(bundleAtpMatch[1]), stockMap);
        sendJson(res, 200, { bundleVariantId: decodeURIComponent(bundleAtpMatch[1]), atp });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    // ------------------------------------------------------------------
    // Phase 2: Warehouse Location Hierarchy & Bulk Bin Generation
    // ------------------------------------------------------------------
    if (req.method === 'GET' && pathname === '/api/v1/warehouses') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      const list = warehouseService.listWarehouses();
      sendJson(res, 200, { data: list, total: list.length });
      return;
    }

    if (req.method === 'POST' && pathname === '/api/v1/warehouses') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'settings', 'update');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = (await readJsonBody(req)) as unknown as CreateWarehouseInput;
        const warehouse = warehouseService.createWarehouse(body);
        sendJson(res, 201, { data: warehouse });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    const whTreeMatch = pathname.match(/^\/api\/v1\/warehouses\/([^/]+)\/tree$/);
    if (whTreeMatch && req.method === 'GET') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const tree = warehouseService.getWarehouseTree(decodeURIComponent(whTreeMatch[1]));
        sendJson(res, 200, { data: tree });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    const whBinsMatch = pathname.match(/^\/api\/v1\/warehouses\/([^/]+)\/bins$/);
    if (whBinsMatch && req.method === 'GET') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'inventory', 'read');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const bins = warehouseService.listBins(decodeURIComponent(whBinsMatch[1]), {
          zone: url.searchParams.get('zone') ?? undefined,
          pickableOnly: url.searchParams.get('pickableOnly') === 'true',
          search: url.searchParams.get('q') ?? undefined,
        });
        sendJson(res, 200, { data: bins, total: bins.length });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    const whBinsBulkMatch = pathname.match(/^\/api\/v1\/warehouses\/([^/]+)\/bins\/bulk$/);
    if (whBinsBulkMatch && req.method === 'POST') {
      const authResult = await authGuard.requirePermission(cookieHeader, 'settings', 'update');
      if (!authResult.context) {
        sendJson(res, mapAuthErrorStatus(authResult.error), { error: authResult.error, message: authResult.message });
        return;
      }
      try {
        const body = (await readJsonBody(req)) as Partial<BulkGenerateBinsInput>;
        const result = warehouseService.generateBinsBulk({
          warehouseId: decodeURIComponent(whBinsBulkMatch[1]),
          zone: String(body.zone ?? ''),
          aisleStart: Number(body.aisleStart ?? 1),
          aisleEnd: Number(body.aisleEnd ?? 1),
          racksPerAisle: Number(body.racksPerAisle ?? 1),
          shelvesPerRack: Number(body.shelvesPerRack ?? 1),
          binsPerShelf: Number(body.binsPerShelf ?? 1),
          isPickable: body.isPickable,
          isDock: body.isDock,
          isQuarantine: body.isQuarantine,
          isDamaged: body.isDamaged,
          temperatureControlled: body.temperatureControlled,
          maxWeightGrams: body.maxWeightGrams,
        });
        await auditService.record({
          actor: authResult.context.user,
          action: 'BINS_BULK_GENERATED',
          entityType: 'warehouse',
          entityId: decodeURIComponent(whBinsBulkMatch[1]),
          newState: { zone: body.zone, created: result.created, skipped: result.skipped },
          ipAddress: getClientIp(req),
          userAgent: typeof req.headers['user-agent'] === 'string' ? req.headers['user-agent'] : null,
        });
        sendJson(res, 201, { created: result.created, skipped: result.skipped });
      } catch (err) {
        handleDomainError(res, err);
      }
      return;
    }

    // Fallback 404
    sendJson(res, 404, {
      error: 'NotFound',
      message: `Route ${req.method} ${pathname} not found`,
    });
  });
}

export const server = createAppServer();

// Run standalone only when executed directly
const isMainModule =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isMainModule && process.env.NODE_ENV !== 'test') {
  server.listen(config.port, () => {
    console.log(`[BirrStock Backend] Server listening on http://localhost:${config.port}`);
    console.log(`[BirrStock Backend] Healthcheck at http://localhost:${config.port}/health`);
  });
}
