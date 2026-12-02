-- Edit versions protect concurrent structure/access changes. No upstream TCG
-- account or permission is modified by these Local configuration controls.
ALTER TABLE workspace_unit_types ADD COLUMN row_version integer NOT NULL DEFAULT 1;
ALTER TABLE workspace_organization_units ADD COLUMN row_version integer NOT NULL DEFAULT 1;
ALTER TABLE workspace_positions ADD COLUMN row_version integer NOT NULL DEFAULT 1;
ALTER TABLE workspace_access_profiles ADD COLUMN row_version integer NOT NULL DEFAULT 1;
ALTER TABLE workspace_access_bindings ADD COLUMN row_version integer NOT NULL DEFAULT 1;
UPDATE workspace_access_profiles SET grants=grants || '{"readTerminalScans":true}'::jsonb WHERE id='people';
