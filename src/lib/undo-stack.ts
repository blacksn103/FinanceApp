export type UndoAction =
  | { type: 'delete-transactions'; ids: string[] }
  | { type: 'delete-transfer'; transactionIds: string[] }
  | { type: 'archive-account'; accountId: string };

let lastAction: UndoAction | null = null;
let undoTimestamp = 0;
const UNDO_TTL_MS = 30_000;

export function pushUndoAction(action: UndoAction): void {
  lastAction = action;
  undoTimestamp = Date.now();
}

export function popUndoAction(): UndoAction | null {
  if (!lastAction) return null;
  if (Date.now() - undoTimestamp > UNDO_TTL_MS) {
    lastAction = null;
    return null;
  }
  const action = lastAction;
  lastAction = null;
  return action;
}

/** Execute undo and return true if something was undone. */
export async function executeUndo(): Promise<boolean> {
  const action = popUndoAction();
  if (!action) return false;

  switch (action.type) {
    case 'delete-transactions':
    case 'delete-transfer': {
      const ids =
        action.type === 'delete-transactions'
          ? action.ids
          : action.transactionIds;
      await fetch('/api/transactions/bulk', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'restore', ids }),
      });
      break;
    }
    case 'archive-account':
      await fetch(`/api/accounts/${action.accountId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ isArchived: false }),
      });
      break;
  }

  window.dispatchEvent(new Event('transactions-changed'));
  return true;
}
