import { Prisma } from '@prisma/client'
import prisma from './prisma'
import { checarLimiteCampanhasAtivas, deveChecarLimiteCadastro, planoEfetivoParaLimite, TenantComPlano } from './tenantGuards'
import { gerarSlugBase, slugUnico } from './campanhaSlug'
import { ErroEdicaoConcorrente } from './edicaoConcorrente'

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
export const OPCOES_TRANSACAO = {
  isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
  maxWait: 10_000,
  timeout: 15_000,
}
const TENTATIVAS_SLUG = 2

// OPS-001 — limite de ESPERA pela aquisição do lock (não da transação inteira). O timeout de 15 s da transação só
// derruba a fila no cliente; no banco a sessão seguia aguardando o advisory lock. Com `lock_timeout` local à
// transação, o PostgreSQL aborta a espera (55P03) e a transação inteira sofre rollback: nada é gravado, a conexão
// volta ao pool e quem chamou recebe o mesmo erro genérico de sempre (500 — nunca sucesso falso), sem retry.
// Padrão 5 s: acima do pior caso medido de fila saudável (~3 s) e bem abaixo dos 15 s de `timeout`, deixando folga
// para contagem/slug/insert depois do lock. Configurável por CAMPANHA_LOCK_TIMEOUT_MS (inteiro, 500–10000 ms);
// valor inválido ou fora da faixa é ignorado (aviso no log) e vale o padrão — nunca sobe acima do timeout da tx.
export const LOCK_TIMEOUT_PADRAO_MS = 5_000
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

// Único ponto que adquire o lock por tenant (cadastro/duplicação e ativação). `set_config(..., true)` vale só
// para a transação corrente, não toca outras conexões nem o valor global; o valor anterior é restaurado logo após
// a aquisição para que as demais instruções da transação (contagem, slug, insert) não herdem o prazo do lock.
// Se a aquisição falhar a transação já está abortada e o valor local morre com o rollback.
export async function adquirirLockTenant(tx: Prisma.TransactionClient, tenantId: string, lockTimeoutMs: number = LOCK_TIMEOUT_MS): Promise<void> {
  const anterior = await tx.$queryRaw<Array<{ valor: string }>>`SELECT current_setting('lock_timeout') AS valor`
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${`${lockTimeoutMs}ms`}, true)`
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${PREFIXO_LOCK + tenantId}, 0))`
  await tx.$executeRaw`SELECT set_config('lock_timeout', ${anterior[0]?.valor ?? '0'}, true)`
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

// `inserir` recebe a transação e o slug já escolhido e faz o insert (toda a árvore da campanha, num create aninhado).
export async function cadastrarCampanhaNoLimite<T>(
  tenantId: string,
  tenant: TenantComPlano,
  nomeInterno: string,
  inserir: (tx: Prisma.TransactionClient, slug: string) => Promise<T>,
): Promise<ResultadoCadastro<T>> {
  for (let tentativa = 1; ; tentativa++) {
    try {
      return await prisma.$transaction(async tx => {
        await adquirirLockTenant(tx, tenantId)

        // Fase 6D — a campanha nasce sempre em RASCUNHO, mas em trial o limite conta TOTAL cadastrado: sem esta
        // checagem criar/duplicar seria um jeito de contornar o limite (nunca dispara o bloqueio de "ativação").
        // Planos pagos continuam sem limite aqui (deveChecarLimiteCadastro(false, plano)).
        if (deveChecarLimiteCadastro(false, tenant.plano)) {
          const limite = await checarLimiteCampanhasAtivas(tenantId, planoEfetivoParaLimite(tenant), undefined, tx)
          if (limite) return { resultado: 'limite_atingido', motivo: limite } as const
        }

        const slug = await slugUnico(tenantId, gerarSlugBase(nomeInterno), undefined, tx)
        return { resultado: 'cadastrada', campanha: await inserir(tx, slug) } as const
      }, OPCOES_TRANSACAO)
    } catch (err) {
      if (tentativa < TENTATIVAS_SLUG && conflitoDeSlug(err)) continue
      throw err
    }
  }
}
