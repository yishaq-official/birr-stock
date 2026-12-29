import type { Metadata } from "next";
import Link from "next/link";
import { TransferFlow } from "./transfer-flow";

export const metadata: Metadata = {
  title: "Handheld Bin Transfer | BirrStock IMS",
  description: "Mobile barcode-guided bin-to-bin stock transfer workflow.",
};

export default function TransferPage() {
  return (
    <div className="mx-auto w-full max-w-2xl flex-1 space-y-6 p-6">
      <div className="flex items-center justify-between border-b border-gray-800 pb-4">
        <div>
          <span className="inline-block rounded border border-blue-800/50 bg-blue-950 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-400">
            Handheld Floor Mode
          </span>
          <h1 className="mt-1 text-2xl font-extrabold text-white">Bin-to-Bin Transfer</h1>
        </div>
        <Link
          href="/inventory"
          className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-300 hover:text-white"
        >
          ← Back
        </Link>
      </div>

      <TransferFlow />
    </div>
  );
}
