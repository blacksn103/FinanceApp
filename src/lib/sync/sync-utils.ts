/**
 * Compute effective start date for sync.
 * - Incremental (default): uses lastSyncAt - lookbackDays
 * - Full sync: uses configStartDate from connection config
 */
export function getEffectiveStartDate(
  lastSyncAt: Date | null,
  configStartDate: string | undefined,
  fullSync: boolean,
  lookbackDays: number = 1,
): string {
  const baseDate = configStartDate || '2026-01-01';
  if (fullSync || !lastSyncAt) return baseDate;
  const d = new Date(lastSyncAt);
  d.setDate(d.getDate() - lookbackDays);
  const incrementalDate = d.toISOString().split('T')[0];
  return incrementalDate > baseDate ? incrementalDate : baseDate;
}
