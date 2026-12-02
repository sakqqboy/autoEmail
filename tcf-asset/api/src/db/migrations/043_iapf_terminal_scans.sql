-- Enable the separately verified HIP source without modifying TCF history.
ALTER TABLE terminal_scan_sync DROP CONSTRAINT terminal_scan_sync_terminal_id_check;
ALTER TABLE terminal_scan_sync ADD CONSTRAINT terminal_scan_sync_terminal_id_check CHECK (terminal_id IN ('tcf','iapf'));
ALTER TABLE terminal_scans DROP CONSTRAINT terminal_scans_terminal_id_check;
ALTER TABLE terminal_scans ADD CONSTRAINT terminal_scans_terminal_id_check CHECK (terminal_id IN ('tcf','iapf'));
-- Existing append-only protections, per-terminal uniqueness, and permissions remain in force.
