import 'dotenv/config';
import { createServer } from 'node:http';
import { Bot, Context } from 'grammy';
import {
  getBudgetId,
  getNewUncategorizedTxns,
  getCategoriesForBudget,
  getAccountsForBudget,
  assignCategory,
  bulkAssignByPayee,
  createTransfer,
  type UncategorizedTxn,
} from './db.js';
import { matchCategory, isTransferIntent, matchAccount } from './categorize.js';

const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN!;
const CHAT_ID = Number(process.env.TELEGRAM_CHAT_ID!);
const BUDGET_NAME = process.env.BUDGET_NAME || 'Alex Personal';
const HTTP_PORT = Number(process.env.HTTP_PORT || '3200');

// Account-specific notification routing (optional, configured via env)
const FAMILY_CHAT_ID = Number(process.env.FAMILY_CHAT_ID || '0');
const FAMILY_ACCOUNT_IDS = new Set(
  (process.env.FAMILY_ACCOUNT_IDS || '').split(',').filter(Boolean),
);
const FAMILY_MENTION = process.env.FAMILY_MENTION || '';

const bot = new Bot(BOT_TOKEN);

// State: track pending categorizations (messageId → txn info)
interface PendingTxn {
  txnId: string;
  payee: string | null;
  budgetId: string;
  accountId: string;
  accountName: string;
  amount: number;
  currency: string;
  date: string;
  memo: string | null;
}
const pendingReplies = new Map<number, PendingTxn>();

const knownTxnIds = new Set<string>(); // txn IDs we already know about (won't notify again)
let budgetId: string | null = null;

function formatAmount(cents: number, currency: string): string {
  const abs = Math.abs(cents) / 100;
  const sign = cents < 0 ? '-' : '+';
  return `${sign}${abs.toFixed(2)} ${currency}`;
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

async function sendTxnNotification(txn: UncategorizedTxn): Promise<void> {
  const isFamily = FAMILY_ACCOUNT_IDS.has(txn.accountId);
  const targetChatId = isFamily ? FAMILY_CHAT_ID : CHAT_ID;

  const payee = txn.payee ? escapeHtml(txn.payee) : '<i>unknown</i>';
  const amount = formatAmount(txn.amount, txn.currency);
  const memo = txn.memo ? `\nMemo: ${escapeHtml(txn.memo)}` : '';
  const account = escapeHtml(txn.accountName);
  const mention = isFamily ? `\n\n${FAMILY_MENTION}` : '';

  const text =
    `💳 <b>Uncategorized transaction</b>\n\n` +
    `Payee: <b>${payee}</b>\n` +
    `Amount: <code>${amount}</code>\n` +
    `Date: ${txn.date}\n` +
    `Account: ${account}${memo}\n\n` +
    `Reply with a category name or "Transfer from/to AccountName".${mention}`;

  const sent = await bot.api.sendMessage(targetChatId, text, {
    parse_mode: 'HTML',
  });

  pendingReplies.set(sent.message_id, {
    txnId: txn.id,
    payee: txn.payee,
    budgetId: budgetId!,
    accountId: txn.accountId,
    accountName: txn.accountName,
    amount: txn.amount,
    currency: txn.currency,
    date: txn.date,
    memo: txn.memo,
  });
}

async function snapshotUncategorized(): Promise<void> {
  if (!budgetId) return;
  const txns = await getNewUncategorizedTxns(budgetId);
  for (const txn of txns) {
    knownTxnIds.add(txn.id);
  }
  console.log(`[init] Snapshot: ${txns.length} existing uncategorized (will not notify)`);
}

/** Check for uncategorized transactions and send notifications.
 *  @param fromSync — if true, notify about ALL uncategorized (not just new since startup).
 *    This ensures nothing falls through if the bot restarted between sync and check.
 */
async function checkUncategorized(fromSync = false): Promise<void> {
  if (!budgetId) return;

  try {
    const txns = await getNewUncategorizedTxns(budgetId);
    // When triggered by sync, notify about ALL uncategorized txns we haven't
    // already sent a notification for (ignores the startup snapshot).
    // Otherwise only notify about truly new ones (not in knownTxnIds).
    const alreadyNotified = new Set(
      [...pendingReplies.values()].map((p) => p.txnId),
    );

    const newTxns = fromSync
      ? txns.filter((t) => !alreadyNotified.has(t.id))
      : txns.filter((t) => !knownTxnIds.has(t.id));

    for (const txn of newTxns) {
      await sendTxnNotification(txn);
      knownTxnIds.add(txn.id);
    }

    if (newTxns.length > 0) {
      console.log(`[check] Sent ${newTxns.length} uncategorized notifications (${txns.length} total uncategorized)`);
    } else {
      console.log(`[check] No new uncategorized (${txns.length} total, all already known)`);
    }
  } catch (err) {
    console.error('[check] Error:', err);
  }
}

// /chatid command — works in any chat, reports chat ID
bot.command('chatid', async (ctx) => {
  await ctx.reply(`Chat ID: <code>${ctx.chat?.id}</code>`, { parse_mode: 'HTML' });
});

// /status command
bot.command('status', async (ctx) => {
  if (ctx.chat?.id !== CHAT_ID) return;
  const pending = pendingReplies.size;
  const notified = knownTxnIds.size;
  await ctx.reply(
    `Budget: ${BUDGET_NAME}\nPending categorizations: ${pending}\nNotified transactions: ${notified}`,
  );
});

// /check command — force check now
bot.command('check', async (ctx) => {
  if (ctx.chat?.id !== CHAT_ID) return;
  await ctx.reply('Checking for uncategorized transactions...');
  await checkUncategorized();
});

// Log all incoming messages for debugging
bot.on('message', (ctx, next) => {
  console.log(`[msg] chat=${ctx.chat?.id} from=${ctx.from?.username} text="${ctx.message?.text?.substring(0, 50)}"`);
  return next();
});

// Handle replies to categorize transactions
bot.on('message:text', async (ctx: Context) => {
  const chatId = ctx.chat?.id;
  if (chatId !== CHAT_ID && chatId !== FAMILY_CHAT_ID) return;

  const replyTo = ctx.message?.reply_to_message?.message_id;
  if (!replyTo || !pendingReplies.has(replyTo)) return;

  const pending = pendingReplies.get(replyTo)!;
  const userText = ctx.message?.text?.trim();
  if (!userText) return;

  try {
    // Check if user wants a transfer
    if (isTransferIntent(userText)) {
      const accounts = await getAccountsForBudget(pending.budgetId);
      // Exclude the account the transaction is already on
      const otherAccounts = accounts.filter((a) => a.id !== pending.accountId);
      const accountMatch = await matchAccount(userText, otherAccounts);

      if (!accountMatch) {
        const available = otherAccounts.map((a) => a.name).join(', ');
        await ctx.reply(
          `❌ Couldn't match account in "<b>${escapeHtml(userText)}</b>".\n\n` +
            `Available: <code>${escapeHtml(available)}</code>`,
          { parse_mode: 'HTML', reply_parameters: { message_id: ctx.message!.message_id } },
        );
        return;
      }

      // Create transfer: the existing txn is one leg, create the counterpart
      const tgId = await createTransfer(
        pending.budgetId,
        pending.txnId,
        pending.accountId,
        accountMatch.accountId,
        pending.amount,
        pending.currency,
        pending.date,
        pending.payee,
        pending.memo,
        pending.accountName,
        accountMatch.accountName,
      );

      await ctx.reply(
        `✅ Transfer created: <b>${escapeHtml(pending.accountName)}</b> ↔ <b>${escapeHtml(accountMatch.accountName)}</b>`,
        { parse_mode: 'HTML', reply_parameters: { message_id: ctx.message!.message_id } },
      );

      pendingReplies.delete(replyTo);
      return;
    }

    // Regular category matching
    const categories = await getCategoriesForBudget(pending.budgetId);
    const match = await matchCategory(userText, categories);

    if (!match) {
      const available = categories
        .map((c) => c.name)
        .filter((v, i, a) => a.indexOf(v) === i)
        .join(', ');
      await ctx.reply(
        `❌ Couldn't match "<b>${escapeHtml(userText)}</b>" to any category.\n\n` +
          `Available: <code>${escapeHtml(available)}</code>`,
        { parse_mode: 'HTML', reply_parameters: { message_id: ctx.message!.message_id } },
      );
      return;
    }

    // Assign to this transaction
    await assignCategory(pending.txnId, match.categoryId);

    // Bulk assign to all uncategorized with same payee
    let bulkCount = 0;
    if (pending.payee) {
      bulkCount = await bulkAssignByPayee(
        pending.budgetId,
        pending.payee,
        match.categoryId,
      );
    }

    const bulkMsg =
      bulkCount > 1
        ? `\n(+${bulkCount - 1} other transactions with same payee)`
        : '';

    await ctx.reply(
      `✅ <b>${escapeHtml(match.groupName)} &gt; ${escapeHtml(match.categoryName)}</b>` +
        ` set for "${escapeHtml(pending.payee || 'unknown')}"${bulkMsg}`,
      { parse_mode: 'HTML', reply_parameters: { message_id: ctx.message!.message_id } },
    );

    pendingReplies.delete(replyTo);
  } catch (err) {
    console.error('[reply] Error:', err);
    await ctx.reply(`Error: ${err}`);
  }
});

// HTTP server — called by sync-all after sync completes
function startHttpServer() {
  const server = createServer(async (req, res) => {
    if (req.method === 'POST' && req.url === '/check-uncategorized') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true }));
      // Run check after responding — fromSync=true to catch txns snapshotted at startup
      await checkUncategorized(true);
    } else {
      res.writeHead(404);
      res.end();
    }
  });

  server.listen(HTTP_PORT, '127.0.0.1', () => {
    console.log(`[http] Listening on http://127.0.0.1:${HTTP_PORT}/check-uncategorized`);
  });
}

async function main() {
  budgetId = await getBudgetId(BUDGET_NAME);
  if (!budgetId) {
    console.error(`Budget "${BUDGET_NAME}" not found`);
    process.exit(1);
  }
  console.log(`[init] Budget "${BUDGET_NAME}" → ${budgetId}`);

  // Start HTTP server for sync-all trigger
  startHttpServer();

  // On startup: snapshot current uncategorized (don't notify)
  await snapshotUncategorized();

  // Start bot (drop pending updates to avoid 409 conflicts on restart)
  console.log('[init] Starting Telegram bot...');
  await bot.api.deleteWebhook({ drop_pending_updates: true });
  bot.start({
    onStart: () => console.log('[init] Bot polling started'),
  });
}

main().catch((err) => {
  console.error('[fatal]', err);
  process.exit(1);
});
