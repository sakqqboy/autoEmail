-- Attendance scores are a replaceable snapshot, refreshed in one transaction
-- after every configured source was read successfully. Migration 019 omitted
-- the DELETE privilege that this refresh needs. Ledger/audit grants stay intact.
GRANT DELETE ON workforce_arrival_scores TO tcf_asset_app;
