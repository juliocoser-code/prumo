#!/usr/bin/env bash
# Instala o conector no servidor Oracle (Ubuntu). Rodar uma vez: bash instalar.sh
set -e
cd "$(dirname "$0")"
if ! command -v node >/dev/null || [ "$(node -p 'process.versions.node.split(".")[0]')" -lt 20 ]; then
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
npm install --omit=dev
[ -f .env ] || { cp .env.exemplo .env; echo ">>> Preencha o arquivo .env (nano .env) e rode de novo."; exit 0; }
echo ">>> Conectando pela primeira vez. Quando aparecer o código, digite no celular."
echo ">>> Depois que aparecer 'WhatsApp conectado', aperte Ctrl+C."
trap "true" INT
node conector.mjs || true
trap - INT
sudo cp prumo-whatsapp.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now prumo-whatsapp
echo ">>> Pronto. O conector fica ligado 24h. Ver o que está acontecendo: journalctl -u prumo-whatsapp -f"
