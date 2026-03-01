require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cookieParser = require('cookie-parser');
const rateLimit = require('express-rate-limit');
const path = require('path');
const http = require('http');
const tracker = require('./token_tracker');
const { WebSocketServer } = require('ws');
const { requireAuth, validateToken } = require('./middleware/auth');
const userStore = require('./services/user-store');
const auditStore = require('./services/audit-log-store');

const app = express();
app.set('trust proxy', 1);
const server = http.createServer(app);
const PUBLIC_DIR = path.join(__dirname, 'public');

userStore.ensureInitialized();
auditStore.ensureInitialized();

// Security headers
app.use(helmet({
    contentSecurityPolicy: {
        directives: {
            defaultSrc: ["'self'"],
            scriptSrc: ["'self'", "'unsafe-inline'", "https://cdnjs.cloudflare.com"],
            styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
            fontSrc: ["'self'", "https://fonts.gstatic.com"],
            connectSrc: ["'self'", "wss:", "ws:", "ws://localhost:3001"],
            imgSrc: ["'self'", "data:"]
        }
    }
}));

// Global rate limit
app.use(rateLimit({ windowMs: 60000, max: 100 }));

app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: false }));
app.use(cookieParser());

// Root redirect — static'ten önce olmalı, yoksa index.html yakalar
app.get('/', (req, res) => res.redirect('/login'));

// Dashboard dosyasına doğrudan erişim de auth gerektirir.
app.get('/dashboard', requireAuth, (req, res) => {
    res.sendFile('dashboard.html', { root: PUBLIC_DIR });
});

app.get('/dashboard.html', requireAuth, (req, res) => {
    res.sendFile('dashboard.html', { root: PUBLIC_DIR });
});

app.use(express.static(PUBLIC_DIR));

// Routes
app.use('/', require('./routes/auth'));
const apiRoute = require('./routes/api');
app.use('/api', apiRoute);
app.use('/api/ftp', require('./routes/ftp'));


// WebSocket - chat için
const wss = new WebSocketServer({ server, path: '/ws' });
wss.on('connection', (ws, req) => {
    // Cookie'den token doğrula
    const cookieHeader = req.headers.cookie || '';
    const tokenMatch = cookieHeader.match(/adminToken=([^;]+)/);
    if (!tokenMatch) return ws.close(1008, 'Unauthorized');

    const validated = validateToken(tokenMatch[1], { touchSession: true });
    if (!validated.ok) {
        return ws.close(1008, 'Unauthorized');
    }
    
    ws.on('message', async (data) => {
        try {
            const { message } = JSON.parse(data);
            if (!message || message.length > 4000) return;
            
            // Claude API çağrısı
            const { model: currentModel, chatPrompt } = apiRoute.getState();
            const systemPrompt = (chatPrompt || 'Sen EMK Bot Admin Paneli\'nin yapay zeka asistanısın.')
                + `\n\nAktif model: ${currentModel}`;
            const response = await fetch('https://api.anthropic.com/v1/messages', {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'x-api-key': process.env.ANTHROPIC_API_KEY,
                    'anthropic-version': '2023-06-01'
                },
                body: JSON.stringify({
                    model: currentModel,
                    max_tokens: 1024,
                    system: systemPrompt,
                    messages: [{ role: 'user', content: message }]
                })
            });
            
            const result = await response.json();
            const text = result.content?.[0]?.text || 'Hata oluştu.';
            if(result.usage){
                tracker.record(currentModel, result.usage.input_tokens||0, result.usage.output_tokens||0, 'admin-chat');
            }
            ws.send(JSON.stringify({ type: 'message', content: text, usage: result.usage }));
        } catch (e) {
            ws.send(JSON.stringify({ type: 'error', content: 'İstek başarısız.' }));
        }
    });
});

const PORT = process.env.PORT || 3001;
server.listen(PORT, () => {
    console.log(`EMK Admin Panel: http://localhost:${PORT}`);
});
