// Runtime de onboarding interno (Ajuda do painel): carrega o widget do PRÓPRIO origin só após clique explícito.
// Sem chave/identidade real no widget: o servidor deriva tudo da sessão (cookie same-origin). Sem polling, sem dependências.

import { liberarSaida } from '../utils/protecaoSaida'

const NAMESPACE = 'userpulse:interno:'
const SISTEMA_TECNICO = 'onboarding-interno'
const LOADER_SRC = '/widget-loader.js'
const TIMEOUT_CARGA_MS = 15000 // um único timeout para loader + widget (load/error), sem polling

interface UserPulseInterno {
  init: (config: Record<string, unknown>) => void
  abrirCentralInterno: () => Promise<'aberto' | 'indisponivel'>
}

export type ResultadoAjuda = 'aberto' | 'indisponivel' | 'erro'

let carga: Promise<UserPulseInterno> | null = null
let geracao = 0 // invalida callbacks tardios de uma carga encerrada (logout/troca de identidade)
let inicializado = false
const injetados = new Set<HTMLScriptElement>() // só scripts criados por este módulo (nunca remove os alheios)

// true também enquanto a carga está em voo: logout/troca nesse intervalo precisa encerrar.
export function runtimeInternoAtivo(): boolean {
  return carga !== null || inicializado
}

// Remove SOMENTE o prefixo interno do sessionStorage local (nunca chaves de outros usos).
export function limparArmazenamentoInterno(): void {
  try {
    for (let i = sessionStorage.length - 1; i >= 0; i--) {
      const chave = sessionStorage.key(i)
      if (chave?.startsWith(NAMESPACE)) sessionStorage.removeItem(chave)
    }
  } catch { /* storage indisponível */ }
}

// Contexto do documento: SHA-256(tenant.id + "\0" + user.id) em hex — mesmo cálculo do servidor (header, nunca URL).
// Não é token nem autorização: só amarra este documento ao login que o abriu.
export async function contextoDocumento(tenantId: string, userId: string): Promise<string> {
  const bytes = new TextEncoder().encode(`${tenantId}\0${userId}`)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(digest)).map(b => b.toString(16).padStart(2, '0')).join('')
}

function injetar(src: string, marca: string): Promise<HTMLScriptElement> {
  return new Promise((resolve, reject) => {
    const el = document.createElement('script')
    el.src = src
    el.async = true
    el.setAttribute(marca, 'true')
    el.onload = () => resolve(el)
    el.onerror = () => reject(new Error('falha ao carregar ' + src))
    injetados.add(el)
    document.head.appendChild(el)
  })
}

function aguardarWidget(): Promise<void> {
  const pronto = () => Boolean((window as unknown as { UserPulse?: { _up_ready?: boolean } }).UserPulse?._up_ready)
  return new Promise<void>((resolve, reject) => {
    if (pronto()) { resolve(); return }
    // O loader injeta o widget.js versionado de forma síncrona; aguarda o evento dele.
    const widget = document.querySelector<HTMLScriptElement>('script[data-userpulse-widget]')
    if (!widget) { reject(new Error('widget não injetado')); return }
    injetados.add(widget)
    widget.addEventListener('load', () => resolve(), { once: true })
    widget.addEventListener('error', () => reject(new Error('falha ao carregar widget')), { once: true })
  })
}

function descartarCarga(): void {
  injetados.forEach(el => el.remove())
  injetados.clear()
  delete (window as unknown as { __userpulseLoaderInjected?: boolean }).__userpulseLoaderInjected
}

// Promise singleton: cliques repetidos / StrictMode reaproveitam a mesma carga (ou nova tentativa após erro).
function carregarRuntime(tenantId: string, userId: string): Promise<UserPulseInterno> {
  if (carga) return carga
  limparArmazenamentoInterno() // nunca reutiliza cache de outra sessão/identidade
  const minha = ++geracao
  const viva = () => minha === geracao
  let timer: number | undefined
  const limite = new Promise<never>((_, reject) => {
    timer = window.setTimeout(() => reject(new Error('timeout')), TIMEOUT_CARGA_MS)
  })
  const trabalho = (async () => {
    const contexto = await contextoDocumento(tenantId, userId)
    if (!viva()) throw new Error('encerrado')
    await injetar(LOADER_SRC, 'data-onb-loader')
    if (!viva()) throw new Error('encerrado')
    await aguardarWidget()
    // Callback tardio de carga encerrada (logout/troca durante o voo) nunca inicializa o widget.
    if (!viva()) throw new Error('encerrado')
    const api = (window as unknown as { UserPulse?: Partial<UserPulseInterno> }).UserPulse
    if (!api?.init || !api.abrirCentralInterno) throw new Error('widget sem modo interno')
    inicializado = true
    api.init({ modo_interno: true, sistema: SISTEMA_TECNICO, contexto_documento: contexto })
    return api as UserPulseInterno
  })()
  const atual: Promise<UserPulseInterno> = Promise.race([trabalho, limite]).finally(() => window.clearTimeout(timer))
  carga = atual
  atual.catch(() => {
    // Falha desta carga (e ela ainda é a vigente): remove só o que injetamos e libera nova tentativa.
    // Invalida a geração ANTES de descartar: trabalho tardio (após timeout/erro) vê viva()=false e nunca chama init.
    if (viva()) { geracao++; descartarCarga(); carga = null }
  })
  return atual
}

export async function abrirAjudaInterna(tenantId: string, userId: string): Promise<ResultadoAjuda> {
  try {
    const api = await carregarRuntime(tenantId, userId)
    return await api.abrirCentralInterno()
  } catch {
    return 'erro'
  }
}

// Logout / 401 / troca de identidade: limpa o namespace, invalida qualquer carga em voo e, SE havia runtime (carregando ou
// inicializado), recarrega o documento (sem destroy parcial). `destino` opcional; padrão = rota atual.
export function encerrarRuntimeInterno(destino?: string): void {
  limparArmazenamentoInterno()
  const havia = runtimeInternoAtivo()
  geracao++
  carga = null
  inicializado = false
  if (!havia) return
  liberarSaida() // saída de segurança: rascunho não salvo não segura a recarga
  if (destino) window.location.replace(destino)
  else window.location.reload()
}

// 401/409 vindos do próprio widget (sessão encerrada ou cookie de outro login): encerra o runtime. Registrado uma vez.
let ouvindo = false
export function ouvirSessaoInvalida(): void {
  if (ouvindo) return
  ouvindo = true
  window.addEventListener('userpulse:interno:sessao-invalida', () => encerrarRuntimeInterno())
}
