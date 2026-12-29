import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = {
  title: "Operator Sign In | BirrStock IMS",
  description: "Sign in with your internal BirrStock operator account powered by Better Auth.",
};

export default function LoginPage() {
  return (
    <div className="flex flex-1 items-center justify-center px-6 py-12">
      <div className="w-full max-w-md rounded-2xl border border-gray-800 bg-gray-900/70 p-8 shadow-2xl">
        <div className="mb-6 space-y-1">
          <span className="inline-block rounded border border-blue-800/50 bg-blue-950 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-400">
            Better Auth Protected
          </span>
          <h1 className="text-2xl font-bold tracking-tight text-white">Operator Sign In</h1>
          <p className="text-sm text-gray-400">
            Authenticate to access warehouse operations, ledger controls, and pack stations.
          </p>
        </div>

        <Suspense
          fallback={<div className="h-52 animate-pulse rounded-lg bg-gray-800/50" />}
        >
          <LoginForm />
        </Suspense>

        <div className="mt-6 border-t border-gray-800 pt-4 text-xs text-gray-500">
          Need access or a role change? Contact an Operations Administrator.
        </div>
      </div>
    </div>
  );
}
