-- 002 — master data: warehouses, locations, categories, units, items, and
-- who may do what where.

-- ── warehouses and locations ──────────────────────────────────────────────

CREATE TABLE warehouses (
  id               bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code             text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_-]{1,19}$'),
  name             text NOT NULL CHECK (btrim(name) <> ''),
  department_id    bigint NOT NULL,
  -- Always true. Its only job is to make the foreign key below refuse a
  -- warehouse for a department that does not own stock.
  owner_owns_stock boolean NOT NULL DEFAULT true CHECK (owner_owns_stock),
  is_active        boolean NOT NULL DEFAULT true,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (department_id, owner_owns_stock) REFERENCES departments (id, owns_stock)
);

COMMENT ON TABLE warehouses IS 'A department''s store. The department owns every balance in it.';

CREATE TRIGGER warehouses_touch BEFORE UPDATE ON warehouses
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE locations (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  warehouse_id bigint NOT NULL REFERENCES warehouses (id),
  code         text NOT NULL CHECK (code ~ '^[A-Z0-9][A-Z0-9_.-]{0,29}$'),
  name         text NOT NULL CHECK (btrim(name) <> ''),
  sort_order   integer NOT NULL DEFAULT 0,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  UNIQUE (warehouse_id, code),
  -- Lets other tables reference (warehouse_id, location_id) together, so a
  -- location can never be paired with a warehouse it is not in.
  UNIQUE (warehouse_id, id)
);

COMMENT ON TABLE locations IS 'A place inside a warehouse (shelf, cabinet). Count sheets are sorted by sort_order. Every warehouse gets MAIN automatically.';

CREATE TRIGGER locations_touch BEFORE UPDATE ON locations
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE FUNCTION warehouses_add_main_location() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO locations (warehouse_id, code, name, sort_order) VALUES (NEW.id, 'MAIN', 'Main', 0);
  RETURN NULL;
END $$;

CREATE TRIGGER warehouses_main_location AFTER INSERT ON warehouses
  FOR EACH ROW EXECUTE FUNCTION warehouses_add_main_location();

-- ── categories and units ──────────────────────────────────────────────────

CREATE TABLE item_categories (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_-]{1,29}$'),
  name       text NOT NULL CHECK (btrim(name) <> ''),
  parent_id  bigint REFERENCES item_categories (id),
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (parent_id <> id)
);

CREATE TRIGGER item_categories_touch BEFORE UPDATE ON item_categories
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE FUNCTION item_categories_no_cycle() RETURNS trigger
  LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.parent_id IS NOT NULL AND EXISTS (
    WITH RECURSIVE up (id, parent_id) AS (
      SELECT id, parent_id FROM item_categories WHERE id = NEW.parent_id
      UNION
      SELECT c.id, c.parent_id FROM item_categories c JOIN up ON c.id = up.parent_id
    )
    SELECT 1 FROM up WHERE id = NEW.id
  ) THEN
    RAISE EXCEPTION 'category % cannot sit under its own descendant', NEW.code USING ERRCODE = 'TA020';
  END IF;
  RETURN NEW;
END $$;

CREATE TRIGGER item_categories_cycle BEFORE INSERT OR UPDATE OF parent_id ON item_categories
  FOR EACH ROW EXECUTE FUNCTION item_categories_no_cycle();

CREATE TABLE units (
  id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code       text NOT NULL UNIQUE CHECK (code ~ '^[A-Z][A-Z0-9_]{0,15}$'),
  name       text NOT NULL CHECK (btrim(name) <> ''),
  is_active  boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TRIGGER units_touch BEFORE UPDATE ON units
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ── items ─────────────────────────────────────────────────────────────────

CREATE TABLE items (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  code         text NOT NULL UNIQUE CHECK (code ~ '^[A-Z0-9][A-Z0-9_.-]{1,39}$'),
  name_en      text,
  name_th      text,
  category_id  bigint NOT NULL REFERENCES item_categories (id),
  base_unit_id bigint NOT NULL REFERENCES units (id),
  item_type    text NOT NULL CHECK (item_type IN ('CONSUMABLE', 'ASSET')),
  is_shareable boolean NOT NULL DEFAULT false,
  spec         text,
  remark       text,
  image_path   text,
  is_active    boolean NOT NULL DEFAULT true,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CHECK (coalesce(btrim(name_en), '') <> '' OR coalesce(btrim(name_th), '') <> ''),
  UNIQUE (id, item_type)
);

COMMENT ON TABLE items IS 'The catalogue, shared by every warehouse. An item that has ever moved cannot be deleted (BR-11): foreign keys refuse it; set is_active = false instead.';
COMMENT ON COLUMN items.base_unit_id IS 'The unit every balance and ledger quantity is kept in (BR-10). Fixed once the item has moved.';
COMMENT ON COLUMN items.item_type IS 'ASSET items are tracked piece by piece in asset_units and always move in whole numbers (BR-12).';
COMMENT ON COLUMN items.is_shareable IS 'Whether other departments may request it. Off unless the owner turns it on.';

CREATE TRIGGER items_touch BEFORE UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

CREATE TABLE item_units (
  item_id        bigint NOT NULL REFERENCES items (id) ON DELETE CASCADE,
  unit_id        bigint NOT NULL REFERENCES units (id),
  factor_to_base numeric(18, 6) NOT NULL CHECK (factor_to_base > 0),
  PRIMARY KEY (item_id, unit_id)
);

COMMENT ON TABLE item_units IS 'The units an item may be counted in, and how many base units each holds. The base unit is always listed, with factor 1.';

-- The base unit must be one of the item's listed units. Deferred, because the
-- item has to exist before its units can be listed.
ALTER TABLE items ADD CONSTRAINT items_base_unit_listed
  FOREIGN KEY (id, base_unit_id) REFERENCES item_units (item_id, unit_id)
  DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE item_barcodes (
  barcode    text PRIMARY KEY CHECK (barcode ~ '^[!-~]{1,64}$'),
  item_id    bigint NOT NULL,
  unit_id    bigint NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (item_id, unit_id) REFERENCES item_units (item_id, unit_id) ON DELETE CASCADE
);

COMMENT ON TABLE item_barcodes IS 'One barcode per packaging level, the GS1 way: scanning a box barcode means one box, not one piece.';

CREATE TABLE item_warehouse_settings (
  item_id             bigint NOT NULL REFERENCES items (id),
  warehouse_id        bigint NOT NULL REFERENCES warehouses (id),
  reorder_point       numeric(18, 3) NOT NULL DEFAULT 0 CHECK (reorder_point >= 0),
  max_qty             numeric(18, 3) CHECK (max_qty > 0),
  default_location_id bigint,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (item_id, warehouse_id),
  FOREIGN KEY (warehouse_id, default_location_id) REFERENCES locations (warehouse_id, id),
  CHECK (max_qty IS NULL OR max_qty >= reorder_point)
);

COMMENT ON COLUMN item_warehouse_settings.reorder_point IS 'Low-stock alert when the warehouse balance is at or below this (BR-14). In base units.';

CREATE TRIGGER item_warehouse_settings_touch BEFORE UPDATE ON item_warehouse_settings
  FOR EACH ROW EXECUTE FUNCTION touch_updated_at();

-- ── who may do what where ─────────────────────────────────────────────────

CREATE TABLE role_assignments (
  id            bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       bigint NOT NULL REFERENCES users (id),
  role_code     text NOT NULL REFERENCES roles (code),
  department_id bigint REFERENCES departments (id),
  warehouse_id  bigint REFERENCES warehouses (id),
  assigned_by   bigint REFERENCES users (id),
  assigned_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT role_assignments_scope CHECK (
       (role_code IN ('SYS_ADMIN', 'AUDITOR') AND department_id IS NULL     AND warehouse_id IS NULL)
    OR (role_code = 'DEPT_HEAD'               AND department_id IS NOT NULL AND warehouse_id IS NULL)
    OR (role_code = 'STOCK_KEEPER'            AND department_id IS NULL     AND warehouse_id IS NOT NULL)
  ),
  CONSTRAINT role_assignments_once UNIQUE NULLS NOT DISTINCT (user_id, role_code, department_id, warehouse_id)
);

COMMENT ON TABLE role_assignments IS 'Replaces the spec''s user_warehouse_roles. DEPT_HEAD is held for a department (which may own no warehouse — its requests still need a head); STOCK_KEEPER for a warehouse; SYS_ADMIN and AUDITOR everywhere. STAFF is never stored. assigned_by NULL means the bootstrap administrator.';

CREATE INDEX role_assignments_user ON role_assignments (user_id);
