import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { chaveEventoJornada } from './jornadaConclusao'
import { TIPO_FEEDBACK_JORNADA } from './jornadaFeedback'

// SELF-03A — fundação de segurança do onboarding interno do painel (UserPulse usando o próprio motor).
// Tudo aqui é PURO (sem banco/Express) para ser testável. O conteúdo vive num tenant DEDICADO (Tenant.onboarding_interno):
//   • rotas públicas (/api/widget/*) nunca resolvem esse tenant (ver resolverTenantPublico);
//   • o prefixo autenticado /api/onboarding/widget resolve-o por uma "capacidade" criada SÓ no servidor — um objeto com
//     símbolo privado que não existe em JSON/query-string, logo nunca pode ser forjado por um cliente.

// RISCO FUTURO (provisionamento, fora desta fase — nada é criado aqui): tenant dedicado "UserPulse" / sistema "Painel UserPulse".
//   • Plano: usar o plano interno existente (Plano.interno=true, nunca oferecido/vendável) — NÃO criar plano/billing novo. Um tenant
//     TRIAL comum entraria nos alertas/expiração de trial (lib/trialAlertas, requireAcessoOperacional) e no Asaas; um status/plano
//     errado poderia expirar/suspender e derrubar o onboarding de todos (este caminho já falha fechado em SUSPENDED/CANCELED).
//   • Limites: checarLimite* contam campanhas/tours/jornadas ATIVOS do tenant; o conteúdo interno consome esse limite — validar
//     que o plano interno é ilimitado antes de ativar a flag. Relatórios/dashboard e contagem de tenants (Gestão SaaS) passam a
//     incluí-lo: filtrar por onboarding_interno onde houver agregação entre tenants (não auditado nesta fase).
const CAPACIDADE = Symbol('userpulse.onboarding-interno')
export interface CapacidadeInterna { readonly [CAPACIDADE]: string }

export function criarCapacidadeInterna(tenantId: string): CapacidadeInterna {
  return Object.freeze({ [CAPACIDADE]: tenantId })
}
export function tenantIdDaCapacidade(valor: unknown): string | null {
  if (valor === null || typeof valor !== 'object') return null
  const id = (valor as Partial<CapacidadeInterna>)[CAPACIDADE]
  return typeof id === 'string' && id ? id : null
}

// Flag default OFF: só o valor exato "true" liga (qualquer outra coisa = desligado).
export function onboardingInternoHabilitado(env: NodeJS.ProcessEnv): boolean {
  return env.ONBOARDING_INTERNO_HABILITADO === 'true'
}
// Sistema de conteúdo escolhido pelo SERVIDOR (nunca pelo cliente).
export function sistemaOnboardingConfigurado(env: NodeJS.ProcessEnv): string | null {
  const v = env.ONBOARDING_INTERNO_SISTEMA?.trim()
  return v && v.length <= 100 ? v : null
}

// ID opaco por usuário+tenant, derivado só no servidor (HMAC com separação de domínio; sem ID cru, sem novo segredo).
export function derivarUsuarioOnboarding(segredoSessao: string, tenantId: string, adminId: string): string {
  const chave = createHmac('sha256', segredoSessao).update('userpulse:onboarding-interno:v1').digest()
  return 'ob_' + createHmac('sha256', chave).update(`${tenantId}\0${adminId}`).digest('hex').slice(0, 32)
}

// Bind de contexto do DOCUMENTO: SHA-256(tenant.id + "\0" + user.id) em hex. O painel calcula o mesmo valor (WebCrypto) com a
// identidade da sessão que já tem e envia em X-UserPulse-Onboarding-Context; o servidor recalcula de req.adminUser e rejeita
// ausente/divergente (aba antiga com cookie de outro login). NÃO é token nem autorização: cookie + guards seguem obrigatórios.
export const HEADER_CONTEXTO_ONBOARDING = 'x-userpulse-onboarding-context'
export function contextoDocumentoOnboarding(tenantId: string, adminId: string): string {
  return createHash('sha256').update(`${tenantId}\0${adminId}`).digest('hex')
}
export function contextoDocumentoConfere(recebido: unknown, tenantId: string, adminId: string): boolean {
  if (typeof recebido !== 'string' || recebido.length !== 64) return false
  const esperado = Buffer.from(contextoDocumentoOnboarding(tenantId, adminId))
  const dado = Buffer.from(recebido)
  return dado.length === esperado.length && timingSafeEqual(dado, esperado)
}

// Proteção CSRF/origin (cookie é SameSite=Lax; isto é defesa em profundidade). Escrita autenticada por cookie EXIGE Origin:
// ausente/"null"/inválido = recusa. Compara host exato com o header Host (nunca X-Forwarded-Host) e o protocolo: em produção
// só https; fora dela, http só para host loopback. Atrás do proxy do Render o Host original é preservado e o Origin do
// navegador é https, então não é preciso confiar em X-Forwarded-*.
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
export function origemPermitida(metodo: string, origin: string | undefined, host: string | undefined, producao: boolean): boolean {
  if (metodo === 'GET' || metodo === 'HEAD' || metodo === 'OPTIONS') return true
  if (!origin || !host) return false
  try {
    const o = new URL(origin)
    if (o.host !== host) return false
    if (o.protocol === 'https:') return true
    return o.protocol === 'http:' && !producao && LOOPBACK.has(o.hostname)
  } catch { return false }
}

export interface TenantInternoLinha { id: string; status: string; onboarding_interno: boolean; sistemas: Array<{ identificador: string; ativo: boolean }> }
export interface ContextoOnboarding { tenantId: string; sistema: string }

// Exige EXATAMENTE um tenant marcado, não suspenso/cancelado, com o sistema configurado existente e ativo. Senão null (falha fechada).
export function escolherContextoOnboarding(tenants: TenantInternoLinha[], sistema: string | null): ContextoOnboarding | null {
  if (!sistema) return null
  const marcados = tenants.filter(t => t.onboarding_interno === true)
  if (marcados.length !== 1) return null
  const t = marcados[0]
  if (t.status === 'SUSPENDED' || t.status === 'CANCELED') return null
  if (!t.sistemas.some(s => s.identificador === sistema && s.ativo === true)) return null
  return { tenantId: t.id, sistema }
}

// ALLOWLIST de campos técnicos do runtime aceitos do cliente. Todo o resto (nome/e-mail, cliente_id, unidade_id, estado, dominio,
// perfil, usuario_tipo, modo_teste…) é descartado: o cliente não pode forjar segmentação nem identidade.
const CAMPOS_TECNICOS = new Set([
  'slug', 'tela', 'tour_id', 'tipo_evento', 'passo_ordem', 'navegador', 'dispositivo', 'origem', 'gatilho',
  'jornada_id', 'bloco_id', 'etapa_id', 'tipo', 'cursor', 'busca', 'pastas', 'categoria', 'sem_categoria', 'cap', 'alvo', 'nav',
])
// `contexto` real do runtime, por tipo de evento (nada arbitrário do host passa):
//   feedback_jornada → EXATAMENTE { feedback_valor } (contrato do handler);
//   feedback_tour    → { feedback_valor, feedback_label, feedback_emoji } (strings curtas; emoji pode ser null);
//   demais           → só { refazer, rever } booleanos.
export function sanitizarContextoEvento(c: unknown, tipoEvento: string): Record<string, string | boolean | null> | undefined {
  if (!c || typeof c !== 'object' || Array.isArray(c)) return undefined
  const o = c as Record<string, unknown>
  const saida: Record<string, string | boolean | null> = {}
  const texto = (k: string, max: number) => { if (typeof o[k] === 'string') saida[k] = (o[k] as string).slice(0, max) }
  if (tipoEvento === 'feedback_jornada') texto('feedback_valor', 50)
  else if (tipoEvento === 'feedback_tour') {
    texto('feedback_valor', 50); texto('feedback_label', 100)
    if (typeof o.feedback_emoji === 'string') saida.feedback_emoji = o.feedback_emoji.slice(0, 16); else if (o.feedback_emoji === null) saida.feedback_emoji = null
  } else for (const k of ['refazer', 'rever']) if (typeof o[k] === 'boolean') saida[k] = o[k] as boolean
  return Object.keys(saida).length ? saida : undefined
}

// Execução do widget (id gerado no CLIENTE) vira escopo do usuário: `<usuario opaco>:<id>`. Idempotente (o widget reaproveita o id
// devolvido pelo servidor, já prefixado — nunca prefixa duas vezes) e à prova de forja (só o prefixo do PRÓPRIO usuário é reconhecido;
// o id de outro usuário vira `<meu>:<dele>`). O limite (200) vale para o SUFIXO (id original), então o id devolvido (prefixado) volta
// a ser aceito no retry. Vazio/não-string/sufixo vazio ou > 200 → undefined (o chamador NUNCA repassa o valor bruto).
export const MAX_EXECUCAO = 200
export function escopoExecucao(usuarioId: string, id: unknown): string | undefined {
  if (typeof id !== 'string') return undefined
  const v = id.trim()
  const prefixo = usuarioId + ':'
  const sufixo = v.startsWith(prefixo) ? v.slice(prefixo.length) : v
  if (!sufixo || sufixo.length > MAX_EXECUCAO) return undefined
  return prefixo + sufixo
}

// Reescreve query/body: public_key vira a capacidade; sistema, usuario_id e a segmentação (perfil = papel REAL do admin) vêm do servidor.
export function aplicarContextoOnboarding(entrada: Record<string, unknown> | undefined, ctx: ContextoOnboarding, usuarioId: string, papel: string): Record<string, unknown> {
  const saida: Record<string, unknown> = {}
  for (const k of Object.keys(entrada ?? {})) if (CAMPOS_TECNICOS.has(k)) saida[k] = (entrada as Record<string, unknown>)[k]
  const e = entrada ?? {}
  const tipo = typeof e.tipo_evento === 'string' ? e.tipo_evento : ''
  const contexto = sanitizarContextoEvento(e.contexto, tipo)
  if (contexto) saida.contexto = contexto
  // Execuções com escopo do usuário (sem colisão entre admins que usem o mesmo id). Tour: execucao_id e execucao_jornada_id.
  const aparar = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined)
  const exTour = escopoExecucao(usuarioId, e.execucao_id)
  if (exTour) saida.execucao_id = exTour
  const exJorOriginal = aparar(e.execucao_jornada_id); const chave = aparar(e.chave_idempotencia)
  // Regra única: o valor bruto do cliente NUNCA vai para a saída. Só entra o id escopado (e a chave recalculada a partir dele);
  // qualquer inválido (não-string, vazio, > 200, chave fora do formato original) é OMITIDO e o handler recusa (400) sem gravar.
  if (exJorOriginal && tipo !== TIPO_FEEDBACK_JORNADA) {
    const novo = escopoExecucao(usuarioId, exJorOriginal)
    if (novo && chave === undefined) saida.execucao_jornada_id = novo // evento de Tour dentro da Jornada
    else if (novo && chave !== undefined) {
      // Evento de Jornada: valida a chave do cliente NO FORMATO ORIGINAL; só então recalcula com o id escopado.
      const base = { jornada_id: String(e.jornada_id), bloco_id: e.bloco_id as string | undefined, etapa_id: e.etapa_id as string | undefined, tipo_evento: tipo }
      if (chave === chaveEventoJornada({ ...base, execucao_jornada_id: exJorOriginal })) {
        saida.execucao_jornada_id = novo; saida.chave_idempotencia = chaveEventoJornada({ ...base, execucao_jornada_id: novo })
      }
    }
  }
  return { ...saida, public_key: criarCapacidadeInterna(ctx.tenantId), sistema: ctx.sistema, usuario_id: usuarioId, perfil: papel, usuario_tipo: 'admin_painel' }
}
