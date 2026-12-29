import { WarehouseService, seedDefaultWarehouse } from '../modules/warehouse/warehouse.service.ts';

function main() {
  const outputSql = process.argv.includes('--sql');
  const service = seedDefaultWarehouse(new WarehouseService());
  const warehouses = service.listWarehouses();

  if (outputSql) {
    console.log('-- Generated BirrStock Warehouse & Bin Seed SQL');
    for (const wh of warehouses) {
      const addressJson = JSON.stringify(wh.address).replace(/'/g, "''");
      console.log(
        `INSERT INTO warehouses (id, code, name, address) VALUES ('${wh.id}', '${wh.code}', '${wh.name.replace(/'/g, "''")}', '${addressJson}'::jsonb) ON CONFLICT (code) DO NOTHING;`,
      );
      const bins = service.listBins(wh.id);
      for (const bin of bins) {
        console.log(
          `INSERT INTO warehouse_bins (warehouse_id, zone, aisle, rack, shelf, bin_code, is_pickable, is_dock, is_quarantine, is_damaged, temperature_controlled, pick_priority) SELECT id, '${bin.zone}', '${bin.aisle}', '${bin.rack}', '${bin.shelf}', '${bin.binCode}', ${bin.isPickable}, ${bin.isDock}, ${bin.isQuarantine}, ${bin.isDamaged}, ${bin.temperatureControlled}, ${bin.pickPriority} FROM warehouses WHERE code = '${wh.code}' ON CONFLICT (bin_code) DO NOTHING;`,
        );
      }
    }
    return;
  }

  for (const wh of warehouses) {
    const bins = service.listBins(wh.id);
    const pickableCount = bins.filter((b) => b.isPickable).length;
    console.log(`[seed-bins] ${wh.code} (${wh.name}): ${bins.length} bins generated (${pickableCount} pickable)`);
    console.log(`[seed-bins] Sample bin codes: ${bins.slice(0, 5).map((b) => b.binCode).join(', ')}`);
  }
}

main();
