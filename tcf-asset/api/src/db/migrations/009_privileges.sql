-- 009 — what the API's role may do.
--
-- Migrations run as tcf_asset_owner, which owns everything. Requests run as
-- tcf_asset_app, which gets only what a request needs. The point is the tables
-- it does NOT get to write:
--
--   stock_balances, document_sequences, period_locks, audit_logs
--       read only. They change only through the owner's SECURITY DEFINER
--       triggers and functions in 006 and 007.
--   stock_ledger, requisition_approvals, count_line_entries
--       insert only. Their triggers refuse UPDATE and DELETE even for the owner.
--
-- The role itself is created outside migrations (scripts/local-db.ts locally;
-- INSTALL.md in production), because roles belong to the server, not to one
-- database. This migration fails loudly if it is missing.

GRANT USAGE ON SCHEMA public TO tcf_asset_app;
GRANT SELECT ON ALL TABLES IN SCHEMA public TO tcf_asset_app;

-- Master data. Deletes are allowed where nothing depends on the row; foreign
-- keys refuse the rest, and departments, warehouses and users are never deleted.
GRANT INSERT, UPDATE ON departments, warehouses, users TO tcf_asset_app;
GRANT INSERT, UPDATE, DELETE ON
  department_aliases, role_assignments, locations, item_categories, units,
  items, item_units, item_barcodes, item_warehouse_settings
TO tcf_asset_app;

-- Documents: created and moved through their states; never deleted (006).
GRANT INSERT, UPDATE ON stock_documents, requisitions, count_sessions, asset_units, app_settings TO tcf_asset_app;
GRANT INSERT, UPDATE, DELETE ON
  stock_document_lines, stock_document_line_serials, requisition_lines, count_lines, idempotency_keys
TO tcf_asset_app;
GRANT INSERT, DELETE ON attachments TO tcf_asset_app;

-- History: insert only.
GRANT INSERT ON stock_ledger, requisition_approvals, count_line_entries TO tcf_asset_app;

-- Notifications: created, and marked read. Nothing else about one changes.
GRANT INSERT ON notifications TO tcf_asset_app;
GRANT UPDATE (is_read, read_at) ON notifications TO tcf_asset_app;

-- Functions are executable by PUBLIC unless revoked; say so for the two the
-- API calls directly, so a later REVOKE ... FROM PUBLIC does not break it.
GRANT EXECUTE ON FUNCTION next_doc_no(text) TO tcf_asset_app;
GRANT EXECUTE ON FUNCTION record_audit(text, text, text, jsonb) TO tcf_asset_app;
