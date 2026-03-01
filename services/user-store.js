const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');

const DATA_DIR = path.join(__dirname, '..', 'data');
const USERS_FILE = path.join(DATA_DIR, 'users.json');
const USERNAME_REGEX = /^[a-zA-Z0-9._-]{3,32}$/;
const ROLES = new Set(['admin', 'user']);
const DUMMY_HASH = '$2a$12$WwEjfXqln4fjjyF0jKGh9u/JyN2wY17fho7X34zcP8j4y5h8N9P9y';

function ensureDataDir() {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

function nowIso() {
  return new Date().toISOString();
}

function normalizeUsername(username) {
  return String(username || '').trim();
}

function usernameKey(username) {
  return normalizeUsername(username).toLowerCase();
}

function validateUsername(username) {
  const normalized = normalizeUsername(username);
  if (!USERNAME_REGEX.test(normalized)) {
    throw new Error('Kullanıcı adı 3-32 karakter olmalı ve sadece harf, rakam, ., _, - içermelidir.');
  }
  return normalized;
}

function validateRole(role) {
  const normalized = String(role || '').trim().toLowerCase();
  if (!ROLES.has(normalized)) {
    throw new Error('Geçersiz rol. Geçerli roller: admin, user.');
  }
  return normalized;
}

function createInitialStore() {
  const envUsername = normalizeUsername(process.env.ADMIN_USERNAME || 'admin');
  const envHash = process.env.ADMIN_PASSWORD_HASH;

  if (!envHash) {
    throw new Error('ADMIN_PASSWORD_HASH bulunamadı. Önce setup çalıştırın.');
  }

  return {
    version: 1,
    users: [
      {
        id: crypto.randomUUID(),
        username: envUsername,
        usernameKey: usernameKey(envUsername),
        passwordHash: envHash,
        role: 'admin',
        createdAt: nowIso(),
        updatedAt: nowIso(),
        createdBy: 'system',
        lastLoginAt: null
      }
    ]
  };
}

function sanitizeUser(user) {
  return {
    id: user.id,
    username: user.username,
    role: user.role,
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    createdBy: user.createdBy,
    lastLoginAt: user.lastLoginAt || null
  };
}

function writeStore(store) {
  ensureDataDir();
  const tmpFile = `${USERS_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(store, null, 2), 'utf8');
  fs.renameSync(tmpFile, USERS_FILE);
}

function migrateStore(rawStore) {
  const store = rawStore && typeof rawStore === 'object' ? rawStore : { version: 1, users: [] };
  if (!Array.isArray(store.users)) store.users = [];

  let changed = false;
  store.users = store.users.map((u) => {
    const migrated = { ...u };

    if (!migrated.id) {
      migrated.id = crypto.randomUUID();
      changed = true;
    }

    if (!migrated.username) {
      throw new Error('users.json içinde kullanıcı adı eksik kayıt bulundu.');
    }

    const normalizedUsername = normalizeUsername(migrated.username);
    const normalizedRole = ROLES.has(migrated.role) ? migrated.role : 'user';

    if (normalizedUsername !== migrated.username) {
      migrated.username = normalizedUsername;
      changed = true;
    }

    const key = usernameKey(normalizedUsername);
    if (migrated.usernameKey !== key) {
      migrated.usernameKey = key;
      changed = true;
    }

    if (!migrated.passwordHash || typeof migrated.passwordHash !== 'string') {
      throw new Error(`users.json içinde ${normalizedUsername} için passwordHash eksik.`);
    }

    if (migrated.role !== normalizedRole) {
      migrated.role = normalizedRole;
      changed = true;
    }

    if (!migrated.createdAt) {
      migrated.createdAt = nowIso();
      changed = true;
    }

    if (!migrated.updatedAt) {
      migrated.updatedAt = migrated.createdAt;
      changed = true;
    }

    if (!('createdBy' in migrated)) {
      migrated.createdBy = 'system';
      changed = true;
    }

    if (!('lastLoginAt' in migrated)) {
      migrated.lastLoginAt = null;
      changed = true;
    }

    return migrated;
  });

  store.version = 1;

  const adminCount = store.users.filter((u) => u.role === 'admin').length;
  if (adminCount === 0) {
    const envUsername = normalizeUsername(process.env.ADMIN_USERNAME || 'admin');
    const envHash = process.env.ADMIN_PASSWORD_HASH;
    if (!envHash) {
      throw new Error('Sistemde admin kullanıcı yok ve ADMIN_PASSWORD_HASH bulunamadı.');
    }

    store.users.push({
      id: crypto.randomUUID(),
      username: envUsername,
      usernameKey: usernameKey(envUsername),
      passwordHash: envHash,
      role: 'admin',
      createdAt: nowIso(),
      updatedAt: nowIso(),
      createdBy: 'system',
      lastLoginAt: null
    });
    changed = true;
  }

  return { store, changed };
}

function ensureInitialized() {
  ensureDataDir();

  if (!fs.existsSync(USERS_FILE)) {
    writeStore(createInitialStore());
    return;
  }

  const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  const { store, changed } = migrateStore(raw);
  if (changed) writeStore(store);
}

function loadStore() {
  ensureInitialized();
  const raw = JSON.parse(fs.readFileSync(USERS_FILE, 'utf8'));
  return migrateStore(raw).store;
}

function findUser(store, username) {
  const key = usernameKey(username);
  return store.users.find((u) => u.usernameKey === key);
}

function listUsers() {
  const store = loadStore();
  return store.users
    .map(sanitizeUser)
    .sort((a, b) => a.username.localeCompare(b.username, 'tr'));
}

function getUserByUsername(username) {
  const store = loadStore();
  const user = findUser(store, username);
  return user || null;
}

async function verifyCredentials(username, password) {
  const normalized = normalizeUsername(username);
  const store = loadStore();
  const user = findUser(store, normalized);
  const hash = user ? user.passwordHash : DUMMY_HASH;

  const passOk = await bcrypt.compare(String(password || ''), hash);
  if (!user || !passOk) return null;

  return sanitizeUser(user);
}

function countAdmins() {
  const store = loadStore();
  return store.users.filter((u) => u.role === 'admin').length;
}

function createUser({ username, passwordHash, role = 'user', createdBy = 'system' }) {
  const normalizedUsername = validateUsername(username);
  const normalizedRole = validateRole(role);

  if (!passwordHash || typeof passwordHash !== 'string') {
    throw new Error('Şifre hash değeri geçersiz.');
  }

  const store = loadStore();
  if (findUser(store, normalizedUsername)) {
    throw new Error('Bu kullanıcı adı zaten mevcut.');
  }

  const now = nowIso();
  const user = {
    id: crypto.randomUUID(),
    username: normalizedUsername,
    usernameKey: usernameKey(normalizedUsername),
    passwordHash,
    role: normalizedRole,
    createdAt: now,
    updatedAt: now,
    createdBy,
    lastLoginAt: null
  };

  store.users.push(user);
  writeStore(store);
  return sanitizeUser(user);
}

function updateUserRole(username, role) {
  const normalizedRole = validateRole(role);
  const store = loadStore();
  const user = findUser(store, username);

  if (!user) {
    throw new Error('Kullanıcı bulunamadı.');
  }

  if (user.role === normalizedRole) {
    return sanitizeUser(user);
  }

  if (user.role === 'admin' && normalizedRole !== 'admin') {
    const adminCount = store.users.filter((u) => u.role === 'admin').length;
    if (adminCount <= 1) {
      throw new Error('Sistemde en az bir admin kullanıcı bulunmalıdır.');
    }
  }

  user.role = normalizedRole;
  user.updatedAt = nowIso();
  writeStore(store);
  return sanitizeUser(user);
}

function deleteUser(username) {
  const store = loadStore();
  const key = usernameKey(username);
  const index = store.users.findIndex((u) => u.usernameKey === key);

  if (index === -1) {
    throw new Error('Kullanıcı bulunamadı.');
  }

  const user = store.users[index];
  if (user.role === 'admin') {
    const adminCount = store.users.filter((u) => u.role === 'admin').length;
    if (adminCount <= 1) {
      throw new Error('Son admin kullanıcı silinemez.');
    }
  }

  store.users.splice(index, 1);
  writeStore(store);
  return sanitizeUser(user);
}

function recordLogin(username) {
  const store = loadStore();
  const user = findUser(store, username);
  if (!user) return;

  user.lastLoginAt = nowIso();
  user.updatedAt = nowIso();
  writeStore(store);
}

function generateSecurePassword(length = 20) {
  const minLength = Math.max(16, Number(length) || 20);
  const upper = 'ABCDEFGHJKLMNPQRSTUVWXYZ';
  const lower = 'abcdefghijkmnopqrstuvwxyz';
  const digits = '23456789';
  const symbols = '!@$%^*-_=+?.';
  const all = upper + lower + digits + symbols;

  function pick(chars) {
    return chars[crypto.randomInt(0, chars.length)];
  }

  const chars = [pick(upper), pick(lower), pick(digits), pick(symbols)];
  while (chars.length < minLength) {
    chars.push(pick(all));
  }

  for (let i = chars.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }

  return chars.join('');
}

module.exports = {
  ensureInitialized,
  listUsers,
  getUserByUsername,
  verifyCredentials,
  createUser,
  updateUserRole,
  deleteUser,
  countAdmins,
  recordLogin,
  validateUsername,
  validateRole,
  generateSecurePassword,
  sanitizeUser
};
