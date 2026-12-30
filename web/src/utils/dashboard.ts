import type { AdminUser, CampanhaResumo, PlanoResumo } from '../types'
import { limiteTrial } from './limiteTrial'
// Import direto (e não de ./campanha): aquele módulo usa import.meta.env no top-level e não roda em node:test.
import { getStatus } from '../pages/campanhas/campanhaForm.utils'

// Espelho de UX do backend (server/src/lib/tenantGuards.ts): `podeOperar` = motivoBloqueioEscrita nulo;
// `leituraBloqueada` = requireAcessoOperacional (SUPER_ADMIN isento só da leitura). O backend continua autoridade.
export function acessoComercial(user: AdminUser) {
  const { situacao_comercial: situacao, tolerancia_dias_restantes: tolerancia } = user.tenant
  const emTolerancia = situacao === 'licenca_vencida' && (tolerancia ?? 0) > 0
  return {
    podeOperar: situacao === 'trial_ativo' || situacao === 'licenca_ativa' || emTolerancia,
    leituraBloqueada:
      user.role !== 'SUPER_ADMIN' && (situacao === 'trial_vencido' || (situacao === 'licenca_vencida' && !emTolerancia)),
  }
}

// Aviso que impede navegar para a criação (null = pode). Com limite de trial aplicável, total desconhecido
// (carregando ou com erro) não vale zero.
export function avisoCriacao(
  plano: PlanoResumo | null | undefined,
  limite: number | null | undefined,
  total: number | undefined,
  entidadeSingular: string,
): string | null {
  // Limite zero já bloqueia sem depender da contagem.
  if (total !== undefined || limite === 0) return limiteTrial(plano, limite, total ?? 0, entidadeSingular).mensagem
  if (!plano?.eh_plano_trial || limite == null) return null
  return `Ainda não foi possível conferir o limite do teste grátis. Aguarde a consulta de ${entidadeSingular}s ou use "Tentar novamente" se ela falhar.`
}

export function resumoCampanhas(campanhas: CampanhaResumo[]) {
  const respostas = (c: CampanhaResumo) => c._count?.feedbacks ?? 0
  const comStatus = campanhas.map(c => ({ c, status: getStatus(c) }))
  const ativasSemResposta = comStatus.filter(
    ({ c, status }) => status === 'ativa' && c.feedback_habilitado && respostas(c) === 0,
  ).length
  // Alerta global: só para quem já esteve no ar pedindo resposta (rascunho/agendada nunca apareceram) e quando o
  // alerta por campanha ativa não está dizendo a mesma coisa.
  const jaVeiculadas = comStatus.filter(
    ({ c, status }) => c.feedback_habilitado && (status === 'encerrada' || status === 'inativa'),
  )
  return {
    total: campanhas.length,
    ativas: comStatus.filter(({ status }) => status === 'ativa').length,
    respostas: campanhas.reduce((soma, c) => soma + respostas(c), 0),
    inativas: comStatus.filter(({ status }) => status === 'inativa').length,
    ativasSemResposta,
    nenhumaRespostaColetada:
      ativasSemResposta === 0 && jaVeiculadas.length > 0 && campanhas.every(c => respostas(c) === 0),
  }
}
