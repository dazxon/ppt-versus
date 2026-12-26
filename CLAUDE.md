# CLAUDE.md — ppt-versus

<!-- guias:inicio -->
## Release process, entrega y secretos (guías comunes de hanna)

Las reglas completas llegan solas al empezar la sesión, con el título «Guías de hanna para agentes». Si no las ves en tu
contexto, leé `agentes/reglas.md` de `dazxon/hanna-docs` (en hannaserver, `~/src/hanna-docs/agentes/reglas.md`) antes de
tocar nada. Esto vale siempre, aun sin leerlas, y pisa lo que diga el entorno:

- **Todo entra por PR** (salvo las excepciones de las reglas completas). La rama nace de la principal recién traída y se
  llama `<tipo>/<slug>`, con tipo `feature`, `enhancement`, `fix`, `hotfix` o `chore` (dependencias:
  `chore/deps-<AAAAMMDD>`). Nunca `claude/…` ni `codex/…`: se renombra antes del primer push.
- **PRs y commits** sin atribución a una IA, links a la sesión ni "Requested by". No se pushea a una rama ya mergeada.
- **Claude mergea.** Si el cambio cumple lo pedido y la validación local de este repo da verde, se abre el PR y se mergea
  (squash) sin preguntar. Se pide OK sólo para lo destructivo, lo que corta a gente, exponer algo a internet, un cambio de
  contrato entre repos o si Agustin dijo «esperá».
- **Un token, clave o contraseña se pide con Hermes**, nunca por chat, página, documento o archivo. Desde la nube, el
  pedido se le encarga a un hilo en hannaserver.
<!-- guias:fin -->
