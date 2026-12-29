"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import {
  api,
  type InventoryBalanceView,
  type InventoryTransactionView,
  type ReconciliationResultView,
} from "@/lib/api-client";
import { StockAdjustmentModal } from "./stock-adjustment-modal";

export function LedgerPanel() {
  const [balances, setBalances] = useState<InventoryBalanceView[]>([]);
  const [transactions, setTransactions] = useState<InventoryTransactionView[]>([]);
  const [reconciliation, setReconciliation] = useState<ReconciliationResultView | null>(null);
  const [search, setSearch] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [adjusting, setAdjusting] = useState<InventoryBalanceView | null>(null);

  const loadLedger = useCallback(async (q?: string) => {
    setLoading(true);
    setError(null);
    const [balRes, txRes, recRes] = await Promise.all([
      api.listBalances({ q: q ?? search }),
      api.listTransactions({ limit: 40 }),
      api.reconcileInventory(),
    ]);
    setLoading(false);

    if (balRes.error || txRes.error) {
      setError(balRes.error || txRes.error || "Unable to load inventory ledger.");
      return;
    }

    setBalances(balRes.data?.data ?? []);
    setTransactions(txRes.data?.data ?? []);
    setReconciliation(recRes.data?.data ?? null);
  }, [search]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadLedger();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadLedger]);

  return (
    <div className="space-y-6">
      {/* Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Filter balances by SKU or bin code..."
          className="flex-1 min-w-60 rounded-lg border border-gray-700 bg-gray-950 px-4 py-2 text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500"
        />
        <div className="flex items-center gap-2">
          {reconciliation && (
            <span
              className={`rounded-lg border px-3 py-2 text-xs font-semibold ${
                reconciliation.balanced
                  ? "border-emerald-800/60 bg-emerald-950/40 text-emerald-300"
                  : "border-red-800/60 bg-red-950/40 text-red-300"
              }`}
            >
              {reconciliation.balanced
                ? `Reconciled ✓ (${reconciliation.checkedBuckets} buckets)`
                : `Drift Detected (${reconciliation.mismatches.length})`}
            </span>
          )}
          <button
            type="button"
            onClick={() => void loadLedger()}
            className="rounded-lg border border-gray-700 px-3 py-2 text-xs font-medium text-gray-200 hover:border-gray-500"
          >
            Reconcile Now
          </button>
          <Link
            href="/inventory/transfer"
            className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-semibold text-white hover:bg-blue-500"
          >
            Mobile Bin Transfer
          </Link>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-amber-800/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          {error}
        </div>
      )}

      {/* Materialized Balances */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
          Materialized Bin Balances
        </h3>
        <div className="overflow-x-auto rounded-xl border border-gray-800 bg-gray-900/40">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-gray-800 bg-gray-900/80 text-xs uppercase tracking-wider text-gray-400">
              <tr>
                <th className="px-4 py-3">SKU</th>
                <th className="px-4 py-3">Bin Coordinate</th>
                <th className="px-4 py-3 text-right">On-Hand</th>
                <th className="px-4 py-3 text-right">Reserved</th>
                <th className="px-4 py-3 text-right">ATP</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {loading ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                    Loading balances...
                  </td>
                </tr>
              ) : balances.length === 0 ? (
                <tr>
                  <td colSpan={6} className="px-4 py-8 text-center text-gray-500">
                    No inventory balances recorded yet.
                  </td>
                </tr>
              ) : (
                balances.map((bal) => (
                  <tr key={bal.id} className="hover:bg-gray-800/30">
                    <td className="px-4 py-3">
                      <div className="font-mono text-xs font-bold text-blue-400">
                        {bal.sku || bal.variantId}
                      </div>
                      <div className="text-xs text-gray-500">{bal.variantTitle}</div>
                    </td>
                    <td className="px-4 py-3 font-mono text-xs text-gray-200">
                      {bal.binCode || bal.binId}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-white">
                      {bal.quantityOnHand}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-gray-400">
                      {bal.quantityReserved}
                    </td>
                    <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-400">
                      {bal.availableToPromise}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => setAdjusting(bal)}
                        className="rounded-lg border border-gray-700 px-2.5 py-1 text-xs font-medium text-gray-200 hover:border-blue-500 hover:text-white"
                      >
                        Adjust Stock
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Append-Only Transaction Ledger */}
      <div className="space-y-2">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
          Immutable Transaction Ledger (Latest {transactions.length})
        </h3>
        <div className="overflow-x-auto rounded-xl border border-gray-800 bg-gray-900/40">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-gray-800 bg-gray-900/80 uppercase tracking-wider text-gray-400">
              <tr>
                <th className="px-4 py-2.5">Timestamp</th>
                <th className="px-4 py-2.5">SKU</th>
                <th className="px-4 py-2.5">Bin</th>
                <th className="px-4 py-2.5 text-right">Delta</th>
                <th className="px-4 py-2.5">Reason</th>
                <th className="px-4 py-2.5">Reference / Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-800/60">
              {transactions.map((tx) => (
                <tr key={tx.id} className="hover:bg-gray-800/20">
                  <td className="px-4 py-2.5 font-mono text-gray-500">
                    {new Date(tx.createdAt).toLocaleString()}
                  </td>
                  <td className="px-4 py-2.5 font-mono text-gray-200">{tx.sku || tx.variantId}</td>
                  <td className="px-4 py-2.5 font-mono text-gray-400">{tx.binCode || tx.binId}</td>
                  <td
                    className={`px-4 py-2.5 text-right font-mono font-bold ${
                      tx.deltaQuantity > 0 ? "text-emerald-400" : "text-red-400"
                    }`}
                  >
                    {tx.deltaQuantity > 0 ? `+${tx.deltaQuantity}` : tx.deltaQuantity}
                  </td>
                  <td className="px-4 py-2.5">
                    <span className="rounded border border-gray-700 bg-gray-800 px-1.5 py-0.5 font-mono text-[10px] text-gray-300">
                      {tx.reasonCode}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 text-gray-400">
                    {tx.referenceId ? `${tx.referenceId} — ` : ""}
                    {tx.notes || "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {adjusting && (
        <StockAdjustmentModal
          balance={adjusting}
          onClose={() => setAdjusting(null)}
          onCompleted={() => {
            setAdjusting(null);
            void loadLedger();
          }}
        />
      )}
    </div>
  );
}
