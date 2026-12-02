-- Cloud credentials stay encrypted on the IT desktop. Only identity bindings and action audit are shared.
CREATE TABLE network_hpe_bindings (
 device_id bigint PRIMARY KEY REFERENCES network_devices(id),
 site_id uuid NOT NULL, remote_id text NOT NULL CHECK (char_length(remote_id) BETWEEN 1 AND 80),
 UNIQUE(site_id,remote_id)
);
CREATE TRIGGER network_hpe_binding_audit AFTER INSERT OR UPDATE ON network_hpe_bindings FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TABLE network_device_actions (
 id uuid PRIMARY KEY, device_id bigint NOT NULL REFERENCES network_devices(id),
 requested_by bigint NOT NULL REFERENCES users(id), requested_at timestamptz NOT NULL DEFAULT now(),
 status text NOT NULL DEFAULT 'PENDING' CHECK (status IN ('PENDING','ACCEPTED','FAILED','UNKNOWN')),
 completed_at timestamptz
);
CREATE INDEX network_device_actions_recent ON network_device_actions(device_id,requested_at DESC);
CREATE TRIGGER network_device_action_audit AFTER INSERT OR UPDATE ON network_device_actions FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,INSERT,UPDATE ON network_hpe_bindings,network_device_actions TO tcf_asset_app;
