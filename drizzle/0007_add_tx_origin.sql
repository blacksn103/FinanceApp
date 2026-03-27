-- Add origin enum and column to transactions
CREATE TYPE "public"."tx_origin" AS ENUM('synced', 'transfer', 'mirror', 'manual');
ALTER TABLE "transactions" ADD COLUMN "origin" "public"."tx_origin";

-- Backfill origin based on current transaction properties:
-- 1. Mirror transactions (have mirror_transaction_id)
UPDATE transactions SET origin = 'mirror'
WHERE mirror_transaction_id IS NOT NULL AND origin IS NULL;

-- 2. Transfer secondary legs (in a transfer group but NOT the primary leg)
UPDATE transactions t SET origin = 'transfer'
FROM transfer_groups tg
WHERE t.transfer_group_id = tg.id
  AND t.origin IS NULL
  AND tg.primary_leg_id IS NOT NULL
  AND tg.primary_leg_id != t.id
  AND t.category_id IS NULL;

-- 3. Transfer fee legs: inherit from account position
--    Fee on same account as primary leg → synced/manual (handled in step 4/5)
--    Fee on different account → transfer
UPDATE transactions t SET origin = 'transfer'
FROM transfer_groups tg
WHERE t.transfer_group_id = tg.id
  AND t.origin IS NULL
  AND t.category_id IS NOT NULL
  AND tg.primary_leg_id IS NOT NULL
  AND t.account_id != (
    SELECT t2.account_id FROM transactions t2 WHERE t2.id = tg.primary_leg_id LIMIT 1
  );

-- 4. Synced: account has a sync connection
UPDATE transactions t SET origin = 'synced'
FROM sync_connections sc
WHERE t.account_id = sc.account_id
  AND t.origin IS NULL;

-- 5. Everything else is manual
UPDATE transactions SET origin = 'manual'
WHERE origin IS NULL;
