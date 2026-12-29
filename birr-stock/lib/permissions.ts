import { createAccessControl } from "better-auth/plugins/access";
import { defaultStatements } from "better-auth/plugins/admin/access";

/**
 * Shared BirrStock RBAC permission statements used by both
 * Better Auth server (`lib/auth.ts`) and React client (`lib/auth-client.ts`).
 */
export const statement = {
  ...defaultStatements,
  inventory: ["read", "adjust", "transfer", "writeoff:approve"],
  costs: ["read", "update"],
  purchaseOrder: ["read", "create", "approve", "receive"],
  fulfillment: ["read", "pick", "pack", "ship"],
  rma: ["read", "receive", "grade"],
  audit: ["read"],
  settings: ["read", "update"],
} as const;

export const ac = createAccessControl(statement);

export const SUPER_ADMIN = ac.newRole({
  user: ["create", "list", "set-role", "ban", "impersonate", "delete", "set-password", "update", "get"],
  session: ["list", "revoke", "delete"],
  inventory: ["read", "adjust", "transfer", "writeoff:approve"],
  costs: ["read", "update"],
  purchaseOrder: ["read", "create", "approve", "receive"],
  fulfillment: ["read", "pick", "pack", "ship"],
  rma: ["read", "receive", "grade"],
  audit: ["read"],
  settings: ["read", "update"],
});

export const OPERATIONS_ADMIN = ac.newRole({
  user: ["create", "list", "set-role", "ban", "set-password", "update", "get"],
  session: ["list", "revoke"],
  inventory: ["read", "adjust", "transfer", "writeoff:approve"],
  costs: ["read", "update"],
  purchaseOrder: ["read", "create", "approve", "receive"],
  fulfillment: ["read", "pick", "pack", "ship"],
  rma: ["read", "receive", "grade"],
  audit: ["read"],
  settings: ["read", "update"],
});

export const INVENTORY_CONTROLLER = ac.newRole({
  inventory: ["read", "adjust", "transfer", "writeoff:approve"],
  costs: ["read"],
  purchaseOrder: ["read"],
  fulfillment: ["read"],
  rma: ["read", "grade"],
  audit: ["read"],
  settings: ["read"],
});

export const WAREHOUSE_OPERATOR = ac.newRole({
  inventory: ["read", "transfer"],
  purchaseOrder: ["read", "receive"],
  fulfillment: ["read", "pick"],
  rma: ["read", "receive"],
});

export const PACK_STATION = ac.newRole({
  inventory: ["read"],
  fulfillment: ["read", "pack", "ship"],
});

export const PROCUREMENT = ac.newRole({
  inventory: ["read"],
  costs: ["read", "update"],
  purchaseOrder: ["read", "create", "receive"],
  rma: ["read"],
});

export const roles = {
  SUPER_ADMIN,
  OPERATIONS_ADMIN,
  INVENTORY_CONTROLLER,
  WAREHOUSE_OPERATOR,
  PACK_STATION,
  PROCUREMENT,
};

export type AppRole = keyof typeof roles;

export const ALL_ROLES = Object.keys(roles) as AppRole[];

export const ADMIN_ROLES: AppRole[] = ["SUPER_ADMIN", "OPERATIONS_ADMIN"];
