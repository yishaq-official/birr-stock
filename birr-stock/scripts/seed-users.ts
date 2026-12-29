import { auth, dbPool } from "../lib/auth";
import type { AppRole } from "../lib/permissions";

interface SeedUser {
  name: string;
  email: string;
  password: string;
  role: AppRole;
}

const DEFAULT_SEED_PASSWORD = process.env.SEED_DEFAULT_PASSWORD || "BirrStock!2026";

const SEED_USERS: SeedUser[] = [
  {
    name: "System Super Admin",
    email: "admin@birrstock.local",
    password: DEFAULT_SEED_PASSWORD,
    role: "SUPER_ADMIN",
  },
  {
    name: "Operations Admin",
    email: "ops@birrstock.local",
    password: DEFAULT_SEED_PASSWORD,
    role: "OPERATIONS_ADMIN",
  },
  {
    name: "Inventory Controller",
    email: "controller@birrstock.local",
    password: DEFAULT_SEED_PASSWORD,
    role: "INVENTORY_CONTROLLER",
  },
  {
    name: "Warehouse Operator",
    email: "operator@birrstock.local",
    password: DEFAULT_SEED_PASSWORD,
    role: "WAREHOUSE_OPERATOR",
  },
  {
    name: "Pack Station Specialist",
    email: "pack@birrstock.local",
    password: DEFAULT_SEED_PASSWORD,
    role: "PACK_STATION",
  },
  {
    name: "Procurement Specialist",
    email: "procurement@birrstock.local",
    password: DEFAULT_SEED_PASSWORD,
    role: "PROCUREMENT",
  },
];

async function main() {
  try {
    for (const seed of SEED_USERS) {
      const existing = await dbPool.query<{ id: string }>(
        'SELECT id FROM "user" WHERE email = $1 LIMIT 1',
        [seed.email],
      );

      if (existing.rowCount && existing.rowCount > 0) {
        console.log(`[seed] Skipping existing user: ${seed.email} (${seed.role})`);
        continue;
      }

      await auth.api.createUser({
        body: {
          name: seed.name,
          email: seed.email,
          password: seed.password,
          role: seed.role,
        },
      });
      console.log(`[seed] Created user: ${seed.email} (${seed.role})`);
    }
  } finally {
    await dbPool.end();
  }
}

main().catch((err) => {
  console.error("[seed] Failed to seed users:", err);
  process.exit(1);
});
