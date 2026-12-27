import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { checarLimiteCampanhasAtivas, deveChecarLimiteCadastro, planoEfetivoParaLimite, TenantComPlano } from './tenantGuards'
import { gerarSlugBase, slugUnico } from './campanhaSlug'
import type { ChaveCriacao } from './campanhaChaveCriacao'
import { ErroEdicaoConcorrente } from './edicaoConcorrente'
import { adquirirLockTransacional, LOCK_TIMEOUT_PADRAO_MS, OPCOES_TRANSACAO_COM_LOCK } from './lockTransacional'

// Cadastro de campanha com exclusão mútua por tenant (BUG-001 duplicar; BUG-002 criar). Único ponto que une
// limite do plano, slug único e insert na MESMA transação, para que criação e duplicação simultâneas do mesmo
// tenant compartilhem a mesma proteção:
//  - advisory lock transacional POR TENANT (pg_advisory_xact_lock): cadastros do mesmo tenant entram em fila,
//    outros tenants não são tocados; o lock cai no commit/rollback;
//  - limite (trial conta TOTAL cadastrado) e slug são lidos pela própria transação (tx), nunca por outra
//    conexão do pool — quem espera o lock segura a sua conexão, e pedir outra poderia travar o pool;
//  - UMA nova tentativa, só se o insert violar a unicidade de slug (escrita fora do lock, ex.: atualizar
//    campanha); qualquer outro erro, ou segunda colisão, sobe (500), sem retry;
//  - maxWait/timeout cobrem a fila do tenant (padrões do Prisma, 2s/5s, são curtos); estourou: erro, sem retry.
// Prefixo do lock mantido como na BUG-001 para que instâncias antigas e novas, durante um deploy gradual, ainda
// se excluam mutuamente.
const PREFIXO_LOCK = 'campanha_duplicar:'
export const OPCOES_TRANSACAO = OPCOES_TRANSACAO_COM_LOCK
const TENTATIVAS_SLUG = 2

// OPS-001 — limite de ESPERA pela aquisição do lock (não da transação inteira). O timeout de 15 s da transação só
// derruba a fila no cliente; no banco a sessão seguia aguardando o advisory lock. Com `lock_timeout` local à
// transação, o PostgreSQL aborta a espera (55P03) e a transação inteira sofre rollback: nada é gravado, a conexão
// volta ao pool e quem chamou recebe o mesmo erro genérico de sempre (500 — nunca sucesso falso), sem retry.
// Padrão 5 s: acima do pior caso medido de fila saudável (~3 s) e bem abaixo dos 15 s de `timeout`, deixando folga
// para contagem/slug/insert depois do lock. Configurável por CAMPANHA_LOCK_TIMEOUT_MS (inteiro, 500–10000 ms);
// valor inválido ou fora da faixa é ignorado (aviso no log) e vale o padrão — nunca sobe acima do timeout da tx.
export { LOCK_TIMEOUT_PADRAO_MS }
const LOCK_TIMEOUT_MIN_MS = 500
const LOCK_TIMEOUT_MAX_MS = 10_000

export function resolverLockTimeoutMs(bruto: string | undefined): number {
  if (bruto === undefined || bruto.trim() === '') return LOCK_TIMEOUT_PADRAO_MS
  const n = Number(bruto)
  if (!/^\d+$/.test(bruto.trim()) || !Number.isSafeInteger(n) || n < LOCK_TIMEOUT_MIN_MS || n > LOCK_TIMEOUT_MAX_MS) {
    console.warn(`CAMPANHA_LOCK_TIMEOUT_MS inválido (${LOCK_TIMEOUT_MIN_MS}–${LOCK_TIMEOUT_MAX_MS} ms, inteiro); usando ${LOCK_TIMEOUT_PADRAO_MS} ms.`)
    return LOCK_TIMEOUT_PADRAO_MS
  }
  return n
}
const LOCK_TIMEOUT_MS = resolverLockTimeoutMs(process.env.CAMPANHA_LOCK_TIMEOUT_MS)

// Único ponto que adquire o lock de campanhas por tenant (cadastro/duplicação e ativação); a mecânica do prazo está
// em lib/lockTransacional.
export async function adquirirLockTenant(tx: Prisma.TransactionClient, tenantId: string, lockTimeoutMs: number = LOCK_TIMEOUT_MS): Promise<void> {
  await adquirirLockTransacional(tx, PREFIXO_LOCK + tenantId, lockTimeoutMs)
}

function conflitoDeSlug(err: unknown): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return false
  const alvo = (err.meta as { target?: unknown } | undefined)?.target
  return Array.isArray(alvo) ? alvo.includes('slug') : typeof alvo === 'string' && alvo.includes('slug')
}

export type ResultadoCadastro<T> =
  | { resultado: 'limite_atingido'; motivo: string }
  | { resultado: 'cadastrada'; campanha: T }

// BUG-003 — publicar (RASCUNHO/INATIVA -> ATIVA) também aumenta a contagem do limite (planos pagos contam
// status ATIVA; trial, o total). Mesmo lock por tenant e mesmo prefixo do cadastro: contagem e gravação na MESMA
// transação, então duas ativações simultâneas disputando o último slot entram em fila e a segunda enxerga a primeira.
export async function ativarCampanhaNoLimite<T>(
  tenantId: string,
  tenant: TenantComPlano,
  campanhaId: string,
  gravar: (tx: Prisma.TransactionClient) => Promise<T>,
  versaoEsperada?: Date,
): Promise<ResultadoCadastro<T>> {
  return prisma.$transaction(async tx => {
    await adquirirLockTenant(tx, tenantId)
    // Status relido SOB o lock: o lido antes (requisição) pode estar velho — outra requisição pode ter desativado a
    // campanha no intervalo. Só limita quando a gravação de fato AUMENTA a contagem; re-salvar campanha que
    // continua ATIVA segue permitido mesmo com o tenant lotado.
    const atual = await tx.campanha.findFirst({ where: { id: campanhaId, tenant_id: tenantId }, select: { status: true, atualizado_em: true } })
    // CONS-02: versão velha é conflito, não "limite atingido". A garantia contra escrita concorrente continua sendo o
    // update condicional feito por `gravar`; aqui só se escolhe a resposta certa.
    if (versaoEsperada && atual && atual.atualizado_em.getTime() !== versaoEsperada.getTime()) throw new ErroEdicaoConcorrente()
    if (atual?.status !== 'ATIVA') {
      const limite = await checarLimiteCampanhasAtivas(tenantId, planoEfetivoParaLimite(tenant), campanhaId, tx)
      if (limite) return { resultado: 'limite_atingido', motivo: limite } as const
    }
    return { resultado: 'cadastrada', campanha: await gravar(tx) } as const
  }, OPCOES_TRANSACAO)
}

// CONS-04A — presente só quando o cliente envia `chave_criacao`. `buscar` relê a campanha já criada, no tenant e no
// mesmo formato de resposta de `inserir`.
export type IdempotenciaCadastro<T> = ChaveCriacao & {
  buscar: (tx: Prisma.TransactionClient, campanhaId: string) => Promise<T | null>
}

export type ResultadoCadastroNovo<T> = ResultadoCadastro<T> | { resultado: 'chave_em_conflito' }

// `inserir` recebe a transação e o slug já escolhido e faz o insert (toda a árvore da campanha, num create aninhado).
export async function cadastrarCampanhaNoLimite<T>(
  tenantId: string,
  tenant: TenantComPlano,
  nomeInterno: string,
  inserir: (tx: Prisma.TransactionClient, slug: string) => Promise<T>,
  idempotencia?: IdempotenciaCadastro<T>,
): Promise<ResultadoCadastroNovo<T>> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(async tx => {
        await adquirirLockTenant(tx, tenantId)

        // Chave consultada SOB o lock e antes do limite: repetir um cadastro que já consumiu a última vaga devolve a
        // campanha, não "limite atingido". A repetição não conta, não escolhe slug e não insere.
        if (idempotencia) {
          const usada = await tx.campanhaCadastroChave.findUnique({
            where: { tenant_id_chave: { tenant_id: tenantId, chave: idempotencia.chave } },
          })
          if (usada) {
            if (usada.hash_pedido !== idempotencia.hash) return { resultado: 'chave_em_conflito' } as const
            const existente = await idempotencia.buscar(tx, usada.campanha_id)
            if (!existente) throw new Error('Campanha da chave de criação não encontrada.')
            return { resultado: 'cadastrada', campanha: existente } as const
          }
        }

        // Fase 6D — a campanha nasce sempre em RASCUNHO, mas em trial o limite conta TOTAL cadastrado: sem esta
        // checagem criar/duplicar seria um jeito de contornar o limite (nunca dispara o bloqueio de "ativação").
        // Planos pagos continuam sem limite aqui (deveChecarLimiteCadastro(false, plano)).
        if (deveChecarLimiteCadastro(false, tenant.plano)) {
          const limite = await checarLimiteCampanhasAtivas(tenantId, planoEfetivoParaLimite(tenant), undefined, tx)
          if (limite) return { resultado: 'limite_atingido', motivo: limite } as const
        }

        const slug = await slugUnico(tenantId, gerarSlugBase(nomeInterno), undefined, tx)
        const campanha = await inserir(tx, slug)
        // Mesma transação do insert: ou ficam campanha e chave, ou nenhuma.
        if (idempotencia) {
          await tx.campanhaCadastroChave.create({
            data: { tenant_id: tenantId, chave: idempotencia.chave, hash_pedido: idempotencia.hash, campanha_id: (campanha as { id: string }).id },
          })
        }
        return { resultado: 'cadastrada', campanha } as const
      }, OPCOES_TRANSACAO)
    } catch (err) {
      if (tentativa < TENTATIVAS_SLUG && conflitoDeSlug(err)) continue
      throw err
    }
  }
}
