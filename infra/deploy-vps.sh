#!/usr/bin/env bash
set -euo pipefail

# =============================================================================
# AGBTech Planner — One-Command VPS Bootstrap & Deploy (root@147.79.67.234)
# Domain: planner.agbtechnologies.com & www.planner.agbtechnologies.com
# Same-origin proxy: / -> Next.js (:3000), /api/ -> Node.js Express (:4000)
# =============================================================================

DOMAIN="planner.agbtechnologies.com"
WWW_DOMAIN="www.planner.agbtechnologies.com"
REPO_URL="${REPO_URL:-https://github.com/agbtechnologies247/AGBTechPlanner.git}"
APP_DIR="${APP_DIR:-/opt/agbtech-planner}"
GOOGLE_CLIENT_ID="762952675319-ij3n545g5ql7779ggf85vkqvihd5jat6.apps.googleusercontent.com"

echo "==> 1. Checking/installing base packages (nginx, certbot, curl)..."
if command -v apt-get >/dev/null 2>&1; then
  apt-get update -y
  apt-get install -y nginx certbot python3-certbot-nginx curl git
fi

if ! command -v node >/dev/null 2>&1; then
  echo "==> Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

if ! command -v pm2 >/dev/null 2>&1; then
  npm install -g pm2
fi

echo "==> 2. Fetching latest code from ${REPO_URL}..."
if [ ! -d "${APP_DIR}/.git" ]; then
  git clone "${REPO_URL}" "${APP_DIR}"
else
  cd "${APP_DIR}"
  git fetch origin main
  git reset --hard origin/main
fi

echo "==> 3. Checking backend/.env..."
if [ ! -f "${APP_DIR}/backend/.env" ]; then
  echo "ERROR: ${APP_DIR}/backend/.env is missing. Refusing to create a production config defaulting to DB_DRIVER=memory." >&2
  echo "Create backend/.env with DB_DRIVER=postgres, DATABASE_URL (planner_runtime), MIGRATION_DATABASE_URL (planner_owner), JWT_SECRET, WEBHOOK_SIGNING_SECRET, TOKEN_ENCRYPTION_KEY, GITHUB_WEBHOOK_SECRET, and GOOGLE_CLIENT_ID." >&2
  exit 1
fi

if ! grep -q '^DB_DRIVER=postgres$' "${APP_DIR}/backend/.env"; then
  echo "ERROR: Production deploy requires DB_DRIVER=postgres in ${APP_DIR}/backend/.env (DB_DRIVER=memory is forbidden in production)." >&2
  exit 1
fi

echo "==> 4. Building & starting Backend API (PM2 :4020)..."
cd "${APP_DIR}/backend"
npm ci --omit=dev || npm install --omit=dev
npm run build
# If Postgres + VeraCrypt is configured, run migrations automatically
if grep -q '^DB_DRIVER=postgres' .env; then
  if [ ! -f /mnt/secure-pgdata/.veracrypt_mounted ]; then
    echo "ERROR: DB_DRIVER=postgres requires VeraCrypt mounted at /mnt/secure-pgdata" >&2
    exit 1
  fi
  npm run migrate
fi
pm2 reload agbtech-planner-api || pm2 start dist/index.js --name agbtech-planner-api

echo "==> 5. Building & starting Next.js Frontend (PM2 :3020)..."
cd "${APP_DIR}/frontend"
npm ci || npm install
NEXT_PUBLIC_API_URL="https://${DOMAIN}/api/v1" \
NEXT_PUBLIC_GOOGLE_CLIENT_ID="${GOOGLE_CLIENT_ID}" \
npm run build
pm2 reload agbtech-planner-web || pm2 start npm --name agbtech-planner-web -- start -- -p 3020
pm2 save

echo "==> 6. Configuring Nginx + Let's Encrypt TLS..."
mkdir -p /var/www/certbot
cp "${APP_DIR}/infra/nginx/planner.conf" /etc/nginx/sites-available/planner.conf
ln -sf /etc/nginx/sites-available/planner.conf /etc/nginx/sites-enabled/planner.conf

if [ ! -d "/etc/letsencrypt/live/${DOMAIN}" ]; then
  echo "Obtaining SSL certificate for ${DOMAIN} and ${WWW_DOMAIN}..."
  certbot --nginx -d "${DOMAIN}" -d "${WWW_DOMAIN}" --non-interactive --agree-tos -m "admin@agbtechnologies.com" || true
fi

nginx -t
systemctl reload nginx

echo "==> 7. Health verification..."
sleep 2
curl -sf http://127.0.0.1:4020/api/v1/health && echo ""
curl -sfI http://127.0.0.1:3020/login | head -n 1
echo "==> Done! Visit https://${DOMAIN} and https://${DOMAIN}/login"
