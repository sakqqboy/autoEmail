-- Desktop IT agents probe the LAN; the API coordinates leases and stores results.
CREATE TABLE network_devices (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 1 AND 120),
 kind text NOT NULL CHECK (kind IN ('PRINTER','FINGER_SCANNER','ROUTER','ACCESS_POINT','SERVER','OTHER')),
 ip inet NOT NULL CHECK (family(ip)=4 AND masklen(ip)=32),
 method text NOT NULL CHECK (method IN ('PING','TCP')),
 port integer CHECK (port BETWEEN 1 AND 65535),
 location text NOT NULL DEFAULT '', configuration text NOT NULL DEFAULT '',
 enabled boolean NOT NULL DEFAULT true,
 interval_seconds integer NOT NULL DEFAULT 60 CHECK (interval_seconds BETWEEN 30 AND 3600),
 row_version integer NOT NULL DEFAULT 1,
 state text NOT NULL DEFAULT 'UNKNOWN' CHECK (state IN ('UNKNOWN','UP','WARNING','DOWN')),
 failures integer NOT NULL DEFAULT 0, last_checked_at timestamptz,
 latency_ms integer, last_error text, last_agent text,
 next_check_at timestamptz NOT NULL DEFAULT now(),
 lease_token uuid, lease_owner bigint REFERENCES users(id), lease_agent uuid, lease_until timestamptz,
 created_by bigint NOT NULL REFERENCES users(id), updated_by bigint NOT NULL REFERENCES users(id),
 updated_at timestamptz NOT NULL DEFAULT now(),
 CHECK ((method='TCP' AND port IS NOT NULL) OR (method='PING' AND port IS NULL))
);
CREATE UNIQUE INDEX network_device_endpoint ON network_devices(ip,method,coalesce(port,0));
CREATE INDEX network_devices_due ON network_devices(next_check_at) WHERE enabled;
CREATE TABLE network_incidents (
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 device_id bigint NOT NULL REFERENCES network_devices(id),
 opened_at timestamptz NOT NULL DEFAULT now(), closed_at timestamptz, close_reason text,
 acknowledged_at timestamptz, acknowledged_by bigint REFERENCES users(id), note text NOT NULL DEFAULT ''
);
CREATE UNIQUE INDEX network_incident_open ON network_incidents(device_id) WHERE closed_at IS NULL;
CREATE TRIGGER network_incident_audit AFTER INSERT OR UPDATE ON network_incidents FOR EACH ROW EXECUTE FUNCTION audit_row_change();
-- Audit inventory edits rather than every heartbeat.
CREATE TRIGGER network_device_created_audit AFTER INSERT ON network_devices FOR EACH ROW EXECUTE FUNCTION audit_row_change();
CREATE TRIGGER network_device_configuration_audit AFTER UPDATE OF name,kind,ip,method,port,location,configuration,enabled,interval_seconds ON network_devices FOR EACH ROW EXECUTE FUNCTION audit_row_change();
GRANT SELECT,INSERT,UPDATE ON network_devices,network_incidents TO tcf_asset_app;
GRANT USAGE,SELECT ON SEQUENCE network_devices_id_seq,network_incidents_id_seq TO tcf_asset_app;
