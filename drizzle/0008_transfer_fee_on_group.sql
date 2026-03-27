-- Add fee fields to transfer_groups (fee is display-only, not a separate transaction)
ALTER TABLE transfer_groups ADD COLUMN fee_amount integer DEFAULT 0;
ALTER TABLE transfer_groups ADD COLUMN fee_currency text;

-- Migrate existing fee transactions: copy fee data to transfer_groups
-- Fee transactions have negative amount for expense → store as positive feeAmount
-- Fee transactions are identified by having both a transfer_group_id AND a category_id
UPDATE transfer_groups tg
SET fee_amount = ABS(t.amount),
    fee_currency = t.currency
FROM transactions t
WHERE t.transfer_group_id = tg.id
  AND t.category_id IS NOT NULL
  AND t.is_deleted = false;

-- Soft-delete old fee transactions (they no longer affect balance)
UPDATE transactions
SET is_deleted = true,
    deleted_at = NOW(),
    updated_at = NOW()
WHERE category_id IS NOT NULL
  AND transfer_group_id IS NOT NULL
  AND is_deleted = false;
