-- 039 was already applied by the Local development watcher. Preserve its
-- checksum/history and make the collector host configurable with a new migration.
ALTER TABLE network_collectors DROP CONSTRAINT network_collectors_expected_ip_check;
ALTER TABLE network_collectors ADD CONSTRAINT network_collector_private_host CHECK(
 family(expected_ip)=4 AND masklen(expected_ip)=32 AND
 (expected_ip<<'10.0.0.0/8'::inet OR expected_ip<<'172.16.0.0/12'::inet OR expected_ip<<'192.168.0.0/16'::inet)
);
ALTER TABLE network_collector_enrollments ADD COLUMN expected_ip inet;
-- Earlier one-use enrollments lacked an address binding. Retire them rather
-- than interpreting an existing enrollment as authority for another host.
UPDATE network_collector_enrollments SET used_at=now() WHERE used_at IS NULL;
ALTER TABLE network_collector_enrollments ADD CONSTRAINT network_enrollment_address_bound
 CHECK(expected_ip IS NOT NULL OR used_at IS NOT NULL);
ALTER TABLE network_collector_enrollments ADD CONSTRAINT network_enrollment_private_host CHECK(
 expected_ip IS NULL OR(family(expected_ip)=4 AND masklen(expected_ip)=32 AND
 (expected_ip<<'10.0.0.0/8'::inet OR expected_ip<<'172.16.0.0/12'::inet OR expected_ip<<'192.168.0.0/16'::inet))
);
UPDATE network_collectors SET revoked_at=now() WHERE revoked_at IS NULL;
