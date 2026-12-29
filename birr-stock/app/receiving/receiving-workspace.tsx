"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { api, type PoStatus, type PurchaseOrderView } from "@/lib/api-client";

const PO_BADGE: Record<PoStatus, string> = {
  DRAFT: "border-gray-700 bg-gray-800 text-gray-300",
  PENDING_APPROVAL: "border-amber-800/60 bg-amber-950/60 text-amber-300",
  ISSUED: "border-blue-800/60 bg-blue-950/60 text-blue-300",
  PARTIAL_RECEIVED: "border-cyan-800/60 bg-cyan-950/60 text-cyan-300",
  FULLY_RECEIVED: "border-emerald-800/60 bg-emerald-950/60 text-emerald-300",
  CLOSED: "border-gray-700 bg-gray-900 text-gray-500",
};

function playScanTone(success: boolean): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = success ? "sine" : "sawtooth";
    osc.frequency.value = success ? 880 : 220;
    gain.gain.value = 0.08;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + (success ? 0.12 : 0.28));
  } catch {
    // Ignore audio context restrictions in non-interactive environments
  }
}

export function ReceivingWorkspace() {
  const [orders, setOrders] = useState<PurchaseOrderView[]>([]);
  const [activePoId, setActivePoId] = useState<string>("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Scanner state
  const [barcode, setBarcode] = useState("");
  const [qty, setQty] = useState(1);
  const [damageFlag, setDamageFlag] = useState(false);
  const [damageNotes, setDamageNotes] = useState("");
  const [damagePhotoUrl, setDamagePhotoUrl] = useState("");
  const [submitting, setSubmitting] = useState(false);

  // Landed cost modal state
  const [landedOpen, setLandedOpen] = useState(false);
  const [costType, setCostType] = useState<"FREIGHT" | "CUSTOMS" | "DUTIES" | "INSURANCE">("FREIGHT");
  const [costDollars, setCostDollars] = useState("500.00");
  const [method, setMethod] = useState<"VALUE" | "WEIGHT" | "QUANTITY">("VALUE");

  const loadOrders = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.listPurchaseOrders();
    setLoading(false);
    if (res.error || !res.data) {
      setError(res.error || "Unable to load purchase orders.");
      return;
    }
    setOrders(res.data.data);
    if (res.data.data.length > 0 && !activePoId) {
      setActivePoId(res.data.data[0].id);
    }
  }, [activePoId]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadOrders();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadOrders]);

  const activePo = orders.find((o) => o.id === activePoId) ?? null;

  async function handleScan(e: FormEvent) {
    e.preventDefault();
    if (!activePo) return;
    setFeedback(null);
    setSubmitting(true);

    const res = await api.scanReceivePo({
      poId: activePo.id,
      scannedBarcode: barcode.trim(),
      quantityReceived: qty,
      damageFlag,
      damageNotes: damageFlag ? damageNotes : undefined,
      damagePhotoUrl: damageFlag && damagePhotoUrl.trim() ? damagePhotoUrl.trim() : undefined,
    });
    setSubmitting(false);

    if (res.error || !res.data?.data) {
      playScanTone(false);
      setFeedback({ type: "err", text: res.error || "Scan failed." });
      return;
    }

    playScanTone(true);
    const { binCode, quarantined, line } = res.data.data;
    setFeedback({
      type: "ok",
      text: quarantined
        ? `Quarantined ${qty} × ${line.sku} → ${binCode}`
        : `Received ${qty} × ${line.sku} → ${binCode}`,
    });
    setBarcode("");
    setDamageNotes("");
    setDamagePhotoUrl("");
    setQty(1);
    void loadOrders();
  }

  async function handleApplyLandedCost(e: FormEvent) {
    e.preventDefault();
    if (!activePo) return;
    const cents = Math.round(Number.parseFloat(costDollars) * 100);
    if (!Number.isFinite(cents) || cents <= 0) return;

    const res = await api.applyLandedCost(activePo.id, {
      costType,
      amountCents: cents,
      allocationMethod: method,
    });
    if (res.error) {
      setFeedback({ type: "err", text: res.error });
      return;
    }
    setLandedOpen(false);
    setFeedback({
      type: "ok",
      text: `Applied ${costType} ($${(cents / 100).toFixed(2)}) across ${activePo.lines.length} PO lines.`,
    });
    void loadOrders();
  }

  async function handleClosePo() {
    if (!activePo) return;
    const res = await api.transitionPoStatus(activePo.id, "CLOSED");
    if (res.error) {
      setFeedback({ type: "err", text: res.error });
      return;
    }
    setFeedback({ type: "ok", text: `PO ${activePo.poNumber} closed.` });
    void loadOrders();
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      {/* Left: Purchase Order List */}
      <div className="space-y-3 lg:col-span-5">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-gray-400">
          Purchase Orders ({orders.length})
        </h2>

        {error && (
          <div className="rounded-xl border border-amber-800/60 bg-amber-950/30 p-3 text-xs text-amber-200">
            {error}
          </div>
        )}

        {loading ? (
          <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-6 text-center text-xs text-gray-500">
            Loading purchase orders...
          </div>
        ) : (
          orders.map((po) => (
            <button
              key={po.id}
              type="button"
              onClick={() => setActivePoId(po.id)}
              className={`w-full rounded-xl border p-4 text-left transition-colors ${
                po.id === activePoId
                  ? "border-blue-500 bg-blue-950/20"
                  : "border-gray-800 bg-gray-900/50 hover:border-gray-600"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-mono text-sm font-bold text-white">{po.poNumber}</span>
                <span className={`rounded border px-2 py-0.5 text-[10px] font-semibold ${PO_BADGE[po.status]}`}>
                  {po.status.replace(/_/g, " ")}
                </span>
              </div>
              <p className="mt-1 text-xs text-gray-400">{po.vendorName}</p>
              <div className="mt-2 flex items-center justify-between text-[11px] text-gray-500">
                <span>{po.warehouseCode}</span>
                <span className="font-mono text-gray-300">
                  ${(po.totalCostCents / 100).toFixed(2)}
                </span>
              </div>
            </button>
          ))
        )}
      </div>

      {/* Right: Dock Receiving Scanner & PO Lines */}
      <div className="space-y-5 lg:col-span-7">
        {!activePo ? (
          <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-10 text-center text-sm text-gray-500">
            Select a Purchase Order to begin dock receiving.
          </div>
        ) : (
          <>
            {/* Scanner Card */}
            <form
              onSubmit={handleScan}
              className="space-y-4 rounded-2xl border border-gray-800 bg-gray-900/70 p-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-lg font-bold text-white">Dock Receiving: {activePo.poNumber}</h2>
                  <p className="text-xs text-gray-400">Scan UPC/EAN/CODE128 with audio confirmation</p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setLandedOpen(true)}
                    className="rounded-lg border border-gray-700 px-3 py-1.5 text-xs font-medium text-gray-200 hover:border-blue-500"
                  >
                    + Landed Cost
                  </button>
                  {activePo.status === "FULLY_RECEIVED" && (
                    <button
                      type="button"
                      onClick={() => void handleClosePo()}
                      className="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                    >
                      Close PO
                    </button>
                  )}
                </div>
              </div>

              {feedback && (
                <div
                  role="alert"
                  className={`rounded-xl border px-4 py-3 text-sm font-medium ${
                    feedback.type === "ok"
                      ? "border-emerald-800/70 bg-emerald-950/40 text-emerald-300"
                      : "border-red-800/70 bg-red-950/40 text-red-300"
                  }`}
                >
                  {feedback.text}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <input
                  type="text"
                  required
                  value={barcode}
                  onChange={(e) => setBarcode(e.target.value)}
                  placeholder="Scan item barcode..."
                  className="scanner-listening sm:col-span-3 rounded-xl border border-gray-700 bg-gray-950 px-4 py-3.5 font-mono text-base text-white outline-none focus:border-blue-500"
                />
                <input
                  type="number"
                  min={1}
                  step={1}
                  value={qty}
                  onChange={(e) => setQty(Math.max(1, Number.parseInt(e.target.value || "1", 10)))}
                  className="rounded-xl border border-gray-700 bg-gray-950 px-4 py-3.5 text-center font-mono text-base font-bold text-white outline-none focus:border-blue-500"
                />
              </div>

              <label className="flex items-center gap-2 text-xs text-amber-300">
                <input
                  type="checkbox"
                  checked={damageFlag}
                  onChange={(e) => setDamageFlag(e.target.checked)}
                  className="h-4 w-4 rounded border-gray-700 bg-gray-950"
                />
                Flag Damaged / Route to Quarantine Bin (non-ATP)
              </label>

              {damageFlag && (
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <input
                    type="text"
                    value={damageNotes}
                    onChange={(e) => setDamageNotes(e.target.value)}
                    placeholder="Damage notes (e.g., crushed carton)"
                    className="rounded-lg border border-amber-800/50 bg-gray-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                  />
                  <input
                    type="url"
                    value={damagePhotoUrl}
                    onChange={(e) => setDamagePhotoUrl(e.target.value)}
                    placeholder="Photo URL (S3/R2 proof)"
                    className="rounded-lg border border-amber-800/50 bg-gray-950 px-3 py-2 text-xs text-white outline-none focus:border-amber-500"
                  />
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className={`w-full rounded-xl py-3.5 text-sm font-bold text-white transition-colors disabled:opacity-50 ${
                  damageFlag ? "bg-amber-600 hover:bg-amber-500" : "bg-blue-600 hover:bg-blue-500"
                }`}
              >
                {submitting
                  ? "Recording Receipt..."
                  : damageFlag
                  ? "Log Damaged Goods to Quarantine"
                  : "Confirm Dock Receipt"}
              </button>
            </form>

            {/* PO Line Progress */}
            <div className="overflow-x-auto rounded-xl border border-gray-800 bg-gray-900/40">
              <table className="w-full text-left text-xs">
                <thead className="border-b border-gray-800 bg-gray-900/80 uppercase tracking-wider text-gray-400">
                  <tr>
                    <th className="px-4 py-2.5">SKU</th>
                    <th className="px-4 py-2.5 text-right">Ordered</th>
                    <th className="px-4 py-2.5 text-right">Received</th>
                    <th className="px-4 py-2.5 text-right">Damaged</th>
                    <th className="px-4 py-2.5 text-right">Unit Cost</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-800/60">
                  {activePo.lines.map((line) => (
                    <tr key={line.id}>
                      <td className="px-4 py-3">
                        <div className="font-mono font-bold text-blue-400">{line.sku}</div>
                        <div className="text-gray-500">{line.variantTitle}</div>
                        {line.damageAttachments.length > 0 && (
                          <span className="mt-1 inline-block rounded border border-amber-800/50 bg-amber-950/40 px-1.5 py-0.5 text-[10px] text-amber-300">
                            {line.damageAttachments.length} damage photo(s)
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-gray-200">{line.quantityOrdered}</td>
                      <td className="px-4 py-3 text-right font-mono font-semibold text-emerald-400">
                        {line.quantityReceived}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-amber-400">
                        {line.quantityDamaged}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-gray-200">
                        ${((line.unitCostCents + line.allocatedLandedCostPerUnitCents) / 100).toFixed(2)}
                        {line.allocatedLandedCostPerUnitCents > 0 && (
                          <span className="block text-[10px] text-cyan-400">
                            +${(line.allocatedLandedCostPerUnitCents / 100).toFixed(2)} landed
                          </span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>

      {/* Landed Cost Modal */}
      {landedOpen && activePo && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
        >
          <form
            onSubmit={handleApplyLandedCost}
            className="w-full max-w-md space-y-4 rounded-2xl border border-gray-800 bg-[#0d1320] p-6"
          >
            <h3 className="text-lg font-bold text-white">Apply Landed Cost ({activePo.poNumber})</h3>
            <div>
              <label className="block text-xs text-gray-400">Cost Type</label>
              <select
                value={costType}
                onChange={(e) => setCostType(e.target.value as typeof costType)}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-white"
              >
                <option value="FREIGHT">Freight</option>
                <option value="CUSTOMS">Customs</option>
                <option value="DUTIES">Duties</option>
                <option value="INSURANCE">Insurance</option>
              </select>
            </div>
            <div>
              <label className="block text-xs text-gray-400">Amount (USD)</label>
              <input
                type="number"
                step="0.01"
                min="0.01"
                required
                value={costDollars}
                onChange={(e) => setCostDollars(e.target.value)}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 font-mono text-sm text-white"
              />
            </div>
            <div>
              <label className="block text-xs text-gray-400">Pro-Rata Allocation Method</label>
              <select
                value={method}
                onChange={(e) => setMethod(e.target.value as typeof method)}
                className="mt-1 w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-sm text-white"
              >
                <option value="VALUE">By Line Item Dollar Value</option>
                <option value="WEIGHT">By Line Item Gross Weight</option>
                <option value="QUANTITY">By Unit Quantity</option>
              </select>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setLandedOpen(false)}
                className="rounded-lg border border-gray-700 px-4 py-2 text-xs text-gray-300"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-lg bg-blue-600 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-500"
              >
                Allocate Cost
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
