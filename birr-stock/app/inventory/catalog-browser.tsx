"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type ProductVariantView, type ProductView } from "@/lib/api-client";
import { VariantDetailModal } from "./variant-detail-modal";

export function CatalogBrowser() {
  const [products, setProducts] = useState<ProductView[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanMessage, setScanMessage] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ productTitle: string; variant: ProductVariantView } | null>(null);

  const loadProducts = useCallback(async (opts?: { page?: number; q?: string; category?: string }) => {
    setLoading(true);
    setError(null);
    const res = await api.listProducts({
      page: opts?.page ?? page,
      limit: 10,
      q: opts?.q ?? query,
      category: opts?.category ?? category,
    });
    setLoading(false);

    if (res.error || !res.data) {
      setError(res.error || "Unable to load catalog from backend.");
      return;
    }

    setProducts(res.data.items);
    setTotal(res.data.total);
    setPage(res.data.page);
    setTotalPages(res.data.totalPages);
  }, [category, page, query]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadProducts();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadProducts]);

  async function handleSearchSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setScanMessage(null);
    const trimmed = query.trim();

    // Try exact barcode scan lookup first when Enter is pressed
    if (trimmed.length >= 3) {
      const scanRes = await api.lookupBarcode(trimmed);
      if (scanRes.data?.data) {
        const hit = scanRes.data.data;
        setScanMessage(`Matched barcode "${trimmed}" → ${hit.variant.sku}`);
        setSelected({ productTitle: hit.product.title, variant: hit.variant });
        return;
      }
    }

    setPage(1);
    void loadProducts({ page: 1, q: trimmed });
  }

  return (
    <div className="space-y-5">
      {/* Search & Barcode Lookup Bar */}
      <form onSubmit={handleSearchSubmit} className="flex flex-wrap items-center gap-3">
        <input
          type="text"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search SKU, product title, or scan barcode and press Enter..."
          className="scanner-listening flex-1 min-w-64 rounded-lg border border-gray-700 bg-gray-950 px-4 py-2.5 text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500 focus:ring-1 focus:ring-blue-500"
        />
        <select
          value={category}
          onChange={(e) => {
            setCategory(e.target.value);
            setPage(1);
          }}
          className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2.5 text-sm text-gray-200 outline-none focus:border-blue-500"
        >
          <option value="">All Categories</option>
          <option value="Apparel">Apparel</option>
          <option value="Accessories">Accessories</option>
          <option value="Bundles">Bundles</option>
          <option value="Supplies">Supplies</option>
        </select>
        <button
          type="submit"
          className="rounded-lg bg-blue-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-500"
        >
          Search / Scan
        </button>
      </form>

      {scanMessage && (
        <div className="rounded-lg border border-emerald-800/60 bg-emerald-950/40 px-4 py-2 text-xs text-emerald-300">
          {scanMessage}
        </div>
      )}

      {error && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-amber-800/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          <span>
            {error}. Ensure the backend API is running on port 4000 and you are signed in.
          </span>
          <button
            type="button"
            onClick={() => void loadProducts()}
            className="rounded-lg border border-amber-700 px-3 py-1 text-xs font-semibold hover:bg-amber-900/40"
          >
            Retry
          </button>
        </div>
      )}

      {/* Catalog Table */}
      <div className="overflow-x-auto rounded-xl border border-gray-800 bg-gray-900/40">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-gray-800 bg-gray-900/80 text-xs uppercase tracking-wider text-gray-400">
            <tr>
              <th className="px-4 py-3">Product / Category</th>
              <th className="px-4 py-3">SKU</th>
              <th className="px-4 py-3">Variant</th>
              <th className="px-4 py-3">Barcodes</th>
              <th className="px-4 py-3">Weight (Gross / DIM)</th>
              <th className="px-4 py-3 text-right">Details</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-800/60">
            {loading ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-500">
                  Loading catalog...
                </td>
              </tr>
            ) : products.length === 0 ? (
              <tr>
                <td colSpan={6} className="px-4 py-10 text-center text-gray-500">
                  No matching products found.
                </td>
              </tr>
            ) : (
              products.flatMap((product) =>
                product.variants.map((variant) => (
                  <tr key={variant.id} className="hover:bg-gray-800/30 transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-medium text-white">{product.title}</div>
                      <div className="text-xs text-gray-500">{product.category || "Uncategorized"}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs font-semibold text-blue-400">
                      {variant.sku}
                    </td>
                    <td className="px-4 py-3 text-xs text-gray-300">
                      <span>{variant.title}</span>
                      {variant.isBundle && (
                        <span className="ml-2 rounded border border-purple-800/60 bg-purple-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-purple-300">
                          BOM
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-400">
                      {variant.barcodes[0]?.barcode || "—"}
                      {variant.barcodes.length > 1 && (
                        <span className="ml-1.5 text-[10px] text-gray-500">
                          +{variant.barcodes.length - 1} more
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-300">
                      {variant.weightGrams}g / {variant.dimWeightGrams}g
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setSelected({ productTitle: product.title, variant })}
                        className="rounded-lg border border-gray-700 px-2.5 py-1 text-xs font-medium text-gray-200 hover:border-blue-500 hover:text-white"
                      >
                        Inspect
                      </button>
                    </td>
                  </tr>
                ))
              )
            )}
          </tbody>
        </table>
      </div>

      {/* Pagination Footer */}
      <div className="flex items-center justify-between text-xs text-gray-400">
        <span>
          Showing page {page} of {totalPages} ({total} products)
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={page <= 1}
            onClick={() => setPage((p) => Math.max(1, p - 1))}
            className="rounded-lg border border-gray-700 px-3 py-1.5 hover:border-gray-500 disabled:opacity-40"
          >
            Previous
          </button>
          <button
            type="button"
            disabled={page >= totalPages}
            onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
            className="rounded-lg border border-gray-700 px-3 py-1.5 hover:border-gray-500 disabled:opacity-40"
          >
            Next
          </button>
        </div>
      </div>

      {selected && (
        <VariantDetailModal
          productTitle={selected.productTitle}
          variant={selected.variant}
          onClose={() => setSelected(null)}
          onBarcodeAdded={() => {
            void loadProducts();
            setSelected(null);
          }}
        />
      )}
    </div>
  );
}
