#!/bin/bash
# Configure Zadarma SIP for Linux

SIP_USER=$1
SIP_PASSWORD=$2
SIP_SERVER=${3:-sip.zadarma.com}
PUBLIC_IP=$4

read_env_value() {
    key=$1
    if [ ! -f ".env" ]; then
        return
    fi
    grep -E "^${key}=" .env \
        | tail -n 1 \
        | cut -d '=' -f 2- \
        | tr -d '\r' \
        | sed 's/^\xEF\xBB\xBF//'
}

clean_value() {
    printf '%s' "$1" | tr -d '\r' | sed 's/^\xEF\xBB\xBF//'
}

# read from .env if empty
if [ -z "$SIP_USER" ] || [ -z "$SIP_PASSWORD" ] || [ -z "$PUBLIC_IP" ]; then
    if [ -f ".env" ]; then
        ENV_SIP_USER=$(read_env_value ZADARMA_SIP_USER)
        ENV_SIP_PASSWORD=$(read_env_value ZADARMA_SIP_PASSWORD)
        ENV_SIP_SERVER=$(read_env_value ZADARMA_SIP_SERVER)
        ENV_PUBLIC_IP=$(read_env_value ZADARMA_PUBLIC_IP)
        SIP_USER=${SIP_USER:-$ENV_SIP_USER}
        SIP_PASSWORD=${SIP_PASSWORD:-$ENV_SIP_PASSWORD}
        SIP_SERVER=${SIP_SERVER:-$ENV_SIP_SERVER}
        SIP_SERVER=${SIP_SERVER:-sip.zadarma.com}
        PUBLIC_IP=${PUBLIC_IP:-$ENV_PUBLIC_IP}
    fi
fi

SIP_USER=$(clean_value "$SIP_USER")
SIP_PASSWORD=$(clean_value "$SIP_PASSWORD")
SIP_SERVER=$(clean_value "$SIP_SERVER")
PUBLIC_IP=$(clean_value "$PUBLIC_IP")

if [ -z "$SIP_USER" ] || [ -z "$SIP_PASSWORD" ]; then
    echo "Faltan ZADARMA_SIP_USER o ZADARMA_SIP_PASSWORD."
    echo "Uso: bash scripts/configure-zadarma.sh <USER> <PASSWORD> <SERVER> <PUBLIC_IP>"
    exit 1
fi
if [ -z "$PUBLIC_IP" ]; then
    echo "Falta ZADARMA_PUBLIC_IP."
    exit 1
fi

# Update .env
if [ ! -f ".env" ]; then
    touch .env
fi

sed -i "/^ZADARMA_SIP_USER=/d" .env
echo "ZADARMA_SIP_USER=$SIP_USER" >> .env
sed -i "/^ZADARMA_SIP_PASSWORD=/d" .env
echo "ZADARMA_SIP_PASSWORD=$SIP_PASSWORD" >> .env
sed -i "/^ZADARMA_SIP_SERVER=/d" .env
echo "ZADARMA_SIP_SERVER=$SIP_SERVER" >> .env
sed -i "/^ZADARMA_PUBLIC_IP=/d" .env
echo "ZADARMA_PUBLIC_IP=$PUBLIC_IP" >> .env

# Generate pjsip.conf
TEMPLATE="asterisk/pjsip.conf.template"
OUTPUT="asterisk/pjsip.conf"

if [ ! -f "$TEMPLATE" ]; then
    echo "No se encuentra $TEMPLATE"
    exit 1
fi

sed -e "s|{{ZADARMA_SIP_USER}}|$SIP_USER|g" \
    -e "s|{{ZADARMA_SIP_PASSWORD}}|$SIP_PASSWORD|g" \
    -e "s|{{ZADARMA_SIP_SERVER}}|$SIP_SERVER|g" \
    -e "s/{{ZADARMA_PUBLIC_IP}}/$PUBLIC_IP/g" \
    $TEMPLATE > $OUTPUT

echo "OK: generado asterisk/pjsip.conf para Zadarma ($SIP_USER@$SIP_SERVER) con contacto publico $PUBLIC_IP."
