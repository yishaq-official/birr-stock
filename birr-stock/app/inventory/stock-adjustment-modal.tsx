"use client";

import { useState, type FormEvent } from "react";
import { api, type InventoryBalanceView, type LedgerReasonCode } from "@/lib/api-client";

const ADJUSTMENT_REASONS: Array<{ code: LedgerReasonCode; label: string }> = [
  { code: "MANUAL_ADJUST", label: "Manual Adjustment (Found / Correction)" },
  { code: "CYCLE_COUNT_ADJUST", label: "Cycle Count Reconciliation" },
  { code: "PO_RECEIPT", label: "Purchase Order Receipt" },
  { code: "RMA_RESTOCK", label: "RMA Restock" },
  { code: "SCRAP_WRITEOFF", label: "Scrap / Damaged Write-Off" },
];

interface StockAdjustmentModalProps {
  balance: InventoryBalanceView;
  onClose: () => void;
  onCompleted: () => void;
}

export function StockAdjustmentModal({ balance, onClose, onCompleted }: StockAdjustmentModalProps) {
  const [delta, setDelta] = useState<string>("5");
  const [reasonCode, setReasonCode] = useState<LedgerReasonCode>("MANUAL_ADJUST");
  const [notes, setNotes] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const parsedDelta = Number.parseInt(delta, 10);
  const validDelta = Number.isInteger(parsedDelta) && parsedDelta !== 0;
  const projectedOnHand = validDelta ? balance.quantityOnHand + parsedDelta : balance.quantityOnHand;
  const projectedAtp = Math.max(0, projectedOnHand - balance.quantityReserved);
  const invalidNegative = projectedOnHand < 0 || projectedOnHand < balance.quantityReserved;
  const needsSupervisor =
    (validDelta && Math.abs(parsedDelta) > 50) || reasonCode === "SCRAP_WRITEOFF";

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setStatusMessage(null);

    if (!validDelta) {
      setError("Enter a non-zero integer delta (e.g., +5 or -3).");
      return;
    }
    if (invalidNegative) {
      setError("Adjustment cannot reduce stock below zero or reserved quantity.");
      return;
    }

    setSubmitting(true);
    const res = await api.adjustStock({
      variantId: balance.variantId,
      warehouseId: balance.warehouseId,
      binId: balance.binId,
      deltaQuantity: parsedDelta,
      reasonCode,
      notes: notes.trim(),
    });
    setSubmitting(false);

    if (res.error) {
      setError(res.error);
      return;
    }

    if (res.status === 202 && res.data?.status === "PENDING_APPROVAL") {
      setStatusMessage(res.data.message || "Queued for supervisor approval.");
      return;
    }

    onCompleted();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Adjust inventory balance"
    >
      <div className="w-full max-w-lg rounded-2xl border border-gray-800 bg-[#0d1320] p-6 shadow-2xl">
        <div className="flex items-start justify-between border-b border-gray-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Manual Stock Adjustment</h2>
            <p className="mt-0.5 font-mono text-xs text-blue-400">
              {balance.sku || balance.variantId} • {balance.binCode || balance.binId}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-gray-700 px-2.5 py-1 text-xs text-gray-300 hover:text-white"
          >
            Close
          </button>
        </div>

        {/* Real-Time Before -> After Preview */}
        <div className="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-gray-800 bg-gray-900/60 p-3 text-center">
          <div>
            <span className="block text-[10px] uppercase text-gray-500">Current OH</span>
            <span className="font-mono text-lg font-bold text-gray-200">{balance.quantityOnHand}</span>
          </div>
          <div>
            <span className="block text-[10px] uppercase text-gray-500">Projected OH</span>
            <span
              className={`font-mono text-lg font-bold ${
                invalidNegative
                  ? "text-red-400"
                  : validDelta && parsedDelta > 0
                  ? "text-emerald-400"
                  : validDelta
                  ? "text-amber-400"
                  : "text-gray-200"
              }`}
            >
              {projectedOnHand}
            </span>
          </div>
          <div>
            <span className="block text-[10px] uppercase text-gray-500">Projected ATP</span>
            <span className="font-mono text-lg font-bold text-blue-400">{projectedAtp}</span>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label htmlFor="adj-delta" className="block text-xs font-medium text-gray-400">
              Quantity Delta (positive adds, negative removes)
            </label>
            <input
              id="adj-delta"
              type="number"
              required
              step={1}
              value={delta}
              onChange={(e) => setDelta(e.target.value)}
              className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 font-mono text-sm text-white outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label htmlFor="adj-reason" className="block text-xs font-medium text-gray-400">
              Reason Code
            </label>
            <select
              id="adj-reason"
              value={reasonCode}
              onChange={(e) => setReasonCode(e.target.value as LedgerReasonCode)}
              className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-gray-200 outline-none focus:border-blue-500"
            >
              {ADJUSTMENT_REASONS.map((r) => (
                <option key={r.code} value={r.code}>
                  {r.label}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label htmlFor="adj-notes" className="block text-xs font-medium text-gray-400">
              Audit Note (Required)
            </label>
            <textarea
              id="adj-notes"
              required
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g., Found in warehouse aisle A01 during morning sweep"
              className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500"
            />
          </div>

          {needsSupervisor && (
            <div className="rounded-lg border border-amber-800/60 bg-amber-950/30 px-3 py-2 text-xs text-amber-300">
              Supervisor approval flag applies to adjustments over 50 units or SCRAP_WRITEOFF entries.
            </div>
          )}

          {error && <p className="text-xs text-red-400">{error}</p>}
          {statusMessage && <p className="text-xs text-amber-300">{statusMessage}</p>}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg border border-gray-700 px-4 py-2 text-xs font-medium text-gray-300 hover:text-white"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting || !validDelta || invalidNegative}
              className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              {submitting ? "Posting Ledger Entry..." : "Post Adjustment"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
