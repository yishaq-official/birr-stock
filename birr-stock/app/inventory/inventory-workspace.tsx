"use client";

import { useState } from "react";
import { CatalogBrowser } from "./catalog-browser";
import { WarehouseTree } from "./warehouse-tree";

export function InventoryWorkspace() {
  const [tab, setTab] = useState<"catalog" | "warehouse">("catalog");

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2 border-b border-gray-800 pb-3">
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
      </div>

      {tab === "catalog" ? <CatalogBrowser /> : <WarehouseTree />}
    </div>
  );
}
