-- BirrStock IMS Database Schema Initialization
-- PostgreSQL 16 compatible

-- Enable UUID extension
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 1. Better Auth Core Tables: User, Session, Account, Verification
CREATE TABLE IF NOT EXISTS "user" (
    "id" TEXT PRIMARY KEY,
    "name" TEXT NOT NULL,
    "email" TEXT UNIQUE NOT NULL,
    "emailVerified" BOOLEAN NOT NULL DEFAULT FALSE,
    "image" TEXT,
    "role" TEXT NOT NULL DEFAULT 'WAREHOUSE_OPERATOR',
    "banned" BOOLEAN DEFAULT FALSE,
    "banReason" TEXT,
    "banExpires" TIMESTAMP WITH TIME ZONE,
    "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

CREATE TABLE IF NOT EXISTS "session" (
    "id" TEXT PRIMARY KEY,
    "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
    "token" TEXT UNIQUE NOT NULL,
    "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "impersonatedBy" TEXT
);

CREATE TABLE IF NOT EXISTS "account" (
    "id" TEXT PRIMARY KEY,
    "accountId" TEXT NOT NULL,
    "providerId" TEXT NOT NULL,
    "userId" TEXT NOT NULL REFERENCES "user"("id") ON DELETE CASCADE,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "idToken" TEXT,
    "accessTokenExpiresAt" TIMESTAMP WITH TIME ZONE,
    "refreshTokenExpiresAt" TIMESTAMP WITH TIME ZONE,
    "scope" TEXT,
    "password" TEXT,
    "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL,
    "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW() NOT NULL
);

CREATE TABLE IF NOT EXISTS "verification" (
    "id" TEXT PRIMARY KEY,
    "identifier" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "expiresAt" TIMESTAMP WITH TIME ZONE NOT NULL,
    "createdAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW(),
    "updatedAt" TIMESTAMP WITH TIME ZONE DEFAULT NOW()
);

-- 2. Product Master Data & Multi-Barcode Registry
CREATE TABLE IF NOT EXISTS products (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    title VARCHAR(255) NOT NULL,
    description TEXT,
    category VARCHAR(100),
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_variants (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    product_id UUID NOT NULL REFERENCES products(id) ON DELETE RESTRICT,
    sku VARCHAR(64) UNIQUE NOT NULL,
    title VARCHAR(255) NOT NULL,
    weight_grams INT DEFAULT 0,
    length_mm INT DEFAULT 0,
    width_mm INT DEFAULT 0,
    height_mm INT DEFAULT 0,
    unit_cost_cents INT NOT NULL DEFAULT 0,
    is_bundle BOOLEAN DEFAULT FALSE,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_barcodes (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    variant_id UUID NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
    barcode VARCHAR(64) UNIQUE NOT NULL,
    barcode_type VARCHAR(20) DEFAULT 'UPC',
    is_primary BOOLEAN DEFAULT FALSE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS product_bundle_components (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    bundle_variant_id UUID NOT NULL REFERENCES product_variants(id) ON DELETE CASCADE,
    component_variant_id UUID NOT NULL REFERENCES product_variants(id) ON DELETE RESTRICT,
    quantity_multiplier INT NOT NULL DEFAULT 1,
    CONSTRAINT chk_qty_pos CHECK (quantity_multiplier > 0),
    CONSTRAINT chk_no_self_bundle CHECK (bundle_variant_id <> component_variant_id),
    CONSTRAINT uq_bundle_component UNIQUE (bundle_variant_id, component_variant_id)
);

-- 3. Warehouse Locations & Bins
CREATE TABLE IF NOT EXISTS warehouses (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(16) UNIQUE NOT NULL,
    name VARCHAR(128) NOT NULL,
    address JSONB NOT NULL,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS warehouse_bins (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id) ON DELETE CASCADE,
    zone VARCHAR(16) NOT NULL,
    aisle VARCHAR(16) NOT NULL,
    rack VARCHAR(16) NOT NULL,
    shelf VARCHAR(16) NOT NULL,
    bin_code VARCHAR(32) UNIQUE NOT NULL,
    is_pickable BOOLEAN DEFAULT TRUE,
    is_dock BOOLEAN DEFAULT FALSE,
    is_quarantine BOOLEAN DEFAULT FALSE,
    is_damaged BOOLEAN DEFAULT FALSE,
    temperature_controlled BOOLEAN DEFAULT FALSE,
    max_weight_grams INT,
    pick_priority INT DEFAULT 100,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 4. Immutable Inventory Ledger & Materialized Balances
CREATE TABLE IF NOT EXISTS inventory_transactions (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    variant_id UUID NOT NULL REFERENCES product_variants(id),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    bin_id UUID NOT NULL REFERENCES warehouse_bins(id),
    source_bin_id UUID REFERENCES warehouse_bins(id),
    destination_bin_id UUID REFERENCES warehouse_bins(id),
    delta_quantity INT NOT NULL,
    reason_code VARCHAR(64) NOT NULL,
    reference_type VARCHAR(32),
    reference_id VARCHAR(64),
    performed_by TEXT REFERENCES "user"("id"),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL,
    CONSTRAINT chk_delta_non_zero CHECK (delta_quantity <> 0),
    CONSTRAINT chk_reason_code_valid CHECK (
        reason_code IN (
            'PO_RECEIPT',
            'BIN_TRANSFER',
            'ORDER_PICK',
            'CYCLE_COUNT_ADJUST',
            'RMA_RESTOCK',
            'SCRAP_WRITEOFF',
            'MANUAL_ADJUST'
        )
    ),
    CONSTRAINT chk_bin_endpoint_present CHECK (
        source_bin_id IS NOT NULL OR destination_bin_id IS NOT NULL
    )
);

CREATE OR REPLACE FUNCTION prevent_ledger_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'inventory_transactions is append-only; % operations are prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_inventory_transactions_immutable ON inventory_transactions;
CREATE TRIGGER trg_inventory_transactions_immutable
    BEFORE UPDATE OR DELETE ON inventory_transactions
    FOR EACH ROW EXECUTE FUNCTION prevent_ledger_mutation();

CREATE TABLE IF NOT EXISTS inventory_balances (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    variant_id UUID NOT NULL REFERENCES product_variants(id),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    bin_id UUID NOT NULL REFERENCES warehouse_bins(id),
    quantity_on_hand INT NOT NULL DEFAULT 0,
    quantity_reserved INT NOT NULL DEFAULT 0,
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT uq_variant_bin UNIQUE(variant_id, bin_id),
    CONSTRAINT chk_balances_non_neg CHECK (quantity_on_hand >= 0 AND quantity_reserved >= 0),
    CONSTRAINT chk_reserved_lte_on_hand CHECK (quantity_reserved <= quantity_on_hand)
);

-- 5. Sales Orders & Allocations
CREATE TABLE IF NOT EXISTS sales_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    external_order_id VARCHAR(128) NOT NULL,
    channel_name VARCHAR(64) NOT NULL,
    status VARCHAR(32) NOT NULL DEFAULT 'PENDING_ALLOCATION',
    shipping_address JSONB NOT NULL,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS order_items (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID NOT NULL REFERENCES sales_orders(id) ON DELETE CASCADE,
    variant_id UUID NOT NULL REFERENCES product_variants(id),
    quantity_ordered INT NOT NULL,
    unit_price_cents INT NOT NULL
);

CREATE TABLE IF NOT EXISTS order_allocations (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    order_id UUID NOT NULL REFERENCES sales_orders(id),
    variant_id UUID NOT NULL REFERENCES product_variants(id),
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    allocated_quantity INT NOT NULL,
    status VARCHAR(32) DEFAULT 'ACTIVE',
    created_at TIMESTAMPTZ DEFAULT NOW()
);

-- 6. Inbound Logistics: Vendors, Purchase Orders, Damage Proof & Landed Costs
CREATE TABLE IF NOT EXISTS vendors (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    code VARCHAR(32) UNIQUE NOT NULL,
    name VARCHAR(255) NOT NULL,
    contact_email VARCHAR(255),
    lead_time_days INT NOT NULL DEFAULT 7,
    is_active BOOLEAN DEFAULT TRUE,
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS purchase_orders (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    po_number VARCHAR(64) UNIQUE NOT NULL,
    vendor_id UUID NOT NULL REFERENCES vendors(id) ON DELETE RESTRICT,
    warehouse_id UUID NOT NULL REFERENCES warehouses(id),
    status VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
    total_cost_cents INT NOT NULL DEFAULT 0,
    expected_date DATE,
    approved_by TEXT REFERENCES "user"("id"),
    created_by TEXT REFERENCES "user"("id"),
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    updated_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_po_status_valid CHECK (
        status IN (
            'DRAFT',
            'PENDING_APPROVAL',
            'ISSUED',
            'PARTIAL_RECEIVED',
            'FULLY_RECEIVED',
            'CLOSED'
        )
    )
);

CREATE TABLE IF NOT EXISTS purchase_order_lines (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    po_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    variant_id UUID NOT NULL REFERENCES product_variants(id),
    quantity_ordered INT NOT NULL,
    quantity_received INT NOT NULL DEFAULT 0,
    quantity_damaged INT NOT NULL DEFAULT 0,
    unit_cost_cents INT NOT NULL DEFAULT 0,
    CONSTRAINT chk_po_line_qty_pos CHECK (quantity_ordered > 0),
    CONSTRAINT chk_po_line_recv_non_neg CHECK (quantity_received >= 0 AND quantity_damaged >= 0)
);

CREATE TABLE IF NOT EXISTS po_damage_attachments (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    po_line_id UUID NOT NULL REFERENCES purchase_order_lines(id) ON DELETE CASCADE,
    photo_url TEXT NOT NULL,
    notes TEXT,
    uploaded_by TEXT REFERENCES "user"("id"),
    created_at TIMESTAMPTZ DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS po_landed_costs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    po_id UUID NOT NULL REFERENCES purchase_orders(id) ON DELETE CASCADE,
    cost_type VARCHAR(32) NOT NULL, -- 'FREIGHT', 'CUSTOMS', 'DUTIES', 'INSURANCE'
    amount_cents INT NOT NULL,
    allocation_method VARCHAR(16) NOT NULL DEFAULT 'VALUE', -- 'VALUE' | 'WEIGHT' | 'QUANTITY'
    notes TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW(),
    CONSTRAINT chk_landed_cost_pos CHECK (amount_cents > 0)
);

-- 7. Audit Trail (Immutable / Append-Only)
CREATE TABLE IF NOT EXISTS system_audit_logs (
    id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
    actor_id TEXT REFERENCES "user"("id"),
    actor_email VARCHAR(255),
    actor_role VARCHAR(32),
    action VARCHAR(64) NOT NULL,
    entity_type VARCHAR(64) NOT NULL,
    entity_id VARCHAR(64) NOT NULL,
    previous_state JSONB,
    new_state JSONB,
    diff_json JSONB,
    ip_address VARCHAR(45),
    user_agent TEXT,
    created_at TIMESTAMPTZ DEFAULT NOW() NOT NULL
);

CREATE OR REPLACE FUNCTION prevent_audit_log_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'system_audit_logs is append-only; % operations are prohibited', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON system_audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
    BEFORE UPDATE OR DELETE ON system_audit_logs
    FOR EACH ROW EXECUTE FUNCTION prevent_audit_log_mutation();

-- Indexes for performance
CREATE INDEX IF NOT EXISTS idx_barcodes_lookup ON product_barcodes(barcode);
CREATE INDEX IF NOT EXISTS idx_variants_sku ON product_variants(sku);
CREATE INDEX IF NOT EXISTS idx_ledger_variant ON inventory_transactions(variant_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_ledger_variant_bin ON inventory_transactions(variant_id, bin_id);
CREATE INDEX IF NOT EXISTS idx_balances_lookup ON inventory_balances(variant_id, warehouse_id);
CREATE INDEX IF NOT EXISTS idx_orders_status ON sales_orders(status);
CREATE INDEX IF NOT EXISTS idx_sessions_token ON "session"("token");
CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON "session"("userId");
CREATE INDEX IF NOT EXISTS idx_accounts_user_id ON "account"("userId");
CREATE INDEX IF NOT EXISTS idx_users_email ON "user"("email");
CREATE INDEX IF NOT EXISTS idx_audit_logs_entity ON system_audit_logs(entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_audit_logs_actor ON system_audit_logs(actor_id, created_at DESC);
