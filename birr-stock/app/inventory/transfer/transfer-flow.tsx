"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { api, type ProductVariantView } from "@/lib/api-client";

type Step = 1 | 2 | 3 | 4 | 5;

export function TransferFlow() {
  const [step, setStep] = useState<Step>(1);
  const [sourceBinCode, setSourceBinCode] = useState("");
  const [skuOrBarcode, setSkuOrBarcode] = useState("");
  const [matchedVariant, setMatchedVariant] = useState<ProductVariantView | null>(null);
  const [warehouseId, setWarehouseId] = useState("");
  const [quantity, setQuantity] = useState(1);
  const [destinationBinCode, setDestinationBinCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [receipt, setReceipt] = useState<{ sourceOnHand: number; destOnHand: number } | null>(null);

  async function handleStep1(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!sourceBinCode.trim()) return;
    setStep(2);
  }

  async function handleStep2(e: FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    const lookup = await api.lookupBarcode(skuOrBarcode.trim());
    const whRes = await api.listWarehouses();
    setLoading(false);

    if (lookup.error || !lookup.data?.data) {
      setError(lookup.error || "Barcode not recognized. Please rescan item barcode.");
      return;
    }
    if (whRes.error || !whRes.data?.data[0]) {
      setError(whRes.error || "Unable to resolve active warehouse.");
      return;
    }

    setMatchedVariant(lookup.data.data.variant);
    setWarehouseId(whRes.data.data[0].id);
    setStep(3);
  }

  async function handleStep4(e: FormEvent) {
    e.preventDefault();
    setError(null);
    if (!matchedVariant || !warehouseId) return;

    if (destinationBinCode.trim().toUpperCase() === sourceBinCode.trim().toUpperCase()) {
      setError("Target bin must differ from source bin.");
      return;
    }

    setLoading(true);
    const res = await api.transferStock({
      variantId: matchedVariant.id,
      warehouseId,
      sourceBinCode: sourceBinCode.trim().toUpperCase(),
      destinationBinCode: destinationBinCode.trim().toUpperCase(),
      quantity,
    });
    setLoading(false);

    if (res.error || !res.data?.data) {
      setError(res.error || "Transfer failed.");
      return;
    }

    setReceipt({
      sourceOnHand: res.data.data.sourceBalance.quantityOnHand,
      destOnHand: res.data.data.destinationBalance.quantityOnHand,
    });
    setStep(5);
  }

  function reset() {
    setStep(1);
    setSourceBinCode("");
    setSkuOrBarcode("");
    setMatchedVariant(null);
    setQuantity(1);
    setDestinationBinCode("");
    setError(null);
    setReceipt(null);
  }

  return (
    <div className="mx-auto w-full max-w-md space-y-5">
      {/* Progress Bar */}
      <div className="flex items-center justify-between gap-2 text-xs font-semibold">
        {[
          { n: 1, label: "Source" },
          { n: 2, label: "Item" },
          { n: 3, label: "Qty" },
          { n: 4, label: "Target" },
        ].map((item) => (
          <div
            key={item.n}
            className={`flex-1 rounded-lg border px-2 py-2 text-center ${
              step === item.n
                ? "border-blue-500 bg-blue-950/60 text-blue-300"
                : step > item.n
                ? "border-emerald-800/60 bg-emerald-950/40 text-emerald-300"
                : "border-gray-800 bg-gray-900/50 text-gray-500"
            }`}
          >
            {item.n}. {item.label}
          </div>
        ))}
      </div>

      {error && (
        <div role="alert" className="rounded-xl border border-red-800/70 bg-red-950/50 px-4 py-3 text-sm text-red-200">
          {error}
        </div>
      )}

      {/* Step 1: Scan Source Bin */}
      {step === 1 && (
        <form onSubmit={handleStep1} className="space-y-4 rounded-2xl border border-gray-800 bg-gray-900/70 p-6">
          <h2 className="text-lg font-bold text-white">Step 1: Scan Source Bin</h2>
          <input
            type="text"
            required
            autoFocus
            value={sourceBinCode}
            onChange={(e) => setSourceBinCode(e.target.value)}
            placeholder="e.g. WH1-ZA-A01-R01-S01-B01"
            className="scanner-listening w-full rounded-xl border border-gray-700 bg-gray-950 px-4 py-4 font-mono text-base text-white outline-none focus:border-blue-500"
          />
          <button
            type="submit"
            className="w-full rounded-xl bg-blue-600 py-4 text-base font-bold text-white hover:bg-blue-500"
          >
            Confirm Source Bin
          </button>
        </form>
      )}

      {/* Step 2: Scan SKU / Barcode */}
      {step === 2 && (
        <form onSubmit={handleStep2} className="space-y-4 rounded-2xl border border-gray-800 bg-gray-900/70 p-6">
          <p className="font-mono text-xs text-emerald-400">Source: {sourceBinCode.toUpperCase()}</p>
          <h2 className="text-lg font-bold text-white">Step 2: Scan Item Barcode</h2>
          <input
            type="text"
            required
            autoFocus
            value={skuOrBarcode}
            onChange={(e) => setSkuOrBarcode(e.target.value)}
            placeholder="e.g. 850001001011 or BRS-HD-BLK-S"
            className="scanner-listening w-full rounded-xl border border-gray-700 bg-gray-950 px-4 py-4 font-mono text-base text-white outline-none focus:border-blue-500"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep(1)}
              className="flex-1 rounded-xl border border-gray-700 py-4 text-sm font-semibold text-gray-300"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[2] rounded-xl bg-blue-600 py-4 text-base font-bold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {loading ? "Looking up..." : "Verify Item"}
            </button>
          </div>
        </form>
      )}

      {/* Step 3: Enter Quantity */}
      {step === 3 && matchedVariant && (
        <div className="space-y-4 rounded-2xl border border-gray-800 bg-gray-900/70 p-6">
          <div className="text-xs text-emerald-400 font-mono">
            {sourceBinCode.toUpperCase()} → {matchedVariant.sku}
          </div>
          <h2 className="text-lg font-bold text-white">Step 3: Quantity to Move</h2>
          <p className="text-sm text-gray-400">{matchedVariant.title}</p>
          <input
            type="number"
            min={1}
            step={1}
            value={quantity}
            onChange={(e) => setQuantity(Math.max(1, Number.parseInt(e.target.value || "1", 10)))}
            className="w-full rounded-xl border border-gray-700 bg-gray-950 px-4 py-4 text-center font-mono text-2xl font-bold text-white outline-none focus:border-blue-500"
          />
          <div className="grid grid-cols-3 gap-2">
            {[1, 5, 10].map((inc) => (
              <button
                key={inc}
                type="button"
                onClick={() => setQuantity((q) => q + inc)}
                className="rounded-lg border border-gray-700 bg-gray-800 py-2.5 font-mono text-sm font-semibold text-white hover:bg-gray-700"
              >
                +{inc}
              </button>
            ))}
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep(2)}
              className="flex-1 rounded-xl border border-gray-700 py-4 text-sm font-semibold text-gray-300"
            >
              Back
            </button>
            <button
              type="button"
              onClick={() => setStep(4)}
              className="flex-[2] rounded-xl bg-blue-600 py-4 text-base font-bold text-white hover:bg-blue-500"
            >
              Continue to Target
            </button>
          </div>
        </div>
      )}

      {/* Step 4: Scan Target Bin */}
      {step === 4 && matchedVariant && (
        <form onSubmit={handleStep4} className="space-y-4 rounded-2xl border border-gray-800 bg-gray-900/70 p-6">
          <p className="font-mono text-xs text-emerald-400">
            Moving {quantity} × {matchedVariant.sku} from {sourceBinCode.toUpperCase()}
          </p>
          <h2 className="text-lg font-bold text-white">Step 4: Scan Target Bin</h2>
          <input
            type="text"
            required
            autoFocus
            value={destinationBinCode}
            onChange={(e) => setDestinationBinCode(e.target.value)}
            placeholder="e.g. WH1-ZA-A01-R01-S02-B01"
            className="scanner-listening w-full rounded-xl border border-gray-700 bg-gray-950 px-4 py-4 font-mono text-base text-white outline-none focus:border-blue-500"
          />
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setStep(3)}
              className="flex-1 rounded-xl border border-gray-700 py-4 text-sm font-semibold text-gray-300"
            >
              Back
            </button>
            <button
              type="submit"
              disabled={loading}
              className="flex-[2] rounded-xl bg-emerald-600 py-4 text-base font-bold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {loading ? "Transferring..." : "Complete Transfer"}
            </button>
          </div>
        </form>
      )}

      {/* Step 5: Confirmation */}
      {step === 5 && receipt && matchedVariant && (
        <div className="space-y-4 rounded-2xl border border-emerald-800/70 bg-emerald-950/30 p-6 text-center">
          <div className="text-3xl font-bold text-emerald-400">✓ Transfer Posted</div>
          <p className="text-sm text-gray-200">
            Moved <strong>{quantity} × {matchedVariant.sku}</strong>
          </p>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="rounded-xl border border-gray-800 bg-gray-950 p-3">
              <span className="block font-mono text-gray-400">{sourceBinCode.toUpperCase()}</span>
              <span className="mt-1 block font-mono text-lg font-bold text-white">
                {receipt.sourceOnHand}
              </span>
            </div>
            <div className="rounded-xl border border-gray-800 bg-gray-950 p-3">
              <span className="block font-mono text-gray-400">{destinationBinCode.toUpperCase()}</span>
              <span className="mt-1 block font-mono text-lg font-bold text-emerald-400">
                {receipt.destOnHand}
              </span>
            </div>
          </div>
          <div className="flex flex-col gap-2 pt-2">
            <button
              type="button"
              onClick={reset}
              className="w-full rounded-xl bg-blue-600 py-3.5 text-sm font-bold text-white hover:bg-blue-500"
            >
              Start Another Transfer
            </button>
            <Link
              href="/inventory"
              className="w-full rounded-xl border border-gray-700 py-3 text-sm font-semibold text-gray-300"
            >
              Back to Inventory Ledger
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
