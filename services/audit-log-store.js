const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const DATA_DIR = path.join(__dirname, '..', 'data');
const AUDIT_FILE = path.join(DATA_DIR, 'audit-log.jsonl');

function ensureInitialized() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (!fs.existsSync(AUDIT_FILE)) {
    fs.writeFileSync(AUDIT_FILE, '', 'utf8');
  }
}

function appendAuditLog({ actor, action, target, details = null }) {
  ensureInitialized();
  const entry = {
    id: crypto.randomUUID(),
    timestamp: new Date().toISOString(),
    actor: String(actor || 'system'),
    action: String(action || 'UNKNOWN'),
    target: String(target || '-'),
    details: details && typeof details === 'object' ? details : null
  };

  fs.appendFileSync(AUDIT_FILE, `${JSON.stringify(entry)}\n`, 'utf8');
  return entry;
}

function readAuditLogs(limit = 200) {
  ensureInitialized();
  const safeLimit = Math.min(Math.max(Number(limit) || 200, 1), 500);
  const content = fs.readFileSync(AUDIT_FILE, 'utf8');

  const logs = content
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      try {
        return JSON.parse(line);
      } catch {
        return null;
      }
    })
    .filter(Boolean)
    .reverse()
    .slice(0, safeLimit);

  return logs;
}

module.exports = {
  ensureInitialized,
  appendAuditLog,
  readAuditLogs
};
