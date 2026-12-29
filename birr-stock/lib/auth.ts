import { betterAuth } from "better-auth";
import { admin } from "better-auth/plugins";
import { nextCookies } from "better-auth/next-js";
import { Pool } from "pg";
import { ac, roles, ADMIN_ROLES } from "./permissions";

const databaseUrl =
  process.env.DATABASE_URL ||
  "postgresql://birrstock:birrstock_dev_password@localhost:5432/birrstock_db";

export const dbPool = new Pool({
  connectionString: databaseUrl,
  max: 20,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 5_000,
});

export const auth = betterAuth({
  appName: "BirrStock IMS",
  database: dbPool,
  secret: process.env.BETTER_AUTH_SECRET,
  baseURL: process.env.BETTER_AUTH_URL || "http://localhost:3000",
  trustedOrigins: [
    process.env.BETTER_AUTH_URL || "http://localhost:3000",
    process.env.NEXT_PUBLIC_APP_URL || "http://localhost:3000",
    "http://localhost:4000",
  ],
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: false,
    minPasswordLength: 8,
  },
  session: {
    expiresIn: 60 * 60 * 24 * 7, // 7 days
    updateAge: 60 * 60 * 24, // refresh daily
    cookieCache: {
      enabled: true,
      maxAge: 60 * 5, // 5 minutes
    },
  },
  advanced: {
    useSecureCookies: process.env.NODE_ENV === "production",
  },
  plugins: [
    admin({
      ac,
      roles,
      defaultRole: "WAREHOUSE_OPERATOR",
      adminRoles: ADMIN_ROLES,
    }),
    nextCookies(),
  ],
});

export type AuthSession = typeof auth.$Infer.Session;
