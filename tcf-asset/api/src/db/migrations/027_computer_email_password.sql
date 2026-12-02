-- HR-created initial mailbox passwords are retained only for IT computer requests.
-- Values are AES-256-GCM ciphertext using the API host's configuration vault.
-- Historical passwords were never retained and cannot be backfilled.
ALTER TABLE it_computer_requests ADD COLUMN encrypted_email_password text;
