#!/bin/bash
set -e

PJSIP_CONF=${1:-asterisk/pjsip.conf}

if [ ! -f "$PJSIP_CONF" ]; then
    echo "No se encuentra $PJSIP_CONF"
    exit 1
fi

cp "$PJSIP_CONF" "${PJSIP_CONF}.before-accept-any-test"

if ! grep -q "^\[global\]" "$PJSIP_CONF"; then
    tmp=$(mktemp)
    {
        echo "[global]"
        echo "type=global"
        echo "endpoint_identifier_order=ip,username,anonymous"
        echo
        cat "$PJSIP_CONF"
    } > "$tmp"
    mv "$tmp" "$PJSIP_CONF"
else
    sed -i '/^\[global\]/,/^\[/ s/^endpoint_identifier_order=.*/endpoint_identifier_order=ip,username,anonymous/' "$PJSIP_CONF"
fi

if ! grep -q "^\[anonymous\]" "$PJSIP_CONF"; then
    cat >> "$PJSIP_CONF" <<'EOF'

[anonymous]
type=endpoint
transport=transport-udp
context=honeypot-incoming
disallow=all
allow=alaw
allow=ulaw
direct_media=no
rtp_symmetric=yes
force_rport=yes
rewrite_contact=yes
timers=no
EOF
fi

echo "OK: habilitado endpoint anonymous temporal en $PJSIP_CONF"
echo "Backup: ${PJSIP_CONF}.before-accept-any-test"
