# SpamAbyss

Iron Tarpit para investigacion defensiva contra llamadas spam y estafas telefonicas.

## Estado actual

- Dashboard privado en `http://127.0.0.1:3000`.
- Detector Node.js con autenticacion, CSRF, rate limit, sesiones y estado en Redis.
- Orquestador Python para AudioSocket, STT/TTS y pipeline de IA.
- Asterisk aislado dentro de Docker para SIP/RTP.
- Panel en espanol con llamadas, personajes, prompts, voces y ajustes.

## API keys

Las claves se configuran solo en el archivo local `.env`. No se introducen desde el panel porque el navegador no debe manejar secretos.

Variables principales:

```env
OPENROUTER_API_KEY=sk-or-...
GROQ_API_KEY=gsk_...
TWILIO_ACCOUNT_SID=...
TWILIO_AUTH_TOKEN=...
TELEGRAM_BOT_TOKEN=...
TELEGRAM_CHAT_ID=...
```

Despues de cambiar `.env`, reinicia el stack:

```bash
docker compose up -d --build
```

## Zadarma

Para conectar una cuenta SIP de Zadarma, guarda el usuario y la contrasena SIP en `.env` y genera la configuracion local de Asterisk:

```bash
npm run configure:zadarma -- -User 452669 -Password TU_PASSWORD_SIP
docker exec spamabyss-asterisk asterisk -rx "pjsip reload"
docker exec spamabyss-asterisk asterisk -rx "pjsip show registrations"
```

El estado esperado es `Registered`. El archivo `asterisk/pjsip.conf` se genera localmente y no debe subirse porque contiene la contrasena SIP.

Por defecto Asterisk no publica SIP/RTP al host. Para pruebas reales con un proveedor SIP, usa el override publico y limita `asterisk/pjsip.conf` a las IPs oficiales del proveedor:

```bash
docker compose -f docker-compose.yml -f docker-compose.public-sip.yml up -d --build
```

## Acceso

El usuario y la contrasena se definen en `.env`:

```env
DASHBOARD_USER=admin
DASHBOARD_PASSWORD_HASH=
DASHBOARD_SECRET=change-this-local-secret
```

Para generar una contrasena hasheada:

```bash
npm run admin:create
```

## Comandos utiles

```bash
npm run docker:config
npm run docker:up
npm run test:unit
npm audit --omit=dev
```

## Nota de seguridad

No publiques `.env`, no expongas Redis ni el orquestador al host, y activa `VERIFY_TWILIO_SIGNATURE=true` si los webhooks de Twilio salen de un entorno local.
