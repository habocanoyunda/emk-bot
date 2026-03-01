#!/bin/bash
# EMK Bot — Admin Panel + WhatsApp Bot başlatıcı

RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
BLUE='\033[0;34m'
BOLD='\033[1m'
NC='\033[0m'

SCRIPT_DIR="$( cd "$( dirname "${BASH_SOURCE[0]}" )" && pwd )"

echo -e "${BOLD}${BLUE}"
echo "  ███████╗███╗   ███╗██╗  ██╗"
echo "  ██╔════╝████╗ ████║██║ ██╔╝"
echo "  █████╗  ██╔████╔██║█████╔╝ "
echo "  ██╔══╝  ██║╚██╔╝██║██╔═██╗ "
echo "  ███████╗██║ ╚═╝ ██║██║  ██╗"
echo "  ╚══════╝╚═╝     ╚═╝╚═╝  ╚═╝"
echo -e "${NC}"
echo -e "${BOLD}  EMK Bot Yönetim Sistemi${NC}"
echo -e "  ─────────────────────────────────"
echo ""

# .env kontrolü
if [ ! -f "$SCRIPT_DIR/.env" ]; then
    echo -e "${RED}[HATA]${NC} .env dosyası bulunamadı: $SCRIPT_DIR/.env"
    echo -e "Örnek: cp $SCRIPT_DIR/.env.example $SCRIPT_DIR/.env"
    exit 1
fi


# Önceki oturumdan kalan process'leri temizle
pkill -9 -f "wp-chatbot-main/index.js" 2>/dev/null
pkill -9 -f "admin-panel/server.js" 2>/dev/null
pkill -9 -f "wwebjs_auth" 2>/dev/null
# Port 3001'i tutan process varsa öldür
fuser -k ${PORT:-3001}/tcp 2>/dev/null
sleep 1

# Chromium lock/socket dosyalarını sil
find "$SCRIPT_DIR/.wwebjs_auth" -name "Singleton*" -delete 2>/dev/null
rm -rf /tmp/org.chromium.Chromium.* 2>/dev/null
rm -rf /tmp/.org.chromium.Chromium.* 2>/dev/null

# Bağımlılık kontrolü — admin panel
if [ ! -d "$SCRIPT_DIR/node_modules" ]; then
    echo -e "${YELLOW}[Admin Panel]${NC} Bağımlılıklar yükleniyor..."
    cd "$SCRIPT_DIR" && npm install --silent
    echo -e "${GREEN}[Admin Panel]${NC} Bağımlılıklar yüklendi."
fi

# Bağımlılık kontrolü — WhatsApp botu
if [ ! -d "$SCRIPT_DIR/wp-chatbot-main/node_modules" ]; then
    echo -e "${YELLOW}[WP Bot]${NC} Bağımlılıklar yükleniyor..."
    cd "$SCRIPT_DIR/wp-chatbot-main" && npm install --silent
    echo -e "${GREEN}[WP Bot]${NC} Bağımlılıklar yüklendi."
fi

cd "$SCRIPT_DIR"

# Admin paneli başlat
echo -e "${GREEN}[Admin Panel]${NC} Başlatılıyor... (port ${PORT:-3001})"
node "$SCRIPT_DIR/server.js" 2>&1 | sed "s/^/$(echo -e "${BLUE}[Admin]${NC} ")/" &
ADMIN_PID=$!

# WhatsApp botunu başlat
echo -e "${GREEN}[WP Bot]${NC} Başlatılıyor..."
node "$SCRIPT_DIR/wp-chatbot-main/index.js" 2>&1 | sed "s/^/$(echo -e "${YELLOW}[Bot]${NC}   ")/" &
BOT_PID=$!

echo ""
echo -e "  ${GREEN}✓${NC} Admin Panel PID: ${BOLD}$ADMIN_PID${NC}"
echo -e "  ${GREEN}✓${NC} WP Bot PID:      ${BOLD}$BOT_PID${NC}"
echo ""
echo -e "  Admin Panel: ${BLUE}http://localhost:${PORT:-3001}${NC}"
echo -e "  Dashboard:   ${BLUE}http://localhost:${PORT:-3001}/dashboard${NC}"
echo ""
echo -e "  ${RED}Durdurmak için Ctrl+C${NC}"
echo -e "  ─────────────────────────────────"
echo ""

# Graceful shutdown
cleanup() {
    echo ""
    echo -e "${RED}[Sistem]${NC} Durduruluyor..."
    kill $ADMIN_PID 2>/dev/null
    kill $BOT_PID 2>/dev/null
    wait $ADMIN_PID 2>/dev/null
    wait $BOT_PID 2>/dev/null
    echo -e "${GREEN}[Sistem]${NC} Tüm servisler durduruldu."
    exit 0
}

trap cleanup SIGINT SIGTERM

# Her iki process bitene kadar bekle
wait $ADMIN_PID $BOT_PID
