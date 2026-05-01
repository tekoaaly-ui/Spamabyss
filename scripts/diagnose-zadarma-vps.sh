#!/bin/bash
set -u

echo "== Public IP seen from VPS =="
if command -v curl >/dev/null 2>&1; then
    curl -4 --max-time 8 https://api.ipify.org || true
    echo
else
    echo "curl not installed"
fi

echo
echo "== Zadarma env =="
if [ -f .env ]; then
    grep -E "^(ZADARMA_SIP_USER|ZADARMA_SIP_SERVER|ZADARMA_PUBLIC_IP)=" .env || true
else
    echo ".env not found"
fi

echo
echo "== Generated PJSIP sanity =="
if [ -f asterisk/pjsip.conf ]; then
    grep -nE "server_uri|client_uri|contact_user|from_user|from_domain|external_signaling_address|external_media_address" asterisk/pjsip.conf || true
else
    echo "asterisk/pjsip.conf not found"
fi

echo
echo "== Docker compose status =="
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml ps

echo
echo "== Asterisk PJSIP registration =="
docker exec spamabyss-asterisk asterisk -rx "pjsip show registrations" || true

echo
echo "== Asterisk endpoint =="
docker exec spamabyss-asterisk asterisk -rx "pjsip show endpoint zadarma_endpoint" || true

echo
echo "== Asterisk listening ports =="
docker port spamabyss-asterisk || true

echo
echo "== Recent Asterisk logs =="
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml logs --tail 80 asterisk

echo
echo "Next live test:"
echo "  1. Run: docker exec spamabyss-asterisk asterisk -rx 'pjsip set logger on'"
echo "  2. Run: docker compose -f docker-compose.yml -f docker-compose.public-sip.yml logs -f asterisk"
echo "  3. Call the Zadarma number and look for an INVITE."
echo
echo "If there is no INVITE in Asterisk, run packet capture on the VPS:"
echo "  apt-get update && apt-get install -y tcpdump"
echo "  tcpdump -ni any udp port 5060"
