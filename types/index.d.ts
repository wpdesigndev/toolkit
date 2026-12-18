export type Ventana = { pct: number; reset: string | null }
export type Estado = { cinco: Ventana | null; semana: Ventana | null }
export type Contexto = { tokens: number; ventana: number; pct: number }
// una petición al modelo, de la conversación principal o de un subagente
export type Paso = { t: number; agente: string; tipo: string; modelo: string; entrada: number; cache: number; salida: number }

declare module 'claude-code' {
  interface PluginState {
    toolkit: {
      estado: Shaped<Estado>
      contexto: Shaped<Contexto>
      pasos: Shaped<Paso[]>
      cerrado: Shaped<boolean>
      pendientes: Shaped<string[]>
      cuenta: Shaped<string>
      progreso: Shaped<string[]>
      avisoCtx: Shaped<boolean>
    }
  }
}
