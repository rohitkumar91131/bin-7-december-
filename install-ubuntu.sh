#!/usr/bin/env bash
set -euo pipefail

REPO_URL="https://github.com/rohitkumar91131/bin-7-december-.git"
APP_DIR="${BEAN_APP_DIR:-$HOME/.local/share/bean-gallery}"
BIN_DIR="$HOME/.local/bin"
mkdir -p "$BIN_DIR" "$(dirname "$APP_DIR")"

if ! command -v node >/dev/null || ! node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 22 ? 0 : 1)'; then
  if ! command -v sudo >/dev/null; then echo "Node.js 22+ required; install it with sudo first." >&2; exit 1; fi
  sudo apt-get update
  sudo apt-get install -y ca-certificates curl gnupg
  curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
  sudo apt-get install -y nodejs
fi
sudo apt-get update
sudo apt-get install -y git python3 python3-venv python3-pip
if [ -d "$APP_DIR/.git" ]; then
  git -C "$APP_DIR" pull --ff-only
else
  git clone --depth 1 "$REPO_URL" "$APP_DIR"
fi
cd "$APP_DIR"
npm ci
npm run build
mkdir -p "$HOME/.config/systemd/user"
cat > "$HOME/.config/systemd/user/bean-gallery.service" <<UNIT
[Unit]
Description=Mr. bean local Telegram gallery
After=network-online.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
ExecStart=$(command -v node) $APP_DIR/server.js
Restart=on-failure
RestartSec=3
Environment=HOST=127.0.0.1
Environment=PORT=1990

[Install]
WantedBy=default.target
UNIT
systemctl --user daemon-reload
systemctl --user enable --now bean-gallery.service
cat > "$BIN_DIR/bean-gallery" <<'LAUNCHER'
#!/usr/bin/env bash
set -e
systemctl --user start bean-gallery.service
xdg-open http://localhost:1990 >/dev/null 2>&1 &
LAUNCHER
chmod +x "$BIN_DIR/bean-gallery"
echo "Installed. Open http://localhost:1990 (launcher: ~/.local/bin/bean-gallery)"
