-- IT enters its physical computer count. Submitted HR requests reserve a unit
-- until IT fulfils or cancels them. The request keeps only the five details IT
-- needs; mailbox passwords never enter this table.
CREATE TABLE it_computer_stock (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  on_hand integer NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  updated_by bigint REFERENCES users(id),
  updated_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO it_computer_stock (id, on_hand) VALUES (1, 0);

ALTER TABLE provisioning_items
  ADD COLUMN computer_choice text CHECK (computer_choice IN ('EXISTING', 'REQUEST_IT')),
  ADD COLUMN phone text CHECK (phone IS NULL OR char_length(btrim(phone)) BETWEEN 1 AND 40),
  ADD COLUMN birth_date date;

CREATE TABLE it_computer_requests (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  provisioning_item_id bigint NOT NULL UNIQUE REFERENCES provisioning_items(id),
  email_address text NOT NULL,
  employee_name text NOT NULL,
  phone text NOT NULL,
  department text NOT NULL,
  birth_date date NOT NULL,
  status text NOT NULL DEFAULT 'REQUESTED' CHECK (status IN ('REQUESTED', 'FULFILLED', 'CANCELLED')),
  requested_by bigint NOT NULL REFERENCES users(id),
  handled_by bigint REFERENCES users(id),
  requested_at timestamptz NOT NULL DEFAULT now(),
  handled_at timestamptz
);
CREATE INDEX it_computer_requests_status ON it_computer_requests(status, requested_at);

GRANT SELECT, UPDATE ON it_computer_stock TO tcf_asset_app;
GRANT SELECT, INSERT, UPDATE ON it_computer_requests TO tcf_asset_app;
GRANT USAGE, SELECT ON SEQUENCE it_computer_requests_id_seq TO tcf_asset_app;
