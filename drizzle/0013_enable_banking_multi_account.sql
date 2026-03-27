-- Allow sync_connections.account_id to be NULL (for Enable Banking pending connections)
ALTER TABLE sync_connections ALTER COLUMN account_id DROP NOT NULL;
