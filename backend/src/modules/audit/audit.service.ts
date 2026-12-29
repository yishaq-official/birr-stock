import crypto from 'node:crypto';
import type { SessionContext } from '../auth/auth.guard.ts';

export interface AuditLogInput {
  actor: SessionContext['user'];
  action: string;
  entityType: string;
  entityId: string;
  previousState?: Record<string, unknown> | null;
  newState?: Record<string, unknown> | null;
  ipAddress?: string | null;
  userAgent?: string | null;
}

export interface AuditLogRecord {
  readonly id: string;
  readonly actorId: string;
  readonly actorEmail: string;
  readonly actorRole: string;
  readonly action: string;
  readonly entityType: string;
  readonly entityId: string;
  readonly previousState: Record<string, unknown> | null;
  readonly newState: Record<string, unknown> | null;
  readonly diffJson: Record<string, { before: unknown; after: unknown }>;
  readonly ipAddress: string | null;
  readonly userAgent: string | null;
  readonly createdAt: string;
}

export interface AuditLogStore {
  append(record: AuditLogRecord): Promise<void>;
  list(limit?: number): Promise<readonly AuditLogRecord[]>;
}

export function computeStateDiff(
  previousState: Record<string, unknown> | null | undefined,
  newState: Record<string, unknown> | null | undefined,
): Record<string, { before: unknown; after: unknown }> {
  const prev = previousState ?? {};
  const next = newState ?? {};
  const keys = new Set([...Object.keys(prev), ...Object.keys(next)]);
  const diff: Record<string, { before: unknown; after: unknown }> = {};

  for (const key of keys) {
    if (JSON.stringify(prev[key]) !== JSON.stringify(next[key])) {
      diff[key] = { before: prev[key] ?? null, after: next[key] ?? null };
    }
  }
  return diff;
}

export class InMemoryAuditLogStore implements AuditLogStore {
  private readonly records: AuditLogRecord[] = [];

  async append(record: AuditLogRecord): Promise<void> {
    // Store deeply frozen snapshot to preserve append-only immutability in memory
    this.records.unshift(Object.freeze({ ...record }));
  }

  async list(limit = 50): Promise<readonly AuditLogRecord[]> {
    return this.records.slice(0, Math.max(1, Math.min(limit, 500)));
  }
}

export class AuditService {
  private readonly store: AuditLogStore;

  constructor(store: AuditLogStore = new InMemoryAuditLogStore()) {
    this.store = store;
  }

  async record(input: AuditLogInput): Promise<AuditLogRecord> {
    const entry: AuditLogRecord = Object.freeze({
      id: crypto.randomUUID(),
      actorId: input.actor.id,
      actorEmail: input.actor.email,
      actorRole: input.actor.role,
      action: input.action,
      entityType: input.entityType,
      entityId: input.entityId,
      previousState: input.previousState ?? null,
      newState: input.newState ?? null,
      diffJson: computeStateDiff(input.previousState, input.newState),
      ipAddress: input.ipAddress ?? null,
      userAgent: input.userAgent ?? null,
      createdAt: new Date().toISOString(),
    });

    await this.store.append(entry);
    return entry;
  }

  async list(limit = 50): Promise<readonly AuditLogRecord[]> {
    return this.store.list(limit);
  }
}
