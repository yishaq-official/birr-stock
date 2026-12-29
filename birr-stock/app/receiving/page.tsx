import type { Metadata } from "next";
import { ReceivingWorkspace } from "./receiving-workspace";

export const metadata: Metadata = {
  title: "Inbound & PO Receiving | BirrStock IMS",
  description: "Purchase order lifecycle management, barcode dock receiving, quarantine routing, and landed cost allocation.",
};

export default function ReceivingPage() {
  return (
    <div className="mx-auto w-full max-w-7xl flex-1 space-y-6 p-8">
      <div className="border-b border-gray-800 pb-5">
        <span className="inline-block rounded border border-blue-800/50 bg-blue-950 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-400">
          Phase 4 • Inbound Logistics
        </span>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">
          Purchase Orders &amp; Dock Receiving
        </h1>
        <p className="mt-1 text-sm text-gray-400">
          Manage vendor POs, scan incoming deliveries with audio feedback, quarantine damaged goods, and allocate landed costs.
        </p>
      </div>

      <ReceivingWorkspace />
    </div>
  );
}
