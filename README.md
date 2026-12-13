# PPT Versus

Piedra, papel o tijera online, mano a mano, en **torneo** (eliminación directa) o **liga** (todos contra todos).
Se juega en **https://dazxon.github.io/ppt-versus/**.

## Cómo funciona

- Alguien crea la sala y elige modo, serie (a 1, al mejor de 3 o de 5), segundos por mano y, en liga,
  cómo se desempata la punta. El resto entra con el link (`…/ppt-versus/#CODIGO`), el QR o el código de 6 letras.
- Al largar se sortea el cuadro (torneo; con byes si el número no es potencia de 2) o el fixture por jornadas
  (liga, método del círculo). Cada ronda se juega en simultáneo y la siguiente arranca sola.
- Mano: los dos eligen a la vez. Empate = se repite. El que no elige a tiempo pierde la mano; si ninguno elige
  tres veces seguidas, se sortea.
- Liga: victoria clara 3 pts; victoria ajustada (el rival quedó a una mano) 2 pts y 1 para el que perdió.
  Orden: puntos, ganados, diferencia de manos, manos a favor. Empate en la punta → mata-mata entre los
  igualados, o por diferencia de manos (si siguen iguales, mata-mata igual).

## Arquitectura

Sitio estático puro (sin build, sin GitHub Actions): Pages publica la rama `main` tal cual.

- **La sala vive en el navegador de quien la crea** (`js/engine.js`): es el árbitro. Guarda el estado en
  `localStorage`, así una recarga retoma la sala.
- El tiempo real pasa por un **broker MQTT público** por WebSocket (HiveMQ, y EMQX de reserva) — `js/net.js`.
  El tópico es un hash del código y todo viaja cifrado (AES-GCM) con una clave derivada del código:
  sin el código no se lee ni se escribe nada.
- Las jugadas van además cifradas con ECDH sólo para el organizador, y el estado publicado nunca incluye
  la mano en curso: ningún jugador puede espiar al rival. El organizador sí es árbitro de confianza.
- Límites: si el organizador cierra la pestaña la sala se congela hasta que vuelva a abrirla; el broker
  es público y gratuito (sin SLA).

## Desarrollo

```bash
node tools/test-engine.mjs                       # motor: 162 salas simuladas
PW=/ruta/node_modules node tools/prueba.mjs [url] # 4 navegadores reales: torneo + liga + recarga
PW=/ruta/node_modules node tools/og.mjs          # og.png e íconos
```

`PW` apunta a un `node_modules` con Playwright (`npm i --no-save playwright@<versión>`).
Librerías vendorizadas en `vendor/`: MQTT.js 5.17.0 y qrcode-generator 1.5.2 (MIT). Fuentes Anton y
Space Grotesk (OFL) en `fonts/`.
