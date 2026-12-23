# toolkit

Mod para Claude Code. Te deja a la vista, sin escribir nada:

- **La cuenta abierta** (su correo), la primera línea del panel, para saber con qué cuenta trabajas si usas varias.
- **Tus tareas pendientes**, arriba del todo, leídas de un archivo tuyo cada vez que se refresca.
- Cuánto llevas gastado de tus límites de 5 h y semanal y **a qué hora se renuevan**.
- Contexto usado y si la caché sigue caliente.
- **Progreso** de las tareas largas (lo que los agentes apuntan en `~/.claude/progreso/*.json`).
- Un **aviso en rojo** cuando el contexto llega a 250 mil tokens: conviene empezar una sesión nueva para gastar menos tokens.
- **/parad automático**: cuando la ventana de 5 h llega al 95 % o la semanal al 90 %, el mod manda solo lo mismo que /parad (una vez por ventana).

Y añade tres comandos, que salen arriba del panel en «Comandos», justo debajo de la cuenta:

- **/parad**: para todo lo que esté en marcha, guarda el progreso y te dice en una línea cómo van los límites.
- **/revisar [proyecto]**: revisa todo hasta el mínimo detalle como especialista en la materia (web, iOS, WordPress, textos…) y comprueba que lo que se dice del proyecto cuadre en los demás. Sin proyecto, revisa todos. Instrucciones extra en la opción «Al revisar, además».
- **/pendientes**: muestra tu lista de pendientes con la novedad de cada punto.
- **/limites**: los límites de 5 h y semanal, con cuándo se renueva cada uno.
- **/tokens**: contexto, caché y última petición.
- **/progreso**: el avance de las tareas largas.

## Qué verás

- Un panel que se abre solo al empezar la sesión (si la terminal es estrecha, sale con tu primer mensaje).
- Una franja encima del cuadro de escribir, visible a cualquier ancho mientras el panel no se ve: los pendientes en una línea y los dos límites debajo.
- `/toolkit` lo vuelve a abrir y lo escribe en el chat.

## Instalar

En Claude Code, escribe:

```
/plugin install toolkit --marketplace wpdesigndev/toolkit
```

Responde `y` para añadir el marketplace y pulsa Enter para elegir el alcance. Listo.

Desde una terminal normal:

```
claude plugin install toolkit --marketplace wpdesigndev/toolkit
```


## Pendientes

Por defecto lee `~/.claude/pendientes.md`. Si el archivo no existe, la sección no sale. Puedes usar otro archivo con `/plugin configure toolkit` → **Archivo de pendientes**.

El formato más sencillo:

```markdown
# Pendientes

1. **Llamar al banco:** esperan los papeles
2. **Subir la web nueva**
3. **Renovar el dominio:** vence el día 20
   - Pedir la factura
   - Cambiar la tarjeta
```

Las viñetas con sangría son **subtareas**: salen debajo de su punto, cada una en un solo renglón (se corta si no cabe), y las marcadas `[x]` no salen. `/pendientes` también las muestra siempre.

Sale el nombre en negrita (y el texto de después si no está entre `< >`). También vale una lista numerada normal (`1. Llamar al banco: ...`, se muestra hasta los dos puntos) o con viñetas (`- Llamar al banco`). Si el archivo tiene varias listas numeradas con nombres en negrita, se usa la última.

## /parad

Escribe `/parad` (o simplemente `parad` como mensaje). El mod:

1. Corta el turno que esté en marcha (con `/parad`; escribiendo `parad`, Claude lo lee en cuanto termina el paso en curso).
2. Pide a Claude que detenga los agentes y tareas en segundo plano y guarde el progreso (nota `wip-<proyecto>.md`, work_state, commit local si procede).
3. Claude responde en una sola línea, por ejemplo: «Parado y guardado. 5 h: 54 % (se renueva hoy a las 14:00) · Semana: 57 % (se renueva jue 3 a las 12:00)».

Con `/plugin configure toolkit` → **Al parar, además** puedes añadir un paso propio (por ejemplo, un comando que respalde tus notas).

## Aviso por Telegram (opcional)

Si llegas al 100 % de un límite, el mod programa una tarea en la nube de Claude Code para 2 minutos después de la renovación. Esa tarea es la que te manda el mensaje, aunque tengas el PC apagado. Sin esto, el mod funciona igual, solo que sin aviso.

Para activarlo:

1. Crea un bot de Telegram con @BotFather y apunta su token y tu chat id.
2. En Claude Code, pide a Claude: «crea una tarea en la nube de una sola vez, desactivada, que mande por Telegram “Ya se renovó tu límite de Claude” con curl a api.telegram.org» (con tu token y chat id). En el entorno de la nube, permite `api.telegram.org`. Apunta el id de la tarea (`trig_...`).
3. Guarda ese id en `~/.claude/toolkit-aviso.json`:
   ```json
   { "tarea": "trig_..." }
   ```
4. Permite la herramienta: `/permissions` → regla de permitir `RemoteTrigger` → ajustes de usuario.
5. Abre una sesión nueva. Al llegar al límite verás «Toolkit: aviso por Telegram hoy a las HH:MM».

También puedes pedirlo antes de llegar al límite: `/toolkit semana` (aviso cuando se renueve la semana) o `/toolkit 5h` (cuando se renueve el de 5 h). Un aviso pedido para más tarde no se adelanta aunque luego se agote el de 5 h.

El estado de los límites queda en `~/.claude/toolkit-estado.json` para que Claude o tus scripts lo lean. Si usas varias cuentas, cada una deja además el suyo, con la hora: `toolkit-estado-<carpeta de CLAUDE_CONFIG_DIR>.json`.

---

**English:** Claude Code mod. Shows your pending tasks at the top (read from `~/.claude/pendientes.md` or a file you choose), your 5-hour and weekly usage limits and when each one resets, plus context, last request, per-agent usage and cache status. `/parad` (or just typing `parad`) stops everything, saves progress and answers in one line with usage and reset times. `/revisar [project]` reviews everything as a specialist and checks it matches across your other projects (no project = all of them); `/pendientes` shows your pending list with today's news for each item; `/limites` shows both usage limits with their reset times; `/tokens` shows context, cache and last request. Optional: a Telegram message when a limit resets. Install with `/plugin install toolkit --marketplace wpdesigndev/toolkit`.
