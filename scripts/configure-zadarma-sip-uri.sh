#!/bin/bash
set -e

PUBLIC_IP=${1:-}
TEMPLATE="asterisk/pjsip.sip-uri.conf.template"
OUTPUT="asterisk/pjsip.conf"

read_env_value() {
    key=$1
    if [ ! -f ".env" ]; then
        return
    fi
    grep -E "^${key}=" .env | tail -n 1 | cut -d '=' -f 2- | tr -d '\r'
}

PUBLIC_IP=${PUBLIC_IP:-$(read_env_value ZADARMA_PUBLIC_IP)}

if [ -z "$PUBLIC_IP" ]; then
    echo "Falta IP publica. Uso: ./scripts/configure-zadarma-sip-uri.sh 212.227.169.99"
    exit 1
fi

if [ ! -f "$TEMPLATE" ]; then
    echo "No se encuentra $TEMPLATE"
    exit 1
fi

cp "$OUTPUT" "${OUTPUT}.before-sip-uri" 2>/dev/null || true
sed -e "s|{{ZADARMA_PUBLIC_IP}}|$PUBLIC_IP|g" "$TEMPLATE" > "$OUTPUT"

echo "OK: generado $OUTPUT para modo Zadarma SIP URI con IP publica $PUBLIC_IP."
echo "En Zadarma configura el numero como servidor externo/SIP URI: 34871242657@$PUBLIC_IP"
