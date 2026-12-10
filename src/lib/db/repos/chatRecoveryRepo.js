import { randomUUID } from "node:crypto";

const DAY_MS = 24 * 60 * 60 * 1000;
export const PENDING_MS = 15 * 60 * 1000;
const RETAIN_RESULT_MS = DAY_MS;
const RETAIN_CLAIM_MS = 30 * DAY_MS;
const SWEEP_MS = 60 * 1000;

export function purgeExpiredChatResponses(db, now = Date.now()) {
  db.run("DELETE FROM chatRecovery WHERE forgetAt <= ?", [now]);
  db.run(
    "UPDATE chatRecovery SET state = 'expired', result = NULL, fingerprint = NULL WHERE expiresAt <= ? AND state != 'expired'",
    [now]
  );
}

export function startChatRecoveryCleanup(db) {
  if (db.driver === "sql.js") return;
  purgeExpiredChatResponses(db);
  const timer = setInterval(() => {
    try { purgeExpiredChatResponses(db); } catch { /* Retry at the next interval. */ }
  }, SWEEP_MS);
  timer.unref?.();
}

// The native adapters share one synchronous connection per process. Raise its
// WAL sync level for this write only; no await occurs before restoring it.
function durableRun(db, sql, args) {
  const level = db.get("PRAGMA synchronous").synchronous;
  if (level >= 2) return db.run(sql, args);
  db.exec("PRAGMA synchronous = FULL");
  try {
    return db.run(sql, args);
  } finally {
    db.exec(`PRAGMA synchronous = ${level}`);
  }
}

export function getRecovery(db, id, now = Date.now()) {
  const row = db.get("SELECT * FROM chatRecovery WHERE id = ?", [id]);
  if (!row || row.forgetAt <= now) return null;
  if (row.expiresAt <= now) return { state: "expired" };
  return row;
}

export function reserveRecovery(db, id, fingerprint, now = Date.now()) {
  const claim = randomUUID();
  db.run("DELETE FROM chatRecovery WHERE id = ? AND forgetAt <= ?", [id, now]);
  const { changes } = durableRun(db,
    `INSERT INTO chatRecovery (id, claim, fingerprint, state, startedAt, expiresAt, forgetAt)
     VALUES (?, ?, ?, 'pending', ?, ?, ?) ON CONFLICT(id) DO NOTHING`,
    [id, claim, fingerprint, now, now + RETAIN_RESULT_MS, now + RETAIN_CLAIM_MS]
  );
  return changes ? { claim } : { row: getRecovery(db, id, now) };
}

export function finishRecovery(db, id, claim, result, now = Date.now()) {
  const { changes } = durableRun(db,
    `UPDATE chatRecovery SET state = ?, result = ?
     WHERE id = ? AND claim = ? AND state = 'pending' AND expiresAt > ?`,
    [result ? "completed" : "indeterminate", result, id, claim, now]
  );
  return changes === 1;
}
