#!/usr/bin/env bash
# Установка магазина одной командой на чистый Ubuntu-сервер (Oracle Cloud Always Free, Hetzner и т.п.)
#   sudo bash scripts/install.sh
# Скрипт спросит основные данные, сам сгенерирует пароли и запустит магазин.
set -euo pipefail
cd "$(dirname "$0")/.."

if [ "$(id -u)" -ne 0 ]; then echo "Запустите через sudo: sudo bash scripts/install.sh"; exit 1; fi

echo "=== 1/4 Docker ==="
if ! command -v docker >/dev/null; then
  curl -fsSL https://get.docker.com | sh
fi

echo "=== 2/4 Открываю порты 80 и 443 ==="
# Ubuntu-образы Oracle Cloud по умолчанию блокируют входящие соединения в iptables
if command -v iptables >/dev/null && iptables -S INPUT 2>/dev/null | grep -q "REJECT"; then
  for p in 80 443; do
    iptables -C INPUT -p tcp --dport "$p" -j ACCEPT 2>/dev/null || iptables -I INPUT 5 -p tcp --dport "$p" -j ACCEPT
  done
  command -v netfilter-persistent >/dev/null && netfilter-persistent save || true
fi
if command -v ufw >/dev/null && ufw status | grep -q "Status: active"; then ufw allow 80; ufw allow 443; fi

echo "=== 3/4 Настройки ==="
if [ -f .env ]; then
  echo ".env уже есть — оставляю как есть (удалите его, чтобы пройти настройку заново)."
else
  ask() { local v; read -r -p "$1: " v; echo "${v:-$2}"; }
  DOMAIN=$(ask "Домен без https:// (например myshop.duckdns.org)" "")
  [ -z "$DOMAIN" ] && { echo "Домен обязателен"; exit 1; }
  SHOP_NAME=$(ask "Название магазина [Затишний Дім]" "Затишний Дім")
  SELLER_LEGAL_NAME=$(ask "ФОП (например: ФОП Іваненко Іван Іванович)" "")
  SELLER_TAX_ID=$(ask "РНОКПП (ИНН) ФОП" "")
  SELLER_ADDRESS=$(ask "Адрес ФОП" "")
  SELLER_EMAIL=$(ask "Email для клиентов" "")
  SELLER_PHONE=$(ask "Телефон для клиентов (+380...)" "")
  OTD_API_KEY=$(ask "API-ключ OTD (кабинет otd.com.ua → Інтеграції → API; Enter — другой поставщик с YML-фидом)" "")
  YML_FEED_URL=""; YML_SUPPLIER_NAME="Постачальник"; YML_ORDER_EMAIL=""; OTD_FEED_URL=""
  if [ -n "$OTD_API_KEY" ]; then
    OTD_FEED_URL=$(ask "Ссылка на XML-выгрузку OTD для описаний товаров (Enter — пропустить)" "")
  else
    YML_FEED_URL=$(ask "Ссылка на YML/XML-фид поставщика" "")
    YML_SUPPLIER_NAME=$(ask "Название поставщика" "Постачальник")
    YML_ORDER_EMAIL=$(ask "Email поставщика для заказов" "")
  fi
  NOVA_POSHTA_API_KEY=$(ask "API-ключ Новой Почты (Enter — пропустить)" "")
  TELEGRAM_BOT_TOKEN=$(ask "Токен Telegram-бота от @BotFather" "")
  TELEGRAM_CHAT_ID=$(ask "Ваш Telegram chat_id" "")
  SMTP_HOST=$(ask "SMTP сервер (Brevo: smtp-relay.brevo.com, Enter — пропустить)" "")
  SMTP_USER=""; SMTP_PASS=""
  if [ -n "$SMTP_HOST" ]; then
    SMTP_USER=$(ask "SMTP логин" "")
    SMTP_PASS=$(ask "SMTP пароль/ключ" "")
  fi
  ADMIN_PASSWORD=$(openssl rand -base64 18 | tr -d '/+=')

  cp .env.example .env
  setv() { # заменить значение переменной в .env (без интерпретации спецсимволов)
    python3 - "$1" "$2" <<'PY'
import sys, re
k, v = sys.argv[1], sys.argv[2]
q = '"' + v.replace('\\', '\\\\').replace('"', '\\"') + '"' if re.search(r'[\s#"\'$]', v) else v
lines = open('.env', encoding='utf-8').read().split('\n')
for i, l in enumerate(lines):
    if l.startswith(k + '='):
        lines[i] = f'{k}={q}'
        break
else:
    lines.append(f'{k}={q}')
open('.env', 'w', encoding='utf-8').write('\n'.join(lines))
PY
  }
  setv DOMAIN "$DOMAIN"
  setv PUBLIC_SITE_URL "https://$DOMAIN"
  setv WAYFORPAY_MERCHANT_DOMAIN "$DOMAIN"
  setv SHOP_NAME "$SHOP_NAME"
  setv SELLER_LEGAL_NAME "$SELLER_LEGAL_NAME"
  setv SELLER_TAX_ID "$SELLER_TAX_ID"
  setv SELLER_ADDRESS "$SELLER_ADDRESS"
  setv SELLER_EMAIL "$SELLER_EMAIL"
  setv SELLER_PHONE "$SELLER_PHONE"
  if [ -n "$OTD_API_KEY" ]; then
    setv SUPPLIERS "otd"
    setv OTD_API_KEY "$OTD_API_KEY"
    setv OTD_FEED_URL "$OTD_FEED_URL"
  else
    setv SUPPLIERS "yml"
  fi
  setv YML_FEED_URL "$YML_FEED_URL"
  setv YML_SUPPLIER_NAME "$YML_SUPPLIER_NAME"
  setv YML_ORDER_EMAIL "$YML_ORDER_EMAIL"
  setv NOVA_POSHTA_API_KEY "$NOVA_POSHTA_API_KEY"
  setv TELEGRAM_BOT_TOKEN "$TELEGRAM_BOT_TOKEN"
  setv TELEGRAM_CHAT_ID "$TELEGRAM_CHAT_ID"
  setv SMTP_HOST "$SMTP_HOST"
  setv SMTP_USER "$SMTP_USER"
  setv SMTP_PASS "$SMTP_PASS"
  setv MAIL_FROM "$SHOP_NAME <$SELLER_EMAIL>"
  setv COD_ENABLED "true"
  setv COD_HOLD_MINUTES "30"
  setv POSTGRES_PASSWORD "$(openssl rand -hex 24)"
  setv SESSION_SECRET "$(openssl rand -hex 32)"
  setv ADMIN_PASSWORD "$ADMIN_PASSWORD"
  setv FEED_KEY "$(openssl rand -hex 8)"
  chmod 600 .env
  echo
  echo ">>> Пароль админки: $ADMIN_PASSWORD   (сохраните! он также в файле .env)"
  echo
fi

echo "=== 4/4 Запуск (первая сборка 5–10 минут) ==="
docker compose up -d --build

DOMAIN=$(grep '^DOMAIN=' .env | cut -d= -f2- | tr -d '"')
echo
echo "Готово! Через 1–2 минуты:"
echo "  Магазин:  https://$DOMAIN"
echo "  Админка:  https://$DOMAIN/admin"
echo "Дальше: админка → «Импорт и задачи» → «Запустить автоимпорт» → «Модерация» → опубликовать товары."
echo "Логи: docker compose logs -f web worker"
