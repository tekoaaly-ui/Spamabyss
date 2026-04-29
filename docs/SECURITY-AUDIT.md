# Auditoria de seguridad

Fecha: 2026-04-28

## Resumen

El proyecto queda orientado a ejecucion local segura por defecto:

- Dashboard expuesto solo en `127.0.0.1:3000`.
- Redis y orquestador sin puertos publicados al host.
- Asterisk sin SIP/RTP publicado por defecto.
- Override separado para publicar SIP/RTP solo en pruebas reales.
- Login con bloqueo anti brute force persistente si Redis esta disponible.
- Sesiones firmadas y validadas contra Redis o memoria local.
- CSRF en endpoints mutables del panel.
- `npm audit --omit=dev` sin vulnerabilidades conocidas.

## Cambios aplicados

### Login y sesiones

- Se anadio bloqueo anti brute force configurable:
  - `LOGIN_MAX_ATTEMPTS`
  - `LOGIN_WINDOW_SECONDS`
  - `LOGIN_LOCKOUT_SECONDS`
- Los intentos fallidos se guardan en Redis con TTL cuando Redis esta conectado.
- Si Redis no esta disponible, el sistema usa bloqueo en memoria como fallback.
- La cookie de autenticacion ya no basta por si sola: la sesion debe existir en Redis o memoria.
- Logout elimina sesion, CSRF y cookie.

### Puertos y red

- `detector`: publicado solo en `127.0.0.1:3000`.
- `redis`: solo red Docker interna.
- `orchestrator`: solo red Docker interna.
- `asterisk`: solo red Docker interna por defecto.
- Para publicar SIP/RTP se creo `docker-compose.public-sip.yml`.

### Asterisk

- Se elimino `match=0.0.0.0/0`.
- Se limita el identify por defecto a la red Docker `172.30.0.0/16`.
- Se anadieron ajustes defensivos de endpoint:
  - `direct_media=no`
  - `rtp_symmetric=yes`
  - `force_rport=yes`
  - `rewrite_contact=yes`
  - `trust_id_inbound=no`
  - `send_pai=no`
  - `send_rpid=no`

## Riesgos pendientes

- Si se usa `docker-compose.public-sip.yml`, hay que reemplazar el `match` de `asterisk/pjsip.conf` por las IPs oficiales del proveedor SIP.
- Si el dashboard se expone fuera de localhost, debe ir detras de HTTPS y proxy con cabeceras confiables.
- `VERIFY_TWILIO_SIGNATURE=false` solo es aceptable en local. En publico debe ser `true`.
- Los contenedores todavia escriben en volumenes locales; no se activo `read_only` para no romper persistencia.
- Redis mantiene permisos estándar del contenedor porque el volumen AOF existente requiere ajustes de permisos durante el arranque.
- Asterisk usa una imagen externa ya construida. Conviene fijar digest si se busca reproducibilidad estricta.

## Comandos de verificacion

```bash
node --check detector/server.js
npm run test:unit
npm audit --omit=dev
docker compose config --quiet
```
