import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getSessionCookie } from "better-auth/cookies";

const PROTECTED_PREFIXES = [
  "/finance",
  "/settings",
  "/inventory",
  "/receiving",
  "/waves",
  "/pack",
  "/returns",
  "/channels",
];

/**
 * Next.js 16 Proxy (replaces deprecated `middleware.ts`).
 * Performs fast, optimistic session-cookie checks and redirects unauthenticated
 * requests away from protected warehouse/admin routes.
 * Authoritative session + RBAC verification still runs inside Server Components,
 * Route Handlers, and backend API guards (`auth.api.getSession`).
 */
export function proxy(request: NextRequest) {
  const { pathname, search } = request.nextUrl;

  const isProtected = PROTECTED_PREFIXES.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );

  if (!isProtected) {
    return NextResponse.next();
  }

  const sessionCookie = getSessionCookie(request);
  if (!sessionCookie) {
    const loginUrl = new URL("/login", request.url);
    loginUrl.searchParams.set("callbackUrl", `${pathname}${search}`);
    return NextResponse.redirect(loginUrl);
  }

  return NextResponse.next();
}

export const config = {
  matcher: [
    "/((?!api|_next/static|_next/image|favicon.ico|manifest.json|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
