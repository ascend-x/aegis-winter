#!/usr/bin/env bash
set -euo pipefail
# Ephemeral coordination only. Inventory always lives in DynamoDB.
name=aegis-winter-valkey
if docker container inspect "$name" >/dev/null 2>&1; then
  docker start "$name" >/dev/null
else
  docker run -d --name "$name" -p 127.0.0.1:6386:6379 \
    valkey/valkey@sha256:bed06242130285d540e3ab29a3a4128b72a05aeef0753d89320d5c1bd9a3998f \
    valkey-server --save '' --appendonly no --maxmemory 256mb --maxmemory-policy noeviction >/dev/null
fi
for i in {1..30}; do
  if docker exec "$name" valkey-cli ping 2>/dev/null | grep -qx PONG; then exit 0; fi
  sleep 1
done
echo "Valkey failed to start" >&2
exit 1
