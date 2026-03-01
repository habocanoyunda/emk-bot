const fs = require('fs');
const path = require('path');

// Admin panel ile aynı token_usage.json dosyasını paylaş
const USAGE_FILE = process.env.TOKEN_USAGE_FILE || path.join(__dirname, '..', 'token_usage.json');

const PRICING = {
    'claude-haiku-4-5-20251001': { input: 0.80, output: 4.00 },
    'claude-sonnet-4-6':         { input: 3.00, output: 15.00 },
    'claude-opus-4-6':           { input: 15.00, output: 75.00 },
    'default':                   { input: 0.80, output: 4.00 }
};

function loadUsage() {
    try {
        if (fs.existsSync(USAGE_FILE)) return JSON.parse(fs.readFileSync(USAGE_FILE, 'utf8'));
    } catch(e) {}
    return { total: { input: 0, output: 0, cost: 0 }, daily: {}, entries: [] };
}

function saveUsage(data) {
    try { fs.writeFileSync(USAGE_FILE, JSON.stringify(data), 'utf8'); } catch(e) {}
}

function calcCost(model, inp, out) {
    const p = PRICING[model] || PRICING['default'];
    return (inp / 1e6 * p.input) + (out / 1e6 * p.output);
}

function record(model, inputTokens, outputTokens, source = 'bot') {
    const data = loadUsage();
    const cost = calcCost(model, inputTokens, outputTokens);
    const now = new Date();
    const day = now.toISOString().slice(0, 10);

    data.total.input = (data.total.input || 0) + inputTokens;
    data.total.output = (data.total.output || 0) + outputTokens;
    data.total.cost = (data.total.cost || 0) + cost;

    if (!data.daily[day]) data.daily[day] = { input: 0, output: 0, cost: 0 };
    data.daily[day].input += inputTokens;
    data.daily[day].output += outputTokens;
    data.daily[day].cost = (data.daily[day].cost || 0) + cost;

    data.entries.push({ ts: now.toISOString(), model, input: inputTokens, output: outputTokens, cost, source });
    if (data.entries.length > 200) data.entries = data.entries.slice(-200);

    saveUsage(data);
}

module.exports = { record };
