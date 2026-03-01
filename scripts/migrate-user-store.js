#!/usr/bin/env node
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const userStore = require('../services/user-store');
const auditStore = require('../services/audit-log-store');

try {
  userStore.ensureInitialized();
  auditStore.ensureInitialized();
  const users = userStore.listUsers();
  console.log(`Kullanıcı deposu hazır. Toplam kullanıcı: ${users.length}`);
  process.exit(0);
} catch (err) {
  console.error('Kullanıcı deposu migration hatası:', err.message);
  process.exit(1);
}
