// MCP tool definitions exposed to Claude. Each tool's inputSchema is JSON Schema.

export interface McpTool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const txnFields = {
  account_id: { type: 'string', description: 'FinanceApp account UUID' },
  date: { type: 'string', description: 'YYYY-MM-DD' },
  amount: { type: 'integer', description: 'Amount in cents/minor units. Positive = inflow, negative = outflow.' },
  currency: { type: 'string', description: 'ISO currency code, e.g. USD, EUR, RUB' },
  payee: { type: 'string' },
  memo: { type: 'string' },
  category_id: { type: 'string', description: 'Category UUID. Null/omitted leaves uncategorized.' },
  project: { type: 'string' },
  client: { type: 'string' },
} as const;

export const TOOLS: McpTool[] = [
  // ---- Read: catalogs ----
  {
    name: 'list_budgets',
    description: 'List budgets the authenticated user has access to.',
    inputSchema: { type: 'object', properties: {} },
  },
  {
    name: 'list_accounts',
    description: 'List financial accounts in a budget.',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        include_archived: { type: 'boolean', default: false },
      },
      required: ['budget_id'],
    },
  },
  {
    name: 'list_categories',
    description: 'List categories in a budget, grouped by category group.',
    inputSchema: {
      type: 'object',
      properties: { budget_id: { type: 'string' } },
      required: ['budget_id'],
    },
  },
  {
    name: 'search_payees',
    description: 'Find recently used payee names matching a query (top 20). Useful before creating a transaction to keep payee names consistent.',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        query: { type: 'string', description: 'Substring match (case-insensitive)' },
      },
      required: ['budget_id', 'query'],
    },
  },
  {
    name: 'suggest_category',
    description: 'Suggest categories for a payee based on past transactions in the budget. Returns top matches with frequency.',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        payee: { type: 'string' },
      },
      required: ['budget_id', 'payee'],
    },
  },

  // ---- Read: transactions ----
  {
    name: 'list_transactions',
    description: 'List transactions in a budget with filters. Returns up to `limit` items (default 50, max 500), ordered by date desc.',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        account_id: { type: 'string', description: 'Filter to single account' },
        from: { type: 'string', description: 'YYYY-MM-DD inclusive' },
        to: { type: 'string', description: 'YYYY-MM-DD inclusive' },
        status: { type: 'string', enum: ['pending', 'cleared', 'reconciled'] },
        category_id: { type: 'string' },
        uncategorized: { type: 'boolean', description: 'Only non-transfer txns without a category' },
        search: { type: 'string', description: 'Substring match across payee/memo/category/project' },
        limit: { type: 'integer', default: 50 },
        offset: { type: 'integer', default: 0 },
      },
      required: ['budget_id'],
    },
  },
  {
    name: 'get_transaction',
    description: 'Get full details of one transaction including transfer/mirror linkage.',
    inputSchema: {
      type: 'object',
      properties: { transaction_id: { type: 'string' } },
      required: ['transaction_id'],
    },
  },
  {
    name: 'get_uncategorized',
    description: 'List transactions awaiting categorization (no category, not part of a transfer).',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        limit: { type: 'integer', default: 50 },
      },
      required: ['budget_id'],
    },
  },
  {
    name: 'get_account_balance',
    description: 'Sum of all non-deleted transactions on an account, optionally up to a date.',
    inputSchema: {
      type: 'object',
      properties: {
        account_id: { type: 'string' },
        as_of: { type: 'string', description: 'YYYY-MM-DD; if omitted uses today' },
      },
      required: ['account_id'],
    },
  },

  // ---- Write: single ----
  {
    name: 'create_transaction',
    description: 'Create a single transaction. Defaults to status=pending so it shows up in the approval queue. Mirror transactions and transfer auto-linking are NOT applied for tool-created txns — set transfers explicitly via link_transfer.',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        ...txnFields,
        status: { type: 'string', enum: ['pending', 'cleared'], default: 'pending' },
      },
      required: ['budget_id', 'account_id', 'date', 'amount', 'currency'],
    },
  },
  {
    name: 'update_transaction',
    description: 'Update fields on a transaction. Only provided fields are changed. Setting categoryId on a pending txn auto-clears it.',
    inputSchema: {
      type: 'object',
      properties: {
        transaction_id: { type: 'string' },
        date: { type: 'string' },
        payee: { type: ['string', 'null'] },
        memo: { type: ['string', 'null'] },
        amount: { type: 'integer' },
        currency: { type: 'string' },
        category_id: { type: ['string', 'null'] },
        status: { type: 'string', enum: ['pending', 'cleared', 'reconciled'] },
        project: { type: ['string', 'null'] },
        client: { type: ['string', 'null'] },
      },
      required: ['transaction_id'],
    },
  },
  {
    name: 'delete_transaction',
    description: 'Soft-delete a transaction (and its mirror if any). Reversible from UI.',
    inputSchema: {
      type: 'object',
      properties: { transaction_id: { type: 'string' } },
      required: ['transaction_id'],
    },
  },
  {
    name: 'link_transfer',
    description: 'Link two existing transactions in the same budget as a transfer pair. Both must be on different accounts with opposite-sign amounts.',
    inputSchema: {
      type: 'object',
      properties: {
        from_transaction_id: { type: 'string', description: 'Outflow leg (negative amount)' },
        to_transaction_id: { type: 'string', description: 'Inflow leg (positive amount)' },
      },
      required: ['from_transaction_id', 'to_transaction_id'],
    },
  },

  // ---- Write: bulk ----
  {
    name: 'bulk_create_transactions',
    description: 'Create up to 200 transactions in one call. Each item shape matches create_transaction body. Returns an array of created IDs (or per-item errors).',
    inputSchema: {
      type: 'object',
      properties: {
        budget_id: { type: 'string' },
        items: {
          type: 'array',
          maxItems: 200,
          items: {
            type: 'object',
            properties: {
              ...txnFields,
              status: { type: 'string', enum: ['pending', 'cleared'], default: 'pending' },
            },
            required: ['account_id', 'date', 'amount', 'currency'],
          },
        },
      },
      required: ['budget_id', 'items'],
    },
  },
  {
    name: 'bulk_update_transactions',
    description: 'Apply per-item updates to up to 200 transactions. Only provided fields per item are changed.',
    inputSchema: {
      type: 'object',
      properties: {
        updates: {
          type: 'array',
          maxItems: 200,
          items: {
            type: 'object',
            properties: {
              transaction_id: { type: 'string' },
              date: { type: 'string' },
              payee: { type: ['string', 'null'] },
              memo: { type: ['string', 'null'] },
              amount: { type: 'integer' },
              currency: { type: 'string' },
              category_id: { type: ['string', 'null'] },
              status: { type: 'string', enum: ['pending', 'cleared', 'reconciled'] },
              project: { type: ['string', 'null'] },
              client: { type: ['string', 'null'] },
            },
            required: ['transaction_id'],
          },
        },
      },
      required: ['updates'],
    },
  },
  {
    name: 'bulk_delete_transactions',
    description: 'Soft-delete up to 500 transactions by ID.',
    inputSchema: {
      type: 'object',
      properties: {
        transaction_ids: { type: 'array', items: { type: 'string' }, maxItems: 500 },
      },
      required: ['transaction_ids'],
    },
  },
];
