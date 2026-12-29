import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { auth, type AuthSession } from "./auth";
import { ALL_ROLES, type AppRole } from "./permissions";

export async function getServerSession(): Promise<AuthSession | null> {
  const session = await auth.api.getSession({
    headers: await headers(),
  });
  return session;
}

export async function requireServerSession(redirectTo = "/login"): Promise<AuthSession> {
  const session = await getServerSession();
  if (!session) {
    redirect(redirectTo);
  }
  return session;
}

export function normalizeRole(role?: string | null): AppRole {
  if (role && (ALL_ROLES as string[]).includes(role)) {
    return role as AppRole;
  }
  return "WAREHOUSE_OPERATOR";
}

export async function requireRole(
  allowedRoles: AppRole[],
  options?: { redirectTo?: string },
): Promise<AuthSession> {
  const session = await requireServerSession(options?.redirectTo);
  const role = normalizeRole(session.user.role);
  if (!allowedRoles.includes(role)) {
    redirect("/?error=forbidden");
  }
  return session;
}
