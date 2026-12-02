-- Switches belong to Internet infrastructure rather than the generic device group.
ALTER TABLE network_devices DROP CONSTRAINT network_devices_kind_check;
ALTER TABLE network_devices ADD CONSTRAINT network_devices_kind_check
 CHECK (kind IN ('PRINTER','FINGER_SCANNER','ROUTER','ACCESS_POINT','SWITCH','SERVER','OTHER'));
