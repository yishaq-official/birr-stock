"use client";

import { useState, type FormEvent } from "react";
import { api, type ProductBarcode, type ProductVariantView } from "@/lib/api-client";

interface VariantDetailModalProps {
  productTitle: string;
  variant: ProductVariantView;
  onClose: () => void;
  onBarcodeAdded: () => void;
}

export function VariantDetailModal({
  productTitle,
  variant,
  onClose,
  onBarcodeAdded,
}: VariantDetailModalProps) {
  const [barcode, setBarcode] = useState("");
  const [barcodeType, setBarcodeType] = useState<ProductBarcode["barcodeType"]>("CODE128");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  async function handleAttachBarcode(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setSaving(true);
    const res = await api.attachBarcode({
      variantId: variant.id,
      barcode: barcode.trim(),
      barcodeType,
    });
    setSaving(false);
    if (res.error) {
      setError(res.error);
      return;
    }
    setBarcode("");
    onBarcodeAdded();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={`Variant details for ${variant.sku}`}
    >
      <div className="w-full max-w-2xl rounded-2xl border border-gray-800 bg-[#0d1320] p-6 shadow-2xl">
        <div className="flex items-start justify-between gap-4 border-b border-gray-800 pb-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-mono text-sm font-bold text-blue-400">{variant.sku}</span>
              {variant.isBundle && (
                <span className="rounded border border-purple-800/60 bg-purple-950/60 px-2 py-0.5 text-[10px] font-semibold uppercase text-purple-300">
                  Virtual Bundle
                </span>
              )}
              {!variant.isActive && (
                <span className="rounded border border-gray-700 bg-gray-800 px-2 py-0.5 text-[10px] font-semibold uppercase text-gray-400">
                  Archived
                </span>
              )}
            </div>
            <h2 className="mt-1 text-lg font-semibold text-white">{variant.title}</h2>
            <p className="text-xs text-gray-400">{productTitle}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-700 px-2.5 py-1 text-xs text-gray-300 hover:border-gray-500 hover:text-white"
          >
            Close
          </button>
        </div>

        {/* Physical Dimensions & DIM Weight */}
        <div className="mt-5 grid grid-cols-2 gap-3 sm:grid-cols-5">
          {[
            { label: "Gross Weight", value: `${variant.weightGrams} g` },
            { label: "DIM Weight", value: `${variant.dimWeightGrams} g` },
            { label: "Length", value: `${variant.lengthMm} mm` },
            { label: "Width", value: `${variant.widthMm} mm` },
            { label: "Height", value: `${variant.heightMm} mm` },
          ].map((item) => (
            <div key={item.label} className="rounded-lg border border-gray-800 bg-gray-900/60 p-3">
              <span className="block text-[10px] uppercase tracking-wider text-gray-500">
                {item.label}
              </span>
              <span className="mt-1 block font-mono text-sm font-semibold text-gray-100">
                {item.value}
              </span>
            </div>
          ))}
        </div>

        {/* Registered Barcodes */}
        <div className="mt-6">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
            Registered Barcodes ({variant.barcodes.length})
          </h3>
          <div className="mt-2 space-y-2">
            {variant.barcodes.length === 0 ? (
              <p className="text-xs text-gray-500">No barcodes registered yet.</p>
            ) : (
              variant.barcodes.map((bc) => (
                <div
                  key={bc.id}
                  className="flex items-center justify-between rounded-lg border border-gray-800 bg-gray-900/50 px-3 py-2 text-xs"
                >
                  <span className="font-mono font-medium text-gray-100">{bc.barcode}</span>
                  <div className="flex items-center gap-2">
                    <span className="rounded border border-gray-700 bg-gray-800 px-1.5 py-0.5 text-[10px] text-gray-300">
                      {bc.barcodeType}
                    </span>
                    {bc.isPrimary && (
                      <span className="rounded border border-emerald-800/60 bg-emerald-950/60 px-1.5 py-0.5 text-[10px] text-emerald-300">
                        Primary
                      </span>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          <form onSubmit={handleAttachBarcode} className="mt-3 flex flex-wrap gap-2">
            <input
              type="text"
              required
              minLength={3}
              value={barcode}
              onChange={(e) => setBarcode(e.target.value)}
              placeholder="Scan or enter new barcode..."
              className="flex-1 min-w-44 rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 font-mono text-xs text-white placeholder-gray-500 outline-none focus:border-blue-500"
            />
            <select
              value={barcodeType}
              onChange={(e) => setBarcodeType(e.target.value as ProductBarcode["barcodeType"])}
              className="rounded-lg border border-gray-700 bg-gray-950 px-2.5 py-2 text-xs text-gray-200 outline-none focus:border-blue-500"
            >
              <option value="UPC">UPC</option>
              <option value="EAN">EAN</option>
              <option value="CODE128">CODE128</option>
              <option value="QR">QR</option>
            </select>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-60"
            >
              {saving ? "Adding..." : "Attach Barcode"}
            </button>
          </form>
          {error && <p className="mt-2 text-xs text-red-400">{error}</p>}
        </div>

        {/* Virtual Bundle Components (BOM) */}
        {variant.isBundle && (
          <div className="mt-6 border-t border-gray-800 pt-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
              Bill of Materials (BOM Components)
            </h3>
            <div className="mt-2 space-y-2">
              {variant.bundleComponents.length === 0 ? (
                <p className="text-xs text-gray-500">No component SKUs assigned.</p>
              ) : (
                variant.bundleComponents.map((comp) => (
                  <div
                    key={comp.componentVariantId}
                    className="flex items-center justify-between rounded-lg border border-purple-900/40 bg-purple-950/20 px-3 py-2 text-xs"
                  >
                    <div>
                      <span className="font-mono font-semibold text-purple-300">
                        {comp.componentSku}
                      </span>
                      <span className="ml-2 text-gray-400">{comp.componentTitle}</span>
                    </div>
                    <span className="font-mono font-semibold text-white">
                      × {comp.quantityMultiplier}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
