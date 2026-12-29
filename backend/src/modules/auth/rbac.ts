export const ROLES = [
  'SUPER_ADMIN',
  'OPERATIONS_ADMIN',
  'INVENTORY_CONTROLLER',
  'WAREHOUSE_OPERATOR',
  'PACK_STATION',
  'PROCUREMENT',
] as const;

export type AppRole = (typeof ROLES)[number];

export const ADMIN_ROLES: readonly AppRole[] = ['SUPER_ADMIN', 'OPERATIONS_ADMIN'];

export const ROLE_PERMISSIONS = {
  SUPER_ADMIN: {
    inventory: ['read', 'adjust', 'transfer', 'writeoff:approve'],
    costs: ['read', 'update'],
    purchaseOrder: ['read', 'create', 'approve', 'receive'],
    fulfillment: ['read', 'pick', 'pack', 'ship'],
    rma: ['read', 'receive', 'grade'],
    audit: ['read'],
    users: ['read', 'create', 'update', 'ban', 'set-role', 'delete'],
    settings: ['read', 'update'],
  },
  OPERATIONS_ADMIN: {
    inventory: ['read', 'adjust', 'transfer', 'writeoff:approve'],
    costs: ['read', 'update'],
    purchaseOrder: ['read', 'create', 'approve', 'receive'],
    fulfillment: ['read', 'pick', 'pack', 'ship'],
    rma: ['read', 'receive', 'grade'],
    audit: ['read'],
    users: ['read', 'create', 'update', 'ban', 'set-role'],
    settings: ['read', 'update'],
  },
  INVENTORY_CONTROLLER: {
    inventory: ['read', 'adjust', 'transfer', 'writeoff:approve'],
    costs: ['read'],
    purchaseOrder: ['read'],
    fulfillment: ['read'],
    rma: ['read', 'grade'],
    audit: ['read'],
    users: [],
    settings: ['read'],
  },
  WAREHOUSE_OPERATOR: {
    inventory: ['read', 'transfer'],
    costs: [],
    purchaseOrder: ['read', 'receive'],
    fulfillment: ['read', 'pick'],
    rma: ['read', 'receive'],
    audit: [],
    users: [],
    settings: [],
  },
  PACK_STATION: {
    inventory: ['read'],
    costs: [],
    purchaseOrder: [],
    fulfillment: ['read', 'pack', 'ship'],
    rma: [],
    audit: [],
    users: [],
    settings: [],
  },
  PROCUREMENT: {
    inventory: ['read'],
    costs: ['read', 'update'],
    purchaseOrder: ['read', 'create', 'receive'],
    fulfillment: [],
    rma: ['read'],
    audit: [],
    users: [],
    settings: [],
  },
} as const;

export type ResourceKey = keyof typeof ROLE_PERMISSIONS.SUPER_ADMIN;

export function isValidRole(value: unknown): value is AppRole {
  return typeof value === 'string' && (ROLES as readonly string[]).includes(value);
}

export function hasRole(userRole: string | null | undefined, allowedRoles: readonly AppRole[]): boolean {
  if (!userRole) return false;
  const roles = userRole.split(',').map((r) => r.trim());
  return roles.some((role) => isValidRole(role) && allowedRoles.includes(role));
}

export function hasPermission(
  userRole: string | null | undefined,
  resource: ResourceKey,
  action: string,
): boolean {
  if (!userRole) return false;
  const roles = userRole.split(',').map((r) => r.trim());
  return roles.some((role) => {
    if (!isValidRole(role)) return false;
    const actions = ROLE_PERMISSIONS[role][resource] as readonly string[];
    return actions.includes(action);
  });
}
