"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useSession, signOut } from "@/lib/auth-client";

const ROLE_BADGE_STYLES: Record<string, string> = {
  SUPER_ADMIN: "border-red-800/60 bg-red-950/60 text-red-300",
  OPERATIONS_ADMIN: "border-amber-800/60 bg-amber-950/60 text-amber-300",
  INVENTORY_CONTROLLER: "border-purple-800/60 bg-purple-950/60 text-purple-300",
  PROCUREMENT: "border-cyan-800/60 bg-cyan-950/60 text-cyan-300",
  PACK_STATION: "border-emerald-800/60 bg-emerald-950/60 text-emerald-300",
  WAREHOUSE_OPERATOR: "border-blue-800/60 bg-blue-950/60 text-blue-300",
};

function getInitials(name?: string | null, email?: string | null): string {
  const source = name?.trim() || email?.trim() || "OP";
  const parts = source.split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function UserMenu() {
  const router = useRouter();
  const { data: session, isPending } = useSession();

  async function handleSignOut() {
    await signOut();
    router.push("/login");
    router.refresh();
  }

  if (isPending) {
    return <div className="h-8 w-28 animate-pulse rounded-lg bg-gray-800/70" />;
  }

  if (!session?.user) {
    return (
      <Link
        href="/login"
        className="rounded-lg border border-blue-700/60 bg-blue-600/20 px-3 py-1.5 text-xs font-semibold text-blue-300 transition-colors hover:bg-blue-600 hover:text-white"
      >
        Sign In
      </Link>
    );
  }

  const user = session.user as { name?: string | null; email?: string | null; role?: string | null };
  const role = user.role || "WAREHOUSE_OPERATOR";
  const badgeStyle = ROLE_BADGE_STYLES[role] || ROLE_BADGE_STYLES.WAREHOUSE_OPERATOR;

  return (
    <div className="flex items-center gap-3">
      <div className="flex items-center gap-2 rounded-lg border border-gray-800 bg-gray-900 px-2.5 py-1.5">
        <span className="flex h-6 w-6 items-center justify-center rounded-full bg-blue-600 text-[10px] font-bold text-white">
          {getInitials(user.name, user.email)}
        </span>
        <div className="hidden flex-col leading-tight sm:flex">
          <span className="text-xs font-medium text-gray-100">{user.name || user.email}</span>
          <span
            className={`mt-0.5 inline-block w-fit rounded border px-1.5 py-px text-[9px] font-semibold uppercase tracking-wide ${badgeStyle}`}
          >
            {role.replace(/_/g, " ")}
          </span>
        </div>
      </div>
      <button
        type="button"
        onClick={handleSignOut}
        className="rounded-lg border border-gray-700 px-2.5 py-1.5 text-xs font-medium text-gray-300 transition-colors hover:border-gray-500 hover:text-white"
      >
        Sign Out
      </button>
    </div>
  );
}
