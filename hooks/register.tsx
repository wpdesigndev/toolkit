// toolkit · panel que se abre solo al empezar cada sesión:
//   tus tareas pendientes arriba del todo, límites de 5 h y semanal con su hora de renovación,
//   contexto y si la caché sigue caliente.
//   Si la terminal es estrecha al empezar, se abre con el primer mensaje que escribas.
//   /toolkit lo vuelve a abrir y lo escribe en el chat.
//   /parad (o escribir «parad») para todo, guarda el progreso y dice cómo van los límites.
//   /revisar [proyecto] revisa todo como especialista; /pendientes muestra la lista con novedades.
import { atom, read, update } from 'claude-code'
import type { Register, EngineInterface, SessionRateLimit } from 'claude-code'
import type { Estado, Contexto, Paso, Ventana } from '../types'

const PANEL = 'toolkit-panel'
const TITULO = 'Toolkit'
const estado = atom({ plugin: 'toolkit', key: 'estado' } as const, { cinco: null, semana: null }, { shape: 'estado-1' })
const contexto = atom({ plugin: 'toolkit', key: 'contexto' } as const, { tokens: 0, ventana: 0, pct: 0 }, { shape: 'contexto-1' })
const pasos = atom({ plugin: 'toolkit', key: 'pasos' } as const, [], { shape: 'pasos-1' })
// la persona cerró el panel a mano en esta sesión: no se vuelve a abrir solo
const cerrado = atom({ plugin: 'toolkit', key: 'cerrado' } as const, false, { shape: 'cerrado-1' })
const pendientes = atom({ plugin: 'toolkit', key: 'pendientes' } as const, [], { shape: 'pendientes-1' })
// 0.9.0: el correo de la cuenta abierta, para saber qué cuenta se usa si hay varias
const cuenta = atom({ plugin: 'toolkit', key: 'cuenta' } as const, '', { shape: 'cuenta-1' })
// 0.9.6 (18/12): avance de las tareas largas, leído de ~/.claude/progreso/*.json (los escriben los agentes)
// 0.9.7: aviso de contexto al 25 % (una vez por sesión)
const avisoCtx = atom({ plugin: 'toolkit', key: 'avisoCtx' } as const, false, { shape: 'avisoCtx-1' })
const progreso = atom({ plugin: 'toolkit', key: 'progreso' } as const, [], { shape: 'progreso-1' })
const tipos: Record<string, string> = {}
// el turno de la conversación principal en marcha (para que /parad lo corte)
let turno: string | undefined

const DIAS = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const dos = (n: number) => (n < 10 ? '0' : '') + n

// número con punto de miles y coma decimal
function num(n: number, d = 0): string {
  const [ent, dec] = Math.abs(n).toFixed(d).split('.')
  return (n < 0 ? '-' : '') + (ent ?? '0').replace(/\B(?=(\d{3})+(?!\d))/g, '.') + (dec ? ',' + dec : '')
}
const k = (n: number) => (n >= 999500 ? num(n / 1e6, 1) + ' M' : n >= 1000 ? num(Math.round(n / 1000)) + ' mil' : num(n))
const pct = (x: number) => num(Math.round(x)) + ' %'
const plural = (n: number, uno: string, varios: string) => num(n) + ' ' + (n === 1 ? uno : varios)
export const corto = (m: string) =>
  (m || '?').replace(/^claude-/, '').replace(/-(\d+)-(\d+).*$/, ' $1.$2').replace(/^(\w)/, c => c.toUpperCase())

// «hoy a las 15:30 (en 2 h 10 min)» o «lun 8 a las 09:00 (en 6 d 3 h)»
export function cuando(iso: string | null, ahora: number): string | null {
  const t = iso ? Date.parse(iso) : NaN
  if (isNaN(t)) return null
  const d = new Date(t)
  const hora = dos(d.getHours()) + ':' + dos(d.getMinutes())
  const falta = Math.max(0, t - ahora)
  const h = Math.floor(falta / 3600000)
  const m = Math.floor((falta % 3600000) / 60000)
  const rel = h >= 24 ? `${Math.floor(h / 24)} d ${h % 24} h` : h ? `${h} h ${m} min` : `${m} min`
  const hoy = new Date(ahora).toDateString() === d.toDateString()
  return (hoy ? 'hoy a las ' : `${DIAS[d.getDay()]} ${d.getDate()} a las `) + hora + ` (en ${rel})`
}

// la caché dura 1 h con suscripción dentro del plan; 5 min sin límites (API) o pagando créditos
export function ttlMin(e: Estado): number {
  if (!e.cinco && !e.semana) return 5
  if ((e.cinco?.pct ?? 0) >= 100 || (e.semana?.pct ?? 0) >= 100) return 5
  return 60
}

const ventana = (rs: readonly SessionRateLimit[], kind: string): Ventana | null => {
  const r = rs.find(x => x.kind === kind)
  return r ? { pct: r.percentUsed, reset: r.resetsAt ?? null } : null
}

// ---------- pendientes ----------
// Lee una lista de un .md. Acepta, por orden de preferencia:
//   1. **Nombre:** texto     (lista numerada con nombre en negrita: sale el nombre, y el texto si no es <plantilla>)
//   1. texto                 (lista numerada)
//   - texto                  (viñetas)
// Las viñetas con sangría debajo de un punto numerado son sus subtareas: salen detrás de él como «- texto» (las [x] no).
// Ignora el bloque --- de cabecera. Si hay varias listas numeradas con nombre en negrita, vale la última.
export const esSubtarea = (p: string) => p.startsWith('- ')
export function leerPendientes(md: string): string[] {
  const ls = md.replace(/\r/g, '').split('\n')
  if (ls[0]?.trim() === '---') {
    const fin = ls.indexOf('---', 1)
    if (fin > 0) ls.splice(0, fin + 1)
  }
  const limpio = (s: string) => s.replace(/\*\*|__|`/g, '').replace(/\[\[([^\]]+)\]\]/g, '$1').replace(/\s+/g, ' ').trim()
  const corta = (s: string) => (s.length > 70 ? s.slice(0, 69).trimEnd() + '…' : s)

  const subtarea = (l: string) => {
    const m = /^\s+[-*]\s+(?!\[[xX]\])(?:\[ \]\s*)?(.+)$/.exec(l)
    return m ? '- ' + corta(limpio(m[1] ?? '')) : null
  }

  // listas numeradas con nombre en negrita, agrupadas por bloque contiguo; vale la última
  const bloques: string[][] = []
  let actual: string[] | null = null
  for (const l of ls) {
    const m = /^\s*\d+[.)]\s+\*\*(.+?):?\*\*:?\s*(.*)$/.exec(l)
    if (m) {
      const nombre = limpio(m[1] ?? '').replace(/:$/, '')
      const resto = limpio(m[2] ?? '')
      if (!actual) bloques.push((actual = []))
      actual.push(resto && !/^<.*>$/.test(resto) ? corta(`${nombre}: ${resto}`) : nombre)
    } else if (actual && /^\s+[-*]\s/.test(l)) {
      const s = subtarea(l)
      if (s) actual.push(s)
    } else if (l.trim()) actual = null
  }
  if (bloques.length) return bloques[bloques.length - 1] ?? []

  const titulo = (s: string) => {
    const t = limpio(s)
    const i = t.indexOf(':')
    return corta(i > 0 && i < 50 ? t.slice(0, i) : t)
  }
  const nums: string[] = []
  for (const l of ls) {
    const n = /^\s*\d+[.)]\s+(.+)$/.exec(l)?.[1]
    const s = n ? titulo(n) : nums.length ? subtarea(l) : null
    if (s) nums.push(s)
  }
  if (nums.length) return nums
  return ls.map(l => /^\s*[-*]\s+(?!\[[xX]\])(.+)$/.exec(l)?.[1]).filter((x): x is string => !!x).map(titulo).filter(Boolean)
}

async function casa($: EngineInterface) {
  return (await $.env.get('USERPROFILE')) || (await $.env.get('HOME')) || ''
}

// correo de la cuenta abierta, leído de su propia configuración (vale para cualquier usuario y cuenta)
export const correoDeConfig = (t: string) => {
  try {
    return (JSON.parse(t) as { oauthAccount?: { emailAddress?: string } }).oauthAccount?.emailAddress ?? ''
  } catch {
    // 0.9.4: al abrir, Claude reescribe ese archivo y a veces se lee a medias: se busca el correo en el texto
    return /"oauthAccount"\s*:\s*\{[^{}]*?"emailAddress"\s*:\s*"([^"]+)"/.exec(t)?.[1] ?? ''
  }
}

async function correoCuenta($: EngineInterface) {
  const dir = (await $.env.get('CLAUDE_CONFIG_DIR')) || ''
  const c = await casa($)
  // 0.9.4: el último correo visto en esta configuración, por si el archivo no se puede leer ahora
  const clave = 'cuenta:' + (dir || c).replace(/\\/g, '/').toLowerCase()
  for (const r of dir ? [`${dir}/.claude.json`] : [`${c}/.claude.json`, `${c}/.claude/.claude.json`]) {
    try {
      const e = correoDeConfig(await $.fs.read(r))
      if (e) {
        await $.store.set(clave, e).catch(() => undefined)
        return e
      }
    } catch { /* no está */ }
  }
  try {
    const g = await $.store.get(clave)
    if (typeof g === 'string') return g
  } catch { /* nada guardado */ }
  return ''
}

// 0.9.4 («no sale el correo»): si al empezar no se pudo leer, se vuelve a intentar en cada lectura
async function asegurarCuenta($: EngineInterface) {
  if (await read($, cuenta)) return
  let c = await correoCuenta($).catch(() => '')
  if (!c) {
    try {
      const id = await $.session.identity()
      c = (!id.deny && (id.email || id.contextEmail)) || ''
    } catch { /* sin identidad */ }
  }
  if (c) await update($, cuenta, () => c)
}

async function rutaPendientes($: EngineInterface, opcion: string) {
  const c = await casa($)
  const r = opcion.trim()
  if (!r) return `${c}/.claude/pendientes.md`
  return r.replace(/^~(?=[\\/]|$)/, c)
}

// ---------- aviso por Telegram ----------
// cuando un límite llega al 100 %, la hora en que vuelve a haber uso (la más tardía de los agotados)
export function horaAviso(e: Estado, ahora: number): number | null {
  const ts = [e.cinco, e.semana]
    .filter((v): v is Ventana => !!v && v.pct >= 100 && !!v.reset)
    .map(v => Date.parse(v.reset as string))
    .filter(t => !isNaN(t) && t > ahora)
  return ts.length ? Math.max(...ts) : null
}

// programa la tarea en la nube (RemoteTrigger) para 2 min después de la renovación.
// El id de la tarea se lee de ~/.claude/toolkit-aviso.json: { "tarea": "trig_..." }.
// no adelantar un aviso ya programado para más tarde (p. ej. pedido a mano para la semana)
export function moverAviso(armado: string | undefined, nuevo: string, ahora: number): boolean {
  if (armado === nuevo) return false
  const a = armado ? Date.parse(armado) : NaN
  return isNaN(a) || a <= ahora || Date.parse(nuevo) > a
}

// { "tarea": "trig_..." } o { "tareas": ["trig_a", "trig_b"] }: una por cuenta;
// se prueban en orden y vale la primera que exista en la cuenta abierta
async function idsTarea($: EngineInterface): Promise<string[]> {
  const c = await casa($)
  try {
    const j = JSON.parse(await $.fs.read(`${c}/.claude/toolkit-aviso.json`)) as { tarea?: string; tareas?: string[] }
    return [...(j.tareas ?? []), ...(j.tarea ? [j.tarea] : [])].filter((t, i, a) => t && a.indexOf(t) === i)
  } catch {
    return [] // sin archivo
  }
}

// programa la tarea en la nube para t + 2 min; devuelve el texto para la persona
async function programar($: EngineInterface, t: number, forzar: boolean): Promise<string | null> {
  const cuandoISO = new Date(t + 120000).toISOString().replace(/\.\d{3}Z$/, 'Z')
  const armado = (await $.store.get('aviso-armado')) as string | undefined
  if (!forzar && !moverAviso(armado, cuandoISO, await $.clock.now())) return null
  const tareas = await idsTarea($)
  if (!tareas.length) return forzar ? 'Toolkit: falta ~/.claude/toolkit-aviso.json con el id de la tarea' : null
  let ok = false
  for (const tarea of tareas) {
    const r = await $.tool.call({ tool: 'RemoteTrigger', action: 'update', trigger_id: tarea, body: { run_once_at: cuandoISO, enabled: true } })
    if (r.deny) break
    if (!r.isError) { ok = true; break }
  }
  if (!ok) return 'Toolkit: no se pudo programar el aviso por Telegram'
  await $.store.set('aviso-armado', cuandoISO)
  return `Toolkit: aviso por Telegram ${cuando(cuandoISO, await $.clock.now())?.replace(/ \(en .*\)$/, '')}`
}

async function avisar($: EngineInterface, e: Estado) {
  try {
    const t = horaAviso(e, await $.clock.now())
    if (t === null) return
    const msg = await programar($, t, false)
    if (msg) await $.ui.toast(msg)
  } catch {
    // sin la herramienta: nada que hacer
  }
}

// estado para que Claude (o una tarea) lo lea: toolkit-estado.json
// y uno por cuenta, con la hora: toolkit-estado-<carpeta de configuración>.json
export const archivoCuenta = (dir: string) => {
  const n = dir.replace(/[\\/]+$/, '').split(/[\\/]/).pop()?.replace(/^\.+/, '').replace(/[^\w-]/g, '') || 'claude'
  return `toolkit-estado-${n}.json`
}

async function guardarEstado($: EngineInterface, e: Estado, reciente: boolean) {
  try {
    const c = await casa($)
    if (!c) return
    const s = JSON.stringify(e)
    await $.fs.write(`${c}/.claude/toolkit-estado.json`, s)
    // solo con una medida recién llegada: una sesión parada no debe poner hora nueva a un dato viejo
    if (reciente) {
      const dir = (await $.env.get('CLAUDE_CONFIG_DIR')) || ''
      await $.fs.write(`${c}/.claude/${archivoCuenta(dir)}`, JSON.stringify({ ...e, t: await $.clock.now() }))
    }
  } catch {
    // no se pudo escribir: no importa
  }
}

// ---------- textos ----------
// en el panel, solo los puntos: las subtareas distraen y ya salen con /pendientes
export function bloquePendientes(ps: readonly string[]): string[] {
  const puntos = ps.filter(p => !esSubtarea(p))
  if (!puntos.length) return []
  return [`Pendientes (${puntos.length}):`, ...puntos.map((p, i) => `  ${i + 1}. ${p}`)]
}

export const TIT_COMANDOS = 'Comandos:'
export const TIT_CUENTA = 'Cuenta: '
// saca el correo del texto del bloque userEmail del contexto («The user's email address is x@y.»)
export const correoDe = (t: string) => /[^\s@<>()]+@[^\s@<>()]+\.[A-Za-z]{2,}/.exec(t)?.[0] ?? ''
// recordatorio fijo arriba de todo: los comandos del toolkit
export const AYUDA_COMANDOS = [
  // 0.9.3: cada comando con su descripción en un solo renglón
  '  /parad: para todo y guarda',
  '  /revisar [proyecto]: revisa como especialista',
  '  /pendientes: la lista con novedades',
]
export const TIT_LIMITES = 'Límites:'
export const TIT_TOKENS = 'Tokens:'
export const TIT_PROGRESO = 'Progreso:'
// 0.10.1: a partir de estos tokens de contexto se avisa de empezar una sesión nueva (antes 25 %; el resumen automático va a 300 mil)
export const CTX_AVISO = 250000
export const textoAvisoCtx = (t: number) => `Contexto en ${Math.round(t / 1000)} mil tokens: conviene empezar una sesión nueva (/clear o reiniciar) para gastar menos tokens.`
// títulos de sección: en amarillo y negrita en el panel
// 0.8.2 («la cifra del % de los límites en rojo, para distinguirlos de un tirón, igual que el % del contexto y los minutos
// de la caché»): la línea se parte en trozos y las cifras van en rojo
export type Trozo = { t: string; rojo: boolean }
export function trozos(l: string): Trozo[] {
  if (!/^(Límite|Contexto|Caché|Límites ·)/.test(l) && !/^\S.*: \d+ %$/.test(l)) return [{ t: l, rojo: false }]
  const re = l.startsWith('Caché') ? /\d+ minutos?/g : /\d+(?:[.,]\d+)? %/g
  const out: Trozo[] = []
  let i = 0
  for (const m of l.matchAll(re)) {
    if (m.index! > i) out.push({ t: l.slice(i, m.index), rojo: false })
    out.push({ t: m[0], rojo: true })
    i = m.index! + m[0].length
  }
  if (i < l.length) out.push({ t: l.slice(i), rojo: false })
  return out
}

// 0.10.0: colores fijos (los de la terminal: amarillo de los títulos y rojo de los fallos)
const AMARILLO = '#FFFF22'
const ROJO = '#FF6B80'
export const esTitulo = (l: string) => l.startsWith(TIT_CUENTA) || l.startsWith('Pendientes (') || l === TIT_COMANDOS || l === TIT_LIMITES || l === TIT_TOKENS || l === TIT_PROGRESO

// las dos ventanas de límite, cada una con su renovación debajo (sangrada)
export function bloqueLimites(e: Estado, ahora: number): string[] {
  const out: string[] = []
  for (const [nombre, v] of [['Límite de 5 h', e.cinco], ['Límite semanal', e.semana]] as const) {
    if (!v) continue
    out.push(`${nombre}: ${pct(v.pct)} usado`)
    const cu = cuando(v.reset, ahora)
    out.push(cu ? `  se renueva ${cu}` : '  hora de renovación: sin dato')
  }
  return out
}

// contexto y caché (0.9.3: sin «Última petición» ni «Por agente»)
export function bloqueTokens(e: Estado, c: Contexto, ps: readonly Paso[], ahora: number): string[] {
  const out: string[] = []
  const ult = [...ps].reverse().find(p => p.agente === 'principal')
  if (c.ventana && ps.length) out.push(`Contexto: ${k(c.tokens)} de ${k(c.ventana)} tokens (${pct(c.pct)})`)
  if (ult) {
    const min = Math.floor((ahora - ult.t) / 60000)
    const ttl = ttlMin(e)
    out.push(`Caché: ${min < ttl ? 'caliente' : 'fría'} (última actividad hace ${plural(min, 'minuto', 'minutos')}; dura ${ttl} min)`)
  }
  return out
}

// 0.9.6: un archivo por tarea en ~/.claude/progreso/<id>.json: { titulo, parte?, pct, detalle?, t (ISO o ms) }.
// Sale «Titulo · Parte: 40 %» y debajo, más tenue, el detalle. Se ocultan las de hace más de 3 h y las terminadas hace más de 15 min.
export type Avance = { titulo?: string; parte?: string; pct?: number; detalle?: string; t?: string | number }
export function leerAvance(txt: string): Avance | null {
  try {
    const j = JSON.parse(txt) as unknown
    return j && typeof j === 'object' && !Array.isArray(j) ? (j as Avance) : null
  } catch {
    return null
  }
}
export function bloqueProgreso(as: readonly Avance[], ahora: number): string[] {
  const out: string[] = []
  const vivos = as
    .map(a => ({ a, ms: typeof a.t === 'number' ? a.t : Date.parse(String(a.t ?? '')) }))
    .filter(({ a, ms }) => !isNaN(ms) && ahora - ms < 3 * 3600e3 && !(Number(a.pct) >= 100 && ahora - ms > 15 * 60e3))
    .sort((x, y) => `${x.a.titulo ?? ''} ${x.a.parte ?? ''}`.localeCompare(`${y.a.titulo ?? ''} ${y.a.parte ?? ''}`))
  for (const { a } of vivos) {
    const nombre = [a.titulo, a.parte].filter(Boolean).map(String).join(' · ') || 'Tarea'
    const p = Math.max(0, Math.min(100, Math.round(Number(a.pct) || 0)))
    out.push(`${nombre}: ${p} %`)
    if (a.detalle) out.push('  · ' + String(a.detalle).slice(0, 80))
  }
  return out
}

export function lineas(e: Estado, c: Contexto, ps: readonly Paso[], ahora: number, pend: readonly string[] = [], correo = '', prog: readonly string[] = []): string[] {
  const out: string[] = [...(correo ? [TIT_CUENTA + correo, ''] : []), TIT_COMANDOS, ...AYUDA_COMANDOS]
  const bp = bloquePendientes(pend)
  if (bp.length) out.push('', ...bp)
  // línea en blanco entre secciones para leerlo bien
  // tras un título, la primera línea va pegada; entre secciones, una en blanco
  let pegado = false
  const sec = () => { if (pegado) pegado = false; else if (out.length) out.push('') }
  const titulo = (t: string) => { sec(); out.push(t); pegado = true }
  const lim = bloqueLimites(e, ahora)
  if (lim.length) titulo(TIT_LIMITES)
  for (const l of lim) if (l.startsWith('  ')) out.push(l); else sec(), out.push(l)

  const tok = bloqueTokens(e, c, ps, ahora)
  if (tok.length) titulo(TIT_TOKENS)
  for (const l of tok) sec(), out.push(l)

  if (prog.length) { titulo(TIT_PROGRESO); out.push(...prog); pegado = false }

  if (!e.cinco && !e.semana && !ps.length) sec(), out.push('Aún no hay datos de límites: salen tras la primera respuesta de Claude.')
  return out
}

// «5 h: 63 % (se renueva hoy a las 18:50) · Semana: 10 % (se renueva jue 3 a las 12:00)»
export function resumenLimites(e: Estado, ahora: number): string | null {
  const p = (nombre: string, v: Ventana | null) => {
    if (!v) return null
    const cu = cuando(v.reset, ahora)?.replace(/ \(en .*\)$/, '')
    return `${nombre}: ${pct(v.pct)}` + (cu ? ` (se renueva ${cu})` : '')
  }
  const partes = [p('5 h', e.cinco), p('Semana', e.semana)].filter(Boolean)
  return partes.length ? partes.join(' · ') : null
}

export function franja(e: Estado, ahora: number): string | null {
  const r = resumenLimites(e, ahora)
  return r ? 'Límites · ' + r : null
}

// una línea con los pendientes para la franja: «Pendientes (3): Banco · Web nueva · …»
export function franjaPendientes(ps: readonly string[], ancho = 160): string | null {
  if (!ps.length) return null
  const puntos = ps.filter(p => !esSubtarea(p))
  let t = `Pendientes (${puntos.length}): ` + puntos.map(p => p.replace(/:.*$/, '')).join(' · ')
  if (t.length > ancho) t = t.slice(0, ancho - 1).trimEnd() + '…'
  return t
}

// lo que /parad (o escribir «parad») le pide al modelo
export function instruccionesParad(e: Estado, ahora: number, extra: string): string {
  const r = resumenLimites(e, ahora)
  const linea = 'Parado y guardado. ' + (r ?? 'Límites: sin datos aún.')
  const mas = extra.trim()
  return [
    'parad: para YA todo lo que esté en marcha y guarda el progreso. Sin informe de lo hecho.',
    '1. Detén todos los agentes y tareas en segundo plano de esta sesión (TaskStop con el id de cada uno; a un agente con el que hablas por SendMessage, dile que pare).',
    '2. Guarda el progreso de lo que estaba a medias: nota wip-<proyecto>.md (o la que uses para retomar), work_state si lo usas, y commit local si procede (nunca push ni force).',
    ...(mas ? ['3. Además: ' + mas] : []),
    `${mas ? '4' : '3'}. Responde con UNA sola línea, exactamente: «${linea}»`,
  ].join('\n')
}

// lo que /revisar le pide al modelo
export function instruccionesRevisar(args: string, extra: string): string {
  // sin proyecto = todos los proyectos, uno por uno
  const que = args.trim() || 'TODOS los proyectos (sin proyecto = todos: sigue tu lista de proyectos y revísalos uno por uno)'
  const mas = extra.trim()
  return [
    `revisar: revisa TODO de ${que}, hasta el mínimo detalle.`,
    '1. Hazlo como ESPECIALISTA en la materia de lo que revisas (web: desarrollo web, UX, accesibilidad, SEO y rendimiento; app iOS: iOS y normas de Apple; plugin o tema de WordPress: revisor de WordPress.org; textos: corrector; contabilidad: contador; seguridad: auditor). Usa las skills que toquen.',
    '2. Busca errores: código, consola, enlaces rotos, móvil estrecho, traducciones en todos los idiomas, capturas por idioma a tamaño real, metadatos y SEO, textos legales, FAQ, versión y changelog. Con scripts y pocos tokens.',
    '3. Comprueba la información contra su fuente de verdad (repo, precios, funciones, versión actual).',
    '4. Coherencia: lo que se dice de este proyecto en los OTROS proyectos y sitios (webs, fichas, tiendas, README, redes) tiene que estar igual y al día; apunta dónde hay algo viejo o distinto.',
    '5. Repos: git status limpio y al día con su remoto.',
    ...(mas ? ['6. Además: ' + mas] : []),
    `${mas ? '7' : '6'}. Orden: revisar, decir y luego hacer. No arregles ni subas nada todavía. Compruébalo TODO antes de informar (también paneles con sesión, textos legales, FAQ, capturas y servicios en la nube); si algo no se puede comprobar, di por qué. Termina con un informe corto: qué se encontró, qué propones arreglar y una sola pregunta al final. Cuando conteste, arregla lo que apruebe (subiendo versión, probando y con el procedimiento de cada proyecto).`,
  ].join('\n')
}

// lo que /pendientes le pide al modelo
export function instruccionesPendientes(ruta: string): string {
  return [
    `pendientes: muestra la lista de pendientes del archivo ${ruta} (solo esa lista, nada de otras notas).`,
    '1. Si es rápido, mira la novedad de hoy de cada punto; si no, usa lo último anotado.',
    '2. Responde solo con la lista, en el formato que indica el archivo (mismos nombres, orden y estilo), con una frase de novedad por punto.',
    '3. Debajo de cada punto, SIEMPRE todas sus subtareas abiertas (con su identificador si lo tienen), cada una en un solo renglón.',
  ].join('\n')
}

// 0.9.8 (18/12): con la ventana de 5 h al 95 % o la semanal al 90 %, el mod manda solo lo mismo que /parad,
// una vez por ventana (la clave lleva la hora de renovación, así en la ventana siguiente vuelve a valer)
export const AUTO_5H = 95
export const AUTO_SEMANA = 90
export function claveParadAuto(e: Estado): string | null {
  if (e.cinco && e.cinco.pct >= AUTO_5H) return `5h:${e.cinco.reset ?? ''}`
  if (e.semana && e.semana.pct >= AUTO_SEMANA) return `semana:${e.semana.reset ?? ''}`
  return null
}
async function paradAuto($: EngineInterface, e: Estado, extra: string) {
  try {
    const clave = claveParadAuto(e)
    if (!clave || (await $.store.get('parad-auto')) === clave) return
    await $.store.set('parad-auto', clave)
    const cual = clave.startsWith('5h') ? `la ventana de 5 h llegó al ${Math.round(e.cinco?.pct ?? 0)} %` : `el límite semanal llegó al ${Math.round(e.semana?.pct ?? 0)} %`
    await $.ui.toast(`Toolkit: ${cual}; parando todo y guardando…`, { timeoutMs: 15000 })
    const inst = `(Automático: ${cual}.)\n` + instruccionesParad(e, await $.clock.now(), extra)
    await $.prompt.submit({ text: inst, wait: false })
  } catch {
    // sin poder enviar: queda el aviso
  }
}

// ---------- lectura ----------
async function leer($: EngineInterface, op: { pendientes: string; alParar?: string }, rs?: readonly SessionRateLimit[]) {
  await asegurarCuenta($).catch(() => undefined)
  try {
    const ruta = await rutaPendientes($, op.pendientes)
    let lista: string[] = []
    try {
      lista = leerPendientes(await $.fs.read(ruta))
    } catch {
      // sin archivo: la sección no sale
    }
    await update($, pendientes, () => lista)
  } catch {
    // nada
  }
  try {
    const u = await $.session.usage()
    const lista = rs ?? u.rateLimits
    if (lista.length) {
      await update($, estado, () => ({ cinco: ventana(lista, 'five_hour'), semana: ventana(lista, 'seven_day') }))
      const e = await read($, estado)
      void guardarEstado($, e, !!rs)
      void avisar($, e)
      void paradAuto($, e, op.alParar ?? '')
    }
    await update($, contexto, c => ({
      tokens: u.context.tokens ?? c.tokens,
      ventana: u.context.window ?? c.ventana,
      pct: u.context.percent ?? c.pct,
    }))
    const cx = await read($, contexto)
    if (cx.tokens >= CTX_AVISO && !(await read($, avisoCtx))) {
      await update($, avisoCtx, () => true)
      await $.ui.toast(textoAvisoCtx(cx.tokens), { timeoutMs: 15000 })
    }
  } catch {
    // sin datos de uso en este entorno
  }
}

async function abrir($: EngineInterface) {
  try {
    if (await read($, cerrado)) return
    const ya = (await $.ui.panes()).find(p => p.id === PANEL)
    if (ya?.isPlaced) return
    await $.ui.open({ id: PANEL, title: TITULO })
  } catch {
    // sin superficie que dibuje paneles
  }
}

async function texto($: EngineInterface) {
  return lineas(await read($, estado), await read($, contexto), await read($, pasos), await $.clock.now(), await read($, pendientes), await read($, cuenta), await read($, progreso))
}

async function leerProgreso($: EngineInterface) {
  try {
    const dir = `${await casa($)}/.claude/progreso`
    const as: Avance[] = []
    if (await $.fs.exists(dir)) {
      for (const f of await $.fs.list(dir)) {
        if (f.kind !== 'file' || !f.name.endsWith('.json')) continue
        const a = leerAvance(await $.fs.read(`${dir}/${f.name}`).catch(() => ''))
        if (a) as.push(a)
      }
    }
    const ls = bloqueProgreso(as, await $.clock.now())
    const ya = await read($, progreso)
    if (ls.join('\n') !== ya.join('\n')) await update($, progreso, () => ls)
  } catch {
    // sin carpeta o sin permiso: la sección no sale
  }
}

export const esParad = (t: string) => /^\s*parad[\s.!¡]*$/i.test(t)

export const register: Register = (on, options) => {
  const op = {
    pendientes: typeof options.pendientes === 'string' ? options.pendientes : '',
    alParar: typeof options.alParar === 'string' ? options.alParar : '',
    alRevisar: typeof options.alRevisar === 'string' ? options.alRevisar : '',
  }

  on('session.start', async ($, e, next) => {
    await $.command
      .register({
        name: 'toolkit',
        description: 'Pendientes, límites y su renovación. «/toolkit semana» o «/toolkit 5h»: aviso por Telegram cuando se renueve',
        argumentHint: '[semana|5h]',
      })
      .catch(() => undefined)
    await $.command
      .register({ name: 'parad', description: 'Para todo (también agentes), guarda el progreso y dice en una línea cómo van los límites', immediate: true })
      .catch(() => undefined)
    await $.command
      .register({ name: 'revisar', description: 'Revisa todo como especialista, hasta el mínimo detalle, y que cuadre en los demás proyectos (sin proyecto: todos)', argumentHint: '[proyecto]' })
      .catch(() => undefined)
    await $.command.register({ name: 'pendientes', description: 'La lista de pendientes con la novedad de cada uno' }).catch(() => undefined)
    await $.command.register({ name: 'limites', description: 'Los límites de 5 h y semanal, con cuándo se renueva cada uno' }).catch(() => undefined)
    await $.command.register({ name: 'tokens', description: 'Contexto y caché' }).catch(() => undefined)
    await $.command.register({ name: 'progreso', description: 'Cómo va cada tarea larga (los agentes lo apuntan en ~/.claude/progreso)' }).catch(() => undefined)
    void leerProgreso($)
    $.clock.every(5000, () => void leerProgreso($))
    // la cuenta abierta: primero su configuración; si no, la sesión; y si no, el contexto (prompt.context, abajo)
    await asegurarCuenta($).catch(() => undefined)
    void abrir($)
    void leer($, op)
    return next(e)
  })

  on('turn.start', async ($, e, next) => {
    if (e.agentId === undefined) turno = e.turnId
    return next(e)
  }).catch(($, e, next) => next(e))

  on('prompt.submit', async ($, e, next) => {
    // con la terminal estrecha el panel no se dibuja al empezar: el primer mensaje que escribes lo abre a cualquier ancho
    if (!e.isMeta && !e.turnId) await abrir($)
    // escribir «parad» a secas hace lo mismo que /parad
    if (!e.command && !e.isMeta && esParad(e.text)) {
      await leer($, op)
      const inst = instruccionesParad(await read($, estado), await $.clock.now(), op.alParar)
      return next({ ...e, context: [...(e.context ?? []), inst] })
    }
    return next(e)
  }).catch(($, e, next) => next(e))

  // cerrado a mano: respetarlo hasta la próxima sesión
  on('ui.close', { id: PANEL }, async ($, e, next) => {
    if (e.origin.kind === 'person') await update($, cerrado, () => true)
    return next(e)
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) await leer($, op, e.rateLimits)
    return next(e)
  })

  on('agent.spawn', async ($, e, next) => {
    const r = await next(e)
    if ('agentId' in r && r.agentId) tipos[r.agentId] = e.subagentType
    return r
  }).catch(($, e, next) => next(e))

  // apunta cada petición al modelo
  on('turn.step', async function* ($, e, next) {
    const r = yield* next(e)
    const u = r.usage
    if (u) {
      const leido = u.cache_read_input_tokens ?? 0
      const entrada = (u.input_tokens ?? 0) + leido + (u.cache_creation_input_tokens ?? 0)
      const p: Paso = {
        t: await $.clock.now(),
        agente: e.agentId ?? 'principal',
        tipo: e.agentId ? tipos[e.agentId] ?? 'subagente' : 'principal',
        modelo: String(u.model ?? e.model),
        entrada,
        cache: entrada ? Math.round((100 * leido) / entrada) : 0,
        salida: u.output_tokens ?? 0,
      }
      await update($, pasos, l => [...l, p].slice(-300))
      if (!e.agentId) await leer($, op)
    }
    return r
  })

  on('command.run', { command: 'toolkit' }, async ($, e) => {
    // «/toolkit semana» o «/toolkit 5h»: aviso por Telegram cuando se renueve esa ventana, aunque no esté al 100 %
    const pide = e.args.trim().toLowerCase()
    if (pide) {
      await leer($, op)
      const s = await read($, estado)
      const v = /^sem/.test(pide) ? s.semana : /^5/.test(pide) ? s.cinco : undefined
      if (v === undefined) return { text: 'Usa /toolkit semana o /toolkit 5h' }
      const t = v?.reset ? Date.parse(v.reset) : NaN
      if (isNaN(t)) return { text: 'Toolkit: aún no hay hora de renovación (sale tras la primera respuesta de Claude)' }
      return { text: (await programar($, t, true)) ?? 'Toolkit: ya estaba programado' }
    }
    await update($, cerrado, () => false)
    await leer($, op)
    await abrir($)
    return { text: (await texto($)).join('\n') }
  })

  // /parad: corta el turno en marcha y pide al modelo que pare los agentes, guarde y conteste en una línea
  on('command.run', { command: 'parad' }, async ($, e) => {
    if (turno) await $.turn.abort({ turnId: turno }).catch(() => undefined)
    turno = undefined
    await leer($, op)
    const inst = instruccionesParad(await read($, estado), await $.clock.now(), op.alParar)
    await $.prompt.submit({ text: inst, asUser: true, consent: 'Typed /parad' })
    return { text: 'Toolkit: parando todo y guardando…', isTextDisplayOnly: true }
  })

  on('command.run', { command: 'revisar' }, async ($, e) => {
    await $.prompt.submit({ text: instruccionesRevisar(e.args, op.alRevisar), asUser: true, consent: 'Typed /revisar' })
    return { text: 'Toolkit: revisando…', isTextDisplayOnly: true }
  })

  on('command.run', { command: 'pendientes' }, async ($, e) => {
    await $.prompt.submit({ text: instruccionesPendientes(await rutaPendientes($, op.pendientes)), asUser: true, consent: 'Typed /pendientes' })
    return { text: 'Toolkit: mirando los pendientes…', isTextDisplayOnly: true }
  })

  // /limites y /tokens: solo se muestran, sin pasar por el modelo
  on('command.run', { command: 'limites' }, async $ => {
    await leer($, op)
    const ls = bloqueLimites(await read($, estado), await $.clock.now())
    return { text: ls.length ? [TIT_LIMITES, ...ls].join('\n') : 'Límites: aún no hay datos (salen tras la primera respuesta de Claude).', isTextDisplayOnly: true }
  })

  on('command.run', { command: 'tokens' }, async $ => {
    await leer($, op)
    const ls = bloqueTokens(await read($, estado), await read($, contexto), await read($, pasos), await $.clock.now())
    return { text: ls.length ? [TIT_TOKENS, ...ls].join('\n') : 'Tokens: aún no hay datos (salen tras la primera respuesta de Claude).', isTextDisplayOnly: true }
  })

  on('command.run', { command: 'progreso' }, async $ => {
    await leerProgreso($)
    const ls = await read($, progreso)
    return { text: ls.length ? [TIT_PROGRESO, ...ls].join('\n') : 'Progreso: ahora no hay ninguna tarea larga en marcha.', isTextDisplayOnly: true }
  })

  // franja sobre el prompt, a cualquier ancho, mientras el panel no se ve
  // (terminal estrecha al empezar, o cerrado a mano): pendientes arriba, límites debajo
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    // 0.10.1: con 250 mil tokens de contexto o más, una línea roja recuerda empezar sesión nueva (también con el panel abierto)
    const cx = await read($, contexto)
    const aviso = cx.tokens >= CTX_AVISO ? textoAvisoCtx(cx.tokens) : null
    if (aviso && (await $.ui.panes()).find(p => p.id === PANEL)?.isPlaced) {
      const { Text } = $.ui.resolve(e)
      return <Text color={ROJO} weight="bold">{aviso}</Text>
    }
    if ((await $.ui.panes()).find(p => p.id === PANEL)?.isPlaced) return next(e)
    const p = franjaPendientes(await read($, pendientes))
    const t = franja(await read($, estado), await $.clock.now())
    if (!p && !t && !aviso) return next(e)
    const { Box, Text } = $.ui.resolve(e)
    return (
      <Box flexDirection="column">
        {aviso ? <Text color={ROJO} weight="bold">{aviso}</Text> : null}
        {p ? <Text>{p}</Text> : null}
        {t ? (
          <Text dimColor>{trozos(t).map(z => (z.rojo ? <Text color={ROJO} weight="bold" dimColor={false}>{z.t}</Text> : z.t))}</Text>
        ) : null}
      </Box>
    )
  })

  on('prompt.context', async ($, e, next) => {
    const r = await next(e)
    const b = r.blocks.find(x => x.name === 'userEmail')
    const c = b ? correoDe(b.text) : ''
    if (c && c !== (await read($, cuenta))) await update($, cuenta, () => c)
    return r
  })

  on('ui.render', { component: 'Pane', requestId: PANEL }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const ls = await texto($)
    return (
      <Box flexDirection="column">
        {ls.map(l => {
          const zs = trozos(l)
          if (zs.length > 1)
            // 0.8.3 («en Caché lo pusiste mal»): en una fila de cajas cada trozo se partía aparte y el rojo caía en otro sitio;
            // ahora es una sola frase con las cifras en rojo dentro
            return <Text>{zs.map(z => (z.rojo ? <Text color={ROJO} weight="bold">{z.t}</Text> : z.t))}</Text>
          return <Text weight={esTitulo(l) ? 'bold' : undefined} color={esTitulo(l) ? AMARILLO : undefined} dimColor={l.startsWith('  se renueva') || l.startsWith('  hora') || l.startsWith('  · ') || l.startsWith('     - ')} wrap={l.startsWith('     - ') ? 'truncate-end' : undefined}>{l || ' '}</Text>
        })}
      </Box>
    )
  })
}
