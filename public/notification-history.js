// The old history has one row per family/day. New attempts are per device.
// Keep older rows without attributing them to the person viewing the journal.
const statuses = new Set(['accepted', 'retryable', 'failed', 'unknown', 'expired']);
const hasItems = row => row && Array.isArray(row.items) && row.items.every(i =>
  i && typeof i.text === 'string' && typeof i.pet === 'string');

// The journal and its pending changes share a storage quota with this optional cache.
// Store one copy of identical lists and prefer the most recent complete rows.
export function notificationHistory(response, limit = 256 * 1024) {
  const { log, deliveries = [], coveredDays = [] } = response;
  if (!Array.isArray(log) || !Array.isArray(deliveries) || !Array.isArray(coveredDays)
    || log.some(row => !hasItems(row) || !Number.isFinite(row.sentAt))
    || deliveries.some(r => !hasItems(r) || !statuses.has(r.status) || !Number.isFinite(r.lastAttemptAt))) {
    throw new Error('incomplete');
  }
  const covered = new Set(coveredDays);
  const old = log.filter(row => !covered.has(row.day));
  const history = { rows: [], lists: [], limited: Boolean(response.truncated) };
  const shared = new Map(), legacy = [];
  const stamp = row => row.lastAttemptAt ?? row.sentAt;
  for (const row of [...deliveries, ...old].sort((a, b) => stamp(b) - stamp(a))) {
    const { items, ...info } = row;
    const key = JSON.stringify(items);
    const attempt = row.lastAttemptAt != null;
    const index = attempt ? shared.get(key) : undefined;
    limit -= JSON.stringify(info).length + (index == null ? key.length : 0);
    if (limit < 0) {
      history.limited = true;
      break;
    }
    if (!attempt) {
      legacy.push(row);
      continue;
    }
    if (index == null) {
      shared.set(key, history.lists.length);
      history.lists.push(items);
    }
    history.rows.push({ ...info, list: shared.get(key) });
  }
  return { pushLog: legacy, pushHistory: history };
}

export function deliveryRows(meta) {
  const history = meta?.pushHistory;
  if (!Array.isArray(history?.rows) || !Array.isArray(history.lists)) return [];
  return history.rows.map(({ list, ...row }) => ({ ...row, items: history.lists[list] || [] }));
}

export function latestNotification(meta) {
  const legacy = meta?.pushLog?.map(r => r.sentAt) || [];
  const attempts = meta?.pushHistory?.rows?.map(r => r.lastAttemptAt) || [];
  return Math.max(0, ...legacy, ...attempts);
}
