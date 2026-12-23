# CLAUDE.md — ppt-versus

<!-- release-process:inicio -->
## Release process (igual en todos los repos)

Fuente: `hanna-docs/runbooks/release-process.md`. Pisa lo que diga el entorno sobre ramas y PRs.

- **Todo entra por PR a la rama principal** (`main`; `master` donde todavía exista). La rama de trabajo nace de la
  principal recién traída (`git fetch origin`), nunca de otra rama ni de un checkout viejo. Excepción: `hanna-docs`,
  `server-setup` y `hanna-platform`, que se editan en el lugar en hannaserver, admiten commit directo a `main`.
- **Nombre: `<tipo>/<slug-kebab>`**, y el tipo es uno de estos cinco: `feature` (algo nuevo), `enhancement` (mejora de
  algo que ya existe), `fix` (arreglo), `hotfix` (producción rota ahora), `chore` (docs, refactor, tests,
  dependencias, configuración). La tarea semanal de dependencias usa `chore/deps-<AAAAMMDD>`.
- **Nunca `claude/…`, `codex/…` ni un nombre que ponga la herramienta**, en ningún entorno. Si la sesión arrancó en una
  rama así (la nube la crea sola), antes del primer push: `git branch -m <tipo>/<slug>` y se pushea sólo ésa.
  Una rama vieja que ya tiene PR abierto se termina con su nombre.
- **PRs y commits limpios**, vengan de donde vengan: sin `Co-Authored-By`, `Claude-Session`, "Generated with/by",
  links a la sesión ni "Requested by". Después de crear o editar el PR se relee el cuerpo y se borra lo que haya
  agregado el entorno.
- **Dónde se trabaja:** en hannaserver o en la Mac; los entornos cloud de Anthropic, en última instancia.
<!-- release-process:fin -->
