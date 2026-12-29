import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { config } from './config/index.ts';
import { HealthController } from './modules/health/health.controller.ts';
import { AuthGuard, type SessionContext } from './modules/auth/auth.guard.ts';
import { AuditService } from './modules/audit/audit.service.ts';

export interface AppServerOptions {
  authGuard?: AuthGuard;
  auditService?: AuditService;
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

export function createAppServer(options: AppServerOptions = {}): http.Server {
  const healthController = new HealthController();
  const authGuard = options.authGuard ?? new AuthGuard();
  const auditService = options.auditService ?? new AuditService();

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
        version: '0.1.0',
        nodeVersion: process.version,
        authProvider: 'better-auth',
        modules: ['auth', 'audit', 'catalog', 'inventory', 'orders', 'receiving', 'rma', 'sync'],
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

    // Immutable Audit Log Endpoints (SUPER_ADMIN, OPERATIONS_ADMIN, INVENTORY_CONTROLLER)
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
