ALTER TABLE network_office_internet_readings DROP CONSTRAINT network_office_internet_readings_pkey,
  ADD PRIMARY KEY (collector_id, source_ip, measured_at);
CREATE INDEX network_office_internet_latest ON network_office_internet_readings (measured_at DESC, collector_id);
