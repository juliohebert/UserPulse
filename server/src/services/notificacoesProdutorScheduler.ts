import prisma from '../lib/prisma'
import {
  LOTE_CAMPANHAS, NPS_DETRATOR_MAX, produtoresHabilitados, tenantElegivel, janelaVencimento, diasFechadosRecuperacao, diaUtc,
  notificacaoVencimento, notificacaoDetratores, type LinhaNotificacao,
} from '../lib/notificacoesProdutor'

// NOT-03 — produtores da caixa de notificações. Mesmo padrão dos schedulers existentes (setInterval no processo, sem serviço
// externo): stateless, idempotência real no unique (tenant_id, chave_dedup) via createMany skipDuplicates. Render free pode
// dormir: cada tick olha só o estado atual (vencimento ≤72h) e no máx. 2 dias UTC fechados (detrator) — sem backfill.
const INTERVALO_MS = 60 * 60 * 1000
const TENANT_SELECT = { status: true, trial_fim: true, licenca_fim: true, cancelamento_confirmado_em: true } as const
const TENANT_STATUS_ELEGIVEIS = ['TRIAL', 'ACTIVE'] as const // refinado por tenantElegivel (mesma regra do guard de escrita)

let executando = false
let ultimoDiaDetratorOk: string | null = null

async function gravar(linhas: LinhaNotificacao[]): Promise<number> {
  if (linhas.length === 0) return 0
  const r = await prisma.notificacao.createMany({ data: linhas, skipDuplicates: true })
  return r.count
}

// Exportadas só para integração direta (PG descartável, relógio fixo). Com as flags OFF não leem nem escrevem nada.
export async function processarVencimentos(agora: Date): Promise<{ lidas: number; criadas: number }> {
  if (!produtoresHabilitados()) return { lidas: 0, criadas: 0 }
  const { de, ate } = janelaVencimento(agora)
  let cursor: string | undefined
  let lidas = 0
  let criadas = 0
  for (;;) { // keyset por id asc, sequencial, até exaurir (sem teto que reinicie do começo)
    const lote = await prisma.campanha.findMany({
      where: { status: 'ATIVA', data_fim: { gt: de, lte: ate }, tenant: { status: { in: [...TENANT_STATUS_ELEGIVEIS] } }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: LOTE_CAMPANHAS,
      select: { id: true, tenant_id: true, data_fim: true, tenant: { select: TENANT_SELECT } },
    })
    if (lote.length === 0) break
    lidas += lote.length
    const linhas = lote
      .filter(c => c.data_fim && tenantElegivel(c.tenant, agora))
      .map(c => notificacaoVencimento({ id: c.id, tenant_id: c.tenant_id, data_fim: c.data_fim! }))
      .filter((l): l is LinhaNotificacao => l !== null)
    criadas += await gravar(linhas)
    cursor = lote[lote.length - 1].id
    if (lote.length < LOTE_CAMPANHAS) break
  }
  return { lidas, criadas }
}

// Todas as campanhas de tenants elegíveis (inclusive encerradas/pausadas depois: o feedback do dia continua legítimo),
// em lotes por id; uma groupBy por dia por lote usando feedbacks_campanha_tipo_criado_idx.
export async function processarDetratores(agora: Date): Promise<{ lidas: number; criadas: number }> {
  if (!produtoresHabilitados()) return { lidas: 0, criadas: 0 }
  const dias = diasFechadosRecuperacao(agora)
  let cursor: string | undefined
  let lidas = 0
  let criadas = 0
  for (;;) {
    const lote = await prisma.campanha.findMany({
      where: { tenant: { status: { in: [...TENANT_STATUS_ELEGIVEIS] } }, ...(cursor ? { id: { gt: cursor } } : {}) },
      orderBy: { id: 'asc' },
      take: LOTE_CAMPANHAS,
      select: { id: true, tenant_id: true, tenant: { select: TENANT_SELECT } },
    })
    if (lote.length === 0) break
    lidas += lote.length
    const elegiveis = lote.filter(c => tenantElegivel(c.tenant, agora))
    if (elegiveis.length > 0) {
      const porId = new Map(elegiveis.map(c => [c.id, c]))
      for (const dia of dias) {
        const grupos = await prisma.feedback.groupBy({
          by: ['campanha_id'],
          where: { campanha_id: { in: [...porId.keys()] }, tipo_avaliacao: 'nps', nota: { gte: 0, lte: NPS_DETRATOR_MAX }, criado_em: { gte: dia.inicio, lt: dia.fim } },
          _count: { _all: true },
        })
        const linhas = grupos
          .map(g => { const c = porId.get(g.campanha_id); return c ? notificacaoDetratores(c, dia, g._count._all) : null })
          .filter((l): l is LinhaNotificacao => l !== null)
        criadas += await gravar(linhas)
      }
    }
    cursor = lote[lote.length - 1].id
    if (lote.length < LOTE_CAMPANHAS) break
  }
  return { lidas, criadas }
}

async function executar(): Promise<void> {
  const inicio = Date.now()
  const agora = new Date()
  const venc = await processarVencimentos(agora)
  let det: { lidas: number; criadas: number } | null = null
  const hoje = diaUtc(agora)
  if (ultimoDiaDetratorOk !== hoje) {
    det = await processarDetratores(agora)
    ultimoDiaDetratorOk = hoje // só após sucesso: em falha lança antes e o próximo tick (1h) tenta de novo
  }
  // Um único log agregado por execução, sem identificadores/PII.
  console.log(`[notificacoes] vencimento lidas=${venc.lidas} criadas=${venc.criadas}; detratores ${det ? `lidas=${det.lidas} criadas=${det.criadas}` : 'ja_processado_hoje'}; ${Date.now() - inicio}ms`)
}

function executarUmaVez(): void {
  if (executando) return
  executando = true
  executar()
    .catch(err => {
      // Só o código Prisma (Pxxxx) ou "desconhecido": nunca mensagem (pode conter IDs/valores).
      const codigo = typeof err?.code === 'string' && /^P\d{4}$/.test(err.code) ? err.code : 'desconhecido'
      console.error(`[notificacoes] erro no produtor (codigo=${codigo})`)
    })
    .finally(() => { executando = false })
}

// Flags OFF (padrão) → sem I/O e sem timer. Boot + a cada hora.
export function iniciarSchedulerNotificacoes(): void {
  if (!produtoresHabilitados()) return
  executarUmaVez()
  setInterval(executarUmaVez, INTERVALO_MS)
}
