# FinanceApp: Transfers, Mirrors & Merge Logic

## Database Fields

### Transaction Fields (relevant to transfers/mirrors)
| Field | Type | Purpose |
|---|---|---|
| `id` | UUID | Primary key |
| `budgetId` | text | Budget this transaction belongs to |
| `accountId` | text | Account this transaction belongs to |
| `amount` | integer | Amount in cents (positive=inflow, negative=outflow) |
| `currency` | text | ISO 4217 currency code |
| `transferGroupId` | text | Links legs of same transfer together |
| `mirrorTransactionId` | text | Bidirectional link to mirrored transaction in other budget |
| `origin` | enum | `synced` / `manual` / `transfer` / `mirror` — how it was created |
| `mergedIntoId` | text | Points to primary transaction after merge (on soft-deleted secondary) |
| `externalId` | text | Dedup ID from sync sources (unique per account) |
| `isDeleted` | boolean | Soft-delete flag |
| `categoryId` | text | Category (NOT mirrored across budgets) |
| `project`, `client` | text | Tags (mirrored) |

### Transfer Groups Table
| Field | Type | Purpose |
|---|---|---|
| `id` | UUID | Groups 2 transaction legs |
| `type` | enum | `within_budget` / `cross_budget` |
| `primaryLegId` | text | ID of immutable leg (typically synced) |
| `feeAmount` | integer | Fee in positive cents (display-only) |
| `feeCurrency` | text | Fee currency |

### Account Mirror Links Table
| Field | Purpose |
|---|---|
| `budgetAId`, `accountAId` | Side A |
| `budgetBId`, `accountBId` | Side B |
| `isActive` | Enable/disable mirroring |

## Origin System

### Values & Priority
- `synced` (priority 3) — from bank sync, immutable amount/account
- `manual` (priority 3) — user-created
- `transfer` (priority 2) — leg of a transfer group
- `mirror` (priority 1) — auto-created reflection in other budget

### Origin Rules for Transfer Legs
- When reusing existing transaction as transfer leg:
  - `synced` → stays `synced`
  - `mirror` → stays `mirror`
  - `manual` → becomes `transfer`
- New transfer legs: source created as `manual`, dest as `transfer`
- Primary leg selection: prefer `synced`, fallback to source leg

## Transfer Creation (POST /api/transfers)

### Within-Budget Flow
1. Create `TransferGroup`
2. Create/reuse source leg (outflow, negative amount)
   - If `primaryTransactionId` provided: reuse, set `transferGroupId`
   - If new: `origin: 'manual'`, `amount: -Math.abs(amount)`
3. Create/reuse dest leg (inflow, positive amount)
   - If `secondaryTransactionId` provided: reuse, set `transferGroupId`
   - If new: `origin: 'transfer'`, `amount: +Math.abs(amount)`
4. Set `primaryLegId` = synced leg (if any), else source leg
5. Create mirrors for NEW legs only (reused legs already have mirrors)

### Primary Leg Determination
```
primaryLegId = src.origin === 'synced' ? src.id
             : dst.origin === 'synced' ? dst.id
             : src.id
```

## Transfer Editing (PATCH /api/transfers/[groupId])

### Leg Classification
- **Primary** = leg matching `primaryLegId` (amount & account immutable)
- **Secondary** = the other leg (amount & account mutable)
- Classification uses `classifyLegs(txns, primaryLegId)` function

### What Can Be Edited
| Field | Primary Leg | Secondary Leg |
|---|---|---|
| date | ✓ | ✓ |
| memo | ✓ | ✓ |
| payee | ✓ | ✓ |
| amount | ✗ (immutable) | ✓ |
| account | ✗ (immutable) | ✓ |

### Frontend → API Mapping
- When user is on **primary leg** side: `transferToAmount` → `secondaryAmount`, `transferToAccountId` → `secondaryAccountId`
- When user is on **secondary leg** side: `outflow/inflow` (this leg's amount) → `secondaryAmount`, `secondaryAccountId` NOT sent (prevents false relocation)

### Account Change on Secondary
If `secondaryAccountId` provided & differs from current:
1. `relocateMirrorTransaction()` — deletes old mirror, creates new one if new account has mirror link
2. Payee auto-updated: `"Transfer: {newAccountName}"`

### Mirror Propagation on Edit
- `updateMirrorTransaction()` propagates: date, payee, memo, amount (sign-flipped), status, project, client
- Does NOT propagate: categoryId, transferGroupId

## Transfer Deletion (DELETE /api/transfers/[groupId])

- Soft-deletes ALL legs in the group
- Cascade: `deleteMirrorTransaction()` for each leg
- Mirrors are soft-deleted too

## Mirror Transactions

### How They Work
- `account_mirror_links` defines Account A ↔ Account B across budgets
- Transaction on A → auto-creates mirror on B (opposite sign, `origin: 'mirror'`)
- Bidirectional link: `A.mirrorTransactionId = B.id` AND `B.mirrorTransactionId = A.id`
- Guard: skips if transaction already has `mirrorTransactionId` (prevents recursion)
- Currency: uses destination account's currency (may differ)

### What Gets Mirrored
| Mirrored | NOT Mirrored |
|---|---|
| date, payee, memo | categoryId |
| amount (negated) | transferGroupId |
| status, project, client | |

## Converting Transaction ↔ Transfer

### Regular → Transfer
- Frontend detects: `isTransfer && !transferGroupId && transferToAccountId`
- If existing transaction: passes `primaryTransactionId` or `secondaryTransactionId` to reuse it
- Existing mirrors preserved (no delete+recreate)
- Origin preserved as-is (synced, manual, mirror all kept)

### Transfer → Regular (unconvert)
- User selects a regular category (or clears category) on a transfer transaction
- Frontend detects: `!isTransfer && transferGroupId` → unconvert flow
- PATCH `/api/transfers/[groupId]` with `{ unconvert: transactionId, categoryId }`
- **Blocked if transfer has merged legs** (returns 400)

**API unconvert steps:**
1. Remove kept transaction from transfer group (`transferGroupId = null`)
2. Set `categoryId` on kept transaction (or null for "Needs Category")
3. Soft-delete the other leg(s) and their mirrors (`deleteMirrorTransaction`)
4. Origin of kept transaction is NOT changed (stays synced/manual/mirror/transfer)

**Frontend unconvert steps:**
1. Remove other legs from local state
2. Update kept transaction: clear `transferGroupId`, `transferAccountName`, set `categoryId`/`categoryName`

### Clearing Category (Needs Category)
- CategoryCombobox has "Clear category" option (visible when category or transfer is set)
- Clears `categoryId` to empty string → saved as `null`
- Displays as "This needs a category" badge in transaction list

## Merge/Unmerge

### Merge Validation
- Must be exactly 2 transactions
- Same budget, account, amount, currency, category
- If both transfers: sibling amounts/accounts/fees must match
- Dates CAN differ

### Merge Execution
1. Pick primary (higher origin priority; if tied, first has externalId wins)
2. Move `externalId` from secondary → primary (if primary lacks one)
3. Soft-delete secondary: `mergedIntoId = primary.id`
4. `propagateMergeToMirror()` — auto-merges mirrors in other budget
5. Update `primaryLegId` if primary is in a transfer
6. Cascade: if both are transfers, merge sibling legs too

### Field Score for Mirror Merge
```
categoryId: +1, project: +1, client: +1
externalId: +2, transferGroupId: +3
synced/manual origin: +2
```
Higher score = survives the merge.

### Unmerge
1. Find soft-deleted txns with `mergedIntoId === primaryId`
2. Move `externalId` back to secondary
3. Restore secondaries: `isDeleted: false, mergedIntoId: null`
4. Cascade unmerge sibling transfer legs
5. Propagate unmerge to mirrors (restore merged mirrors in other budget)
6. Re-establish bidirectional mirror links

## Cross-Budget Transfer Pattern

```
Budget B:  Mercury (-$12,000 synced) ──transfer──→ Alex Pisarevski (+$11,900 transfer)
                                                         ↕ mirror link
Budget A:                                         Mindly Apps (-$11,900 mirror) ──transfer──→ Alex Caixa (+$11,640 synced)
```

Bridge accounts (Alex Pisarevski & Mindly Apps) each have TWO transactions:
1. Transfer leg — from their own transfer group
2. Mirror — reflection of the other budget's bridge account

User manually merges these to link the chains.

## Common Pitfalls
- NEVER determine primary/secondary by amount sign — use `primaryLegId`
- Primary leg is synced leg, NOT necessarily the source/outflow leg
- Frontend `isSourceSide` (outflow > 0) ≠ primary leg
- `secondaryAccountId` must only be sent when editing from primary leg side
- `secondaryAmount` must be the SECONDARY leg's amount (flip perspective if on secondary side)
- Transfer legs on mirrored accounts create expected duplicates (transfer + mirror)
- Merged transfers are locked (`hasMergedLegs`) — no editing allowed
- When fixing DB: always check mirror links and transfer group legs for cascading effects

## Key Files
- `src/db/schema/transactions.ts`, `transfers.ts`, `mirror-links.ts` — schema
- `src/app/api/transfers/route.ts` — create transfers
- `src/app/api/transfers/[groupId]/route.ts` — GET/PATCH/DELETE transfer
- `src/app/api/transactions/bulk/route.ts` — merge/unmerge
- `src/lib/mirror-transactions.ts` — mirror CRUD + merge propagation
- `src/app/(app)/accounts/[accountId]/page.tsx` — UI (handleClickRow, handleSave)
