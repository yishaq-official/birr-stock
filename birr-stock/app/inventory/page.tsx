import type { Metadata } from "next";
import { InventoryWorkspace } from "./inventory-workspace";

export const metadata: Metadata = {
  title: "Catalog & Warehouse Locations | BirrStock IMS",
  description: "Manage product master data, multi-barcodes, virtual bundles, and 6-level warehouse bin hierarchies.",
};

export default function InventoryPage() {
  return (
    <div className="mx-auto w-full max-w-7xl flex-1 space-y-6 p-8">
      <div className="border-b border-gray-800 pb-5">
        <span className="inline-block rounded border border-blue-800/50 bg-blue-950 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-blue-400">
          Phase 2 • Master Data
        </span>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-white">
          Inventory Catalog &amp; Warehouse Layout
        </h1>
        <p className="mt-1 text-sm text-gray-400">
          Search SKUs, scan barcodes for instant lookup, inspect virtual bundle BOMs, and browse 6-level bin locations.
        </p>
      </div>

      <InventoryWorkspace />
    </div>
  );
}
