#!/bin/bash
set -euo pipefail
cd /opt/aegis
umask 077
if ! [ -f loaded ]; then
  for i in {1..160}; do test -e downloaded && break; sleep 5; done
  printf '%s  release.tar.gz\n' "${RELEASE_SHA256:?Set the verified release checksum}" | sha256sum -c -
  docker load -i release.tar.gz >/dev/null
  touch loaded
fi
test -s settings.env || { echo 'Install private settings.env first' >&2; exit 1; }
chmod 600 settings.env
if ! [ -f cache/server.crt ];then
  mkdir -p cache
  openssl req -x509 -newkey rsa:2048 -nodes -days 365 -keyout cache/server.key -out cache/server.crt -subj '/CN=localhost' -addext 'subjectAltName=IP:127.0.0.1,DNS:localhost' 2>/dev/null
  openssl rand -hex 32 > cache/auth
  echo "requirepass $(cat cache/auth)" > cache/valkey.conf
  echo "AEGIS_VALKEY_URL=rediss://:$(cat cache/auth)@127.0.0.1:6386/0?ssl_ca_certs=/cert.pem" > internal.env
  echo "AEGIS_TABLE=$(cat table)" >> internal.env
  echo "AWS_REGION=ap-south-1" >> internal.env
  echo "AEGIS_ENV=production" >> internal.env
  chmod 644 cache/server.crt
  chown -R 999:1000 cache
fi
if ! docker inspect aegis-cache >/dev/null 2>&1;then
  docker run --restart unless-stopped --name aegis-cache --network host --user 999:1000 -d -v "$PWD/cache:/cache:ro" valkey/valkey:8-alpine valkey-server /cache/valkey.conf --bind 127.0.0.1 --port 0 --tls-port 6386 --tls-cert-file /cache/server.crt --tls-key-file /cache/server.key --tls-ca-cert-file /cache/server.crt --tls-auth-clients no --save "" --appendonly no --maxmemory 256mb --maxmemory-policy noeviction >/dev/null
fi
if ! docker inspect aegis-router >/dev/null 2>&1;then
  docker run --restart unless-stopped --name aegis-router --network host -d aegis-router:local >/dev/null
fi
if ! docker inspect aegis-app >/dev/null 2>&1;then
  docker run --restart unless-stopped --name aegis-app --network host --env-file settings.env --env-file internal.env -v "$PWD/cache/server.crt:/cert.pem:ro" -d aegis-app:verified uvicorn backend.fargate:app --host 127.0.0.1 --port 8001 --proxy-headers --forwarded-allow-ips 127.0.0.1 --workers 2 >/dev/null
fi
for i in {1..45}; do
  if curl -fs http://127.0.0.1:8001/_task/ready;then echo; break;fi
  sleep 2
done
curl -fsS http://127.0.0.1:8001/_task/ready
host=$(sed -n 's/^AEGIS_HOST=//p' settings.env)
if [[ "$host" =~ ^[0-9]+(\.[0-9]+){3}$ ]]; then
  certificate=(--preferred-profile shortlived --ip-address "$host")
elif [[ "$host" =~ ^[a-z0-9][a-z0-9.-]*\.[a-z]+$ ]]; then
  certificate=(-d "$host")
else
  echo "Expected an IPv4 address or lowercase DNS hostname in AEGIS_HOST" >&2
  exit 1
fi
mkdir -p webroot/.well-known/acme-challenge letsencrypt
if ! [ -s "letsencrypt/live/$host/fullchain.pem" ];then
  docker run -d --rm --name aegis-acme --network host -v "$PWD/webroot:/webroot:ro" caddy:2-alpine caddy file-server --root /webroot --listen :80 >/dev/null
  trap 'docker stop aegis-acme >/dev/null 2>&1 || true' EXIT
  docker run --rm -v "$PWD/letsencrypt:/etc/letsencrypt" -v "$PWD/webroot:/webroot" certbot/certbot:latest certonly --non-interactive --agree-tos --register-unsafely-without-email --webroot --webroot-path /webroot "${certificate[@]}"
  docker stop aegis-acme >/dev/null
  trap - EXIT
fi
cat > Caddyfile <<'CADDY'
{
  admin off
  default_sni {$AEGIS_HOST}
  auto_https off
}
:80 {
  handle /.well-known/acme-challenge/* {
    root * /webroot
    file_server
  }
  handle {
    redir https://{$AEGIS_HOST}{uri} 308
  }
}
https://{$AEGIS_HOST} {
  tls /etc/letsencrypt/live/{$AEGIS_HOST}/fullchain.pem /etc/letsencrypt/live/{$AEGIS_HOST}/privkey.pem
  encode gzip
  request_body {
    max_size 128KB
  }
  reverse_proxy 127.0.0.1:8001
}
CADDY
if ! docker inspect aegis-edge >/dev/null 2>&1;then
  docker run --restart unless-stopped --name aegis-edge --network host -e AEGIS_HOST="$host" -v "$PWD/letsencrypt:/etc/letsencrypt:ro" -v "$PWD/webroot:/webroot:ro" -v "$PWD/Caddyfile:/etc/caddy/Caddyfile:ro" -d caddy:2-alpine >/dev/null
fi
cat > renew.sh <<'RENEW'
#!/bin/bash
set -euo pipefail
cd /opt/aegis
docker run --rm -v "$PWD/letsencrypt:/etc/letsencrypt" -v "$PWD/webroot:/webroot" certbot/certbot:latest renew --quiet --no-random-sleep-on-renew --deploy-hook 'touch /etc/letsencrypt/reload'
if test -f letsencrypt/reload;then
 docker restart aegis-edge
 rm letsencrypt/reload
fi
RENEW
chmod 700 renew.sh
cat >/etc/systemd/system/aegis-renew.service <<'UNIT'
[Unit]
Description=Refresh Aegis Winter public TLS certificate
After=docker.service network-online.target
Requires=docker.service
[Service]
Type=oneshot
ExecStart=/opt/aegis/renew.sh
UNIT
cat >/etc/systemd/system/aegis-renew.timer <<'UNIT'
[Unit]
Description=Check Aegis Winter TLS renewal every six hours
[Timer]
OnCalendar=*-*-* 00,06,12,18:00:00
RandomizedDelaySec=600
Persistent=true
[Install]
WantedBy=timers.target
UNIT
systemctl daemon-reload
systemctl enable --now aegis-renew.timer
docker ps --format '{{.Names}} {{.Status}}'
sleep 2
curl -fsS --resolve "$host:443:127.0.0.1" "https://$host/ready"
