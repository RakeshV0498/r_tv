#!/usr/bin/env bash
# Build arm64 image locally, copy to the Pi, restart. Usage: PI=rakesh@192.168.0.140 scripts/deploy.sh
set -euo pipefail
PI="${PI:?set PI=user@host}"
DIR="${PI_DIR:-~/r_tv}"
cd "$(dirname "$0")/.."
docker buildx build --platform linux/arm64 -t r-tv:latest --load .
docker save r-tv:latest | gzip | ssh "$PI" "docker load"
ssh "$PI" "mkdir -p $DIR/data"
scp docker-compose.yml tailscale-serve.json "$PI:$DIR/"
ssh "$PI" "cd $DIR && docker compose up -d --remove-orphans && docker image prune -f"
echo "Deployed. LAN: http://${PI#*@}:3000"
