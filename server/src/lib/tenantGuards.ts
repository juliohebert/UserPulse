import { Plano, Prisma, Tenant } from '@prisma/client'
import prisma from './prisma'
import { downgradeAgendamentoCompleto } from '../services/asaasClient'
import { condicaoConvitePendente } from './convites'
import { tenantIdDaCapacidade } from './onboardingInterno'

// ─── Fase 2 do widget multi-tenant: resolução de tenant por public_key ──────
// Usado só pelas rotas públicas do widget (widget.ts), nunca pelo admin
// (que já resolve tenant via sessão em requireAdminAuth.ts).

export type ResolucaoTenantPublico =
  | { ok: true; tenantId: string; reguaFeedbackOptin: boolean; interno?: boolean } // interno: só via capacidade do onboarding (SELF-03A)
  | { ok: false }

// Decisão pura (sem banco) de se um tenant já resolvido pode atender uma
// requisição pública do widget — extraída à parte só pra poder ser testada
// direto (mesmo padrão de motivoBloqueioEscrita abaixo), sem precisar de
// Prisma/banco no teste. EXPIRED não bloqueia leitura/tracking pública (só
// criação/ativação no admin, ver motivoBloqueioAtivacao) — só SUSPENDED/
// CANCELED encerram o widget de verdade, mesmo raciocínio de
// motivoBloqueioEscrita. tenant nulo (public_key não encontrada) nunca
// tem acesso, obviamente.
export function tenantPublicoPermiteAcesso(tenant: Pick<Tenant, 'status'> | null): boolean {
  if (!tenant) return false
  return tenant.status !== 'SUSPENDED' && tenant.status !== 'CANCELED'
}

// SELF-03A — decisão pura: o tenant marcado como onboarding interno NUNCA atende o caminho externo (public_key), com flag ligada
// ou desligada; e o caminho interno só atende tenant marcado. Reaproveita o bloqueio SUSPENDED/CANCELED de sempre.
export function decidirAcessoPublico(tenant: Pick<Tenant, 'status' | 'onboarding_interno'> | null, caminhoInterno: boolean): boolean {
  if (!tenantPublicoPermiteAcesso(tenant)) return false
  return (tenant!.onboarding_interno === true) === caminhoInterno
}

// Recebe a public_key enviada pelo widget (query string ou body, sempre uma
// string opcional/não confiável — daí o `unknown`) e resolve pra um tenant_id
// utilizável nas queries públicas. Nunca lança, nunca diferencia pro caller
// POR QUE falhou (public_key ausente/inexistente vs. tenant suspenso/
// cancelado) — quem chama sempre trata `ok:false` como "não encontrado" (404
// genérico), pra nunca revelar se uma public_key existe mas está bloqueada.
//
// Correção — o fallback temporário pro tenant Quark quando public_key vinha
// ausente foi removido: misturava dados de tenants diferentes (qualquer
// embed sem public_key enxergava campanhas do Quark). Agora public_key
// ausente/inválida nunca resolve tenant nenhum.
export async function resolverTenantPublico(publicKeyBruta: unknown): Promise<ResolucaoTenantPublico> {
  // SELF-03A: caminho INTERNO — só o middleware autenticado de /api/onboarding/widget cria esta capacidade (objeto com símbolo
  // privado, impossível via query/JSON). Resolve por id e exige o tenant marcado; o caminho externo abaixo não ganha consulta.
  const tenantIdInterno = tenantIdDaCapacidade(publicKeyBruta)
  if (tenantIdInterno) {
    const interno = await prisma.tenant.findUnique({ where: { id: tenantIdInterno } })
    if (!interno || !decidirAcessoPublico(interno, true)) return { ok: false }
    return { ok: true, tenantId: interno.id, reguaFeedbackOptin: false, interno: true }
  }

  const publicKey = typeof publicKeyBruta === 'string' ? publicKeyBruta.trim() : ''
  if (!publicKey) return { ok: false }

  const tenant = await prisma.tenant.findUnique({ where: { public_key: publicKey } })
  if (!decidirAcessoPublico(tenant, false)) return { ok: false }

  return { ok: true, tenantId: tenant!.id, reguaFeedbackOptin: tenant!.regua_feedback_optin === true }
}

// Helpers de escopo/limite de tenant, usados pelos controllers admin
// (campanhas/tours/jornadas/catalogoTelas/aparenciaWidget) antes de qualquer
// escrita.

// Correção pós-revisão (Fase 8B — capacidade futura) — ganhou plano_downgrade
// (a RELATION, não só o plano_downgrade_id escalar já presente em `Tenant`)
// pra planoEfetivoParaLimite conseguir combinar os limites sem consulta
// extra: requireAdminAuth.ts já inclui essa relation no mesmo SELECT que
// monta req.adminUser.tenant, então todo call site que hoje usa
// TenantComPlano ganha o campo de graça.
export type TenantComPlano = Tenant & { plano: Plano | null; plano_downgrade: Plano | null }

// Campos que toda decisão comercial (bloqueio de escrita, banner do painel)
// precisa — subconjunto de Tenant, mesmo padrão de Pick<> já usado no resto
// deste arquivo. `trial_fim`/`licenca_fim` entram aqui pela primeira vez:
// até agora só `status` era considerado, então um TRIAL com `trial_fim` no
// passado (ou ACTIVE com `licenca_fim` no passado) nunca era bloqueado — só
// era bloqueado depois de alguém trocar o status manualmente pra EXPIRED no
// painel. Ver obterSituacaoComercialTenant.
type TenantParaSituacao = Pick<Tenant, 'status' | 'trial_fim' | 'licenca_fim'> & {
  cancelamento_confirmado_em?: Date | null
}

export const MENSAGEM_ASSINATURA_ENCERRADA = 'Sua assinatura foi cancelada e o período pago terminou. Fale com o suporte para voltar a usar o UserPulse.'

// PGT-03B — cancelamento comprovado: o período pago vale até o fim do dia civil
// (Brasília) exibido ao cliente.
function venceuLicenca(tenant: TenantParaSituacao, agora: Date): boolean {
  if (!tenant.licenca_fim) return false
  const fim = tenant.cancelamento_confirmado_em
    ? new Date(`${tenant.licenca_fim.toISOString().slice(0, 10)}T23:59:59.999-03:00`)
    : tenant.licenca_fim
  return fim.getTime() < agora.getTime()
}

// Mesmos 6 valores já usados por classificarSituacao em
// web/src/pages/admin/Tenants.tsx (lá é só pra filtrar/exibir a lista de
// clientes pro super admin; aqui é a versão que efetivamente decide
// bloqueio de escrita e o banner exibido pro próprio cliente logado).
export type SituacaoComercialTenant =
  | 'trial_ativo'
  | 'trial_vencido'
  | 'licenca_ativa'
  | 'licenca_vencida'
  | 'suspenso'
  | 'cancelado'

// Decisão pura (sem banco), testável isoladamente — nunca muda `status` no
// banco por conta própria (a tarefa pediu explicitamente pra calcular em
// runtime, não migrar dados pra EXPIRED automaticamente). `agora` é
// injetável só pros testes (mesmo padrão de avaliarReexibicaoPorDias em
// controllers/widget.ts) — em produção sempre usa o Date atual via default.
//
// EXPIRED (status setado manualmente pelo super admin, ou por uma futura
// rotina) sempre conta como vencido, independente das datas — dobra pra
// 'licenca_vencida' se o tenant já teve licença paga (licenca_fim
// preenchido) ou 'trial_vencido' caso contrário, mesmo critério de
// classificarSituacao no front.
export function obterSituacaoComercialTenant(
  tenant: TenantParaSituacao,
  agora: Date = new Date()
): SituacaoComercialTenant {
  if (tenant.status === 'SUSPENDED') return 'suspenso'
  if (tenant.status === 'CANCELED') return 'cancelado'

  const venceu = (data: Date | null) => data != null && data.getTime() < agora.getTime()

  if (tenant.status === 'TRIAL') return venceu(tenant.trial_fim) ? 'trial_vencido' : 'trial_ativo'
  if (tenant.status === 'ACTIVE') return venceuLicenca(tenant, agora) ? 'licenca_vencida' : 'licenca_ativa'
  // EXPIRED
  return tenant.licenca_fim ? 'licenca_vencida' : 'trial_vencido'
}

const MOTIVO_POR_SITUACAO: Record<Exclude<SituacaoComercialTenant, 'trial_ativo' | 'licenca_ativa'>, string> = {
  trial_vencido: 'Período de teste grátis vencido. Entre em contato para ativar sua licença.',
  licenca_vencida: 'Licença vencida. Entre em contato para regularizar o acesso.',
  suspenso: 'Conta suspensa. Entre em contato com o suporte para reativar.',
  cancelado: 'Conta cancelada. Entre em contato com o suporte para reativar.',
}

// Bloqueia QUALQUER escrita (create/update/delete) — usado por todos os
// controllers admin de dados operacionais. Cobre os 4 estados "vencidos":
// trial expirado, licença paga expirada, suspenso e cancelado — todos
// tratados como bloqueio total de escrita, leitura continua liberada (ver
// cada controller: só as rotas de escrita chamam isto, GET nunca chama).
//
// Fase 7 — exceção: licença paga vencida DENTRO da janela de tolerância
// (ver situacaoAdimplenciaTenant, mais abaixo) não bloqueia escrita —
// assinatura inadimplente continua com acesso operacional normal pelos
// primeiros TOLERANCIA_INADIMPLENCIA_DIAS dias. trial_vencido/suspenso/
// cancelado nunca têm tolerância — bloqueiam imediatamente, sem mudança.
export function motivoBloqueioEscrita(tenant: TenantParaSituacao, agora: Date = new Date()): string | null {
  const situacao = obterSituacaoComercialTenant(tenant, agora)
  if (situacao === 'trial_ativo' || situacao === 'licenca_ativa') return null
  if (situacao === 'licenca_vencida' && situacaoAdimplenciaTenant(tenant, agora) === 'tolerancia') return null
  if (situacao === 'licenca_vencida' && tenant.cancelamento_confirmado_em) return MENSAGEM_ASSINATURA_ENCERRADA
  return MOTIVO_POR_SITUACAO[situacao]
}

// Antes bloqueava só EXPIRED aqui, à parte (edição/inativação de conteúdo
// já existente continuava liberada nesse status, só criação/ativação era
// barrada) — agora motivoBloqueioEscrita já cobre TRIAL/ACTIVE vencidos e
// EXPIRED de forma unificada (todo mundo vencido bloqueia escrita inteira,
// não só ativação), então esta função vira um alias explícito. Mantida
// (em vez de removida) pra não mexer nos ~10 call sites que já chamam
// motivoBloqueioAtivacao logo depois de motivoBloqueioEscrita dentro do
// bloco `if (ativoBool)` (ver controllers/campanhas.ts, tours.ts,
// jornadas.ts) — essa chamada nunca mais encontra nada que a de cima já não
// tenha barrado antes, mas trocar isso é refactor fora do pedido aqui.
export function motivoBloqueioAtivacao(tenant: TenantParaSituacao, agora: Date = new Date()): string | null {
  return motivoBloqueioEscrita(tenant, agora)
}

// Decisão pura da checagem de limite "X ativos simultâneos" (campanhas,
// tours, jornadas) — separada da consulta ao banco (cada checarLimite*
// abaixo só busca o `total` e delega a decisão pra cá) só pra poder ser
// testada sem Prisma, mesmo padrão de motivoBloqueioEscrita/
// obterSituacaoComercialTenant acima. `limite` nulo/undefined = sem limite
// (mesmo padrão de "limite nulo = ilimitado" já usado em todos os campos
// limite_* do Plano) — permite operar num tenant que ainda não tem plano
// definido (ex.: recém-criado, aguardando contratação) ou cujo plano não
// restringe aquele recurso. Zero NÃO é ilimitado: significa nenhuma vaga (mesma
// leitura de avaliarEncaixeLimitesDowngrade).
function excedeuLimite(limite: number | null | undefined, total: number): boolean {
  return limite != null && total >= limite
}

export function motivoLimiteAtivosAtingido(limite: number | null | undefined, total: number, rotulo: string): string | null {
  if (!excedeuLimite(limite, total)) return null
  return `Limite de ${limite} ${rotulo} do plano atingido.`
}

// Fase 6D — mensagem do limite de trial, quando o TOTAL cadastrado (ativo ou
// não, ver checarLimite*Ativas abaixo) já bateu no limite do plano — texto
// próprio (não reaproveita motivoLimiteAtivosAtingido, que fala de "ativas")
// pedido explicitamente pela tarefa. `entidadeSingular` já resolve
// singular/plural aqui dentro (limite=1 → singular), pra não duplicar essa
// regrinha nos 3 call sites abaixo.
export function motivoLimiteTrialAtingido(limite: number | null | undefined, total: number, entidadeSingular: string): string | null {
  if (!excedeuLimite(limite, total)) return null
  const entidade = limite === 1 ? entidadeSingular : `${entidadeSingular}s`
  return `Limite do teste grátis atingido. Seu plano permite até ${limite} ${entidade} durante o período gratuito.`
}

// `excluirId` desconsidera o próprio registro da contagem — usado só ao
// REATIVAR um item já existente (ver controllers/campanhas.ts, atualizar):
// sem isso, o item sendo reativado contaria contra si mesmo no modo trial
// (que conta TOTAL, não só ativos) e bloquearia uma reativação que não cria
// linha nenhuma. Nunca usado na criação (o registro ainda não existe).
//
// Fase 6D — em plano de trial (eh_plano_trial=true), o limite passa a valer
// pro TOTAL cadastrado (ativo ou inativo), não só ativos — sem isso, dava
// pra contornar o limite exibido ("1 tour", "1 jornada"...) criando vários
// itens inativos e alternando qual fica ativo. Planos pagos continuam
// exatamente como antes (só conta ativos). Ver deveChecarLimiteCadastro
// abaixo pra quando essa checagem entra em jogo na criação.
// `db` (BUG-001) permite contar dentro de uma transação já aberta, em vez de pedir outra conexão ao pool.
export async function checarLimiteCampanhasAtivas(tenantId: string, plano: Plano | null, excluirId?: string, db: Pick<Prisma.TransactionClient, 'campanha'> = prisma): Promise<string | null> {
  if (plano?.limite_campanhas_ativas == null) return null
  const excluir = excluirId ? { id: { not: excluirId } } : {}
  if (plano.eh_plano_trial) {
    const total = await db.campanha.count({ where: { tenant_id: tenantId, ...excluir } })
    return motivoLimiteTrialAtingido(plano.limite_campanhas_ativas, total, 'campanha')
  }
  // Fase 1 dos 3 status — conta por `status: 'ATIVA'` (fonte única de
  // verdade), nunca por `ativo` (mantido só por compatibilidade de deploy).
  const total = await db.campanha.count({ where: { tenant_id: tenantId, status: 'ATIVA', ...excluir } })
  return motivoLimiteAtivosAtingido(plano.limite_campanhas_ativas, total, 'campanha(s) ativa(s)')
}

export async function checarLimiteToursAtivos(tenantId: string, plano: Plano | null, excluirId?: string, db: Pick<Prisma.TransactionClient, 'tourGuiado'> = prisma): Promise<string | null> {
  if (plano?.limite_tours_ativos == null) return null
  const excluir = excluirId ? { id: { not: excluirId } } : {}
  if (plano.eh_plano_trial) {
    const total = await db.tourGuiado.count({ where: { tenant_id: tenantId, ...excluir } })
    return motivoLimiteTrialAtingido(plano.limite_tours_ativos, total, 'tour')
  }
  const total = await db.tourGuiado.count({ where: { tenant_id: tenantId, ativo: true, ...excluir } })
  return motivoLimiteAtivosAtingido(plano.limite_tours_ativos, total, 'tour(s) ativo(s)')
}

// Fase 6A (fundação do trial) — mesmo padrão de checarLimiteCampanhasAtivas/
// checarLimiteToursAtivos acima, agora pra jornadas (antes só tinham o gate
// booleano permite_jornadas, sem nenhuma contagem de ativas simultâneas).
export async function checarLimiteJornadasAtivas(tenantId: string, plano: Plano | null, excluirId?: string, db: Pick<Prisma.TransactionClient, 'jornada'> = prisma): Promise<string | null> {
  if (plano?.limite_jornadas_ativas == null) return null
  const excluir = excluirId ? { id: { not: excluirId } } : {}
  if (plano.eh_plano_trial) {
    const total = await db.jornada.count({ where: { tenant_id: tenantId, ...excluir } })
    return motivoLimiteTrialAtingido(plano.limite_jornadas_ativas, total, 'jornada')
  }
  const total = await db.jornada.count({ where: { tenant_id: tenantId, ativo: true, ...excluir } })
  return motivoLimiteAtivosAtingido(plano.limite_jornadas_ativas, total, 'jornada(s) ativa(s)')
}

// Fase 6D — decide SE a checagem de limite precisa rodar numa criação: em
// plano de trial, sempre (o limite é sobre o TOTAL cadastrado, então até uma
// criação com ativo:false conta); em plano pago (ou sem plano), só quando o
// novo registro nasce ativo (comportamento já existente, inalterado — uma
// campanha/tour/jornada inativa nunca esbarrava no limite de ativos). Usada
// tanto nos criar() quanto em duplicar()/importar() (que sempre criam
// ativo:false — nesses, `ativo` é sempre `false` na chamada).
export function deveChecarLimiteCadastro(ativo: boolean, plano: Plano | null): boolean {
  return ativo || plano?.eh_plano_trial === true
}

// Capacidade de acessos na Gestão SaaS (ver criarAcesso/atualizarAcesso em
// adminTenants.ts): só criação e reativação consomem vaga. Mesma contagem do
// self-service (ativos + convites pendentes), com a mensagem HTTP própria.
// Chamar com o `tx` de comLockDeCapacidade.
export async function checarLimiteUsuariosAdmin(
  tenantId: string,
  plano: Plano | null,
  db: Prisma.TransactionClient | typeof prisma = prisma
): Promise<string | null> {
  if (plano?.limite_usuarios_admin == null) return null
  const total = await contarUsoAcessos(tenantId, db)
  if (total >= plano.limite_usuarios_admin) {
    return `Limite de ${plano.limite_usuarios_admin} usuário(s) admin do plano atingido.`
  }
  return null
}

// Uso de acessos do tenant, comum ao self-service (controllers/usuarios.ts) e
// à Gestão SaaS (checarLimiteUsuariosAdmin acima). A "vaga" é consumida tanto por um AdminUser já
// ativo quanto por um convite ainda pendente (aceito_em/cancelado_em null,
// não expirado — ver condicaoConvitePendente em lib/convites.ts) — sem
// contar convites pendentes, dava pra estourar o limite do plano mandando
// vários convites de uma vez, todos aceitos ao mesmo tempo depois.
// `db` é injetável (default o client global) — quando chamada de dentro de
// comLockDeCapacidade, o caller passa o `tx` da transaction em vez do
// client global, pra contar dentro do MESMO lock que protege a escrita
// (ver comentário de comLockDeCapacidade acima: contar fora da transaction
// que escreve não serializa nada). `excluirConviteId` desconsidera um
// convite específico da contagem de pendentes — usado só pelo reenvio
// (POST /usuarios/convites/:id/reenviar, ver controllers/usuarios.ts):
// um convite AINDA pendente (não expirado) já consome sua vaga hoje, então
// reenviar (só trocar token/prazo, sem criar vaga nova) não pode ser
// barrado por causa da própria vaga que ele já ocupa — mesmo raciocínio de
// excluirId em checarLimiteCampanhasAtivas/checarLimiteToursAtivos acima,
// aplicado aqui a convite em vez de campanha/tour.
export async function contarUsoAcessos(
  tenantId: string,
  db: Prisma.TransactionClient | typeof prisma = prisma,
  excluirConviteId?: string
): Promise<number> {
  const [ativos, convitesPendentes] = await Promise.all([
    db.adminUser.count({ where: { tenant_id: tenantId, ativo: true } }),
    db.conviteUsuario.count({
      where: { tenant_id: tenantId, ...condicaoConvitePendente(), ...(excluirConviteId ? { id: { not: excluirConviteId } } : {}) },
    }),
  ])
  return ativos + convitesPendentes
}

// Decisão de capacidade pro fluxo self-service (ver controllers/usuarios.ts);
// a Gestão SaaS usa checarLimiteUsuariosAdmin, acima. limite nulo/undefined = sem limite, mesma convenção do resto
// deste arquivo.
export async function checarLimiteAcessosComConvites(
  tenantId: string,
  plano: Plano | null,
  db: Prisma.TransactionClient | typeof prisma = prisma,
  excluirConviteId?: string
): Promise<string | null> {
  if (plano?.limite_usuarios_admin == null) return null
  const total = await contarUsoAcessos(tenantId, db, excluirConviteId)
  // Reaproveita motivoLimiteAtivosAtingido (decisão pura já testada em
  // tenantGuards.test.ts) — nunca uma segunda implementação da mesma
  // comparação `total >= limite`.
  return motivoLimiteAtivosAtingido(plano.limite_usuarios_admin, total, 'acesso(s)')
}

// Lock de capacidade reutilizável pro fluxo self-service de convite (ver
// controllers/usuarios.ts) — sem isto, duas requisições concorrentes (dois
// convites simultâneos, ou um convite e uma reativação ao mesmo tempo)
// poderiam checar checarLimiteAcessosComConvites ANTES uma da outra, ambas
// verem "ainda cabe" e as duas escreverem, estourando o limite do plano
// (race condition clássica de check-then-act). `SELECT ... FOR UPDATE` na
// linha do tenant serializa qualquer chamada concorrente que passe por
// aqui — a segunda só entra na callback depois que a primeira transaction
// inteira (checagem + escrita) já commitou. Nunca checar capacidade fora
// da transaction que faz a escrita correspondente, ou o lock não protege
// nada.
export async function comLockDeCapacidade<T>(tenantId: string, cb: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> {
  return prisma.$transaction(async tx => {
    await tx.$queryRaw`SELECT id FROM tenants WHERE id = ${tenantId} FOR UPDATE`
    return cb(tx)
  })
}

// ─── Fase 8B (fundação) — capacidade efetiva durante downgrade agendado ────
// Growth (50 campanhas) com downgrade agendado pra Starter (10): até a
// efetivação, o tenant CONTINUA com as funcionalidades de Growth (gates
// booleanos como permite_tours/permite_jornadas nunca antecipam o plano
// futuro — ver motivoRecursoNaoPermitido abaixo, sempre lido do plano
// ATUAL), mas a CAPACIDADE numérica já passa a valer o menor dos dois
// limites — sem isso, o tenant poderia criar até 50 campanhas sabendo que
// só 10 vão caber quando o downgrade efetivar, empurrando o problema pra
// depois (regra explícita da tarefa: nunca excluir/desativar recursos
// existentes, então é melhor nunca deixar passar de 10 do que ter que
// resolver depois).
//
// null = "sem limite" em todo o resto deste arquivo — aqui null também
// precisa significar "não restringe" na hora de comparar (não "menor que
// qualquer número"), daí o tratamento explícito abaixo em vez de um
// Math.min ingênuo (Math.min(50, null) trataria null como 0).
export function menorLimite(a: number | null | undefined, b: number | null | undefined): number | null {
  if (a == null) return b ?? null
  if (b == null) return a
  return Math.min(a, b)
}

// checarLimiteCampanhasAtivas/checarLimiteToursAtivos/checarLimiteJornadasAtivas/
// checarLimiteUsuariosAdmin acima continuam INALTERADAS — recebem um
// `Plano | null` solto e não sabem (nem precisam saber) de onde ele veio.
// Esta função só decide QUAL plano passar pra elas: o atual, combinado com
// o de downgrade quando existir um agendado. Só os 4 campos de limite
// NUMÉRICO são combinados — todo o resto (incluindo permite_tours/
// permite_jornadas) vem inalterado do plano atual, via spread.
//
// Correção pós-revisão — antes, a mera EXISTÊNCIA de plano_downgrade já
// ativava a combinação. Isso é errado: durante o POST /billing/downgrade, o
// Asaas já pode ter sido reprecificado com plano_downgrade_id setado, mas
// downgrade_valor_origem ainda null (claim TÉCNICO incompleto, ver
// classificarClaimDowngrade em asaasClient.ts) — nesse meio-tempo o tenant
// precisa continuar com a capacidade INTEIRA do plano atual. downgradeAgendamentoCompleto
// (mesma função usada por cancelarDowngrade/o scheduler — nunca uma segunda
// definição de "o que é um agendamento completo") é a ÚNICA fonte de
// verdade pra decidir se os limites futuros já entram em vigor.
export function planoEfetivoParaLimite(tenant: {
  plano: Plano | null
  plano_downgrade: Plano | null
  plano_downgrade_id: string | null
  downgrade_efetivar_em: Date | null
  downgrade_valor_origem: Prisma.Decimal | number | string | null
  downgrade_valor_destino: Prisma.Decimal | number | string | null
}): Plano | null {
  if (!tenant.plano || !tenant.plano_downgrade) return tenant.plano
  if (!downgradeAgendamentoCompleto(tenant)) return tenant.plano
  return {
    ...tenant.plano,
    limite_campanhas_ativas: menorLimite(tenant.plano.limite_campanhas_ativas, tenant.plano_downgrade.limite_campanhas_ativas),
    limite_tours_ativos: menorLimite(tenant.plano.limite_tours_ativos, tenant.plano_downgrade.limite_tours_ativos),
    limite_jornadas_ativas: menorLimite(tenant.plano.limite_jornadas_ativas, tenant.plano_downgrade.limite_jornadas_ativas),
    limite_usuarios_admin: menorLimite(tenant.plano.limite_usuarios_admin, tenant.plano_downgrade.limite_usuarios_admin),
  }
}

// Plano efetivo relido no `tx` de comLockDeCapacidade: o tenant da sessão pode
// estar desatualizado (troca de plano ou downgrade agendado após a autenticação).
export async function planoEfetivoSobLock(tx: Prisma.TransactionClient, tenantId: string): Promise<Plano | null> {
  const tenant = await tx.tenant.findUniqueOrThrow({ where: { id: tenantId }, include: { plano: true, plano_downgrade: true } })
  return planoEfetivoParaLimite(tenant)
}

export interface UsoRecursosTenant {
  campanhas: number
  tours: number
  jornadas: number
  admins: number
}

// Contagem de uso ATUAL — mesmos critérios de checarLimiteCampanhasAtivas/
// checarLimiteToursAtivos/checarLimiteJornadasAtivas/checarLimiteUsuariosAdmin
// acima (downgrade só se aplica a tenant já pago, nunca em trial, então o
// branch eh_plano_trial daquelas funções não entra aqui). Campanha usa
// `status: 'ATIVA'` (Fase 1 dos 3 status — fonte única de verdade); Tour/
// Jornada/AdminUser continuam em `ativo:true` (fora do escopo desta fase).
// Só a contagem em si — a decisão de encaixe fica em
// avaliarEncaixeLimitesDowngrade (pura, testável sem banco).
export async function contarUsoRecursosAtivos(tenantId: string): Promise<UsoRecursosTenant> {
  const [campanhas, tours, jornadas, admins] = await Promise.all([
    prisma.campanha.count({ where: { tenant_id: tenantId, status: 'ATIVA' } }),
    prisma.tourGuiado.count({ where: { tenant_id: tenantId, ativo: true } }),
    prisma.jornada.count({ where: { tenant_id: tenantId, ativo: true } }),
    prisma.adminUser.count({ where: { tenant_id: tenantId, ativo: true } }),
  ])
  return { campanhas, tours, jornadas, admins }
}

export interface RecursoIncompativelDowngrade {
  recurso: string
  usoAtual: number
  limiteDestino: number
  excedente: number
}

// Fase 8B (fundação) — "cabe no plano destino?" pra downgrade, DIFERENTE de
// checarLimite*Ativas acima: aquelas respondem "posso criar mais UM?" via
// `total >= limite` (bloqueia no próprio limite, sem sobrar vaga pro novo
// item); aqui a pergunta é "meu uso ATUAL excede o limite?" —
// `usoAtual > limiteDestino` (== cabe perfeitamente, nada a bloquear; só
// excede se for estritamente maior). Usar a mesma comparação `>=` daquelas
// funções aqui bloquearia por engano um tenant com uso exatamente igual ao
// limite destino. limite_eventos_mes/permite_white_label ficam de fora de
// propósito — não têm enforcement hoje (ver checarLimite* acima, não
// existe checarLimiteEventosMes), nenhum enforcement novo é criado aqui.
export function avaliarEncaixeLimitesDowngrade(
  uso: UsoRecursosTenant,
  planoDestino: Pick<Plano, 'limite_campanhas_ativas' | 'limite_tours_ativos' | 'limite_jornadas_ativas' | 'limite_usuarios_admin'>
): RecursoIncompativelDowngrade[] {
  const candidatos: { recurso: string; usoAtual: number; limiteDestino: number | null }[] = [
    { recurso: 'campanhas', usoAtual: uso.campanhas, limiteDestino: planoDestino.limite_campanhas_ativas },
    { recurso: 'tours', usoAtual: uso.tours, limiteDestino: planoDestino.limite_tours_ativos },
    { recurso: 'jornadas', usoAtual: uso.jornadas, limiteDestino: planoDestino.limite_jornadas_ativas },
    { recurso: 'admins', usoAtual: uso.admins, limiteDestino: planoDestino.limite_usuarios_admin },
  ]
  return candidatos
    .filter((c): c is { recurso: string; usoAtual: number; limiteDestino: number } => c.limiteDestino != null && c.usoAtual > c.limiteDestino)
    .map((c) => ({ ...c, excedente: c.usoAtual - c.limiteDestino }))
}

// Sem plano vinculado = permite (mesmo raciocínio de limite nulo acima) —
// só bloqueia quando existe um plano explícito que desliga o recurso.
export function motivoRecursoNaoPermitido(plano: Plano | null, campo: 'permite_tours' | 'permite_jornadas'): string | null {
  if (!plano) return null
  if (!plano[campo]) {
    const nome = campo === 'permite_tours' ? 'Tours guiados' : 'Jornadas'
    return `${nome} não estão disponíveis no plano atual.`
  }
  return null
}

// ─── Fase 6A — fundação do trial (cadastro público ainda não existe) ────────
// A experiência de trial é única: deve existir exatamente 1 Plano com
// eh_plano_trial=true em uso normal — 0 (ninguém configurado) ou mais de 1
// (ambíguo, qual usar?) nunca são resolvidos arbitrariamente (ex.: "pega o
// primeiro"), porque isso esconderia um erro de configuração atrás de um
// comportamento que parece funcionar. Decisão pura (sem banco) — o caller
// (futuro endpoint de cadastro público) busca os planos com
// `prisma.plano.findMany({ where: { eh_plano_trial: true } })` e passa o
// resultado pra cá.
export type ResolucaoPlanoTrial =
  | { ok: true; plano: Pick<Plano, 'id' | 'trial_dias'> }
  | { ok: false; motivo: string }

export function resolverPlanoTrial(planosMarcados: Pick<Plano, 'id' | 'trial_dias'>[]): ResolucaoPlanoTrial {
  if (planosMarcados.length === 0) {
    return { ok: false, motivo: 'Nenhum plano está marcado como plano de trial (eh_plano_trial=true) — configure um antes de liberar o cadastro público.' }
  }
  if (planosMarcados.length > 1) {
    return { ok: false, motivo: `Mais de um plano está marcado como plano de trial (${planosMarcados.length}) — configuração ambígua, corrija antes de liberar o cadastro público.` }
  }
  return { ok: true, plano: planosMarcados[0]! }
}

// Duração efetiva do trial em dias — plano.trial_dias tem prioridade; null/
// undefined cai no default de 14 (mesmo valor já usado por seedAdmin.ts para
// o bootstrap manual). Decisão pura separada de resolverPlanoTrial porque o
// default só faz sentido depois que já se sabe qual plano é o de trial.
// trial_dias <=0 é configuração inválida (nunca um trial de duração zero ou
// negativa) — mesmo padrão de retorno de resolverPlanoTrial acima
// ({ok:false, motivo}), não lança exceção. Sem teto máximo de propósito
// (não pedido, não inventar limite arbitrário).
export const TRIAL_DIAS_PADRAO = 14

export type ResolucaoDuracaoTrialDias =
  | { ok: true; dias: number }
  | { ok: false; motivo: string }

export function resolverDuracaoTrialDias(planoTrialDias: number | null | undefined): ResolucaoDuracaoTrialDias {
  if (planoTrialDias == null) return { ok: true, dias: TRIAL_DIAS_PADRAO }
  if (planoTrialDias <= 0) {
    return { ok: false, motivo: `trial_dias inválido (${planoTrialDias}) — deve ser um número de dias positivo.` }
  }
  return { ok: true, dias: planoTrialDias }
}

// ─── Fase 6C — expiração dinâmica do trial + bloqueio operacional ───────────
// Nada disto é persistido (sem contador diário no banco, sem cron) — sempre
// recalculado em runtime a partir de trial_fim, mesmo espírito de
// obterSituacaoComercialTenant acima.

const DIA_MS = 24 * 60 * 60 * 1000

// Dias restantes de trial, arredondado pra cima: qualquer fração de dia
// (inclusive menos de 24h) conta como 1 dia inteiro. Nunca negativo — uma
// vez vencido (ms <= 0), sempre 0. null quando o tenant não tem trial_fim
// definido (trial sem prazo, nunca vence sozinho — mesmo caso já tratado em
// obterSituacaoComercialTenant, que devolve trial_ativo nesta situação).
// Não recalcula a fronteira de vencimento em si (isso continua sendo
// exclusivamente obterSituacaoComercialTenant, "< estrito" — ver teste
// "trial_fim exatamente agora ainda não venceu"); esta função só traduz o
// tempo restante em dias pra exibição, e no instante exato do vencimento
// (ms=0) devolve 0 mesmo com a situação ainda sendo trial_ativo por 1ms —
// diferença sem efeito prático (front nunca observa esse instante exato).
export function diasRestantesTrial(trialFim: Date | null, agora: Date = new Date()): number | null {
  if (trialFim == null) return null
  const ms = trialFim.getTime() - agora.getTime()
  if (ms <= 0) return 0
  return Math.ceil(ms / DIA_MS)
}

// Mensagem estável usada pelo 403 de requireAcessoOperacional (ver
// middleware/requireAcessoOperacional.ts) — null quando o tenant pode
// operar normalmente. Só bloqueia por TRIAL vencido; licença paga vencida/
// suspenso/cancelado continuam exclusivamente sob motivoBloqueioEscrita
// (bloqueio só de escrita, não de uso operacional inteiro) — regra
// explícita da tarefa: não alterar o comportamento já existente desses três
// estados, só endurecer o de trial vencido (que hoje só bloqueava escrita,
// igual aos outros três).
export function motivoBloqueioOperacionalTrial(tenant: TenantParaSituacao, agora: Date = new Date()): string | null {
  if (obterSituacaoComercialTenant(tenant, agora) !== 'trial_vencido') return null
  return 'Seu teste grátis terminou. Escolha um plano para continuar usando o UserPulse.'
}

// ─── Fase 7 — tolerância de inadimplência (assinatura paga vencida) ────────
// Reaproveita obterSituacaoComercialTenant/licenca_fim (já era a data de
// vencimento da cobrança em vigor — ver calcularAtualizacaoTenant em
// services/asaasClient.ts: pagamento_confirmado grava licenca_fim =
// próximo vencimento, e pagamento_vencido explicitamente NÃO mexe em
// licenca_fim, deixando o bloqueio por data cuidar disso sozinho) — nenhum
// campo novo de "data de vencimento da cobrança pendente" foi criado, essa
// informação já existia. Nada disto é persistido (sem cron, sem contador
// gravado) — sempre recalculado em runtime a partir de licenca_fim, mesmo
// espírito de diasRestantesTrial acima. Só se aplica quando a situação já é
// 'licenca_vencida' (nunca confunde com trial_vencido/suspenso/cancelado,
// que têm suas próprias regras, sem tolerância).
export const TOLERANCIA_INADIMPLENCIA_DIAS = 5

export type SituacaoAdimplencia = 'em_dia' | 'tolerancia' | 'tolerancia_expirada'

function limiteToleranciaInadimplencia(licencaFim: Date): Date {
  return new Date(licencaFim.getTime() + TOLERANCIA_INADIMPLENCIA_DIAS * DIA_MS)
}

// 'em_dia' cobre tanto "nunca esteve vencido" quanto trial/suspenso/
// cancelado (fora do domínio desta função) — só quem chega a
// 'licenca_vencida' (ACTIVE ou EXPIRED com licenca_fim setado, ver
// obterSituacaoComercialTenant) pode virar 'tolerancia'/'tolerancia_expirada'.
// Comparação com "<=" no limite (não "<") de propósito — cobrança vencida
// há EXATAMENTE TOLERANCIA_INADIMPLENCIA_DIAS dias ainda conta como dentro
// da tolerância (regra explícita da tarefa: "vencida há <= 5 dias").
export function situacaoAdimplenciaTenant(tenant: TenantParaSituacao, agora: Date = new Date()): SituacaoAdimplencia {
  if (obterSituacaoComercialTenant(tenant, agora) !== 'licenca_vencida') return 'em_dia'
  // Saída voluntária não é inadimplência: não há tolerância além do período pago.
  if (tenant.cancelamento_confirmado_em) return 'tolerancia_expirada'
  const limite = limiteToleranciaInadimplencia(tenant.licenca_fim!)
  return limite.getTime() >= agora.getTime() ? 'tolerancia' : 'tolerancia_expirada'
}

// Dias restantes de tolerância, arredondado pra cima (mesmo padrão de
// diasRestantesTrial) — pra exibição ("Você tem X dias para regularizar").
// null quando não está em 'licenca_vencida' (não aplicável). 0 só no
// instante exato em que a tolerância expira (mesma borda documentada em
// diasRestantesTrial) — sem efeito prático, o front nunca observa esse
// instante.
export function diasRestantesTolerancia(tenant: TenantParaSituacao, agora: Date = new Date()): number | null {
  if (obterSituacaoComercialTenant(tenant, agora) !== 'licenca_vencida') return null
  if (tenant.cancelamento_confirmado_em) return 0
  const limite = limiteToleranciaInadimplencia(tenant.licenca_fim!)
  const ms = limite.getTime() - agora.getTime()
  if (ms <= 0) return 0
  return Math.ceil(ms / DIA_MS)
}

// Mensagem estável usada pelo 403 de requireAcessoOperacional — mesmo
// padrão de motivoBloqueioOperacionalTrial, agora pra inadimplência que já
// passou da tolerância. Antes da tolerância expirar, motivoBloqueioEscrita
// já libera escrita normalmente (ver acima) — este bloqueio operacional
// (leitura incluída) só entra em jogo depois, e nunca antes.
export function motivoBloqueioOperacionalInadimplencia(tenant: TenantParaSituacao, agora: Date = new Date()): string | null {
  if (situacaoAdimplenciaTenant(tenant, agora) !== 'tolerancia_expirada') return null
  if (tenant.cancelamento_confirmado_em) return MENSAGEM_ASSINATURA_ENCERRADA
  return 'Sua assinatura está com pagamento pendente. Regularize para continuar usando o UserPulse.'
}
