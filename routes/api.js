const express = require('express');
const bcrypt = require('bcryptjs');
const tracker = require('../token_tracker');
const fs = require('fs');
const path = require('path');
const { requireAuth, requireRole } = require('../middleware/auth');
const { invalidateAll } = require('../middleware/auth');
const userStore = require('../services/user-store');
const { appendAuditLog, readAuditLogs } = require('../services/audit-log-store');

const router = express.Router();
const requireAdmin = requireRole('admin');

userStore.ensureInitialized();

router.use(requireAuth);

const PROMPT_FILE = path.join(__dirname, '..', 'prompt.txt');
const CHAT_PROMPT_FILE = path.join(__dirname, '..', 'chat-prompt.txt');
const BOT_CONFIG_FILE = path.join(__dirname, '..', 'bot-config.json');
const BOT_STATUS_FILE = path.join(__dirname, '..', 'bot-status.json');

function loadPrompt() {
  try {
    if (fs.existsSync(PROMPT_FILE)) return fs.readFileSync(PROMPT_FILE, 'utf8');
  } catch (e) {}
  return process.env.BOT_SYSTEM_PROMPT || '';
}

function savePrompt(text) {
  fs.writeFileSync(PROMPT_FILE, text, 'utf8');
}

function loadChatPrompt() {
  try {
    if (fs.existsSync(CHAT_PROMPT_FILE)) return fs.readFileSync(CHAT_PROMPT_FILE, 'utf8');
  } catch (e) {}
  return 'Sen EMK Bot Admin Paneli\'nin yapay zeka asistanısın. Her konuda açıkça cevap verebilirsin. Aktif model bilgisini sorulduğunda söyle.';
}

function saveChatPrompt(text) {
  fs.writeFileSync(CHAT_PROMPT_FILE, text, 'utf8');
}

function saveBotConfig() {
  try {
    fs.writeFileSync(BOT_CONFIG_FILE, JSON.stringify({
      model: botState.model,
      updatedAt: Date.now()
    }));
  } catch (e) {
    console.error('[Admin] Bot config yazma hatası:', e.message);
  }
}

let botState = {
  model: process.env.BOT_MODEL || 'claude-haiku-4-5-20251001',
  masterPrompt: loadPrompt(),
  chatPrompt: loadChatPrompt(),
  totalTokens: { input: 0, output: 0 },
  isRunning: true
};

saveBotConfig();

const AVAILABLE_MODELS = [
  { id: 'claude-haiku-4-5-20251001', name: 'Claude Haiku 4.5', speed: 'Hızlı', cost: 'Düşük' },
  { id: 'claude-sonnet-4-6', name: 'Claude Sonnet 4.6', speed: 'Orta', cost: 'Orta' },
  { id: 'claude-opus-4-6', name: 'Claude Opus 4.6', speed: 'Yavaş', cost: 'Yüksek' }
];

// State
router.get('/state', (req, res) => {
  const isAdmin = req.user.role === 'admin';
  const payload = {
    model: botState.model,
    totalTokens: botState.totalTokens,
    isRunning: botState.isRunning,
    currentUser: {
      username: req.user.username,
      role: req.user.role
    },
    isAdmin
  };

  if (isAdmin) {
    payload.masterPrompt = botState.masterPrompt;
    payload.availableModels = AVAILABLE_MODELS;
  }

  res.json(payload);
});

// Model değiştir
router.post('/model', requireAdmin, (req, res) => {
  const { model } = req.body;
  if (!AVAILABLE_MODELS.find((m) => m.id === model)) {
    return res.status(400).json({ error: 'Geçersiz model.' });
  }

  botState.model = model;
  saveBotConfig();
  updateEnvFile('BOT_MODEL', model);

  appendAuditLog({
    actor: req.user.username,
    action: 'MODEL_CHANGE',
    target: model,
    details: { model }
  });

  return res.json({ success: true, model });
});

// Prompt değiştir
router.post('/prompt', requireAdmin, (req, res) => {
  const { prompt } = req.body;
  if (typeof prompt !== 'string') {
    return res.status(400).json({ error: 'Geçersiz prompt.' });
  }

  botState.masterPrompt = prompt;
  savePrompt(prompt);

  appendAuditLog({
    actor: req.user.username,
    action: 'PROMPT_UPDATE',
    target: 'master-prompt'
  });

  return res.json({ success: true });
});

// Admin chatbox promptu oku
router.get('/chat-prompt', requireAdmin, (req, res) => {
  res.json({ chatPrompt: botState.chatPrompt });
});

// Admin chatbox promptu değiştir
router.post('/chat-prompt', requireAdmin, (req, res) => {
  const { chatPrompt } = req.body;
  if (typeof chatPrompt !== 'string') {
    return res.status(400).json({ error: 'Geçersiz prompt.' });
  }

  botState.chatPrompt = chatPrompt;
  saveChatPrompt(chatPrompt);

  appendAuditLog({
    actor: req.user.username,
    action: 'CHAT_PROMPT_UPDATE',
    target: 'chat-prompt'
  });

  return res.json({ success: true });
});

// Kill switch
router.post('/kill', requireAdmin, (req, res) => {
  botState.isRunning = false;
  invalidateAll();

  appendAuditLog({
    actor: req.user.username,
    action: 'KILL_SWITCH',
    target: 'bot-process'
  });

  res.json({ success: true, message: 'Bot durduruldu.' });
  setTimeout(() => process.exit(0), 500);
});

// Token stats
router.get('/tokens', (req, res) => {
  res.json(botState.totalTokens);
});

router.get('/token-stats', (req, res) => {
  res.json(tracker.getStats());
});

// WhatsApp bot durumu
router.get('/bot-status', (req, res) => {
  try {
    if (fs.existsSync(BOT_STATUS_FILE)) {
      const status = JSON.parse(fs.readFileSync(BOT_STATUS_FILE, 'utf8'));
      return res.json(status);
    }
  } catch (e) {}

  return res.json({ status: 'unknown', updatedAt: Date.now() });
});

// ── Admin: Kullanıcı Yönetimi ──────────────────────────────
router.get('/admin/users', requireAdmin, (req, res) => {
  const users = userStore.listUsers();
  return res.json({ users });
});

router.post('/admin/users', requireAdmin, async (req, res) => {
  try {
    const username = userStore.validateUsername(req.body?.username);

    const generatedPassword = userStore.generateSecurePassword(20);
    const passwordHash = await bcrypt.hash(generatedPassword, 12);

    const createdUser = userStore.createUser({
      username,
      passwordHash,
      role: 'user',
      createdBy: req.user.username
    });

    appendAuditLog({
      actor: req.user.username,
      action: 'USER_CREATE',
      target: createdUser.username,
      details: { role: createdUser.role }
    });

    return res.status(201).json({
      success: true,
      user: createdUser,
      generatedPassword
    });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.patch('/admin/users/:username/role', requireAdmin, (req, res) => {
  try {
    const targetUsername = userStore.validateUsername(req.params.username);
    const role = userStore.validateRole(req.body?.role);

    if (targetUsername.toLowerCase() === req.user.username.toLowerCase() && role !== 'admin') {
      return res.status(400).json({ error: 'Kendi rolünüzü admin dışına düşüremezsiniz.' });
    }

    const updatedUser = userStore.updateUserRole(targetUsername, role);

    appendAuditLog({
      actor: req.user.username,
      action: 'USER_ROLE_CHANGE',
      target: updatedUser.username,
      details: { role: updatedUser.role }
    });

    return res.json({ success: true, user: updatedUser });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.delete('/admin/users/:username', requireAdmin, (req, res) => {
  try {
    const targetUsername = userStore.validateUsername(req.params.username);

    if (targetUsername.toLowerCase() === req.user.username.toLowerCase()) {
      return res.status(400).json({ error: 'Kendi hesabınızı silemezsiniz.' });
    }

    const deletedUser = userStore.deleteUser(targetUsername);

    appendAuditLog({
      actor: req.user.username,
      action: 'USER_DELETE',
      target: deletedUser.username,
      details: { role: deletedUser.role }
    });

    return res.json({ success: true, user: deletedUser });
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }
});

router.get('/admin/audit-logs', requireAdmin, (req, res) => {
  const limit = Math.min(Math.max(parseInt(req.query.limit, 10) || 200, 1), 500);
  const logs = readAuditLogs(limit);
  return res.json({ logs });
});

// .env güncelleme helper
function updateEnvFile(key, value) {
  try {
    const envPath = path.join(__dirname, '..', '.env');
    if (!fs.existsSync(envPath)) return;

    let content = fs.readFileSync(envPath, 'utf8');
    const regex = new RegExp(`^${key}=.*$`, 'm');
    if (regex.test(content)) {
      content = content.replace(regex, `${key}=${value}`);
    } else {
      content += `\n${key}=${value}`;
    }

    fs.writeFileSync(envPath, content);
  } catch (e) {
    console.error('Env update error:', e.message);
  }
}

function getState() {
  return botState;
}

module.exports = router;
module.exports.getState = getState;
