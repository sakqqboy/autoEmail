-- HIP can return a real attendance event with a blank, fixed-width enrolment ID.
-- Preserve it as an empty ID (never an invented employee ID or a dropped event).
ALTER TABLE terminal_scans DROP CONSTRAINT terminal_scans_device_user_id_check;
ALTER TABLE terminal_scans ADD CONSTRAINT terminal_scans_device_user_id_check
 CHECK (char_length(device_user_id) BETWEEN 1 AND 128 OR (terminal_id='iapf' AND device_user_id=''));
