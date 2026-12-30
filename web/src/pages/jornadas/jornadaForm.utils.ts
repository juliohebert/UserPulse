import type { Campanha, TipoEtapaJornada, TourGuiado } from '../../types'
import { urlCampanhaSegura } from '../campanhas/campanhaForm.utils'
import { navegacaoVerificavel, passoForaDaCadeia } from '../tours/tourForm.utils'

export function assinaturaRascunho(form: unknown, blocos: unknown): string {
  return JSON.stringify({ form, blocos })
}

export function urlPermitidaNosDominios(url: URL, dominios: string[]): boolean {
  if (dominios.length === 0) return true
  const hostname = url.hostname.toLowerCase().replace(/\.$/, '')
  return dominios.some(dominio => hostname === dominio.trim().toLowerCase().replace(/^https?:\/\//, '').split(/[/:]/)[0].replace(/\.$/, ''))
}

// Espelho de validarUrlExternaHttps (server/src/lib/validacao.ts), com textos para quem edita. Mantenha as regras iguais.
export function erroLinkEtapa(valor: string): string | null {
  const v = valor.trim() // o editor envia o link já sem espaços nas pontas
  if (!v) return 'informe o link (endereço) que a etapa vai abrir.'
  if (/[\u0000-\u001f\u007f-\u009f\\]/.test(v)) return 'o link tem um caractere inválido, como a barra invertida (\\). Copie o endereço de novo.'
  if (v.length > 2048) return 'o link é longo demais (máximo de 2048 caracteres).'
  if (/\s/.test(v)) return 'o link não pode ter espaços.'
  if (!/^https:\/\/[^/?#]/i.test(v)) return 'o link precisa ser completo e começar com https://.'
  try {
    const u = new URL(v)
    if (u.protocol !== 'https:' || !u.hostname) return 'o link não é um endereço válido.'
    if (u.username || u.password) return 'o link não pode conter usuário ou senha.'
  } catch { return 'o link não é um endereço válido.' }
  return null
}

// 'salvar': o servidor recusa qualquer salvamento. 'publicar': recusa só com a jornada ativa.
// 'atencao': o catálogo do painel não basta para ter certeza; nunca bloqueia.
export type NivelPendencia = 'salvar' | 'publicar' | 'atencao'
export type CampoPendencia = 'titulo' | 'add-pacote' | 'bloco-titulo' | 'add-etapa' | 'bloco-ativo' | 'etapa-titulo' | 'etapa-ref' | 'etapa-ativo'

export interface Pendencia {
  mensagem: string
  nivel: NivelPendencia
  campo: CampoPendencia
  blocoIndex?: number
  etapaIndex?: number
}

export interface BlocoParaPendencias {
  titulo: string
  ativo: boolean
  etapas: Array<{ titulo: string; tipo: TipoEtapaJornada; tour_id: string; campanha_id: string; url: string; ativo: boolean }>
}

// true/false quando dá para afirmar; null quando depende de dado que a lista de campanhas não traz (destaques).
function campanhaTemConclusao(c: Campanha): boolean | null {
  if (c.feedback_habilitado || c.exige_confirmacao_leitura) return true
  const conteudos = c.conteudos ?? []
  if (conteudos.length > 0) return conteudos.some(item => urlCampanhaSegura(item.url_botao, 'cta'))
  if ([c, ...(c.destaques ?? [])].some(item => urlCampanhaSegura(item.url_botao, 'cta'))) return true
  return c.destaques ? false : null
}

// Espelha server/src/controllers/jornadas.ts (validarBlocos e validarReferenciasConteudo). O servidor é a autoridade.
// Catálogo null = desconhecido: nada é afirmado sobre as referências dele.
export function pendenciasJornada({ titulo, blocos, tours, campanhas, identificadorSistema }: {
  titulo: string
  blocos: BlocoParaPendencias[]
  tours: TourGuiado[] | null
  campanhas: Campanha[] | null
  identificadorSistema: string | null
}): Pendencia[] {
  const pendencias: Pendencia[] = []
  const incompativel = (sistema: string) => Boolean(identificadorSistema) && sistema !== identificadorSistema
  if (!titulo.trim()) pendencias.push({ nivel: 'salvar', campo: 'titulo', mensagem: 'Dê um título à jornada.' })
  if (blocos.length === 0) pendencias.push({ nivel: 'salvar', campo: 'add-pacote', mensagem: 'Adicione pelo menos um pacote.' })

  blocos.forEach((bloco, blocoIndex) => {
    const pacote = `Pacote ${blocoIndex + 1}`
    if (!bloco.titulo.trim()) pendencias.push({ nivel: 'salvar', campo: 'bloco-titulo', blocoIndex, mensagem: `${pacote}: dê um título ao pacote.` })
    if (bloco.etapas.length === 0) pendencias.push({ nivel: 'salvar', campo: 'add-etapa', blocoIndex, mensagem: `${pacote}: adicione pelo menos uma etapa.` })

    bloco.etapas.forEach((etapa, etapaIndex) => {
      const add = (nivel: NivelPendencia, campo: CampoPendencia, texto: string) => {
        pendencias.push({ nivel, campo, blocoIndex, etapaIndex, mensagem: `${pacote}, etapa ${etapaIndex + 1}: ${texto}` })
      }
      if (!etapa.titulo.trim()) add('salvar', 'etapa-titulo', 'dê um título à etapa.')

      if (etapa.tipo === 'link') {
        const erro = erroLinkEtapa(etapa.url)
        if (erro) add('salvar', 'etapa-ref', erro)
      } else if (etapa.tipo === 'tour') {
        if (!etapa.tour_id) return add('salvar', 'etapa-ref', 'escolha um tour.')
        if (tours === null) return
        const tour = tours.find(item => item.id === etapa.tour_id)
        if (!tour) return add('salvar', 'etapa-ref', 'o tour escolhido não está disponível para jornadas. Escolha outro.')
        if (incompativel(tour.sistema)) add('salvar', 'etapa-ref', 'o tour é de outro sistema. Escolha um tour do sistema da jornada.')
        if ((tour._count?.passos ?? tour.passos?.length) === 0) add('publicar', 'etapa-ref', 'o tour ainda não tem passos.')
        else if (tour.passos?.some(passo => !passo.navegacao && !passo.seletor.trim())) add('publicar', 'etapa-ref', 'há um passo do tour sem o elemento da tela definido (seletor).')
        else if (tour.passos?.some(passo => passo.navegacao && !navegacaoVerificavel(passo.navegacao)) || passoForaDaCadeia(tour.passos ?? []) >= 0) add('publicar', 'etapa-ref', 'o tour tem uma navegação que não pode ser verificada. Grave o trecho novamente.')
      } else {
        if (!etapa.campanha_id) return add('salvar', 'etapa-ref', 'escolha uma campanha.')
        if (campanhas === null) return
        const campanha = campanhas.find(item => item.id === etapa.campanha_id)
        if (!campanha) return add('salvar', 'etapa-ref', 'a campanha escolhida não foi encontrada. Escolha outra.')
        if (incompativel(campanha.sistema)) add('salvar', 'etapa-ref', 'a campanha é de outro sistema. Escolha uma campanha do sistema da jornada.')
        if (campanha.status !== 'ATIVA') add('publicar', 'etapa-ref', 'a campanha escolhida não está ativa.')
        const conclusao = campanhaTemConclusao(campanha)
        if (conclusao === false) add('publicar', 'etapa-ref', 'a campanha não tem como ser concluída. Ela precisa de botão com link, confirmação de leitura ou avaliação.')
        else if (conclusao === null) add('atencao', 'etapa-ref', 'confira se a campanha tem botão com link, confirmação de leitura ou avaliação; sem isso ela não pode ser publicada na jornada.')
      }
    })
  })

  // Só faz sentido quando há etapas: sem elas, os itens acima já explicam o que falta.
  const comEtapa = blocos.findIndex(b => b.etapas.length > 0)
  if (comEtapa >= 0 && !blocos.some(b => b.ativo && b.etapas.some(e => e.ativo))) {
    pendencias.push({
      nivel: 'publicar',
      blocoIndex: comEtapa,
      ...(blocos[comEtapa].ativo ? { campo: 'etapa-ativo' as const, etapaIndex: 0 } : { campo: 'bloco-ativo' as const }),
      mensagem: 'Para publicar, deixe ativo pelo menos um pacote com uma etapa ativa.',
    })
  }
  return pendencias
}

export function impedeSalvar(pendencia: Pendencia, jornadaAtiva: boolean): boolean {
  return pendencia.nivel === 'salvar' || (jornadaAtiva && pendencia.nivel === 'publicar')
}

// `ativaSalva`: como está no servidor (false na criação). `ativa`: como está no formulário.
export function rotuloSalvar(ativaSalva: boolean, ativa: boolean): string {
  if (ativa) return ativaSalva ? 'Salvar na jornada ativa' : 'Salvar e publicar'
  return ativaSalva ? 'Salvar e desativar' : 'Salvar rascunho'
}

// Recusas do servidor começam com "Pacote N, etapa M:" ou "Pacote N - Etapa M:".
export function itemDaMensagem(mensagem: string): { blocoIndex: number; etapaIndex?: number } | null {
  const achado = /^Pacote (\d+)(?:(?:,| -) etapa (\d+))?:/i.exec(mensagem)
  if (!achado) return null
  return { blocoIndex: Number(achado[1]) - 1, ...(achado[2] ? { etapaIndex: Number(achado[2]) - 1 } : {}) }
}

export type SistemaTourExclusivo =
  | { tipo: 'pronto'; identificador: string; nome: string | null }
  | { tipo: 'escolher' }
  | { tipo: 'indisponivel'; motivo: string }

// `ativos`: catálogo de sistemas ativos do tenant; null enquanto não foi lido com sucesso.
export function sistemaDoTourExclusivo({ sistemaIdJornada, ativos, escolhidoId }: {
  sistemaIdJornada: string
  ativos: Array<{ id: string; nome: string; identificador: string }> | null
  escolhidoId: string
}): SistemaTourExclusivo {
  if (ativos === null) return { tipo: 'indisponivel', motivo: 'O catálogo de sistemas não está disponível.' }
  // Sem nenhum sistema ativo, uma jornada global mantém o identificador provisório de sempre.
  if (!sistemaIdJornada && ativos.length === 0) return { tipo: 'pronto', identificador: 'aplicacao', nome: null }
  const id = sistemaIdJornada || (ativos.length === 1 ? ativos[0].id : escolhidoId)
  const sistema = ativos.find(item => item.id === id)
  if (sistema) return { tipo: 'pronto', identificador: sistema.identificador, nome: sistema.nome }
  return sistemaIdJornada
    ? { tipo: 'indisponivel', motivo: 'O sistema desta Jornada está inativo ou indisponível.' }
    : { tipo: 'escolher' }
}

// O Tour criado dentro da etapa só é vinculado se o alvo do clique continua igual:
// mesma etapa, ainda do tipo Tour e sem outra escolha feita durante a criação.
export function podeVincularTourCriado(
  atual: { id?: string; tipo: TipoEtapaJornada; tour_id: string } | undefined,
  noClique: { id?: string; tour_id: string },
): boolean {
  return Boolean(atual) && atual!.tipo === 'tour' && atual!.id === noClique.id && atual!.tour_id === noClique.tour_id
}

// Título da etapa acompanha o conteúdo escolhido enquanto estiver em branco ou igual ao anterior.
export function tituloDaEtapa(atual: string, anteriores: Array<string | undefined>, novo: string | undefined): string {
  return novo && (!atual.trim() || anteriores.includes(atual)) ? novo : atual
}

// Sem contagem conhecida (catálogo indisponível), não afirmar se o Tour já tem passos.
export function rotuloPassosTour(tour: TourGuiado | undefined): string {
  const total = tour?._count?.passos ?? tour?.passos?.length
  if (total === undefined) return 'Gravar ou editar passos'
  return total === 0 ? 'Gravar passos' : 'Editar passos'
}

export function resumoQualidadeTour(tour: TourGuiado): string {
  const totalPassos = tour._count?.passos ?? tour.passos?.length
  if (totalPassos === 0) return 'sem passos'
  if (tour.passos?.some(passo => !passo.navegacao && !passo.seletor.trim())) return 'com seletor pendente'
  if (tour.passos?.some(passo => passo.navegacao && !navegacaoVerificavel(passo.navegacao))) return 'com navegação pendente'
  const qualidade = tour.passos ? 'pronto para Jornada' : `${totalPassos ?? '?'} passo(s)`
  const usos = tour._count?.etapasJornada ?? 0
  return `${qualidade}${usos ? ` · ${usos} uso(s)` : ''}`
}
