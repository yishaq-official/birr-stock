import { hasPermission, hasRole, isValidRole, type AppRole, type ResourceKey } from './rbac.ts';
import { config } from '../../config/index.ts';

export interface SessionUser {
  id: string;
  name: string;
  email: string;
  role: AppRole;
  banned?: boolean;
}

export interface SessionContext {
  session: {
    id: string;
    token: string;
    expiresAt: string;
    userId: string;
  };
  user: SessionUser;
}

export interface SessionLookupResult {
  context: SessionContext | null;
  error?: 'UNAUTHORIZED' | 'FORBIDDEN' | 'AUTH_SERVICE_UNAVAILABLE';
  message?: string;
}

export type SessionResolver = (cookieHeader: string | undefined) => Promise<SessionContext | null>;

/**
 * Extracts Better Auth session token from a Cookie header.
 * Supports both default (`better-auth.session_token`) and secure (`__Secure-better-auth.session_token`) cookies.
 */
export function extractSessionToken(cookieHeader: string | undefined): string | null {
  if (!cookieHeader) return null;
  const cookies = cookieHeader.split(';').map((part) => part.trim());
  for (const cookie of cookies) {
    const eqIdx = cookie.indexOf('=');
    if (eqIdx === -1) continue;
    const name = cookie.slice(0, eqIdx).trim();
    const rawValue = cookie.slice(eqIdx + 1).trim();
    if (name === '__Secure-better-auth.session_token' || name === 'better-auth.session_token') {
      const decoded = decodeURIComponent(rawValue);
      // Better Auth signed cookie format is "<token>.<signature>"
      return decoded.split('.')[0] || null;
    }
  }
  return null;
}

/**
 * Default resolver that validates the incoming session cookie against the
 * Better Auth server hosted in the Next.js app (`/api/auth/get-session`).
 */
export async function resolveSessionFromBetterAuth(
  cookieHeader: string | undefined,
): Promise<SessionContext | null> {
  if (!extractSessionToken(cookieHeader)) {
    return null;
  }

  const endpoint = `${config.betterAuthUrl.replace(/\/$/, '')}/api/auth/get-session`;
  const response = await fetch(endpoint, {
    method: 'GET',
    headers: {
      cookie: cookieHeader ?? '',
    },
  });

  if (!response.ok) {
    return null;
  }

  const payload = (await response.json().catch(() => null)) as {
    session?: { id: string; token: string; expiresAt: string; userId: string };
    user?: { id: string; name: string; email: string; role?: string; banned?: boolean };
  } | null;

  if (!payload?.session || !payload?.user || payload.user.banned) {
    return null;
  }

  const role = isValidRole(payload.user.role) ? payload.user.role : 'WAREHOUSE_OPERATOR';

  return {
    session: payload.session,
    user: {
      id: payload.user.id,
      name: payload.user.name,
      email: payload.user.email,
      role,
      banned: payload.user.banned,
    },
  };
}

export class AuthGuard {
  private readonly resolveSession: SessionResolver;

  constructor(resolveSession: SessionResolver = resolveSessionFromBetterAuth) {
    this.resolveSession = resolveSession;
  }

  async requireSession(cookieHeader: string | undefined): Promise<SessionLookupResult> {
    try {
      const context = await this.resolveSession(cookieHeader);
      if (!context) {
        return {
          context: null,
          error: 'UNAUTHORIZED',
          message: 'Active Better Auth session is required.',
        };
      }
      if (context.user.banned) {
        return {
          context: null,
          error: 'FORBIDDEN',
          message: 'User account is suspended.',
        };
      }
      return { context };
    } catch {
      return {
        context: null,
        error: 'AUTH_SERVICE_UNAVAILABLE',
        message: 'Unable to verify session with Better Auth service.',
      };
    }
  }

  async requireRoles(
    cookieHeader: string | undefined,
    allowedRoles: readonly AppRole[],
  ): Promise<SessionLookupResult> {
    const result = await this.requireSession(cookieHeader);
    if (!result.context) return result;

    if (!hasRole(result.context.user.role, allowedRoles)) {
      return {
        context: null,
        error: 'FORBIDDEN',
        message: `Role ${result.context.user.role} is not permitted for this resource.`,
      };
    }
    return result;
  }

  async requirePermission(
    cookieHeader: string | undefined,
    resource: ResourceKey,
    action: string,
  ): Promise<SessionLookupResult> {
    const result = await this.requireSession(cookieHeader);
    if (!result.context) return result;

    if (!hasPermission(result.context.user.role, resource, action)) {
      return {
        context: null,
        error: 'FORBIDDEN',
        message: `Role ${result.context.user.role} lacks permission ${resource}:${action}.`,
      };
    }
    return result;
  }
}
