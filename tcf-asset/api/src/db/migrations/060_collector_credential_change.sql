ALTER TABLE network_collector_commands ADD COLUMN kind text NOT NULL DEFAULT 'restart'
  CHECK (kind IN ('restart', 'credentials'));
