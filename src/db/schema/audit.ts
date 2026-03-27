import { pgTable, text, timestamp, jsonb, pgEnum, index } from 'drizzle-orm/pg-core';

export const auditActionEnum = pgEnum('audit_action', [
  'create', 'update', 'delete', 'archive', 'transfer', 'revaluation',
]);

export const auditLog = pgTable('audit_log', {
  id: text('id').primaryKey().$defaultFn(() => crypto.randomUUID()),
  userId: text('user_id'),
  action: auditActionEnum('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id').notNull(),
  changes: jsonb('changes'),
  metadata: jsonb('metadata'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
}, (table) => ({
  entityIdx: index('idx_audit_entity').on(table.entityType, table.entityId),
  userIdx: index('idx_audit_user').on(table.userId),
  createdIdx: index('idx_audit_created').on(table.createdAt),
}));
