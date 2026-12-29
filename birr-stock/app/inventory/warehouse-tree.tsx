"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type WarehouseTreeView, type WarehouseView } from "@/lib/api-client";

export function WarehouseTree() {
  const [warehouses, setWarehouses] = useState<WarehouseView[]>([]);
  const [selectedId, setSelectedId] = useState<string>("");
  const [tree, setTree] = useState<WarehouseTreeView | null>(null);
  const [expandedZones, setExpandedZones] = useState<Record<string, boolean>>({});
  const [expandedAisles, setExpandedAisles] = useState<Record<string, boolean>>({});
  const [binFilter, setBinFilter] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  const loadWarehouses = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await api.listWarehouses();
    if (res.error || !res.data) {
      setError(res.error || "Unable to load warehouses.");
      setLoading(false);
      return;
    }
    setWarehouses(res.data.data);
    if (res.data.data.length > 0 && !selectedId) {
      setSelectedId(res.data.data[0].id);
    }
    setLoading(false);
  }, [selectedId]);

  const loadTree = useCallback(async (warehouseId: string) => {
    if (!warehouseId) return;
    setLoading(true);
    setError(null);
    const res = await api.getWarehouseTree(warehouseId);
    setLoading(false);
    if (res.error || !res.data) {
      setError(res.error || "Unable to load warehouse location tree.");
      return;
    }
    setTree(res.data.data);
    if (res.data.data.zones[0]) {
      setExpandedZones({ [res.data.data.zones[0].zone]: true });
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      void loadWarehouses();
    }, 0);
    return () => clearTimeout(timer);
  }, [loadWarehouses]);

  useEffect(() => {
    if (!selectedId) return;
    const timer = setTimeout(() => {
      void loadTree(selectedId);
    }, 0);
    return () => clearTimeout(timer);
  }, [loadTree, selectedId]);

  const filterUpper = binFilter.trim().toUpperCase();

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <select
          value={selectedId}
          onChange={(e) => setSelectedId(e.target.value)}
          className="rounded-lg border border-gray-700 bg-gray-950 px-3 py-2.5 text-sm text-gray-200 outline-none focus:border-blue-500"
        >
          {warehouses.map((wh) => (
            <option key={wh.id} value={wh.id}>
              {wh.code} — {wh.name}
            </option>
          ))}
        </select>
        <input
          type="text"
          value={binFilter}
          onChange={(e) => setBinFilter(e.target.value)}
          placeholder="Filter bin coordinate (e.g. A02-R05)..."
          className="scanner-listening flex-1 min-w-60 rounded-lg border border-gray-700 bg-gray-950 px-4 py-2.5 font-mono text-sm text-white placeholder-gray-500 outline-none focus:border-blue-500"
        />
        {tree && (
          <span className="rounded-lg border border-gray-800 bg-gray-900 px-3 py-2 text-xs text-gray-300">
            Total Bins: <strong className="text-white">{tree.totalBins}</strong>
          </span>
        )}
      </div>

      {error && (
        <div className="flex items-center justify-between gap-4 rounded-xl border border-amber-800/60 bg-amber-950/30 px-4 py-3 text-sm text-amber-200">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadWarehouses()}
            className="rounded-lg border border-amber-700 px-3 py-1 text-xs font-semibold hover:bg-amber-900/40"
          >
            Retry
          </button>
        </div>
      )}

      {loading ? (
        <div className="rounded-xl border border-gray-800 bg-gray-900/40 p-10 text-center text-sm text-gray-500">
          Loading warehouse hierarchy...
        </div>
      ) : !tree ? null : (
        <div className="space-y-3">
          {tree.zones.map((zoneNode) => {
            const zoneOpen = Boolean(expandedZones[zoneNode.zone] || filterUpper);
            return (
              <div
                key={zoneNode.zone}
                className="overflow-hidden rounded-xl border border-gray-800 bg-gray-900/40"
              >
                <button
                  type="button"
                  onClick={() =>
                    setExpandedZones((prev) => ({ ...prev, [zoneNode.zone]: !prev[zoneNode.zone] }))
                  }
                  className="flex w-full items-center justify-between px-4 py-3 text-left hover:bg-gray-800/40"
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-gray-500">{zoneOpen ? "▼" : "▶"}</span>
                    <span className="font-mono text-sm font-bold text-blue-400">{zoneNode.zone}</span>
                    <span className="text-xs text-gray-400">
                      ({zoneNode.aisles.length} aisles)
                    </span>
                  </div>
                </button>

                {zoneOpen && (
                  <div className="space-y-2 border-t border-gray-800/80 p-3">
                    {zoneNode.aisles.map((aisleNode) => {
                      const aisleKey = `${zoneNode.zone}-${aisleNode.aisle}`;
                      const matchingBins = aisleNode.racks.flatMap((r) =>
                        r.shelves.flatMap((s) => s.bins)
                      ).filter((b) => !filterUpper || b.binCode.includes(filterUpper));

                      if (filterUpper && matchingBins.length === 0) return null;
                      const aisleOpen = Boolean(expandedAisles[aisleKey] || filterUpper);

                      return (
                        <div key={aisleKey} className="rounded-lg border border-gray-800/80 bg-gray-950/60">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedAisles((prev) => ({ ...prev, [aisleKey]: !prev[aisleKey] }))
                            }
                            className="flex w-full items-center justify-between px-3 py-2 text-left text-xs hover:bg-gray-800/30"
                          >
                            <span className="font-mono font-semibold text-gray-200">
                              {aisleOpen ? "▼" : "▶"} Aisle {aisleNode.aisle}
                            </span>
                            <span className="text-gray-500">{matchingBins.length} bins</span>
                          </button>

                          {aisleOpen && (
                            <div className="flex flex-wrap gap-1.5 border-t border-gray-800/60 p-3">
                              {matchingBins.slice(0, 60).map((bin) => (
                                <span
                                  key={bin.id}
                                  className={`rounded border px-2 py-1 font-mono text-[11px] ${
                                    bin.isQuarantine
                                      ? "border-amber-800/60 bg-amber-950/40 text-amber-300"
                                      : bin.isDock
                                      ? "border-cyan-800/60 bg-cyan-950/40 text-cyan-300"
                                      : "border-gray-700 bg-gray-900 text-gray-300"
                                  }`}
                                >
                                  {bin.binCode}
                                </span>
                              ))}
                              {matchingBins.length > 60 && (
                                <span className="px-2 py-1 text-[11px] text-gray-500">
                                  +{matchingBins.length - 60} more bins (refine filter)
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
