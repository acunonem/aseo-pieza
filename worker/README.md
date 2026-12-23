# Emisor de notificaciones (Cloudflare Worker)

`worker.js` se pega tal cual en un Worker de Cloudflare (plan gratis). No necesita librerías ni build.

- Cron `*/15 * * * *`: a las 10:00 (zona horaria guardada por cada teléfono) avisa a quien le toca aseo ese día. Si el cron se atrasa, igual avisa hasta las 13:00, una vez por día.
- `POST /supply {house, supply, by}`: la app lo llama al marcar "Queda poco" o "Falta". Avisa a todos menos a quien marcó, con quién debe comprar. Máximo una alerta igual por insumo cada 6 horas.
- `POST /test {house, id}`: notificación de prueba a un dispositivo.

Variables del Worker (Settings → Variables and Secrets):
- `VAPID_PUBLIC` (texto): la misma clave pública que `pushConfig.vapidPublicKey` en `config.js`.
- `VAPID_PRIVATE_JWK` (secreto): la clave privada en JWK. **Nunca va en este repo.**

Las suscripciones se guardan en Firestore en `houses/{casa}/push/{id}` y las piezas se registran en `houses/registry/houses/{casa}`.
