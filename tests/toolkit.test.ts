import { expect, test } from 'claude-code/testing'
import { archivoCuenta, trozos, cuando, lineas, ttlMin, corto, franja, horaAviso, moverAviso, leerPendientes, franjaPendientes, instruccionesParad, esParad, instruccionesRevisar, instruccionesPendientes, bloqueLimites, bloqueTokens, correoDe, correoDeConfig, esTitulo, bloqueProgreso, leerAvance, claveParadAuto, CTX_AVISO, textoAvisoCtx } from '../hooks/register.tsx'

const AHORA = Date.parse('2030-01-01T10:00:00')
const SIN = { tokens: 0, ventana: 0, pct: 0 }

test('dice la hora y lo que falta', () => {
  expect(cuando('2030-01-01T12:30:00', AHORA)).toBe('hoy a las 12:30 (en 2 h 30 min)')
  expect(cuando('2030-01-03T09:00:00', AHORA)).toBe('jue 3 a las 09:00 (en 1 d 23 h)')
  expect(cuando(null, AHORA)).toBe(null)
})

test('arma las líneas de los límites', () => {
  const ls = lineas({ cinco: { pct: 40.4, reset: '2030-01-01T12:00:00' }, semana: { pct: 61, reset: null } }, SIN, [], AHORA)
  expect(ls[0]).toBe('Comandos:')
  expect(ls[4]).toBe('')
  expect(ls[5]).toBe('Límites:')
  expect(ls[6]).toBe('Límite de 5 h: 40 % usado')
  expect(ls[7]).toBe('  se renueva hoy a las 12:00 (en 2 h 0 min)')
  expect(ls[8]).toBe('')
  expect(ls[9]).toBe('Límite semanal: 61 % usado')
  expect(ls[10]).toBe('  hora de renovación: sin dato')
  expect(lineas({ cinco: null, semana: null }, SIN, [], AHORA).at(-1)).toMatch(/Aún no hay datos/)
})

test('contexto, agentes y caché', () => {
  const e = { cinco: { pct: 60, reset: null }, semana: null }
  const ps = [
    { t: AHORA - 120000, agente: 'principal', tipo: 'principal', modelo: 'claude-opus-5-5', entrada: 80000, cache: 90, salida: 500 },
    { t: AHORA - 90000, agente: 'abcdef123', tipo: 'Explore', modelo: 'claude-haiku-5-5', entrada: 20000, cache: 0, salida: 300 },
    { t: AHORA - 60000, agente: 'principal', tipo: 'principal', modelo: 'claude-opus-5-5', entrada: 86000, cache: 98, salida: 700 },
  ]
  const ls = lineas(e, { tokens: 86000, ventana: 1000000, pct: 8.6 }, ps, AHORA)
  const i = ls.indexOf('Tokens:')
  expect(i).toBeGreaterThan(0)
  expect(ls[i - 1]).toBe('')
  expect(ls[i + 1]).toBe('Contexto: 86 mil de 1,0 M tokens (9 %)')
  // 0.9.3: sin «Última petición» ni «Por agente»
  expect(ls.join(' ')).not.toMatch(/Última petición|Por agente|Principal ·/)
  expect(ls[i + 3]).toBe('Caché: caliente (última actividad hace 1 minuto; dura 60 min)')
})

test('duración de la caché', () => {
  expect(ttlMin({ cinco: null, semana: null })).toBe(5)
  expect(ttlMin({ cinco: { pct: 100, reset: null }, semana: null })).toBe(5)
  expect(ttlMin({ cinco: { pct: 20, reset: null }, semana: null })).toBe(60)
  expect(corto('claude-sonnet-5-5')).toBe('Sonnet 5.5')
})

test('franja: una línea con las dos ventanas', () => {
  const ahora = new Date(2026, 11, 1, 16, 9).getTime()
  const t = franja({ cinco: { pct: 63, reset: new Date(2026, 11, 1, 18, 50).toISOString() }, semana: { pct: 10, reset: new Date(2026, 11, 3, 12, 0).toISOString() } }, ahora)
  expect(t).toBe('Límites · 5 h: 63 % (se renueva hoy a las 18:50) · Semana: 10 % (se renueva jue 3 a las 12:00)')
  expect(franja({ cinco: null, semana: null }, ahora)).toBe(null)
})

test('horaAviso: solo con un límite al 100 %, la renovación más tardía', () => {
  const ahora = Date.parse('2026-12-01T20:00:00Z')
  const r5 = '2026-12-01T23:00:00Z', rs = '2026-12-04T16:00:00Z'
  expect(horaAviso({ cinco: { pct: 80, reset: r5 }, semana: { pct: 10, reset: rs } }, ahora)).toBe(null)
  expect(horaAviso({ cinco: { pct: 100, reset: r5 }, semana: { pct: 10, reset: rs } }, ahora)).toBe(Date.parse(r5))
  expect(horaAviso({ cinco: { pct: 100, reset: r5 }, semana: { pct: 100, reset: rs } }, ahora)).toBe(Date.parse(rs))
  expect(horaAviso({ cinco: { pct: 100, reset: '2026-12-01T19:00:00Z' }, semana: null }, ahora)).toBe(null)
})

test('moverAviso: no adelanta un aviso ya programado para más tarde', () => {
  const ahora = Date.parse('2026-12-01T20:00:00Z')
  const semana = '2026-12-04T16:02:00Z', cinco = '2026-12-01T23:02:00Z'
  expect(moverAviso(undefined, cinco, ahora)).toBe(true)
  expect(moverAviso(semana, cinco, ahora)).toBe(false)
  expect(moverAviso(cinco, semana, ahora)).toBe(true)
  expect(moverAviso(cinco, cinco, ahora)).toBe(false)
  expect(moverAviso('2026-12-01T10:00:00Z', cinco, ahora)).toBe(true)
})

test('pendientes: lista numerada con nombre en negrita (vale la última y quita plantillas)', () => {
  const md = [
    '---', 'name: x', '---', '',
    'Lista:',
    '1. Primera tarea: algo largo.',
    '2. Segunda tarea: otra cosa.',
    '',
    'Formato:',
    'Pendientes (N):',
    '',
    '1. **Primera tarea:** <novedad de hoy en una frase>',
    '2. **Segunda tarea:** <novedad>',
    '3. **Tercera:** sale con texto',
  ].join('\n')
  expect(leerPendientes(md)).toEqual(['Primera tarea', 'Segunda tarea', 'Tercera: sale con texto'])
})

test('pendientes: subtareas en un renglón debajo de su punto, sin contarlas', () => {
  const md = '1. **Una:** <novedad>\n   - A-1: revisar\n   - [x] A-2: hecha\n   - [ ] A-3: probar\n2. **Otra:** <novedad>\n   - B-1: subir\n\nTexto suelto\n   - no es subtarea\n'
  const ps = leerPendientes(md)
  expect(ps).toEqual(['Una', '- A-1: revisar', '- A-3: probar', 'Otra', '- B-1: subir'])
  const ls = lineas({ cinco: null, semana: null }, SIN, [], AHORA, ps)
  expect(ls.slice(5, 11)).toEqual(['Pendientes (2):', '  1. Una', '     - A-1: revisar', '     - A-3: probar', '  2. Otra', '     - B-1: subir'])
  expect(franjaPendientes(ps)).toBe('Pendientes (2): Una · Otra')
  expect(leerPendientes('1. Banco: mañana\n   - llevar papeles\n2. Web\n')).toEqual(['Banco', '- llevar papeles', 'Web'])
  expect(instruccionesPendientes('C:/p.md')).toContain('SIEMPRE todas sus subtareas')
})

test('pendientes: lista numerada simple, viñetas y archivo vacío', () => {
  expect(leerPendientes('# Pendientes\n\n1. Llamar al banco: mañana\n2. Subir la web\n')).toEqual(['Llamar al banco', 'Subir la web'])
  expect(leerPendientes('- Comprar pan\n- [x] hecho\n* Revisar correo')).toEqual(['Comprar pan', 'Revisar correo'])
  expect(leerPendientes('')).toEqual([])
})

test('panel: pendientes arriba del todo', () => {
  const ls = lineas({ cinco: { pct: 10, reset: null }, semana: null }, SIN, [], AHORA, ['Uno', 'Dos'])
  expect(ls[0]).toBe('Comandos:')
  expect(ls.slice(4, 9)).toEqual(['', 'Pendientes (2):', '  1. Uno', '  2. Dos', ''])
  expect(ls[9]).toBe('Límites:')
  expect(ls[10]).toBe('Límite de 5 h: 10 % usado')
  expect(franjaPendientes(['Uno: con detalle', 'Dos'])).toBe('Pendientes (2): Uno · Dos')
  expect(franjaPendientes([])).toBe(null)
})

test('parad: detecta la palabra y arma la línea con % y renovación', () => {
  expect(esParad('parad')).toBe(true)
  expect(esParad(' Parad! ')).toBe(true)
  expect(esParad('parad el servidor')).toBe(false)
  const ahora = new Date(2026, 11, 2, 11, 0).getTime()
  const e = { cinco: { pct: 54, reset: new Date(2026, 11, 2, 14, 0).toISOString() }, semana: { pct: 57, reset: new Date(2026, 11, 3, 12, 0).toISOString() } }
  const t = instruccionesParad(e, ahora, '')
  expect(t).toContain('TaskStop')
  expect(t).toContain('«Parado y guardado. 5 h: 54 % (se renueva hoy a las 14:00) · Semana: 57 % (se renueva jue 3 a las 12:00)»')
  expect(instruccionesParad(e, ahora, 'ejecuta X')).toContain('3. Además: ejecuta X')
})

test('revisar y pendientes: instrucciones', () => {
  const r = instruccionesRevisar('gmeti', '')
  expect(r).toContain('revisa TODO de gmeti')
  expect(r).toContain('ESPECIALISTA')
  expect(r).toContain('6. Orden: revisar, decir y luego hacer')
  expect(instruccionesRevisar('', 'mira X')).toContain('6. Además: mira X')
  expect(instruccionesRevisar('', '')).toContain('TODOS los proyectos')
  expect(instruccionesPendientes('C:/p.md')).toContain('C:/p.md')
  const ls = lineas({ cinco: null, semana: null }, SIN, [], AHORA)
  expect(ls.slice(0, 4).join(' ')).toContain('/revisar')
  expect(ls[3]).toContain('/pendientes')
})

test('/limites y /tokens: sus bloques', () => {
  const e = { cinco: { pct: 40.4, reset: '2030-01-01T12:00:00' }, semana: { pct: 61, reset: null } }
  expect(bloqueLimites(e, AHORA)).toEqual(['Límite de 5 h: 40 % usado', '  se renueva hoy a las 12:00 (en 2 h 0 min)', 'Límite semanal: 61 % usado', '  hora de renovación: sin dato'])
  expect(bloqueLimites({ cinco: null, semana: null }, AHORA)).toEqual([])
  const ps = [{ t: AHORA - 60000, agente: 'principal', tipo: 'principal', modelo: 'claude-opus-5-5', entrada: 86000, cache: 98, salida: 700 }]
  const t = bloqueTokens(e, { tokens: 86000, ventana: 1000000, pct: 8.6 }, ps, AHORA)
  expect(t[0]).toBe('Contexto: 86 mil de 1,0 M tokens (9 %)')
  expect(t[1]).toMatch(/^Caché: caliente/)
  expect(t).toHaveLength(2)
  expect(bloqueTokens(e, { tokens: 0, ventana: 0, pct: 0 }, [], AHORA)).toEqual([])
  const ls = lineas(e, { tokens: 0, ventana: 0, pct: 0 }, [], AHORA)
  expect(ls.join(" ")).not.toContain("/limites")
  expect(ls.join(" ")).not.toContain("/tokens")
})

test('cifras en rojo', () => {
  expect(trozos('Límite de 5 h: 40 % usado').map(z => z.rojo)).toEqual([false, true, false])
  expect(trozos('Contexto: 86 mil de 1 M tokens (9 %)').filter(z => z.rojo).map(z => z.t)).toHaveLength(1)
  expect(trozos('Caché: caliente (última actividad hace 3 minutos; dura 60 min)').filter(z => z.rojo).map(z => z.t)).toEqual(['3 minutos'])
  expect(trozos('Límites · 5 h: 63 % (se renueva hoy a las 18:50) · Semana: 10 %').filter(z => z.rojo).map(z => z.t)).toHaveLength(2)
  expect(trozos('Última petición: Opus 5.5 · 98 % desde la caché')).toHaveLength(1)
})

test('la cuenta abierta sale primero, antes de «Comandos»', () => {
  expect(correoDe("The user's email address is ana.perez@ejemplo.com. Use it only…")).toBe('ana.perez@ejemplo.com')
  expect(correoDe('sin correo')).toBe('')
  expect(correoDeConfig('{"oauthAccount":{"emailAddress":"ana@ejemplo.com"}}')).toBe('ana@ejemplo.com')
  expect(correoDeConfig('{}')).toBe('')
  expect(correoDeConfig('roto')).toBe('')
  const ls = lineas({ cinco: null, semana: null }, SIN, [], AHORA, [], 'ana@ejemplo.com')
  expect(ls[0]).toBe('Cuenta: ana@ejemplo.com')
  expect(ls[1]).toBe('')
  expect(ls[2]).toBe('Comandos:')
  expect(esTitulo(ls[0]!)).toBe(true)
  expect(lineas({ cinco: null, semana: null }, SIN, [], AHORA)[0]).toBe('Comandos:')
})

test('0.9.4: correo de un archivo leído a medias', () => {
  expect(correoDeConfig('{"a":1,"oauthAccount":{"accountUuid":"x","emailAddress":"ana@ejemplo.com","n":2},"proj')).toBe('ana@ejemplo.com')
})

test('0.10.2: un archivo de estado por cuenta', () => {
  expect(archivoCuenta('C:\\Users\\Ana\\.cuentas\\work')).toBe('toolkit-estado-work.json')
  expect(archivoCuenta('/home/ana/.cuentas/team/')).toBe('toolkit-estado-team.json')
  expect(archivoCuenta('/home/ana/.claude')).toBe('toolkit-estado-claude.json')
  expect(archivoCuenta('')).toBe('toolkit-estado-claude.json')
})

test('progreso: líneas, orden, ocultar viejas y terminadas', () => {
  const as = [
    { titulo: 'Revisión Apple', parte: 'Ordenador', pct: 25, t: AHORA - 60000 },
    { titulo: 'Revisión Apple', parte: 'Móvil', pct: 40.4, detalle: 'pasada 1, 12 de 30 pantallas', t: new Date(AHORA - 60000).toISOString() },
    { titulo: 'Vieja', pct: 50, t: AHORA - 4 * 3600e3 },
    { titulo: 'Hecha', pct: 100, t: AHORA - 20 * 60e3 },
  ]
  expect(bloqueProgreso(as, AHORA)).toEqual(['Revisión Apple · Móvil: 40 %', '  · pasada 1, 12 de 30 pantallas', 'Revisión Apple · Ordenador: 25 %'])
  expect(leerAvance('no es json')).toBe(null)
  expect(trozos('Revisión Apple · Móvil: 40 %').map(z => z.rojo)).toEqual([false, true])
  expect(esTitulo('Progreso:')).toBe(true)
  const ls = lineas({ cinco: { pct: 10, reset: null }, semana: null }, SIN, [], AHORA, [], '', ['Tarea: 5 %'])
  expect(ls.slice(-2)).toEqual(['Progreso:', 'Tarea: 5 %'])
})

test('parad automático: 5 h al 95 % o semana al 90 %, una clave por ventana', () => {
  expect(claveParadAuto({ cinco: { pct: 94, reset: 'a' }, semana: { pct: 89, reset: 'b' } })).toBe(null)
  expect(claveParadAuto({ cinco: { pct: 95, reset: 'a' }, semana: { pct: 10, reset: 'b' } })).toBe('5h:a')
  expect(claveParadAuto({ cinco: { pct: 20, reset: 'a' }, semana: { pct: 90, reset: 'b' } })).toBe('semana:b')
  expect(claveParadAuto({ cinco: null, semana: null })).toBe(null)
})

test('aviso de contexto a los 250 mil tokens', () => {
  expect(CTX_AVISO).toBe(250000)
  expect(textoAvisoCtx(251400)).toBe('Contexto en 251 mil tokens: conviene empezar una sesión nueva (/clear o reiniciar) para gastar menos tokens.')
})
