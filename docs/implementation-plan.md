# BirrStock IMS: Detailed Phased Implementation Plan

This document outlines the step-by-step implementation roadmap for **BirrStock**. The roadmap is structured into **10 granular phases**, broken down into **bite-sized micro-tasks** designed for continuous, incremental delivery, testability, and low-risk releases.

---

## Roadmap Overview

```mermaid
flowchart LR
    P0[Phase 0: Scaffolding] --> P1[Phase 1: Auth & RBAC]
    P1 --> P2[Phase 2: Master Data]
    P2 --> P3[Phase 3: Ledger Engine]
    P3 --> P4[Phase 4: Inbound & PO]
    P4 --> P5[Phase 5: Order Allocation]
    P5 --> P6[Phase 6: Pick, Pack, Ship]
    P6 --> P7[Phase 7: Returns & RMA]
    P7 --> P8[Phase 8: Channel Sync]
    P8 --> P9[Phase 9: Cycle Count & BI]
    P9 --> P10[Phase 10: Hardening]
```

---

## Phase 0: Project Scaffolding & Infrastructure (Sprint 1)
**Goal:** Establish development environments, CI/CD pipelines, containerized databases, and monorepo/service layout.

### Micro-Tasks:
* [x] **0.1 Development Environment & Containerization:**
  * Configure `docker-compose.yml` with PostgreSQL 16 and Redis 7 (with persistence and password authentication enabled).
  * Set up database volume mounts and local health check scripts.
  * *Verification:* Verified `docker-compose.yml`, `.env.example`, and `.env` with PostgreSQL 16 and Redis 7 healthchecks.
* [x] **0.2 Backend Framework Scaffolding (Node.js):**
  * Scaffold TypeScript Node.js project with modular directory structure (`/modules/inventory`, `/modules/orders`, `/modules/health`, `/config`).
  * Configure initial database schema (`src/db/schema.sql`) and health monitoring endpoint (`/health`).
  * *Verification:* Hit health endpoint and run native Node test runner (`npm run test:backend`) passing 4/4 tests.
* [x] **0.3 Next.js Frontend Setup:**
  * Configure Next.js 16+ App Router in `birr-stock/` with dark/light warehouse-contrast styling.
  * Set up shared API client (`lib/api-client.ts`) with typed endpoints.
  * Configure PWA manifest (`manifest.json`) for handheld scanner devices.
  * *Verification:* `npm run build` generates 5/5 static routes cleanly in Turbopack.
* [x] **0.4 Code Quality, Git Hooks & CI Pipeline:**
  * Configure `.github/workflows/ci.yml` with containerized PostgreSQL and Redis services.
  * Set up monorepo root `package.json` with workspace orchestration scripts.
  * *Verification:* Verified `eslint` passing with zero errors and test suite green.

---

## Phase 1: Security, Auth & RBAC Foundation (Sprint 2)
**Goal:** Implement authentication, multi-role authorization, and foundational immutable audit logging using Better Auth.

### Micro-Tasks:
* [x] **1.1 Better Auth Core Schema & PostgreSQL Adapter:**
  * Configure Better Auth core tables: `user` (with `role`, `banned`, `banReason`, `banExpires`), `session` (with `impersonatedBy`), `account`, and `verification` in `backend/src/db/schema.sql`.
  * Set up PostgreSQL `pg.Pool` connection adapter in `birr-stock/lib/auth.ts`.
  * Add idempotent user/role seed script (`birr-stock/scripts/seed-users.ts`) for `SUPER_ADMIN`, `OPERATIONS_ADMIN`, `INVENTORY_CONTROLLER`, `WAREHOUSE_OPERATOR`, `PACK_STATION`, and `PROCUREMENT`.
  * *Verification:* Schema verified against Better Auth `admin` plugin fields; live migration/seed pending running PostgreSQL instance (`docker compose up -d`).
* [x] **1.2 Better Auth Server Configuration & Handler:**
  * Initialize `betterAuth({ database, emailAndPassword, plugins: [admin({ ac, roles, defaultRole, adminRoles }), nextCookies()] })` in `birr-stock/lib/auth.ts`.
  * Expose the Better Auth API route handler at `birr-stock/app/api/auth/[...all]/route.ts`.
  * Configure HTTP-only cookies, 7-day session expiration, cookie caching, and CORS credentials across Next.js and Node.js backend.
  * *Verification:* Compiled as dynamic route `ƒ /api/auth/[...all]` in Next.js 16 production build.
* [x] **1.3 Better Auth Client & Next.js Authentication UI:**
  * Set up `createAuthClient` from `better-auth/react` with `adminClient` in `birr-stock/lib/auth-client.ts`.
  * Build Next.js Login screen at `birr-stock/app/login/page.tsx` using `signIn.email()` with error handling and callback redirect support.
  * Integrate `useSession()` and `signOut()` via `birr-stock/app/_components/user-menu.tsx` in the top navigation bar.
  * *Verification:* `/login` prerendered cleanly (`○ /login`); ESLint and `tsc --noEmit` passed with 0 errors.
* [x] **1.4 Role Guards & Route Protection via Better Auth Sessions:**
  * Create shared RBAC permission definitions in `birr-stock/lib/permissions.ts` and `backend/src/modules/auth/rbac.ts`.
  * Create server-side session helpers (`birr-stock/lib/auth-session.ts`) and Next.js 16 `birr-stock/proxy.ts` redirecting unauthenticated requests from protected warehouse/admin routes.
  * Implement `AuthGuard` in `backend/src/modules/auth/auth.guard.ts` protecting `/api/v1/auth/me`, `/api/v1/costs`, and `/api/v1/audit-logs`.
  * *Verification:* Backend tests verify `WAREHOUSE_OPERATOR` receives 403 Forbidden on `/api/v1/costs` and `/api/v1/audit-logs`, banned users receive 403, and unauthenticated requests receive 401.
* [x] **1.5 Immutable Audit Logging Service:**
  * Extend `system_audit_logs` in `backend/src/db/schema.sql` with `actor_role`, `previous_state`, `new_state`, `diff_json`, `user_agent`, and a PostgreSQL `BEFORE UPDATE OR DELETE` trigger enforcing append-only immutability.
  * Implement `AuditService` (`backend/src/modules/audit/audit.service.ts`) capturing Better Auth actor context and state diffs.
  * *Verification:* Backend test confirms `POST /api/v1/audit-logs` records `actorId`, `actorEmail`, and computed `diffJson`.

---

## Phase 2: Product Master Data & Warehouse Layout (Sprint 3)
**Goal:** Build the complete catalog hierarchy (Products, Variants, Barcodes, Bundles) and physical warehouse location modeling.

### Micro-Tasks:
* [x] **2.1 Product & Variant Schema & Endpoints:**
  * Enhanced `products` and `product_variants` tables in `backend/src/db/schema.sql` with `is_active` soft-archive flag and physical dimensions (`weight_grams`, `length_mm`, `width_mm`, `height_mm`).
  * Implemented `CatalogService` (`backend/src/modules/catalog/catalog.service.ts`) and REST endpoints: `GET /api/v1/products`, `GET /api/v1/products/:id`, `POST /api/v1/products`, `DELETE /api/v1/products/:id` (soft-archive), `POST /api/v1/variants`, `GET /api/v1/variants/:id`.
  * *Verification:* Automated test creates a parent product with 3 variants (Small, Medium, Large), checks DIM weight, rejects duplicate SKU (409), and soft-archives the product.
* [x] **2.2 Multi-Barcode Registry:**
  * Enhanced `product_barcodes` table and built O(1) barcode index supporting `UPC`, `EAN`, `CODE128`, and `QR`.
  * Implemented `POST /api/v1/barcodes` and `GET /api/v1/barcodes/lookup?code=...`.
  * *Verification:* Automated test maps 3 distinct barcodes (UPC, EAN, CODE128) to the same `variantId` in under 15ms.
* [x] **2.3 Virtual Bundles & Bill of Materials (BOM):**
  * Added `chk_no_self_bundle` and `uq_bundle_component` constraints on `product_bundle_components`.
  * Implemented DFS cycle detection rejecting direct self-reference and transitive circular dependencies, plus recursive `calculateBundleAtp()` and endpoints (`POST /api/v1/bundles/:id/components`, `POST /api/v1/bundles/:id/atp`).
  * *Verification:* Automated test blocks direct and transitive cycles and verifies bundle ATP = $\min(\lfloor A/2 \rfloor, \lfloor B/1 \rfloor) = 3$.
* [x] **2.4 Warehouse Location Hierarchy:**
  * Enhanced `warehouse_bins` with `is_damaged`, `temperature_controlled`, and `max_weight_grams`.
  * Implemented `WarehouseService` (`backend/src/modules/warehouse/warehouse.service.ts`), S-shape bulk generator, REST routes (`/api/v1/warehouses`, `/tree`, `/bins`, `/bins/bulk`), and standalone `backend/src/db/seed-bins.ts` (supports `--sql`).
  * *Verification:* `seed-bins.ts` generates 508 bins (500 pickable Zone A bins across aisles 01–10 plus Dock and QC) in S-shape coordinate order.
* [x] **2.5 Next.js Catalog & Location Management UI:**
  * Extended `birr-stock/lib/api-client.ts` with typed Phase 2 endpoints.
  * Built `/inventory` workspace (`catalog-browser.tsx`, `variant-detail-modal.tsx`, `warehouse-tree.tsx`) with paginated search, Enter-key barcode scan lookup, barcode attachment, BOM component display, and collapsible 6-level warehouse bin tree.
  * *Verification:* `tsc --noEmit`, ESLint, and Next.js 16 build succeed cleanly with `○ /inventory`.

---

## Phase 3: The Immutable Inventory Ledger & Balances (Sprint 4)
**Goal:** Implement the financial-grade double-entry transaction ledger and balance snapshot engine.

### Micro-Tasks:
* [x] **3.1 Ledger Table & Transaction Types:**
  * Enhanced `inventory_transactions` in `backend/src/db/schema.sql` with `bin_id`, strict `CHECK` enum for `reason_code` (`PO_RECEIPT`, `BIN_TRANSFER`, `ORDER_PICK`, `CYCLE_COUNT_ADJUST`, `RMA_RESTOCK`, `SCRAP_WRITEOFF`, `MANUAL_ADJUST`), `chk_delta_non_zero`, `chk_bin_endpoint_present`, and `trg_inventory_transactions_immutable` trigger blocking `UPDATE`/`DELETE`.
  * *Verification:* Database trigger prevents mutations; in-memory ledger freezes every stored and returned transaction record.
* [x] **3.2 Materialized Balance Sync & Reconciliation:**
  * Added `chk_reserved_lte_on_hand` constraint on `inventory_balances` and `idx_ledger_variant_bin` index.
  * Implemented `LedgerService` (`backend/src/modules/inventory/ledger.service.ts`) with atomic `recordMovement()` and `reconcileBalances()` comparing `SUM(delta_quantity)` per `(variantId, binId)` against materialized `quantityOnHand`.
  * *Verification:* Automated test runs 100 deterministic random debit/credit/transfer movements and confirms `balanced: true` with 0 mismatches.
* [x] **3.3 Manual Inventory Adjustments with Reason Codes:**
  * Implemented `POST /api/v1/inventory/adjust` requiring `reasonCode` & `notes`, gating adjustments `> 50` units or `SCRAP_WRITEOFF` behind supervisor approval (`202 PENDING_APPROVAL`), and logging to `AuditService`.
  * Built `StockAdjustmentModal` (`birr-stock/app/inventory/stock-adjustment-modal.tsx`) and `LedgerPanel` (`birr-stock/app/inventory/ledger-panel.tsx`) with live Before → After balance preview.
  * *Verification:* Automated test verifies operator gets `403`, admin `+5` ("Found in warehouse") increments balance and writes `INVENTORY_ADJUSTED` audit log.
* [x] **3.4 Bin-to-Bin Stock Transfer API & UI:**
  * Implemented double-entry `POST /api/v1/inventory/transfer` accepting bin UUIDs or human-readable bin codes (debit leg + credit leg summing to 0).
  * Built mobile-friendly 4-step scanner transfer screen at `/inventory/transfer` (`transfer-flow.tsx`).
  * *Verification:* Automated test transfers 3 units between bins using bin codes and confirms source decrements, destination increments, and reconciliation stays balanced.

---

## Phase 4: Inbound Logistics & PO Receiving (Sprint 5)
**Goal:** Build the supplier management, purchase order lifecycle, and dock receiving workflow.

### Micro-Tasks:
* [ ] **4.1 Vendor Master & PO Management Backend:**
  * Create `vendors`, `purchase_orders`, and `purchase_order_lines` tables.
  * Implement PO state machine: `DRAFT -> PENDING_APPROVAL -> ISSUED -> PARTIAL_RECEIVED -> FULLY_RECEIVED -> CLOSED`.
  * Implement role-based approval check for POs exceeding \$10,000 threshold.
  * *Verification:* Create PO with 3 lines; transition states and verify transitions are validated against invalid jumps.
* [ ] **4.2 Dock Receiving Engine:**
  * Implement `POST /api/v1/receiving/scan` endpoint: Accepts `po_id`, `scanned_barcode`, `quantity_received`, and optional `damage_flag`.
  * System updates `quantity_received` on PO line and creates `inventory_transactions` in `DOCK_RECEIVING_BIN`.
  * *Verification:* Scan 5 units of a 10-unit line; verify PO marks `PARTIALLY_RECEIVED` and dock bin receives 5 units.
* [ ] **4.3 Discrepancy & Damaged Goods Handling:**
  * Support flagging damaged units during receiving; routes damaged goods to `DAMAGED_QUARANTINE_BIN` (non-ATP).
  * Integrate image upload API (S3/Cloudflare R2) to attach proof of damage to the PO line.
  * *Verification:* Upload photo on mobile during scan; verify thumbnail appears in PO inspection report.
* [ ] **4.4 Landed Cost Allocation Engine:**
  * Create `po_landed_costs` table (freight, customs, duties, insurance).
  * Implement pro-rata cost allocation calculation by weight or dollar value.
  * Update `unit_cost_cents` in product variant valuation.
  * *Verification:* Apply \$500 freight bill across 1,000 units; verify each unit cost increases by exactly \$0.50.
* [ ] **4.5 Next.js Inbound & Receiving Portal:**
  * Build PO List and PO Creation views for buyers.
  * Build dedicated Dock Receiving screen with high-contrast, large-button UI and audio feedback for barcode scans.
  * *Verification:* Complete end-to-end receiving using a physical barcode scanner.

---

## Phase 5: High-Concurrency Order Ingestion & Allocation (Sprint 6)
**Goal:** Build the core order routing and race-condition-proof inventory reservation engine.

### Micro-Tasks:
* [ ] **5.1 Order Schema & Webhook Ingestion:**
  * Create `sales_orders`, `order_items`, and `order_allocations` tables.
  * Implement webhook receiver endpoint `POST /api/v1/webhooks/orders/create` (compatible with Shopify/storefront payloads).
  * Store incoming payloads in an idempotent `raw_order_events` table before processing.
  * *Verification:* Send duplicate webhook with same order ID; verify system deduplicates and processes only once.
* [ ] **5.2 Distributed Lock Allocation Service (Redlock + Postgres):**
  * Implement `InventoryAllocationService` in Node.js using Redis Redlock and PostgreSQL `SELECT ... FOR UPDATE`.
  * Order items are sorted deterministically by SKU before lock acquisition to avoid distributed deadlocks.
  * If stock is available: increment `quantity_reserved` in `inventory_balances`, insert `order_allocations`, mark order `ALLOCATED`.
  * If stock is insufficient: mark order `BACKORDERED` or trigger split-fulfillment evaluation.
  * *Verification:* Concurrency unit test: Simulate 100 concurrent checkout requests for 5 units of stock; exactly 5 succeed, 95 fail gracefully.
* [ ] **5.3 Virtual Bundle Allocation Handling:**
  * When an incoming order contains a virtual bundle SKU, unpack the BOM components.
  * Atomically lock and reserve the respective quantities of all underlying child components.
  * *Verification:* Order for 1 bundle (requiring 2x Item A and 1x Item B) successfully reserves 2 of A and 1 of B.
* [ ] **5.4 Backorder Queue & Auto-Allocation on Restock:**
  * When inbound PO receiving completes for an out-of-stock SKU, emit `stock.restocked` event.
  * BullMQ worker processes backordered orders in FIFO order and auto-allocates newly available stock.
  * *Verification:* Receive dock inventory for an item with 3 pending backorders; verify all 3 transition to `ALLOCATED`.

---

## Phase 6: Warehouse Floor Operations: Pick, Pack & Ship (Sprint 7)
**Goal:** Build the mobile wave picking workflow, packing station barcode verification, and zero-click thermal label printing.

### Micro-Tasks:
* [ ] **6.1 Pick Wave Generation & Path Optimizer:**
  * Build `WaveService`: Batches up to 25 allocated single-line or multi-line orders into a single Pick Wave.
  * Order pick tasks sequentially using S-shape aisle coordinate routing algorithm (`pick_priority` on `warehouse_bins`).
  * *Verification:* Generate wave for 10 orders; verify route visits bins in physical sequence without backtracking.
* [ ] **6.2 Next.js Handheld Scanner PWA (Picking View):**
  * Build mobile picker view: Shows current bin, item image, SKU, and target quantity.
  * Implement `useBarcodeScanner` keyboard-wedge listener hook.
  * Enforce scan verification: Associate cannot pick an item without scanning the bin barcode first, then the product barcode.
  * *Verification:* Attempt to scan wrong item; app buzzes and flashes red with "Wrong Item Scanned" error.
* [ ] **6.3 Packing Station Verification UI:**
  * Build Next.js desktop packing view optimized for 1080p touch monitors.
  * Specialist scans order tote barcode $\rightarrow$ screen loads order manifest.
  * 100% item scanning required: Specialist scans each physical item before packing box. Buttons for label generation remain disabled until all items match.
  * *Verification:* Missing 1 item from a 3-item order prevents label printing button from enabling.
* [ ] **6.4 Shipping Carrier Integration (EasyPost / Direct Carrier):**
  * Integrate carrier API service to fetch live rates, generate tracking numbers, and retrieve ZPL label binaries.
  * Support package weight capture via USB digital scale or manual entry.
  * *Verification:* Test order generates valid FedEx/UPS test tracking number and returns raw ZPL label string.
* [ ] **6.5 Direct Zero-Click Thermal Label Printing:**
  * Integrate WebUSB API / QZ Tray WebSocket listener to send raw ZPL commands directly to Zebra/Rollo printer.
  * When last item is scanned and verified, label triggers automatically with zero print dialog modals.
  * Update order status to `SHIPPED` and append ledger entry moving stock from `RESERVED` to `FULFILLED`.
  * *Verification:* Click "Complete Pack"; physical printer dispenses 4x6 label in under 1.2 seconds.

---

## Phase 7: Reverse Logistics & RMA Returns (Sprint 8)
**Goal:** Build customer return processing, inspection grading, restock routing, and automated refund triggers.

### Micro-Tasks:
* [ ] **7.1 RMA Backend Schema & Initiation:**
  * Create `rma_requests` and `rma_items` tables.
  * Endpoints for RMA creation: Lookup order by external order ID, customer email, or tracking number.
  * Capture return reasons (`DEFECTIVE`, `WRONG_SIZE`, `NOT_AS_DESCRIBED`, `UNWANTED`).
  * *Verification:* Create RMA for 1 item in a fulfilled order; status initialized to `AUTHORIZED_AWAITING_DELIVERY`.
* [ ] **7.2 Returns Receiving & 3-Tier Inspection UI:**
  * Build dedicated Returns Inspection screen in Next.js.
  * Mandatory grading dropdown during receipt:
    * **Grade A (Pristine):** Routes to active pickable bin; immediately updates ATP.
    * **Grade B (Open Box/Cosmetic):** Routes to refurbished outlet storage bin.
    * **Grade C (Damaged/Defective):** Routes to scrap/quarantine bin for disposal.
  * *Verification:* Scan returned item as Grade A; verify ledger records `RMA_RESTOCK` and inventory balance increases immediately.
* [ ] **7.3 Restock & Scrap Ledger Transactions:**
  * If Grade C (Scrap): Post financial write-off entry to ledger with cost center tag.
  * Generate destruction certificate/disposal batch manifest for inventory auditing.
  * *Verification:* Inspect ledger for Grade C item; verify item is removed from asset valuation with `SCRAP_WRITEOFF` reason code.
* [ ] **7.4 Storefront Refund & Restock Webhook Hook:**
  * Upon inspection confirmation, emit webhook payload to Shopify/Storefront API to release customer refund or store credit.
  * *Verification:* Mock Shopify refund webhook; verify successful 200 OK delivery and log timestamp in `rma_requests`.

---

## Phase 8: Omnichannel Stock Synchronization Engine (Sprint 9)
**Goal:** Connect external sales channels with debounced queue processing and buffer management to eliminate overselling.

### Micro-Tasks:
* [ ] **8.1 Channel Configuration & Buffer Schema:**
  * Create `channel_integrations` table (`name`, `api_credentials_encrypted`, `is_active`, `rate_limit_per_minute`).
  * Create `channel_stock_rules` table (`channel_id`, `variant_id`, `safety_buffer_units`, `max_channel_inventory_cap`).
  * *Verification:* Configure Amazon channel with safety buffer = 5; direct storefront buffer = 0.
* [ ] **8.2 BullMQ Event Stream & Debouncing Worker:**
  * Listen for internal `stock.changed` events from the inventory ledger.
  * Implement BullMQ queue with 5-second SKU debouncing: If a SKU changes 10 times in 5 seconds (e.g., during a flash sale), consolidate into 1 outbound sync job.
  * *Verification:* Fire 20 rapid stock deductions; verify worker executes exactly 1 external API call with final balance.
* [ ] **8.3 Storefront Sync Worker Implementation (Shopify / Amazon):**
  * Implement Shopify Inventory API connector (`POST /admin/api/inventory_levels/set.json`).
  * Handle rate limiting (HTTP 429) with exponential backoff and jitter.
  * Calculate channel-specific balance: $\text{Sync Qty} = \max(0, \text{ATP} - \text{Buffer})$.
  * *Verification:* Update stock locally to 12; verify Shopify receives 7 when buffer is 5.
* [ ] **8.4 Channel Health & Discrepancy Monitoring UI:**
  * Build Next.js Dashboard widget displaying channel sync health, pending queue size, and last sync timestamp per channel.
  * Provide "Force Sync All SKUs" button for emergency manual reconciliation.
  * *Verification:* Simulate failed external API; dashboard displays prominent red warning indicator and failed payload log.

---

## Phase 9: Continuous Cycle Counting & Reorder Intelligence (Sprint 10)
**Goal:** Implement automated blind cycle counts, variance workflows, ABC classification, and automated PO reordering.

### Micro-Tasks:
* [ ] **9.1 Automated ABC / FSN Classification Worker:**
  * Build nightly scheduled cron job evaluating 30/60/90-day sales velocity and revenue contribution per SKU.
  * Assign ABC classifications: Category A (Top 80% revenue), Category B (15%), Category C (5%).
  * Flag Dead Stock (>90 days without movement) for markdown recommendations.
  * *Verification:* Run script on seed sales data; verify correct ABC tags populated on `product_variants`.
* [ ] **9.2 Blind Cycle Counting Engine & Mobile Workflow:**
  * System auto-generates daily count tasks: Category A counted monthly, Category B quarterly, Category C semi-annually.
  * Mobile screen guides associate to bin: Associate performs a **blind count** (expected system quantity is hidden from screen).
  * *Verification:* Associate counts 18 units when system has 20; app prompts immediate recount.
* [ ] **9.3 Discrepancy Approval Matrix:**
  * If variance persists after recount, create a `reconciliation_ticket`.
  * Variances < \$100 auto-approved or require Inventory Controller approval.
  * Variances > \$100 escalate to VP of Operations.
  * Upon approval, system creates balancing ledger entry (`CYCLE_COUNT_ADJUST`).
  * *Verification:* Supervisor approves -2 unit variance; balance adjusts to 18 and audit log records approval.
* [ ] **9.4 Dynamic Reorder Point (ROP) & Draft PO Generator:**
  * Implement formula: $\text{ROP} = (\text{Avg Daily Sales} \times \text{Lead Time Days}) + \text{Safety Stock}$.
  * System alerts Procurement when $\text{On-Hand} + \text{On-Order} \le \text{ROP}$.
  * Build "1-Click Draft PO Generation": Groups all items below ROP by supplier and creates draft POs.
  * *Verification:* Set stock to 4 when ROP is 10; system shows reorder alert and pre-fills PO for supplier with recommended EOQ.

---

## Phase 10: Enterprise Hardening, Load Testing & Launch (Sprint 11)
**Goal:** Execute stress testing, penetration testing, staff training, and production cutover.

### Micro-Tasks:
* [ ] **10.1 High-Load Concurrency & Flash Sale Simulation:**
  * Run k6 or Artillery load tests simulating 1,000 concurrent checkout orders hitting the allocation engine within 10 seconds.
  * Verify zero deadlocks, zero negative stock balances, and P95 response times < 250ms.
  * *Verification:* Review database transaction metrics and balance integrity scripts post-test.
* [ ] **10.2 Warehouse Hardware Integration Testing:**
  * Validate end-to-end testing with physical hardware: Zebra TC57 Android handheld scanners, Honeywell 2D scanners, and Zebra ZD421 thermal printers.
  * Verify barcode scan speed, audio feedback clarity, and label tear-off workflows.
  * *Verification:* Complete full cycle (Receive $\rightarrow$ Putaway $\rightarrow$ Wave Pick $\rightarrow$ Pack & Print) using only physical hardware.
* [ ] **10.3 Database Optimization & Partitioning:**
  * Set up monthly table partitioning on `inventory_transactions` by `created_at` timestamp.
  * Verify index efficiency and `EXPLAIN ANALYZE` on all primary inventory lookups.
  * *Verification:* Run query across 1,000,000 ledger rows; verify query executes under 20ms.
* [ ] **10.4 Staff Onboarding, SOPs & Production Cutover:**
  * Conduct warehouse training sessions with packing station specialists and pickers.
  * Execute initial physical inventory wall-to-wall count and seed baseline balances into the ledger.
  * Flip DNS and switch Shopify webhook routing to the live BirrStock IMS production gateway.
  * *Verification:* First real customer order successfully flows from Shopify $\rightarrow$ BirrStock $\rightarrow$ Wave Pick $\rightarrow$ Shipped.

---

## Progress Tracking Template

During implementation, use this sprint-by-sprint status board:

| Phase | Milestone Name | Status | Target Delivery | Sign-off Owner |
|---|---|:---:|:---:|---|
| **Phase 0** | Project Scaffolding & CI/CD | `Completed` | Week 1 | Lead Architect |
| **Phase 1** | Identity, Auth & RBAC | `Completed` | Week 2 | Security Engineer |
| **Phase 2** | Master Data & Warehouse Layout | `Completed` | Week 3 | Data Architect |
| **Phase 3** | Immutable Ledger & Balances | `Completed` | Week 4 | Backend Lead |
| **Phase 4** | Inbound Logistics & PO Receiving | `Planned` | Week 5 | Ops Lead |
| **Phase 5** | Order Ingestion & Allocation Engine | `Planned` | Week 6 | Backend Lead |
| **Phase 6** | Pick, Pack, Ship & Hardware | `Planned` | Weeks 7–8 | Warehouse Ops Lead |
| **Phase 7** | Reverse Logistics (RMA) | `Planned` | Week 9 | Customer Ops Lead |
| **Phase 8** | Omnichannel Sync (Shopify/Amazon) | `Planned` | Week 10 | Integrations Lead |
| **Phase 9** | Cycle Counting & Forecasting | `Planned` | Week 11 | Finance Controller |
| **Phase 10** | Load Testing & Production Launch | `Planned` | Week 12 | Project Sponsor |
