# Zadarma SIP Integration Handoff

Fecha: 2026-04-30
Proyecto: SIP-Sentinel / SpamAbyss
Servidor VPS: `212.227.169.99`
Numero Zadarma: `+34871242657`
SIP Zadarma usado: `452669`

## Resumen ejecutivo

El sistema Docker y Asterisk arrancan, y el SIP Zadarma ha llegado a aparecer como `Registered`. Aun asi, al llamar al numero `+34871242657`, el llamante escucha una pausa larga y despues el mensaje de que el telefono marcado no esta operativo/disponible.

La conclusion tecnica actual es que el fallo esta antes de la IA y antes del orquestador. Para que la IA intervenga, Asterisk primero debe recibir un `INVITE`, ejecutar `Answer()` y pasar audio a `AudioSocket`. Mientras no aparezca un `INVITE` en Asterisk o en `tcpdump`, el repo no puede procesar la llamada.

La prueba critica pendiente es:

```bash
tcpdump -ni any udp port 5060
```

Ejecutar ese comando en el VPS mientras se llama al `+34871242657`.

Si no aparece un paquete `INVITE`, Zadarma no esta enviando la llamada al VPS. Si aparece `INVITE`, entonces hay que continuar depurando PJSIP/Asterisk.

## Arquitectura esperada

Flujo normal de llamada:

```text
Telefono externo
  -> Zadarma DID +34871242657
  -> SIP hacia VPS 212.227.169.99:5060
  -> Docker/Asterisk
  -> extensions.conf
  -> AudioSocket orchestrator:9000
  -> IA/STT/TTS
```

Servicios Docker esperados:

```text
spamabyss-asterisk
spamabyss-detector
spamabyss-orchestrator
spamabyss-redis
```

Puertos publicos requeridos:

```text
5060/udp
5060/tcp
10000-10100/udp
```

El proyecto monta `asterisk/rtp.conf` para forzar a Asterisk a usar exactamente el rango RTP publicado por Docker:

```ini
[general]
rtpstart=10000
rtpend=10100
rtptimeout=0
rtpholdtimeout=0
```

No cambiar Docker a `10000-20000` salvo que tambien se quiera abrir ese rango completo en firewall/proveedor. El rango `10000-10100` es suficiente para pocas llamadas simultaneas y reduce superficie expuesta.

El panel detector esta publicado solo localmente en el VPS:

```text
127.0.0.1:3000
```

Acceso recomendado:

```bash
ssh -L 3000:127.0.0.1:3000 root@212.227.169.99
```

Abrir luego:

```text
http://127.0.0.1:3000
```

## Documentacion oficial Zadarma revisada

Zadarma documenta dos modos validos para Asterisk:

1. Registro SIP normal.
2. SIP URI / servidor externo.

Fuentes oficiales:

- https://zadarma.com/es/support/instructions/asteriskpjsip/
- https://zadarma.com/en/support/instructions/asteriskpjsip/
- https://zadarma.com/es/support/faq/virtual-numbers/connect-number-to-server/
- https://zadarma.com/en/support/faq/virtual-numbers/connect-number-to-server/

Puntos importantes de la documentacion:

- En modo registro PJSIP, Zadarma espera `server_uri`, `client_uri`, `contact_user`, `outbound_auth`, `from_user` y `direct_media=no`.
- En modo SIP URI, para un servidor con IP publica, Zadarma indica enrutar el numero al formato `numero@ip`, por ejemplo:

```text
34871242657@212.227.169.99
```

- En SIP URI, la llamada entrante puede recibirse sin registro SIP.
- Zadarma menciona hosts/rutas como `sip.zadarma.com`, `pbx.zadarma.com`, `sipurifr.zadarma.com`, `sipde.zadarma.com`, `sipuriny.zadarma.com`.

## Historial de pruebas

### Local Windows/router

IP local del PC:

```text
192.168.1.133
```

IP publica local observada:

```text
85.87.123.96
```

Se configuro port forwarding en router para:

```text
UDP 5060 -> 192.168.1.133:5060
TCP 5060 -> 192.168.1.133:5060
UDP 10000-10100 -> 192.168.1.133:10000-10100
```

Tambien se probo DMZ hacia `192.168.1.133`.

Capturas locales mostraron trafico saliente hacia Zadarma y respuestas desde Zadarma, pero no se confirmo `INVITE` entrante durante llamadas. Se observaron puertos NAT variables, lo que sugiere que Docker Desktop/Windows/router no era un entorno fiable para SIP entrante.

Conclusion local: el PC podia registrar/salir, pero no se demostro recepcion de llamada entrante.

### VPS Ubuntu 24.04

Servidor:

```text
212.227.169.99
```

Docker compose mostro servicios arriba, incluido Asterisk publicando:

```text
0.0.0.0:5060->5060/udp
0.0.0.0:5060->5060/tcp
0.0.0.0:10000-10100->10000-10100/udp
```

El registro Zadarma llego a mostrar:

```text
zadarma/sip:sip.zadarma.com  zadarma_auth  Registered
```

Pero las llamadas seguian fallando con mensaje de telefono no operativo/disponible.

## Problemas encontrados en el repo/configuracion

### 1. Script Linux rompia `client_uri`

El script `scripts/configure-zadarma.sh` usaba la variable `USER`, que en Linux ya existe y puede causar sustituciones inesperadas.

Se llego a ver en el VPS una linea corrupta en `asterisk/pjsip.conf`:

```text
@sip.zadarma.com52669
```

La linea correcta debe ser:

```text
client_uri=sip:452669@sip.zadarma.com
```

Se corrigio el script para usar:

```text
SIP_USER
SIP_PASSWORD
SIP_SERVER
PUBLIC_IP
```

Tambien se elimino el uso de `source .env`, porque un `.env` editado desde Windows puede contener BOM/CRLF y provocar errores como:

```text
/dev/fd/63: line 1: #: command not found
```

Ahora el script lee solo claves concretas con `grep`, limpia `\r` y genera `pjsip.conf`.

Archivo modificado:

```text
scripts/configure-zadarma.sh
```

### 2. Plantilla PJSIP incompleta

Se mejoro:

```text
asterisk/pjsip.conf.template
```

Cambios relevantes:

```ini
local_net=172.30.0.0/16
external_signaling_address={{ZADARMA_PUBLIC_IP}}
external_media_address={{ZADARMA_PUBLIC_IP}}
transport=transport-udp
from_user={{ZADARMA_SIP_USER}}
from_domain={{ZADARMA_SIP_SERVER}}
```

Y se ampliaron `match` de Zadarma:

```ini
match=sip.zadarma.com
match=pbx.zadarma.com
match=sipurifr.zadarma.com
match=sipde.zadarma.com
match=sipuriny.zadarma.com
match=185.45.152.0/24
match=185.45.155.0/24
match=185.118.66.0/24
match=37.139.38.0/24
match=195.122.19.0/24
```

### 3. Dialplan normal parece correcto

Archivo:

```text
asterisk/extensions.conf
```

El contexto de entrada acepta:

```ini
exten => _X.,1,Goto(honeypot-handler,s,1)
exten => _+X.,1,Goto(honeypot-handler,s,1)
exten => s,1,Goto(honeypot-handler,s,1)
```

Esto cubre llamadas con DID numerico, con `+34...` y extension `s`.

### 4. RTP estaba incompleto antes de la ultima revision

La propuesta externa mencionaba abrir RTP `10000-20000`. En este repo Docker publicaba solo `10000-10100`, pero no habia un `rtp.conf` montado que obligara a Asterisk a usar ese rango. Eso podia provocar audio roto o silencio si una llamada llegaba y Asterisk elegia un puerto fuera del rango publicado.

Se agrego:

```text
asterisk/rtp.conf
```

Y se monto en:

```text
docker-compose.yml
docker-compose.asterisk-host-test.yml
```

Esto corrige audio/RTP para llamadas que si lleguen a Asterisk. No explica por si solo un `tcpdump` con cero paquetes SIP durante una llamada.

## Archivos nuevos de diagnostico/prueba

### `scripts/diagnose-zadarma-vps.sh`

Imprime:

- IP publica vista desde el VPS.
- Variables Zadarma de `.env`.
- Lineas criticas de `pjsip.conf`.
- Estado Docker.
- Registros PJSIP.
- Endpoint Zadarma.
- Puertos publicados.
- Logs recientes de Asterisk.

Uso:

```bash
cd /opt/sip-sentinel
chmod +x scripts/diagnose-zadarma-vps.sh
./scripts/diagnose-zadarma-vps.sh
```

### `asterisk/extensions.answer-only.conf`

Dialplan temporal que no usa IA ni AudioSocket. Solo contesta y mantiene la llamada 60 segundos.

Uso:

```bash
cd /opt/sip-sentinel
cp asterisk/extensions.conf asterisk/extensions.conf.real
cp asterisk/extensions.answer-only.conf asterisk/extensions.conf
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml restart asterisk
```

Si este modo no contesta, el problema esta antes del orquestador/IA.

### `scripts/enable-accept-any-sip-test.sh`

Script temporal que agrega un endpoint `anonymous` y cambia el orden de identificacion para aceptar cualquier `INVITE` SIP entrante.

Uso:

```bash
cd /opt/sip-sentinel
chmod +x scripts/enable-accept-any-sip-test.sh
./scripts/enable-accept-any-sip-test.sh
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml restart asterisk
```

No dejar esto en produccion.

Restaurar:

```bash
cd /opt/sip-sentinel
cp asterisk/pjsip.conf.before-accept-any-test asterisk/pjsip.conf
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml restart asterisk
```

### `asterisk/pjsip.sip-uri.conf.template`

Plantilla para modo Zadarma SIP URI / servidor externo. No usa registro ni password SIP.

El numero debe configurarse en Zadarma como:

```text
34871242657@212.227.169.99
```

### `scripts/configure-zadarma-sip-uri.sh`

Genera `asterisk/pjsip.conf` desde la plantilla SIP URI.

Uso:

```bash
cd /opt/sip-sentinel
chmod +x scripts/configure-zadarma-sip-uri.sh
./scripts/configure-zadarma-sip-uri.sh 212.227.169.99
```

### `docker-compose.asterisk-host-test.yml`

Prueba Asterisk en `network_mode: host`, eliminando NAT/bridge de Docker.

Uso:

```bash
cd /opt/sip-sentinel
docker stop spamabyss-asterisk 2>/dev/null || true
docker rm spamabyss-asterisk-host-test 2>/dev/null || true
docker compose -f docker-compose.asterisk-host-test.yml up -d
docker logs -f spamabyss-asterisk-host-test
```

No es el modo final de produccion; es diagnostico.

## Modo recomendado para continuar

Continuar con modo SIP URI, no registro SIP, porque el VPS tiene IP publica y Zadarma lo documenta explicitamente.

En Zadarma:

```text
Configuracion -> Numeros virtuales -> +34871242657
```

Configurar destino como:

```text
Servidor externo / SIP URI:
34871242657@212.227.169.99
```

Desactivar temporalmente cualquier flujo que intercepte la llamada:

```text
Agente IA de Zadarma
PBX / Centralita virtual
IVR
Escenario de llamadas
Desvio
App/softphone como destino exclusivo
```

En el VPS:

```bash
cd /opt/sip-sentinel
./scripts/configure-zadarma-sip-uri.sh 212.227.169.99
cp asterisk/extensions.answer-only.conf asterisk/extensions.conf
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml up -d --build
docker exec spamabyss-asterisk asterisk -rx "pjsip set logger on"
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml logs -f asterisk
```

En otra consola:

```bash
tcpdump -ni any udp port 5060
```

Llamar al `+34871242657`.

## Interpretacion de la prueba

### Caso A: No aparece `INVITE` en `tcpdump`

Zadarma no esta enviando la llamada al VPS.

Acciones:

1. Revisar que el numero esta realmente apuntando a `34871242657@212.227.169.99`.
2. Confirmar que no hay PBX, agente IA, escenario o desvio activo.
3. Abrir chat de Zadarma con este texto:

```text
Mi numero +34871242657 esta configurado hacia SIP URI 34871242657@212.227.169.99.
El servidor tiene UDP 5060 abierto y tcpdump -ni any udp port 5060 no recibe ningun INVITE cuando llamo.
Por favor revisen el routing entrante del DID y desactiven cualquier PBX/AI/scenario/forwarding que intercepte la llamada.
```

### Caso B: `tcpdump` muestra `INVITE`, pero Asterisk no lo loguea

Problema entre kernel/Docker/Asterisk.

Acciones:

```bash
ss -lunp | grep ':5060'
docker port spamabyss-asterisk
docker exec spamabyss-asterisk asterisk -rx "pjsip show transports"
docker exec spamabyss-asterisk asterisk -rx "pjsip show endpoints"
```

Probar host network:

```bash
docker compose -f docker-compose.asterisk-host-test.yml up -d
docker logs -f spamabyss-asterisk-host-test
```

### Caso C: Asterisk muestra `INVITE` y `ZADARMA ANSWER-ONLY TEST`

La entrada SIP ya funciona.

Acciones:

1. Restaurar el dialplan real:

```bash
cp asterisk/extensions.conf.real asterisk/extensions.conf
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml restart asterisk
```

2. Probar AudioSocket/orchestrator:

```bash
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml ps
docker logs -f spamabyss-orchestrator
docker exec spamabyss-asterisk asterisk -rx "core show channels"
```

## Restaurar sistema real de produccion

Si se usara registro SIP:

```bash
cd /opt/sip-sentinel
docker compose -f docker-compose.asterisk-host-test.yml down 2>/dev/null || true
cp asterisk/extensions.conf.real asterisk/extensions.conf 2>/dev/null || true
cp asterisk/pjsip.conf.before-accept-any-test asterisk/pjsip.conf 2>/dev/null || true
./scripts/configure-zadarma.sh 452669 'PASSWORD_SIP' sip.zadarma.com 212.227.169.99
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml up -d --build
docker exec spamabyss-asterisk asterisk -rx "pjsip show registrations"
```

Si se usara SIP URI:

```bash
cd /opt/sip-sentinel
docker compose -f docker-compose.asterisk-host-test.yml down 2>/dev/null || true
cp asterisk/extensions.conf.real asterisk/extensions.conf 2>/dev/null || true
./scripts/configure-zadarma-sip-uri.sh 212.227.169.99
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml up -d --build
```

En produccion no dejar:

```text
extensions.answer-only.conf como extensions.conf
endpoint anonymous abierto
docker-compose.asterisk-host-test.yml corriendo
```

## Checklist de seguridad antes de produccion

- No dejar `anonymous` abierto salvo durante diagnostico.
- Limitar `identify` a IPs/hosts de Zadarma.
- Confirmar que `.env` no se sube a Git.
- Confirmar que `DASHBOARD_PASSWORD_HASH` y `DASHBOARD_SECRET` son fuertes.
- Mantener detector en `127.0.0.1:3000` y acceder con tunel SSH.
- Revisar firewall:

```bash
ufw status
```

Debe permitir:

```text
22/tcp
5060/udp
5060/tcp
10000:10100/udp
```

## Estado mental para el siguiente operador

No repetir la depuracion del orquestador ni de la IA hasta que haya `INVITE`.

Primero demostrar entrada SIP:

```bash
tcpdump -ni any udp port 5060
```

Despues Asterisk:

```bash
docker exec spamabyss-asterisk asterisk -rx "pjsip set logger on"
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml logs -f asterisk
```

Solo cuando Asterisk conteste en `answer-only`, volver a AudioSocket/IA.
