import { CampanhaStatus } from '@prisma/client'

// Vigência (data_inicio/data_fim), encerramento e reabertura de Campanha — regras puras,
// sem banco. Extraído de controllers/campanhas.ts na REF-006 (ARQ-002/M7a); corpo idêntico
// ao original.

// Encerrar (Fase 2 — ação explícita própria, NUNCA reaproveita DELETE/
// resolverRemocaoCampanha) — disponível só pra campanha ATIVA ainda não
// encerrada. Nunca cria um 4º status: "Encerrada" continua sendo só uma
// leitura de período (data_fim no passado) por cima de status=ATIVA, igual
// getStatus no frontend (web/src/pages/campanhas/campanhaForm.ts) já fazia
// antes desta ação existir — aqui só define o `data_fim` que faz essa
// leitura passar a valer. Função pura — decide o QUE fazer a partir de
// status/data_fim atuais + `agora` (sempre injetado pelo caller, nunca
// `new Date()` direto aqui dentro, pra ser 100% determinística em teste).
export type ResultadoEncerrarCampanha =
  | { tipo: 'encerrada'; data_fim: Date }
  | { tipo: 'ja_encerrada' }
  | { tipo: 'erro'; mensagem: string }

export function resolverEncerramentoCampanha(
  statusAtual: CampanhaStatus,
  dataFimAtual: Date | null,
  agora: Date,
  dataInicioAtual: Date | null = null
): ResultadoEncerrarCampanha {
  if (statusAtual !== 'ATIVA') {
    return { tipo: 'erro', mensagem: 'Só uma campanha ativa pode ser encerrada.' }
  }
  // Mesmo critério de "encerrada" usado por getStatus (data_fim < agora) —
  // nulo ou no futuro (ainda não passou) sempre encerra AGORA, sobrescrevendo
  // qualquer data_fim futura já configurada (regra explícita: substituir por
  // agora, nunca preservar uma data futura antiga).
  if (dataFimAtual !== null && dataFimAtual < agora) {
    return { tipo: 'ja_encerrada' }
  }
  // Agendada: encerrar gravaria término anterior ao início. Vem depois de `ja_encerrada`
  // para manter a idempotência.
  if (dataInicioAtual !== null && dataInicioAtual >= agora) {
    return { tipo: 'erro', mensagem: 'Esta campanha ainda não começou e não pode ser encerrada. Para impedir a exibição, desative-a.' }
  }
  return { tipo: 'encerrada', data_fim: agora }
}

// Campanha "Encerrada" (mesmo critério de getStatus no frontend: status=ATIVA
// + data_fim no passado) nunca pode voltar a Ativa/Agendada por uma edição
// normal — regra explícita: só existe Encerrar, não existe Reabrir. Chamada
// por atualizar() sempre que `data_fim` vem no corpo, ANTES de qualquer
// escrita; bloqueia tanto remover data_fim (null) quanto empurrá-la pro
// futuro/presente. Editar data_fim pra outra data ainda no passado continua
// permitido (a campanha segue encerrada, só muda QUANDO ela terminou) — e
// qualquer outro campo (título, descrição, etc.) nunca passa por aqui, só
// `data_fim` é bloqueado. Função pura — `agora` sempre injetado pelo caller.
export function motivoBloqueioReaberturaEncerrada(
  statusAtual: CampanhaStatus,
  dataFimAtual: Date | null,
  novoDataFim: Date | null,
  agora: Date
): string | null {
  const estaEncerrada = statusAtual === 'ATIVA' && dataFimAtual !== null && dataFimAtual < agora
  if (!estaEncerrada) return null
  const continuaEncerrada = novoDataFim !== null && novoDataFim < agora
  if (continuaEncerrada) return null
  return 'Campanha encerrada não pode ser reaberta alterando a data de término. Para reabrir, crie uma nova campanha.'
}

// Publicar (RASCUNHO->ATIVA) ou reativar (INATIVA->ATIVA) com `data_fim` já
// no passado terminaria silenciosamente "Encerrada" na hora (mesmo critério
// de getStatus: status=ATIVA + data_fim no passado) — a ação deveria deixar
// a campanha visível, nunca escondida atrás de um período já vencido.
// Bloqueia e orienta a ajustar o período em vez de publicar silenciosamente
// encerrada (regra explícita — nunca um efeito colateral silencioso).
// `dataFimEfetivo` é o valor que VAI ficar persistido depois desta escrita
// (novo valor do corpo, se enviado; senão o que já existia na campanha) —
// quem chama decide isso, esta função só julga o valor final. Função pura —
// `agora` sempre injetado pelo caller.
export function motivoBloqueioPublicarComDataFimPassada(dataFimEfetivo: Date | null, agora: Date): string | null {
  if (dataFimEfetivo !== null && dataFimEfetivo < agora) {
    return 'Não é possível publicar/reativar uma campanha com a data de término no passado. Ajuste o período (data_fim) antes de publicar.'
  }
  return null
}

// Editar `data_fim` numa edição NORMAL (fora do fluxo de publicar/reativar e
// fora do POST /encerrar) nunca pode encerrar a campanha silenciosamente:
// definir um `data_fim` já no passado numa campanha ATIVA ainda vigente (ou
// agendada) a tiraria do ar na hora sem o usuário ter clicado "Encerrar
// campanha". Bloqueia e orienta a ação certa.
// - Só age em campanha ATIVA que AINDA NÃO está encerrada — o `data_fim` de
//   uma campanha já encerrada é governado só por motivoBloqueioReaberturaEncerrada
//   (que permite reenviar a mesma data passada, ou trocar por outra data
//   passada, e bloqueia null/futuro). Um cliente que reenvie a data passada ao
//   salvar outros campos continua passando por aqui sem erro (o painel omite
//   as datas inalteradas).
// - `data_fim` nulo ou no futuro/presente: nunca encerra, sempre válido.
// Função pura — `agora` sempre injetado pelo caller.
export function motivoBloqueioEncerramentoSilencioso(
  statusAtual: CampanhaStatus,
  dataFimAtual: Date | null,
  novoDataFim: Date | null,
  agora: Date
): string | null {
  if (statusAtual !== 'ATIVA') return null
  const jaEncerrada = dataFimAtual !== null && dataFimAtual.getTime() < agora.getTime()
  if (jaEncerrada) return null
  if (novoDataFim !== null && novoDataFim.getTime() < agora.getTime()) {
    return 'Não é possível definir a data de término no passado por aqui. Para encerrar a campanha agora, use a ação "Encerrar campanha".'
  }
  return null
}

// ─── Período de vigência (Etapa 1 de agendamento/vigência) ─────────────────
// data_inicio e data_fim são opcionais e INDEPENDENTES — um não obriga o
// outro. Estas 2 funções puras só validam a ENTRADA (parse + ordem);
// NÃO mexem em elegibilidade (widget), status, getStatus, Encerrar nem no
// bloqueio de "publicar com data_fim passada" (motivoBloqueioPublicarComDataFimPassada,
// que continua sendo a regra pra publicar/reativar). data_inicio no passado
// é permitida de propósito (= "já vigente").

// Converte o valor bruto do corpo em Date | null. Ausente/null/'' = campo não
// informado (ou limpo) -> null, sem erro. String/Number/Date que não vira um
// instante válido -> erro pronto pra 400. `rotulo` entra na mensagem
// ("Data de início" / "Data de término").
export function parseDataVigencia(valor: unknown, rotulo: string): { data: Date | null; erro: string | null } {
  if (valor === undefined || valor === null || valor === '') {
    return { data: null, erro: null }
  }
  const data = valor instanceof Date ? valor : new Date(valor as string)
  if (Number.isNaN(data.getTime())) {
    return { data: null, erro: `${rotulo} inválida. Informe uma data/hora válida.` }
  }
  return { data, erro: null }
}

// Só exige ordem quando os DOIS estão preenchidos: início >= fim é inválido
// (cobre início == fim). Qualquer combinação com null (null/null, só início,
// só fim) é sempre válida. `dataInicio`/`dataFim` já devem vir de
// parseDataVigencia (ou do valor persistido) — nunca strings cruas.
export function validarPeriodoVigencia(dataInicio: Date | null, dataFim: Date | null): string | null {
  if (dataInicio !== null && dataFim !== null && dataInicio.getTime() >= dataFim.getTime()) {
    return 'A data de início deve ser anterior à data de término.'
  }
  return null
}

// Vigência da CÓPIA em duplicar() (Etapa 4) — a cópia NUNCA herda o período
// da campanha original: data_inicio/data_fim são específicos da publicação
// da original e a cópia nasce RASCUNHO, sem agendamento nem término, pra o
// usuário definir a vigência dela do zero. Função pura que ignora as datas da
// original de propósito — existe só pra deixar a regra explícita e travada
// contra regressão (alguém reintroduzir `original.data_inicio` no create).
export function vigenciaCopiaCampanha(
  _dataInicioOriginal: Date | null,
  _dataFimOriginal: Date | null
): { data_inicio: null; data_fim: null } {
  return { data_inicio: null, data_fim: null }
}
