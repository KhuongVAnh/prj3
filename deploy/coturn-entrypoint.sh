#!/bin/sh
set -eu

if [ -z "${DOMAIN:-}" ] || [ -z "${PUBLIC_IP:-}" ] || [ -z "${TURN_SECRET:-}" ]; then
  echo "[Coturn] Thiếu biến môi trường bắt buộc: DOMAIN, PUBLIC_IP, TURN_SECRET"
  exit 1
fi

MIN_PORT="${TURN_MIN_PORT:-49152}"
MAX_PORT="${TURN_MAX_PORT:-50500}"

if [ -n "${PRIVATE_IP:-}" ]; then
  EXTERNAL_IP_ARG="${PUBLIC_IP}/${PRIVATE_IP}"
else
  EXTERNAL_IP_ARG="${PUBLIC_IP}"
fi

# Tìm chứng chỉ Let's Encrypt do Caddy tự động cấp (đợi tối đa 45 giây ở lần chạy đầu)
CERT_FILE=""
KEY_FILE=""
echo "[Coturn] Đang chờ chứng chỉ SSL từ Caddy cho domain ${DOMAIN}..."

for i in $(seq 1 45); do
  FOUND_CERT=$(find /caddy_data/caddy/certificates -type f -name "${DOMAIN}.crt" 2>/dev/null | head -n 1 || true)
  FOUND_KEY=$(find /caddy_data/caddy/certificates -type f -name "${DOMAIN}.key" 2>/dev/null | head -n 1 || true)
  if [ -n "$FOUND_CERT" ] && [ -n "$FOUND_KEY" ]; then
    CERT_FILE="$FOUND_CERT"
    KEY_FILE="$FOUND_KEY"
    break
  fi
  sleep 1
done

set -- \
  -n \
  --log-file=stdout \
  --listening-port=3478 \
  --min-port="${MIN_PORT}" \
  --max-port="${MAX_PORT}" \
  --fingerprint \
  --use-auth-secret \
  --static-auth-secret="${TURN_SECRET}" \
  --realm="${DOMAIN}" \
  --external-ip="${EXTERNAL_IP_ARG}" \
  --no-multicast-peers \
  --denied-peer-ip=0.0.0.0-0.255.255.255 \
  --denied-peer-ip=10.0.0.0-10.255.255.255 \
  --denied-peer-ip=100.64.0.0-100.127.255.255 \
  --denied-peer-ip=127.0.0.0-127.255.255.255 \
  --denied-peer-ip=169.254.0.0-169.254.255.255 \
  --denied-peer-ip=172.16.0.0-172.31.255.255 \
  --denied-peer-ip=192.168.0.0-192.168.255.255

if [ -n "$CERT_FILE" ] && [ -n "$KEY_FILE" ]; then
  echo "[Coturn] Đã tìm thấy SSL cert: ${CERT_FILE} -> Bật TURNS (TLS cổng 5349)"
  set -- "$@" \
    --tls-listening-port=5349 \
    --cert="${CERT_FILE}" \
    --pkey="${KEY_FILE}"
else
  echo "[Coturn] CẢNH BÁO: Chưa thấy chứng chỉ SSL từ Caddy sau 45s. Tạm chạy TURN không TLS (cổng 3478)."
  echo "[Coturn] Sau khi Caddy cấp cert xong, hãy chạy: docker compose restart coturn"
  set -- "$@" --no-tls
fi

exec turnserver "$@"
