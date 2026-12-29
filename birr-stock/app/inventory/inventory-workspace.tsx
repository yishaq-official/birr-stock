"use client";

import { useState } from "react";
import Link from "next/link";
import { CatalogBrowser } from "./catalog-browser";
import { WarehouseTree } from "./warehouse-tree";
import { LedgerPanel } from "./ledger-panel";

export function InventoryWorkspace() {
  const [tab, setTab] = useState<"catalog" | "warehouse" | "ledger">("catalog");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-gray-800 pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setTab("catalog")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "catalog"
                ? "bg-blue-600 text-white"
                : "bg-gray-900 text-gray-400 hover:text-white"
            }`}
          >
            Product Catalog &amp; Barcodes
          </button>
          <button
            type="button"
            onClick={() => setTab("warehouse")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "warehouse"
                ? "bg-blue-600 text-white"
                : "bg-gray-900 text-gray-400 hover:text-white"
            }`}
          >
            Warehouse Location Tree
          </button>
          <button
            type="button"
            onClick={() => setTab("ledger")}
            className={`rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
              tab === "ledger"
                ? "bg-blue-600 text-white"
                : "bg-gray-900 text-gray-400 hover:text-white"
            }`}
          >
            Ledger &amp; Balances
          </button>
        </div>

        <Link
          href="/inventory/transfer"
          className="rounded-lg border border-blue-700/60 bg-blue-950/30 px-3 py-2 text-xs font-semibold text-blue-300 hover:bg-blue-600 hover:text-white"
        >
          Handheld Transfer →
        </Link>
      </div>

      {tab === "catalog" ? (
        <CatalogBrowser />
      ) : tab === "warehouse" ? (
        <WarehouseTree />
      ) : (
        <LedgerPanel />
      )}
    </div>
  );
}
