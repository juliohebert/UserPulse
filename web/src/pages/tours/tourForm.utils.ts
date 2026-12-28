import type { GatilhoTour, RegraSegmentacaoTour } from '../../types'
import { formatarListaSegmentacao, parseListaSegmentacao } from '../campanhas/campanhaForm.utils'

// Texto digitado num campo de lista (segmentação): continua cru enquanto
// representar a mesma lista; só é reescrito quando ela muda por fora.
export function sincronizarTextoLista(texto: string, lista: string[]): string {
  const externo = formatarListaSegmentacao(lista)
  return formatarListaSegmentacao(parseListaSegmentacao(texto)) === externo ? texto : externo
}

// Gatilho "elemento": o tipo salvo não muda ao editar o valor. Sem tipo mas
// com valor, o widget lê como data-cy; gatilho novo continua nascendo CSS.
export function tipoSeletorGatilho(gatilho: GatilhoTour): NonNullable<GatilhoTour['seletor_tipo']> {
  return gatilho.seletor_tipo ?? (gatilho.seletor ? 'data_cy' : 'css')
}

interface FormTour {
  descricao: string
  modo_identificacao: string
  tela: string
  data_cy: string
  url_contem: string
  prioridade: string
  frequencia: string
  frequencia_intervalo_dias: string
}

interface PassoTour {
  titulo: string
  descricao: string
  seletor_tipo: string
  seletor: string
  tooltip_posicao: string
  acao_ao_avancar: string
  modo_avanco_interacao: string
  seletor_confirmacao: string
  secao: string
}

// Corpo enviado em POST/PUT /tours: só o que é persistido.
export function payloadTour<F extends FormTour>(form: F, passos: PassoTour[], regras: RegraSegmentacaoTour[]) {
  const segmentado = regras.length > 0
  return {
    ...form,
    descricao: form.descricao || null,
    tela: form.modo_identificacao === 'sistema_tela' ? form.tela : '',
    data_cy: form.modo_identificacao === 'data_cy' ? form.data_cy : null,
    url_contem: form.modo_identificacao === 'url_contem' ? form.url_contem : null,
    prioridade: Number(form.prioridade || 0),
    publico_geral: !segmentado,
    frequencia_intervalo_dias: form.frequencia === 'intervalo_dias' ? Number(form.frequencia_intervalo_dias) : null,
    segmentacao_regras: segmentado
      ? regras.map(r => ({ campo: r.campo, operador: r.operador, valor: r.valor.trim() }))
      : null,
    passos: passos.map(p => ({
      titulo: p.titulo.trim(),
      descricao: p.descricao.trim() || null,
      seletor_tipo: p.seletor_tipo,
      seletor: p.seletor.trim(),
      tooltip_posicao: p.tooltip_posicao,
      acao_ao_avancar: p.acao_ao_avancar,
      modo_avanco_interacao: p.modo_avanco_interacao,
      seletor_confirmacao: p.seletor_confirmacao.trim() || null,
      secao: p.secao.trim() || null,
    })),
  }
}

// Assinatura canônica do payload: ordem das chaves e das regras de segmentação não conta como alteração.
export function assinaturaTour<F extends FormTour>(form: F, passos: PassoTour[], regras: RegraSegmentacaoTour[]): string {
  const ordenadas = [...regras].sort((a, b) => `${a.campo}|${a.operador}|${a.valor}`.localeCompare(`${b.campo}|${b.operador}|${b.valor}`))
  return JSON.stringify(payloadTour(form, passos, ordenadas), (_chave, valor) =>
    valor && typeof valor === 'object' && !Array.isArray(valor)
      ? Object.fromEntries(Object.entries(valor).sort(([a], [b]) => a.localeCompare(b)))
      : valor)
}
