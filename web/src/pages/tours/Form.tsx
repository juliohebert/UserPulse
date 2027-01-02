import { useCallback, useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { get, post, put } from '../../services/api'
import type { TourGuiado, TourGuiadoListaPaginada, RegraSegmentacaoTour, CampoSegmentacaoTour, Sistema, TelaCatalogo, GatilhoTour, FrequenciaTour, TourDependenciaJornada, AutorizacaoPreviaResposta, NavegacaoPasso } from '../../types'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { Select } from '../../components/ui/Select'
import { CardHeader } from '../../components/ui/CardHeader'
import { Button } from '../../components/ui/Button'
import { Tooltip } from '../../components/ui/Tooltip'
import { AvisoEdicaoConcorrente } from '../../components/ui/AvisoEdicaoConcorrente'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import { SeletorTelaCatalogo } from '../../components/catalogo/SeletorTelaCatalogo'
import { TelaCatalogoModal, TELA_CATALOGO_EMPTY_FORM, normalizarPathUrl, pathUrlValido } from '../../components/catalogo/TelaCatalogoModal'
import { comandoTestarSeletor } from '../../utils/tour'
import {
  avisoGravadorAberto, avisoPreviaAberta, enderecosSugeridos, PASSOS_MAX, passosParaAutorizacao, prepararAberturaTour, sistemaDoTour, sugerirUrl, validarDestino,
} from '../../utils/autorizacaoPrevia'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { useAutorizacaoPrevia } from '../../hooks/useAutorizacaoPrevia'
import { useRetornoGravacao } from '../../hooks/useRetornoGravacao'
import type { EntregaRecebida } from '../../utils/retornoGravacao'
import { useAuth } from '../../hooks/useAuth'
import { useRetornoLista } from '../../hooks/useMemoriaLista'
import { useProtecaoSaida, useSessaoEditor } from '../../hooks/useProtecaoSaida'
import {
  assinaturaTour, descreverUsoIndependente, destinoHerdado, errosGatilhos, inicioPorIntegracao, intervaloInvalido,
  payloadTour, pendenciaAposDestino, pendenciaAposTrocaDeSistema, sincronizarTextoLista, sugerirGatilho, tipoSeletorGatilho,
  sistemaInicialDoNovoTour, temPassosPreenchidos, tipoSeletorInvalido, type PendenciaSistema,
  descreverAvancoPasso, pendenciaPasso, navegacaoVerificavel, passoForaDaCadeia, proximoPassoTour, caminhoEdicaoTour, envelopePassos, passosDoEnvelope,
} from './tourForm.utils'
import { formatarListaSegmentacao, parseListaSegmentacao } from '../campanhas/campanhaForm.utils'
import { podeGerenciarModulo } from '../../utils/permissions'
import { limiteTrial, LIMITE_TRIAL_NAO_ATINGIDO, type LimiteTrialInfo } from '../../utils/limiteTrial'

interface PassoState {
  id?: string
  titulo: string
  descricao: string
  seletor_tipo: string
  seletor: string
  tooltip_posicao: string
  acao_ao_avancar: string
  modo_avanco_interacao: string
  seletor_confirmacao: string
  // Agrupamento visual opcional do gravador de fluxo (widget.js) — o admin
  // não edita isso diretamente, só preserva o valor ao colar/salvar/reabrir.
  secao: string
  // MOTOR-01D2: vem do gravador; o admin vê em palavras e pode remover, nunca edita a rota.
  navegacao?: NavegacaoPasso | null
  // MOTOR-01C2: 1 = alvo único. O admin não vê nem edita; passo legado (ausente) continua como estava.
  politica_alvo?: 1 | null
}

interface FormState {
  titulo: string
  descricao: string
  sistema: string
  modo_identificacao: string
  tela: string
  data_cy: string
  url_contem: string
  prioridade: string
  ativo: boolean
  permite_autonomo: boolean
  permite_jornada: boolean
  publico_geral: boolean
  gatilhos: GatilhoTour[]
  frequencia: FrequenciaTour
  frequencia_intervalo_dias: string
}

// Um tour novo começa com a exibição autônoma inativa — precisa ser testado
// antes de ser ativado. ativo NÃO controla se o tour existe ou pode ser
// usado: mesmo inativo, ele já pode ser adicionado como etapa de uma
// Jornada normalmente (ver aviso no topo do formulário de criação).
const EMPTY: FormState = {
  titulo: '', descricao: '', sistema: '', modo_identificacao: 'sistema_tela',
  tela: '', data_cy: '', url_contem: '', prioridade: '0', ativo: false,
  permite_autonomo: false, permite_jornada: true, publico_geral: true, gatilhos: [],
  frequencia: 'uma_vez_por_usuario', frequencia_intervalo_dias: '',
}

const PASSO_VAZIO: PassoState = {
  titulo: '', descricao: '', seletor_tipo: 'data_cy', seletor: '', tooltip_posicao: 'auto', acao_ao_avancar: 'apenas_avancar',
  modo_avanco_interacao: 'manual', seletor_confirmacao: '', secao: '',
}

const MODOS = [
  { value: 'sistema_tela', label: 'Tela informada pelo sistema', desc: 'Use quando o sistema hospedeiro envia o nome da tela.' },
  { value: 'data_cy', label: 'Elemento da tela', desc: 'Use quando a tela possui um data-cy estável.' },
  { value: 'url_contem', label: 'Caminho da URL', desc: 'Use quando a página possui uma rota ou caminho conhecido.' },
]

const TOOLTIP_POSICOES = [
  { value: 'auto', label: 'Automática' },
  { value: 'top', label: 'Acima' },
  { value: 'bottom', label: 'Abaixo' },
  { value: 'left', label: 'Esquerda' },
  { value: 'right', label: 'Direita' },
]

const SELETOR_TIPOS = [
  { value: 'data_cy', label: 'data-cy — elemento único' },
  { value: 'id', label: 'ID — elemento único' },
  { value: 'css', label: 'CSS — elemento único' },
  { value: 'area', label: 'Área — grupo de elementos' },
]

// Legenda curta abaixo do Select de tipo, reforçando a diferença entre
// destacar UM elemento (a maioria dos passos) e destacar um GRUPO/container
// inteiro (passo "Área") — complementa, não substitui, o texto de ajuda por
// tipo já exibido junto ao campo Seletor logo abaixo.
function legendaTipoSeletor(tipo: string): string {
  return tipo === 'area'
    ? 'Modo Área: o tour destaca um GRUPO de elementos dentro de um container — use quando o passo é sobre vários campos juntos, não um só.'
    : 'Modo Elemento único: o tour destaca um único elemento na tela.'
}

// Corrige o erro mais comum ao colar um seletor: colar o seletor de atributo
// completo (ex.: copiado do DevTools) num campo que já espera só o valor cru.
// Nunca mexe em tipo=css (lá o seletor completo é o esperado).
function normalizarSeletorInput(tipo: string, valor: string): string {
  const bruto = valor.trim()
  if (tipo === 'data_cy') {
    const m = /^\[data-cy=(["'])(.*)\1\]$/.exec(bruto)
    if (m) return m[2]
  }
  if (tipo === 'id' && bruto.startsWith('#')) {
    return bruto.slice(1)
  }
  return valor
}

// Edição: passos primeiro. Tour novo: configurações primeiro.
const emOrdemDeLeitura = (isEdit: boolean, colunas: JSX.Element[]) => isEdit ? colunas : [...colunas].reverse()

const ROTULOS_SELETOR_GATILHO = { css: 'Seletor CSS', data_cy: 'Valor do data-cy', id: 'ID do elemento' }

// Texto de ajuda conforme tourResolverGatilho/buscarTour; atualizar junto com o widget.
const GATILHOS: Record<GatilhoTour['tipo'], { label: string; ajuda: string }> = {
  entrada_tela: { label: 'Entrada na tela', ajuda: 'Abre sozinho quando o sistema informa ao widget exatamente este nome de tela.' },
  url: { label: 'Endereço (URL)', ajuda: 'Abre sozinho quando o endereço da página contém este texto.' },
  elemento: { label: 'Elemento na tela', ajuda: 'Abre sozinho se o elemento estiver na página quando o widget verificar.' },
  botao_ajuda: { label: 'Botão de ajuda', ajuda: 'Abre quando o usuário aciona a ajuda, em integrações sem a Central de Ajuda nova.' },
  manual: { label: 'Manual (integração)', ajuda: 'Permite iniciar por comando da equipe técnica. Sozinho, não abre o tour.' },
  evento: { label: 'Evento do sistema', ajuda: 'Abre quando o sistema envia este evento com track().' },
}

const OPCOES_GATILHO = Object.entries(GATILHOS).map(([value, { label }]) => ({ value, label }))

const CAMPO_GATILHO = {
  entrada_tela: { chave: 'tela', rotulo: 'Nome da tela' },
  url: { chave: 'url_contem', rotulo: 'Trecho do endereço' },
  elemento: { chave: 'seletor', rotulo: 'Identificação do elemento' },
  evento: { chave: 'evento', rotulo: 'Nome do evento' },
} as const

const OPCOES_TIPO_SELETOR_GATILHO = Object.entries(ROTULOS_SELETOR_GATILHO).map(([value, label]) => ({ value, label }))

// Dado salvo fora do contrato não pode derrubar o editor: precisa ser corrigível.
const rotuloGatilho = (tipo: GatilhoTour['tipo']) => GATILHOS[tipo]?.label ?? 'tipo desconhecido'

function nomeGatilhoSugerido(g: GatilhoTour): string {
  return `${GATILHOS[g.tipo].label} “${g.tela ?? g.url_contem ?? g.seletor}”`
}

const ACOES_AO_AVANCAR = [
  { value: 'apenas_avancar', label: 'Apenas avançar' },
  { value: 'clicar_elemento', label: 'A pessoa clica no item e avança' },
  { value: 'abrir_com_proximo', label: 'O botão Próximo abre o item' },
]

const MODOS_AVANCO_INTERACAO = [
  { value: 'manual', label: 'Avançar pelo botão Próximo' },
  { value: 'ao_clicar', label: 'Avançar ao clicar no elemento destacado' },
  { value: 'ao_alterar_valor', label: 'Avançar ao preencher/alterar o valor' },
  { value: 'ao_aparecer_elemento', label: 'Avançar quando outro elemento aparecer' },
  { value: 'ao_sumir_elemento', label: 'Avançar quando outro elemento sumir' },
]

const MODOS_AVANCO_COM_CONFIRMACAO = ['ao_aparecer_elemento', 'ao_sumir_elemento']

type ModoSegmentacaoTour = 'todos' | 'cliente' | 'perfil' | 'combinada'
const CAMPOS_SEGMENTACAO_CLIENTE: CampoSegmentacaoTour[] = ['cliente_id', 'unidade_id']
const CAMPOS_SEGMENTACAO_PERFIL: CampoSegmentacaoTour[] = ['perfil', 'usuario_tipo', 'estado']
const CAMPOS_SEGMENTACAO_CAMPANHAS: CampoSegmentacaoTour[] = [...CAMPOS_SEGMENTACAO_CLIENTE, ...CAMPOS_SEGMENTACAO_PERFIL, 'dominio']

function valoresSegmentacao(regras: RegraSegmentacaoTour[], campo: CampoSegmentacaoTour): string[] {
  return regras
    .filter(regra => regra.campo === campo)
    .flatMap(regra => regra.operador === 'em_lista' ? regra.valor.split(',') : [regra.valor])
    .map(valor => valor.trim())
    .filter(Boolean)
}

function resolverModoSegmentacaoTour(regras: RegraSegmentacaoTour[]): ModoSegmentacaoTour {
  const temCliente = regras.some(regra => CAMPOS_SEGMENTACAO_CLIENTE.includes(regra.campo as CampoSegmentacaoTour) && regra.valor.trim())
  const temPerfil = regras.some(regra => CAMPOS_SEGMENTACAO_PERFIL.includes(regra.campo as CampoSegmentacaoTour) && regra.valor.trim())
  if (temCliente && temPerfil) return 'combinada'
  if (temCliente) return 'cliente'
  if (temPerfil) return 'perfil'
  return 'todos'
}

// ─── Colar passos do Gravador de Fluxo ─────────────────────────────────────
// Lê o mesmo JSON "userpulse.tour.v1" que o widget.js gera ao finalizar uma
// gravação (botão "Copiar passos"/"Copiar e abrir importação") e extrai só os
// passos — nunca troca titulo/descricao/destino já preenchidos aqui no
// formulário. Mesma tolerância de formato do ImportarTourModal (aceita tanto
// o envelope { tour: {...} } quanto o objeto do tour direto).
const NAO_SAO_PASSOS = 'O conteúdo colado não são passos gravados. Na aba do gravador, use o botão de copiar passos e cole novamente aqui.'

function extrairPassosDoJson(texto: string): { passos: PassoState[] } | { erro: string } {
  let json: unknown
  try {
    json = JSON.parse(texto)
  } catch {
    return { erro: NAO_SAO_PASSOS }
  }
  if (!json || typeof json !== 'object') return { erro: NAO_SAO_PASSOS }
  const obj = json as Record<string, unknown>
  const tourObj = (obj.tour && typeof obj.tour === 'object') ? (obj.tour as Record<string, unknown>) : obj
  const passosBrutos = passosDoEnvelope(tourObj)
  if (!Array.isArray(passosBrutos) || passosBrutos.length === 0) {
    return { erro: NAO_SAO_PASSOS }
  }
  const passos: PassoState[] = passosBrutos.map((p): PassoState => {
    const passo = (p && typeof p === 'object') ? (p as Record<string, unknown>) : {}
    return {
      titulo: typeof passo.titulo === 'string' ? passo.titulo : '',
      descricao: typeof passo.descricao === 'string' ? passo.descricao : '',
      seletor_tipo: (passo.seletor_tipo === 'css' || passo.seletor_tipo === 'id' || passo.seletor_tipo === 'area') ? passo.seletor_tipo : 'data_cy',
      seletor: typeof passo.seletor === 'string' ? passo.seletor : '',
      tooltip_posicao: typeof passo.tooltip_posicao === 'string' ? passo.tooltip_posicao : 'auto',
      acao_ao_avancar: typeof passo.acao_ao_avancar === 'string' ? passo.acao_ao_avancar : 'apenas_avancar',
      modo_avanco_interacao: typeof passo.modo_avanco_interacao === 'string' ? passo.modo_avanco_interacao : 'manual',
      seletor_confirmacao: typeof passo.seletor_confirmacao === 'string' ? passo.seletor_confirmacao : '',
      secao: typeof passo.secao === 'string' ? passo.secao : '',
      // O servidor revalida o contrato e a rota.
      ...(passo.navegacao && typeof passo.navegacao === 'object' ? { navegacao: passo.navegacao as NavegacaoPasso } : {}),
      ...(passo.politica_alvo === 1 ? { politica_alvo: 1 as const } : {}),
    }
  })
  if (passos.some(p => !p.titulo.trim())) {
    return { erro: 'Há um passo sem título na gravação. Volte à aba do gravador, dê um título a ele e copie novamente.' }
  }
  return { passos }
}

const field = 'w-full h-11 rounded-lg border border-[#ced0d4] bg-white px-3 text-body-md text-on-surface outline-none transition-colors focus:border-2 focus:border-primary'
const card = 'w-full bg-surface p-6 rounded-3xl border border-outline-variant'

type SecaoConfiguracaoTour = 'geral' | 'exibicao' | 'segmentacao'

const SECOES_CONFIGURACAO: Array<{ id: SecaoConfiguracaoTour; label: string; description: string; icon: string }> = [
  { id: 'geral', label: 'Geral', description: 'Contexto e destino do tour', icon: 'info' },
  { id: 'exibicao', label: 'Exibição e distribuição', description: 'Onde usar, ativação e gatilhos', icon: 'tune' },
  { id: 'segmentacao', label: 'Segmentação', description: 'Contextos elegíveis', icon: 'target' },
]

// Seleção múltipla a partir de Sistema.dominios (catálogo do sistema deste
// tour) pro campo "dominio" da regra de segmentação — mesmo tratamento de
// CampanhaForm.tsx (CampoDominiosDock): nunca texto livre, e valores já
// salvos fora do catálogo atual (drift histórico) permanecem
// selecionados/visíveis até uma ação explícita do usuário desmarcá-los.
function CampoDominiosRegra({ catalogo, value, onChange }: {
  catalogo: string[]
  value: string[]
  onChange: (value: string[]) => void
}) {
  const foraDoCatalogo = value.filter(v => !catalogo.includes(v))
  const opcoes = [...catalogo, ...foraDoCatalogo]

  function alternar(dominio: string) {
    onChange(value.includes(dominio) ? value.filter(v => v !== dominio) : [...value, dominio])
  }

  if (opcoes.length === 0) {
    return (
      <p className="flex-1 text-[12px] leading-4 text-on-surface-variant">
        Este sistema ainda não tem domínios cadastrados em Configurações → Sistemas.
      </p>
    )
  }

  return (
    <div className="flex flex-1 flex-wrap gap-1.5">
      {opcoes.map(dominio => (
        <label
          key={dominio}
          className={`inline-flex min-h-8 cursor-pointer items-center gap-1 rounded-full border px-2.5 py-1 text-[12px] font-semibold leading-4 ${value.includes(dominio) ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant bg-white text-on-surface'}`}
        >
          <input type="checkbox" checked={value.includes(dominio)} onChange={() => alternar(dominio)} className="h-3 w-3 accent-primary" />
          {dominio}
          {!catalogo.includes(dominio) && <span className="text-[10px] font-normal text-on-surface-variant">(fora do catálogo)</span>}
        </label>
      ))}
    </div>
  )
}

function CampoListaSegmentacao({ label, value, onChange, hint = 'Separe múltiplos valores por vírgula.' }: {
  label: string
  value: string[]
  onChange: (value: string[]) => void
  hint?: string
}) {
  // O input guarda o texto cru (derivá-lo da lista apagaria vírgula e espaço a
  // cada tecla). A lista sobe a cada mudança, então salvar com o campo focado
  // não perde nada; o texto só é normalizado no blur.
  const [texto, setTexto] = useState(() => formatarListaSegmentacao(value))
  const externo = formatarListaSegmentacao(value)
  useEffect(() => {
    setTexto(atual => sincronizarTextoLista(atual, value))
    // `value` é um array novo a cada render; `externo` representa o conteúdo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [externo])

  return (
    <label className="block">
      <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">{label}</span>
      <input
        value={texto}
        onChange={event => {
          setTexto(event.target.value)
          onChange(parseListaSegmentacao(event.target.value))
        }}
        onBlur={() => setTexto(formatarListaSegmentacao(parseListaSegmentacao(texto)))}
        placeholder="Digite valores separados por vírgula"
        className={field}
      />
      <span className="mt-1 block text-[11px] text-on-surface-variant">{hint}</span>
    </label>
  )
}

// ─── Checklist de qualidade ─────────────────────────────────────────────────
// Só orienta — não bloqueia nada além das validações que já existem em
// handleSubmit (título de passo sempre obrigatório). "critico" aqui sinaliza
// o que de fato impede salvar;
// "aviso" é recomendação; "neutro" é só informativo.

type ChecklistStatus = 'ok' | 'aviso' | 'critico' | 'neutro'

interface ChecklistItem {
  label: string
  status: ChecklistStatus
  detalhe?: string
}

function destinoConfigurado(form: FormState): boolean {
  if (!form.permite_autonomo) return true
  if (!form.sistema.trim()) return false
  if (form.modo_identificacao === 'data_cy') return Boolean(form.data_cy.trim())
  if (form.modo_identificacao === 'url_contem') return Boolean(form.url_contem.trim())
  return Boolean(form.tela.trim())
}

function montarChecklist(form: FormState, passos: PassoState[], origemDestino: string | null): ChecklistItem[] {
  const total = passos.length
  const semTitulo = passos.filter(p => !p.titulo.trim()).length
  // MOTOR-01D2: passo de navegação não precisa de item da tela; a pendência dele é a rota não verificável.
  const comuns = passos.filter(p => !p.navegacao)
  const semSeletor = comuns.filter(p => !p.seletor.trim()).length
  const semRota = passos.filter(p => p.navegacao && !navegacaoVerificavel(p.navegacao)).length
  const algumIncompleto = passos.some(p => !p.titulo.trim() || (p.navegacao ? !navegacaoVerificavel(p.navegacao) : !p.seletor.trim()))
  const algumComCss = passos.some(p => p.seletor_tipo === 'css')

  const items: ChecklistItem[] = [
    { label: 'Título preenchido', status: form.titulo.trim() ? 'ok' : 'critico', detalhe: form.titulo.trim() ? undefined : 'Informe um título para salvar o tour.' },
    {
      label: 'Descrição preenchida',
      status: form.descricao.trim() ? 'ok' : 'aviso',
      detalhe: form.descricao.trim()
        ? undefined
        : 'Tour sem descrição — ela aparece na introdução do tour pra explicar o que será apresentado; sem ela, mostramos uma mensagem genérica.',
    },
    {
      label: 'Destino configurado',
      status: destinoConfigurado(form) ? 'ok' : 'critico',
      detalhe: destinoConfigurado(form) ? (!form.permite_autonomo ? 'Tour só de Jornada: não precisa de tela de início.' : undefined) : 'Informe o sistema e a tela de início.',
    },
    {
      label: `${total} passo${total === 1 ? '' : 's'} cadastrado${total === 1 ? '' : 's'}`,
      status: total > 0 ? 'ok' : 'critico',
      detalhe: total > 0 ? undefined : 'Adicione pelo menos um passo para o tour funcionar.',
    },
    {
      label: 'Onde o tour será usado',
      status: form.permite_autonomo || form.permite_jornada ? 'ok' : 'critico',
      detalhe: form.permite_autonomo || form.permite_jornada ? undefined : 'Escolha Jornada, autônomo ou ambos.',
    },
    {
      label: semTitulo === 0 ? 'Todos os passos têm título' : `${semTitulo} passo${semTitulo === 1 ? '' : 's'} sem título`,
      status: semTitulo === 0 ? 'ok' : 'critico',
      detalhe: semTitulo === 0 ? undefined : 'Título do passo é obrigatório para salvar o tour.',
    },
    {
      label: semSeletor === 0 ? 'Itens da tela identificados' : `${semSeletor} passo${semSeletor === 1 ? '' : 's'} sem item da tela`,
      // Item vazio só bloqueia de verdade quando a exibição autônoma está
      // ativa (handleSubmit) — com ela inativa, é só um aviso: o tour ainda
      // pode ser salvo e usado como etapa de Jornada enquanto for revisado.
      status: semSeletor === 0 ? 'ok' : (form.ativo ? 'critico' : 'aviso'),
      detalhe: semSeletor > 0 ? 'Grave o fluxo no sistema para o tour saber o que destacar.' : undefined,
    },
    {
      label: `Exibição autônoma: ${form.ativo ? 'ativa' : 'inativa'}`,
      status: form.ativo ? 'ok' : 'neutro',
      detalhe: descreverUsoIndependente(form),
    },
    {
      label: 'Gatilhos',
      status: form.ativo && form.permite_autonomo ? (form.gatilhos.length > 0 ? 'ok' : 'critico') : 'neutro',
      detalhe: form.ativo && form.permite_autonomo && form.gatilhos.length === 0 ? 'Um tour ativado precisa de pelo menos um gatilho.' : undefined,
    },
    ...errosGatilhos(form.gatilhos).map((erro): ChecklistItem => ({
      label: `Gatilho ${erro.indice + 1} (${rotuloGatilho(form.gatilhos[erro.indice].tipo)}) incompleto`,
      status: 'critico',
      detalhe: erro.mensagem,
    })),
    {
      label: 'Frequência de exibição',
      status: intervaloInvalido(form.frequencia, form.frequencia_intervalo_dias) ? 'critico' : 'ok',
      detalhe: intervaloInvalido(form.frequencia, form.frequencia_intervalo_dias) ? 'Informe um intervalo inteiro positivo em dias.' : undefined,
    },
  ]

  if (origemDestino) {
    items.push({
      label: 'Confira destino, gatilhos e domínios após trocar o sistema',
      status: 'aviso',
      detalhe: `Há itens preenchidos para o sistema “${origemDestino}”.`,
    })
  }

  if (semRota > 0) {
    items.push({
      label: 'Navegação que não pode ser verificada',
      status: form.ativo ? 'critico' : 'aviso',
      detalhe: 'Grave o trecho novamente ou remova a espera. Não é preciso informar nada técnico.',
    })
  }

  if (form.ativo && algumIncompleto) {
    items.push({
      label: 'Tour ativado com passo incompleto',
      status: 'critico',
      detalhe: 'Existe passo sem título, sem o item da tela ou com navegação não verificável. Complete os passos pendentes ou desative a exibição autônoma.',
    })
  }

  if (algumComCss) {
    items.push({
      label: 'Teste o tour no sistema',
      status: 'neutro',
      detalhe: 'Se a tela do sistema mudar, algum item pode deixar de ser encontrado.',
    })
  }

  return items
}

const CHECKLIST_STATUS: Record<ChecklistStatus, { icon: string; className: string }> = {
  ok: { icon: 'check_circle', className: 'text-tertiary' },
  aviso: { icon: 'warning', className: 'text-[#e65100]' },
  critico: { icon: 'error', className: 'text-error' },
  neutro: { icon: 'info', className: 'text-outline' },
}

function ChecklistCard({ items }: { items: ChecklistItem[] }) {
  const temCritico = items.some(i => i.status === 'critico')
  const temAviso = items.some(i => i.status === 'aviso')

  const resumo = temCritico
    ? { texto: 'Pendências críticas', className: 'bg-error-container text-on-error-container' }
    : temAviso
    ? { texto: 'Pequenos ajustes recomendados', className: 'bg-[#fff8e1] text-[#e65100]' }
    : { texto: 'Tudo certo', className: 'bg-tertiary/10 text-tertiary' }

  return (
    <div className={card}>
      <CardHeader
        icon="fact_check"
        iconBg="bg-primary-fixed"
        iconColor="text-primary"
        title="Revisão do tour"
        description="Confira os dados e pendências antes de criar ou salvar."
        action={
          <span className={`px-2.5 py-1 rounded-full text-[11px] font-bold uppercase whitespace-nowrap ${resumo.className}`}>
            {resumo.texto}
          </span>
        }
      />
      <ul className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        {items.map((item, i) => {
          const cfg = CHECKLIST_STATUS[item.status]
          return (
            <li key={i} className="flex items-start gap-2.5 p-3 rounded-xl bg-surface-container-low border border-outline-variant/50">
              <span className={`material-symbols-outlined text-[18px] shrink-0 mt-0.5 ${cfg.className}`}>{cfg.icon}</span>
              <div>
                <p className="text-body-md text-on-surface leading-snug">{item.label}</p>
                {item.detalhe && <p className="text-[12px] text-on-surface-variant mt-0.5 leading-relaxed">{item.detalhe}</p>}
              </div>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

function InformacoesTour({ form, passos, segmentado }: { form: FormState; passos: PassoState[]; segmentado: boolean }) {
  const destino = !form.permite_autonomo
    ? 'Somente dentro de Jornadas'
    : form.modo_identificacao === 'sistema_tela'
    ? form.tela || 'Tela não informada'
    : form.modo_identificacao === 'data_cy'
      ? `data-cy: ${form.data_cy || 'não informado'}`
      : `URL: ${form.url_contem || 'não informada'}`
  const gatilhos = form.permite_autonomo ? form.gatilhos.map(g => rotuloGatilho(g.tipo)).join(', ') : ''
  const distribuicao = form.permite_autonomo && form.permite_jornada
    ? 'Autônomo e Jornada'
    : form.permite_autonomo
      ? 'Autônomo'
      : form.permite_jornada
        ? 'Jornada'
        : 'Nenhuma origem'

  return (
    <div className="grid grid-cols-1 gap-3 rounded-2xl border border-outline-variant bg-surface-container-low/40 p-4 sm:grid-cols-2">
      <div><p className="text-[10px] font-bold uppercase tracking-wider text-outline">Tour</p><p className="mt-1 text-body-md font-bold text-on-surface">{form.titulo || 'Sem título'}</p><p className="text-[12px] text-on-surface-variant">{form.descricao || 'Sem descrição'}</p></div>
      <div><p className="text-[10px] font-bold uppercase tracking-wider text-outline">Destino</p><p className="mt-1 text-body-md font-bold text-on-surface">{form.sistema || 'Sistema não informado'}</p><p className="text-[12px] text-on-surface-variant">{destino}</p></div>
      <div><p className="text-[10px] font-bold uppercase tracking-wider text-outline">Distribuição</p><p className="mt-1 text-body-md font-bold text-on-surface">{distribuicao}</p><p className="text-[12px] text-on-surface-variant">Exibição autônoma {form.ativo ? 'ativa' : 'inativa'} ·{segmentado ? 'segmentado' : 'todos os contextos'}</p>{form.permite_autonomo && <p className="text-[12px] text-on-surface-variant">Gatilhos: {gatilhos || 'nenhum'}</p>}</div>
      <div><p className="text-[10px] font-bold uppercase tracking-wider text-outline">Passos</p><p className="mt-1 text-body-md font-bold text-on-surface">{passos.length} passo{passos.length === 1 ? '' : 's'}</p><p className="text-[12px] text-on-surface-variant">{passos.filter(p => !p.navegacao && p.seletor.trim()).length} com item da tela{passos.some(p => p.navegacao) ? ` · ${passos.filter(p => p.navegacao).length} de navegação` : ''}</p></div>
    </div>
  )
}

// ─── Alertas de configuração por passo ─────────────────────────────────────
// Heurística por nome do seletor (o admin não tem acesso ao DOM real da tela
// integrada — só ao texto do seletor cadastrado). Só orienta, nunca bloqueia
// o salvamento; isso orienta a revisão antes de usar o tour em uma jornada.
const REGEX_CAMPO_PREENCHIVEL = /input|select|autocomplete|combobox|busca|search|campo|filtro|dropdown|typeahead/i
const REGEX_BOTAO_OU_ACAO = /bot[aã]o|button|\bbtn\b|a[cç][aã]o|link|clique|click|salvar|confirmar|enviar|cancelar|fechar|remover|excluir/i
// Classes geradas por framework (Angular, ng-zorro/Ant Design, CSS-in-JS) ou
// dependência de posição entre elementos — mesmo critério usado pelo gravador
// (RECORDER_CLASSES_FRAGEIS em widget.js) pra nunca preferir esse tipo de
// seletor quando há alternativa melhor.
const REGEX_SELETOR_FRAGIL = /\bng-|ant-|css-\w{4,}|\bsc-\w{4,}|nth-child|nth-of-type/i

function alertasPasso(passo: PassoState): string[] {
  const alertas: string[] = []
  const seletor = passo.seletor.trim()

  if (passo.modo_avanco_interacao === 'ao_clicar' && seletor && REGEX_CAMPO_PREENCHIVEL.test(seletor)) {
    alertas.push(
      "Este modo pode avançar no primeiro clique. Para campos de busca, selects ou autocompletes, prefira 'Ao alterar valor' ou 'Ao sumir elemento'."
    )
  }

  if (passo.modo_avanco_interacao === 'ao_alterar_valor' && seletor && REGEX_BOTAO_OU_ACAO.test(seletor)) {
    alertas.push("Este modo é indicado para campos preenchíveis. Para botões, prefira 'Ao clicar'.")
  }

  if (MODOS_AVANCO_COM_CONFIRMACAO.includes(passo.modo_avanco_interacao) && !passo.seletor_confirmacao.trim()) {
    alertas.push('Informe o seletor de confirmação para este modo funcionar corretamente.')
  }

  if (passo.acao_ao_avancar === 'clicar_elemento' && passo.modo_avanco_interacao === 'ao_clicar') {
    alertas.push(
      'Este passo tem duas opções que esperam o clique da pessoa no item (ação no item destacado e modo de avanço). Confirme se as duas são necessárias.'
    )
  }

  if (passo.seletor_tipo === 'css' && seletor && REGEX_SELETOR_FRAGIL.test(seletor)) {
    alertas.push(
      'Este seletor parece depender de classes geradas por framework (ng-*, ant-*, css-in-js) ou de posição entre elementos (nth-child) — tende a quebrar com pequenas mudanças de layout. Prefira data-cy, ID ou name se possível.'
    )
  } else if (passo.seletor_tipo === 'css' && seletor && !seletor.includes('data-cy')) {
    alertas.push('Seletores CSS podem ser frágeis. Sempre que possível, prefira data-cy.')
  }

  if (passo.seletor_tipo === 'area' && seletor && REGEX_SELETOR_FRAGIL.test(seletor)) {
    alertas.push(
      'Este seletor de área parece depender de classes geradas por framework ou de posição entre elementos — mesmo risco de um seletor CSS frágil. Prefira um container com data-cy ou id próprio.'
    )
  }

  if (passo.seletor_tipo === 'area' && passo.acao_ao_avancar === 'clicar_elemento') {
    alertas.push(
      "Este passo destaca uma Área (grupo), mas espera a pessoa clicar nela para avançar. Se não houver onde clicar, use 'Apenas avançar'."
    )
  }

  if (passo.seletor_tipo === 'area' && passo.modo_avanco_interacao === 'ao_alterar_valor') {
    alertas.push(
      "Este modo espera que o próprio elemento destacado tenha um valor preenchível. Para uma Área (grupo), o avanço dispara quando QUALQUER campo dentro do container for alterado — confirme se é isso que você quer."
    )
  }

  return alertas
}

function AlertasConfiguracaoPasso({ passo }: { passo: PassoState }) {
  const alertas = alertasPasso(passo)
  if (alertas.length === 0) return null

  return (
    <div className="md:col-span-2 mt-1">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-[#e65100] mb-1.5">
        <span className="material-symbols-outlined text-[14px]">warning</span>
        Alertas de configuração
      </p>
      <ul className="space-y-1.5">
        {alertas.map((texto, idx) => (
          <li
            key={idx}
            className="flex items-start gap-1.5 text-[11px] leading-relaxed text-[#e65100] bg-[#fff8e1] border border-[#ffe082] rounded-lg px-2.5 py-1.5"
          >
            <span className="material-symbols-outlined text-[13px] shrink-0 mt-0.5">info</span>
            <span>{texto}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

function PassosEditor({
  passos, selecionado, onSelecionar, onAdicionar, onSetPasso, onRemoverNavegacao, onMover, onDuplicar, onRemover, onReordenar,
  passoRefs, passoDestacado, copiadoPasso, onCopiarSeletor, onCopiarComando, avancadoAberto, onAvancado,
}: {
  passos: PassoState[]
  selecionado: number
  onSelecionar: (index: number) => void
  onAdicionar: () => void
  onSetPasso: (index: number, key: keyof PassoState, value: string) => void
  onRemoverNavegacao: (index: number) => void
  onMover: (index: number, dir: -1 | 1) => void
  onDuplicar: (index: number) => void
  onRemover: (index: number) => void
  onReordenar: (origem: number, destino: number) => void
  passoRefs: { current: Array<HTMLDivElement | null> }
  passoDestacado: number | null
  copiadoPasso: { index: number; tipo: 'seletor' | 'comando' } | null
  onCopiarSeletor: (index: number) => void
  onCopiarComando: (index: number) => void
  avancadoAberto: boolean
  onAvancado: (aberto: boolean) => void
}) {
  const [arrastado, setArrastado] = useState<number | null>(null)
  const indice = passos[selecionado] ? selecionado : 0
  const passo = passos[indice] ?? PASSO_VAZIO
  const definir = (key: Exclude<keyof PassoState, 'navegacao'>) => (value: string) => onSetPasso(indice, key, value)
  const pendencia = pendenciaPasso(passo)
  const alertas = alertasPasso(passo).length

  return (
    <div className="tour-passos min-w-0">
    <div className="tour-passos-grade grid min-w-0 grid-cols-1 gap-4">
      <section className="tour-passos-lista min-w-0 rounded-2xl border border-outline-variant bg-surface-bright p-4" aria-label="Lista de passos">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h3 className="flex items-center gap-2 text-title-md font-bold text-on-surface">
              <span className="material-symbols-outlined text-[20px] text-primary">format_list_numbered</span>
              Passos <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary">{passos.length}</span>
            </h3>
            <p className="mt-1 text-[11px] text-on-surface-variant">Selecione um passo para editar.</p>
          </div>
        </div>
        <div className="mt-4 space-y-2">
          {passos.map((item, i) => {
            const falta = pendenciaPasso(item)
            const incompleto = !item.titulo.trim() || falta !== null
            return (
              <div
                key={item.id ?? `passo-${i}`}
                ref={el => { passoRefs.current[i] = el }}
                draggable
                onDragStart={() => setArrastado(i)}
                onDragOver={e => e.preventDefault()}
                onDrop={() => { if (arrastado != null) onReordenar(arrastado, i); setArrastado(null) }}
                className={`rounded-xl border transition-all ${passoDestacado === i ? 'border-primary ring-2 ring-primary/30' : ''} ${i === indice ? 'border-primary bg-primary/5' : 'border-outline-variant bg-surface-container-low/40'}`}
              >
                <button type="button" onClick={() => onSelecionar(i)} className="flex min-h-[60px] w-full items-center gap-2 px-2.5 py-2 text-left" aria-current={i === indice ? 'step' : undefined}>
                  <span className="material-symbols-outlined hidden cursor-grab text-[17px] text-outline sm:inline" aria-hidden="true">drag_indicator</span>
                  <span className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold ${i === indice ? 'bg-primary text-on-primary' : 'bg-surface-container-high text-on-surface-variant'}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className={`block truncate text-[12px] font-bold ${i === indice ? 'text-primary' : 'text-on-surface'}`}>{item.titulo.trim() || 'Sem título'}</span>
                    <span className="mt-0.5 block truncate text-[10px] text-on-surface-variant">{falta === 'navegacao' ? 'Navegação não verificável' : item.navegacao ? 'Navegação para outra tela' : falta === 'elemento' ? 'Falta identificar o item' : falta === 'confirmacao' ? 'Falta o item que aparece ou some' : 'Item da tela informado'}</span>
                  </span>
                  <span className={`material-symbols-outlined text-[17px] ${incompleto ? 'text-[#e65100]' : 'text-tertiary'}`} title={incompleto ? 'Passo pendente' : 'Passo configurado'}>{incompleto ? 'warning' : 'check_circle'}</span>
                </button>
              </div>
            )
          })}
        </div>
        <button type="button" onClick={onAdicionar} className="mt-3 flex min-h-11 w-full items-center justify-center gap-1.5 rounded-xl border border-dashed border-primary/50 text-label-md font-bold text-primary transition-colors hover:bg-primary/5">
          <span className="material-symbols-outlined text-[18px]">add</span> Adicionar passo
        </button>
        <p className="mt-2 text-[10px] leading-relaxed text-outline">Arraste para reordenar ou use os controles acessíveis no editor.</p>
      </section>

      <section className="min-w-0 rounded-2xl border border-outline-variant bg-surface-bright" aria-label={`Editor do passo ${indice + 1}`}>
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-outline-variant/50 px-4 py-4">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-wider text-primary">Passo {indice + 1} de {passos.length}</p>
            <h3 className="mt-1 text-title-md font-bold text-on-surface">Editar passo</h3>
            <p className="mt-0.5 text-[11px] text-on-surface-variant">O que a pessoa lê e o que acontece neste passo.</p>
          </div>
          <div className="flex items-center gap-1">
            <Tooltip label="Mover para cima">
              <button type="button" onClick={() => onMover(indice, -1)} disabled={indice === 0} aria-label="Mover passo para cima" className="flex h-11 w-11 items-center justify-center rounded-xl text-on-surface-variant hover:bg-surface-container-high disabled:opacity-30"><span className="material-symbols-outlined text-[18px]">arrow_upward</span></button>
            </Tooltip>
            <Tooltip label="Mover para baixo">
              <button type="button" onClick={() => onMover(indice, 1)} disabled={indice === passos.length - 1} aria-label="Mover passo para baixo" className="flex h-11 w-11 items-center justify-center rounded-xl text-on-surface-variant hover:bg-surface-container-high disabled:opacity-30"><span className="material-symbols-outlined text-[18px]">arrow_downward</span></button>
            </Tooltip>
            <Tooltip label="Duplicar passo">
              <button type="button" onClick={() => onDuplicar(indice)} aria-label="Duplicar passo" className="flex h-11 w-11 items-center justify-center rounded-xl text-on-surface-variant hover:bg-surface-container-high"><span className="material-symbols-outlined text-[18px]">content_copy</span></button>
            </Tooltip>
            <Tooltip label="Excluir passo">
              <button type="button" onClick={() => onRemover(indice)} disabled={passos.length === 1} aria-label="Excluir passo" className="flex h-11 w-11 items-center justify-center rounded-xl text-error hover:bg-error-container disabled:opacity-30"><span className="material-symbols-outlined text-[18px]">delete</span></button>
            </Tooltip>
          </div>
        </div>
        <div className="space-y-4 p-4">
          <div>
            <label htmlFor="tour-passo-titulo" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Título do passo <span className="text-error">*</span></label>
            <input id="tour-passo-titulo" value={passo.titulo} maxLength={100} onChange={e => definir('titulo')(e.target.value)} placeholder="Ex: Crie um novo agendamento" className={field} />
            <p className="mt-1 text-right text-[10px] text-outline">{passo.titulo.length}/100</p>
          </div>
          <div>
            <label htmlFor="tour-passo-descricao" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Descrição</label>
            <textarea id="tour-passo-descricao" value={passo.descricao} maxLength={200} onChange={e => definir('descricao')(e.target.value)} placeholder="Instrução exibida ao usuário neste passo" rows={3} className={`${field} resize-none`} />
            <p className="mt-1 text-right text-[10px] text-outline">{passo.descricao.length}/200</p>
          </div>
          <div className="rounded-xl bg-surface-container-low p-3 text-body-sm text-on-surface">
            <p className="font-bold">O que acontece neste passo</p>
            <p className="mt-1">{descreverAvancoPasso(passo)}</p>
            {passo.navegacao && (
              <div className="mt-2">
                <p className="text-on-surface-variant">Etapa de navegação sugerida pela gravação. Depois dela precisa haver um passo na tela de destino.</p>
                {passo.seletor.trim()
                  ? <button type="button" onClick={() => onRemoverNavegacao(indice)} className="min-h-11 rounded-lg text-label-md font-bold text-primary">Não esperar a navegação</button>
                  : <p className="text-on-surface-variant">Para não esperar a navegação, remova este passo.</p>}
              </div>
            )}
            <p className={`mt-1 flex items-start gap-1.5 ${pendencia ? 'text-[#e65100]' : 'text-on-surface-variant'}`}>
              <span aria-hidden="true" className="material-symbols-outlined shrink-0 overflow-hidden text-[16px]">{pendencia ? 'warning' : 'check_circle'}</span>
              <span>
                {pendencia === 'navegacao'
                  ? 'Grave o trecho novamente ou remova a espera. Rascunho inativo pode ser salvo.'
                  : passo.navegacao
                  ? 'Depois de salvar, confira em “Testar tour”.'
                  : pendencia === 'elemento'
                  ? 'Falta identificar o item da tela. Grave o fluxo no sistema ou informe o seletor em “Avançado”.'
                  : pendencia === 'confirmacao'
                    ? 'Falta indicar, em “Avançado”, qual item deve aparecer ou sumir.'
                    : 'Item da tela informado. Depois de salvar, confira em “Testar tour”.'}
              </span>
            </p>
          </div>
          <details id="tour-passo-avancado" open={avancadoAberto} onToggle={e => onAvancado(e.currentTarget.open)} className="rounded-xl border border-outline-variant">
          <summary className="min-h-11 cursor-pointer px-3 py-3 text-label-md font-bold text-on-surface">
            Avançado: ajustes técnicos{alertas > 0 ? ` (${alertas} alerta${alertas === 1 ? '' : 's'})` : ''}
          </summary>
          <div className="tour-campos space-y-4 border-t border-outline-variant/50 p-3">
          <div className="tour-campos-par grid grid-cols-1 gap-4">
            <div>
              <label htmlFor="tour-passo-tipo" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Tipo de seletor <span className="text-error">*</span></label>
              <Select id="tour-passo-tipo" value={passo.seletor_tipo} onChange={definir('seletor_tipo')} options={SELETOR_TIPOS} size="sm" />
              <p className="mt-1 text-[11px] leading-relaxed text-on-surface-variant">{legendaTipoSeletor(passo.seletor_tipo)}</p>
            </div>
            <div>
              <label htmlFor="tour-passo-seletor" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Seletor <span className="text-error">*</span></label>
              <input id="tour-passo-seletor" value={passo.seletor} onChange={e => definir('seletor')(normalizarSeletorInput(passo.seletor_tipo, e.target.value))} placeholder={passo.seletor_tipo === 'css' ? '#botao-novo-agendamento' : passo.seletor_tipo === 'id' ? 'novo-agendamento-btn' : passo.seletor_tipo === 'area' ? '.filtros-agenda' : 'novo-agendamento-btn'} className={`${field} font-mono text-[13px]`} />
              <p className="mt-1 text-[11px] leading-relaxed text-on-surface-variant">{passo.seletor_tipo === 'data_cy' ? 'Somente o valor do data-cy.' : passo.seletor_tipo === 'id' ? 'Somente o valor do id.' : passo.seletor_tipo === 'area' ? 'Seletor CSS do container que representa o grupo.' : 'Seletor CSS completo.'}</p>
              <div className="mt-1 flex flex-wrap gap-1">
                <button type="button" onClick={() => onCopiarSeletor(indice)} disabled={!passo.seletor.trim()} className="min-h-10 rounded-lg px-2 text-[11px] font-bold text-on-surface-variant hover:bg-surface-container-high disabled:opacity-30"><span className="material-symbols-outlined mr-1 text-[13px]">{copiadoPasso?.index === indice && copiadoPasso.tipo === 'seletor' ? 'check' : 'content_copy'}</span>{copiadoPasso?.index === indice && copiadoPasso.tipo === 'seletor' ? 'Copiado!' : 'Copiar seletor'}</button>
                <Tooltip label="Copia um comando para colar no console da página real. Não testa nada aqui.">
                  <button type="button" onClick={() => onCopiarComando(indice)} disabled={!passo.seletor.trim()} aria-label="Copiar diagnóstico do seletor para o console da página real" className="min-h-10 rounded-lg px-2 text-[11px] font-bold text-on-surface-variant hover:bg-surface-container-high disabled:opacity-30"><span aria-hidden="true" className="material-symbols-outlined mr-1 text-[13px]">{copiadoPasso?.index === indice && copiadoPasso.tipo === 'comando' ? 'check' : 'terminal'}</span>{copiadoPasso?.index === indice && copiadoPasso.tipo === 'comando' ? 'Copiado!' : 'Copiar diagnóstico'}</button>
                </Tooltip>
              </div>
            </div>
          </div>
          <div className="tour-campos-par grid grid-cols-1 gap-4">
            <div><label htmlFor="tour-passo-posicao" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Posição do tooltip</label><Select id="tour-passo-posicao" value={passo.tooltip_posicao} onChange={definir('tooltip_posicao')} options={TOOLTIP_POSICOES} size="sm" /></div>
            <div><label htmlFor="tour-passo-acao" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Ação no item destacado</label><Select id="tour-passo-acao" value={passo.acao_ao_avancar} onChange={definir('acao_ao_avancar')} options={ACOES_AO_AVANCAR} size="sm" /><p className="mt-1 text-[11px] text-on-surface-variant">{passo.acao_ao_avancar === 'abrir_com_proximo' ? 'Só abre menus e formulários liberados pela integração do seu sistema. Sem essa liberação, a pessoa precisa clicar no item.' : 'Avançar pelo botão Próximo ou esperar a pessoa clicar no item destacado.'}</p></div>
          </div>
          <div>
            <label htmlFor="tour-passo-modo" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Como avançar este passo?</label>
            <Select id="tour-passo-modo" value={passo.modo_avanco_interacao} onChange={definir('modo_avanco_interacao')} options={MODOS_AVANCO_INTERACAO} size="sm" />
            <p className="mt-1 text-[11px] leading-relaxed text-on-surface-variant">No modo manual, o usuário usa Próximo. Nos demais, o widget aguarda a interação configurada.</p>
          </div>
          {MODOS_AVANCO_COM_CONFIRMACAO.includes(passo.modo_avanco_interacao) && <div><label htmlFor="tour-passo-confirmacao" className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Seletor de confirmação <span className="text-error">*</span></label><input id="tour-passo-confirmacao" value={passo.seletor_confirmacao} onChange={e => definir('seletor_confirmacao')(e.target.value)} placeholder='[data-cy="overlay-aberto"] ou .dropdown-aberto' className={`${field} font-mono text-[13px]`} /><p className="mt-1 text-[11px] text-on-surface-variant">Elemento que deve aparecer ou sumir antes de avançar.</p></div>}
          <AlertasConfiguracaoPasso passo={passo} />
          </div>
          </details>
        </div>
      </section>
    </div>
    </div>
  )
}

export function TourForm() {
  const { id } = useParams<{ id: string }>()
  const sessao = useSessaoEditor(id, 'TOURS')
  return <TourEditor key={sessao} />
}

function TourEditor() {
  const { id } = useParams<{ id: string }>()
  const isEdit = Boolean(id)
  const navigate = useNavigate()
  const location = useLocation()
  const retornoLista = useRetornoLista()
  const { user } = useAuth()
  const podeGerenciarConfiguracoes = podeGerenciarModulo(user, 'CONFIGURACOES')

  const [form, setForm] = useState<FormState>(EMPTY)
  const [passos, setPassos] = useState<PassoState[]>([{ ...PASSO_VAZIO }])
  // [] = sem segmentação (todos os contextos elegíveis). O modo visual fica
  // separado para que "Por cliente" e "Por perfil" apareçam antes de haver
  // valores preenchidos nos campos.
  const [regrasSegmentacao, setRegrasSegmentacao] = useState<RegraSegmentacaoTour[]>([])
  const [modoSegmentacao, setModoSegmentacao] = useState<ModoSegmentacaoTour>('todos')
  const [confirmarImpactoJornada, setConfirmarImpactoJornada] = useState(false)
  const [loadingTour, setLoadingTour] = useState(isEdit)
  // Fase 6E — só relevante na criação (isEdit=false): busca resumo.total
  // (mesmo endpoint paginado já usado em tours/Index.tsx, ver
  // server/src/controllers/tours.ts listar()) pra saber se o trial já
  // bateu no limite antes de liberar o formulário — sem endpoint novo,
  // pageSize=1 só pra não trazer os tours inteiros à toa.
  const [carregandoLimite, setCarregandoLimite] = useState(!isEdit)
  const [limiteTours, setLimiteTours] = useState<LimiteTrialInfo>(LIMITE_TRIAL_NAO_ATINGIDO)
  // Separado de `error` (usado só para validação/erro de salvar) de
  // propósito — sem essa separação, uma falha no GET /tours/:id ainda
  // renderizava o formulário normalmente, caindo no PASSO_VAZIO default (só
  // 1 passo em branco) e parecendo "os passos não carregaram" mesmo que o
  // tour real tivesse vários — e "Salvar" nesse estado substituiria os
  // passos existentes pelo que estivesse preenchido ali. Ver render mais
  // abaixo: com loadError, o formulário nem chega a aparecer.
  const [loadError, setLoadError] = useState<string | null>(null)
  // Só o id efetivamente lido pode ser exibido e salvo.
  const [idCarregado, setIdCarregado] = useState<string | null>(null)
  const [tentativa, setTentativa] = useState(0)
  // Último estado persistido (ou os defaults do novo), após hidratação.
  const [assinaturaSalva, setAssinaturaSalva] = useState<string | null>(null)
  // CONS-02: carimbo da versão sobre a qual o rascunho foi montado (só muda em carga ou save bem-sucedido).
  const [tokenEdicao, setTokenEdicao] = useState<string | null>(null)
  const [conflito, setConflito] = useState<string | null>(null)
  const [recarregando, setRecarregando] = useState(false)
  const [versaoRecarregada, setVersaoRecarregada] = useState(false)
  const tituloPaginaRef = useRef<HTMLHeadingElement>(null)
  const emAcaoRef = useRef(false) // guarda síncrona contra duplo envio
  const montadoRef = useRef(true)
  useEffect(() => {
    montadoRef.current = true
    return () => { montadoRef.current = false }
  }, [])
  const [submitting, setSubmitting] = useState(false)
  const [revisaoAberta, setRevisaoAberta] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [success, setSuccess] = useState(false)
  const [copiadoPasso, setCopiadoPasso] = useState<{ index: number; tipo: 'seletor' | 'comando' } | null>(null)
  const [passoSelecionado, setPassoSelecionado] = useState(0)
  const [avancadoAberto, setAvancadoAberto] = useState(false)
  // Abre em "Geral": nome e destino são o começo do cadastro.
  const [secaoConfiguracao, setSecaoConfiguracao] = useState<SecaoConfiguracaoTour>('geral')
  // Destino, gatilhos e domínios ainda não conferidos após uma troca de sistema.
  const [pendenciaSistema, setPendenciaSistema] = useState<PendenciaSistema | null>(null)
  // Com o autônomo desmarcado, o campo corrigido não pode sumir no meio da digitação.
  const [manterCorrecao, setManterCorrecao] = useState(false)
  const temCampoInvalido = errosGatilhos(form.gatilhos).length > 0 || intervaloInvalido(form.frequencia, form.frequencia_intervalo_dias)
  useEffect(() => {
    if (temCampoInvalido && !manterCorrecao) setManterCorrecao(true)
  }, [temCampoInvalido, manterCorrecao])
  const sistemaAoFocar = useRef('')
  // Campo a focar depois que a seção com o erro for renderizada.
  const [campoComErro, setCampoComErro] = useState<string | null>(null)
  useEffect(() => {
    if (!campoComErro) return
    document.getElementById(campoComErro)?.focus()
    setCampoComErro(null)
  }, [campoComErro])

  // ─── Veio do Dashboard (Funil por passo → "Editar passo", ?passo=N) ────
  // Só rola/destaca a lista de passos uma vez, na carga inicial — nunca de
  // novo por causa de edição normal (adicionar/mover/remover passo), que
  // também muda `passos`. Ver efeito logo abaixo de carregarTour.
  const passoRefs = useRef<Array<HTMLDivElement | null>>([])
  const [passoDestacado, setPassoDestacado] = useState<number | null>(null)
  const scrollParaPassoFeitoRef = useRef(false)

  // ─── Gravar/editar fluxo no sistema ────────────────────────────────────
  // ?gravar=1: entrada vinda do Dashboard e da rota antiga /tours/gravador.
  const [entradaGravador] = useState(() => new URLSearchParams(location.search).get('gravar') === '1')
  const abrirNaGravacao = useRef(entradaGravador)
  const [fluxoSistemaAberto, setFluxoSistemaAberto] = useState(abrirNaGravacao.current)
  const [campoUrl, setCampoUrl] = useState({ url: '', sugerida: '' })
  const urlInicialGravador = campoUrl.url
  // Endereço digitado que ficou de outro sistema: mantido, com aviso, até a pessoa decidir.
  const [urlMantida, setUrlMantida] = useState(false)
  const [erroGravador, setErroGravador] = useState<string | null>(null)
  const [avisoGravador, setAvisoGravador] = useState<string | null>(null)
  const [gravadorExcedeu, setGravadorExcedeu] = useState(false)
  const { abrir: abrirAutorizado, abrindo: autorizando } = useAutorizacaoPrevia()
  const [jsonColadoTexto, setJsonColadoTexto] = useState('')
  const [erroColar, setErroColar] = useState<string | null>(null)
  const [avisoColar, setAvisoColar] = useState<string | null>(null)
  const [passosTrazidos, setPassosTrazidos] = useState<number | null>(null)
  const [passosPendentes, setPassosPendentes] = useState<PassoState[] | null>(null)
  const [colarManualAberto, setColarManualAberto] = useState(false)
  const campoColarRef = useRef<HTMLTextAreaElement | null>(null)
  // A leitura da área de transferência é assíncrona: a decisão de confirmar usa os passos do momento.
  const passosRef = useRef(passos)
  passosRef.current = passos
  const entregaRef = useRef<{ id: string; sistemaId: string; conteudo: string } | null>(null)
  // "Testar estes passos" (testarPassosColados) — preview sem persistência,
  // não mexe em erroColar (ações independentes).
  const [erroTestarPassos, setErroTestarPassos] = useState<string | null>(null)
  const [avisoTeste, setAvisoTeste] = useState<string | null>(null)
  // Feedback do teste vale só para o texto testado: qualquer mudança (digitada ou programática) o invalida.
  const versaoJsonRef = useRef(0)
  useEffect(() => {
    versaoJsonRef.current += 1
    setErroTestarPassos(null)
    setAvisoTeste(null)
  }, [jsonColadoTexto])
  const [copiadoPassosGravador, setCopiadoPassosGravador] = useState(false)
  const [retornoDireto, setRetornoDireto] = useState(false)

  // Alimenta os seletores de sistema/tela e o catálogo de domínios da regra de
  // segmentação campo "dominio" (ver CampoDominiosRegra abaixo).
  const [sistemasConfig, setSistemasConfig] = useState<Sistema[]>([])
  const [catalogoTelas, setCatalogoTelas] = useState<TelaCatalogo[]>([])
  const [erroCatalogo, setErroCatalogo] = useState<string | null>(null)
  const [carregandoCatalogo, setCarregandoCatalogo] = useState(true)
  const [modalNovaTelaAberto, setModalNovaTelaAberto] = useState(false)
  const [formNovaTela, setFormNovaTela] = useState(TELA_CATALOGO_EMPTY_FORM)
  const [salvandoNovaTela, setSalvandoNovaTela] = useState(false)
  const [erroNovaTela, setErroNovaTela] = useState<string | null>(null)
  const carregarCatalogo = useCallback((sinal: { cancelado: boolean } = { cancelado: false }) => {
    setCarregandoCatalogo(true)
    setErroCatalogo(null)
    Promise.all([
      get<Sistema[]>('/sistemas?ativo=true'),
      get<TelaCatalogo[]>('/catalogo-telas?ativo=true'),
    ]).then(([sistemas, telas]) => {
      if (sinal.cancelado) return
      setSistemasConfig(sistemas)
      setCatalogoTelas(telas)
      if (!isEdit) {
        const sistemaPadrao = sistemaInicialDoNovoTour(sistemas, entradaGravador)
        if (sistemaPadrao) setForm(prev => prev.sistema.trim() ? prev : { ...prev, sistema: sistemaPadrao.identificador })
        setAssinaturaSalva(assinaturaTour({ ...EMPTY, sistema: sistemaPadrao?.identificador ?? '' }, [PASSO_VAZIO], []))
      }
    }).catch(error => {
      if (!sinal.cancelado) setErroCatalogo(error instanceof Error ? error.message : 'Não foi possível carregar sistemas e telas.')
    }).finally(() => {
      if (!sinal.cancelado) setCarregandoCatalogo(false)
    })
  }, [isEdit, entradaGravador])

  useEffect(() => {
    const sinal = { cancelado: false }
    carregarCatalogo(sinal)
    return () => { sinal.cancelado = true }
  }, [carregarCatalogo])

  // Fase 6E — ver comentário de carregandoLimite/limiteTours acima.
  useEffect(() => {
    if (isEdit) return
    get<TourGuiadoListaPaginada>('/tours?page=1&pageSize=1')
      .then(data => {
        setLimiteTours(limiteTrial(user?.tenant.plano, user?.tenant.plano?.limite_tours_ativos, data.resumo.total, 'tour'))
      })
      .catch(() => {})
      .finally(() => setCarregandoLimite(false))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit])

  // Feedback de "salvo com sucesso" sobrevive ao redirecionamento pós-criação
  // (de /tours/novo para /tours/:id/editar) via router state, em vez de um
  // timer artificial. Consome e limpa o state para não reaparecer em
  // navegações futuras (voltar, atualizar a página).
  useEffect(() => {
    if (isEdit && (location.state as { justSaved?: boolean } | null)?.justSaved) {
      setSuccess(true)
      navigate(location.pathname, { replace: true, state: retornoLista?.state ?? null })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, location.state])

  // Única entrada de uma versão lida no editor: rascunho, referência de
  // "sujo" e token mudam juntos. Devolve false, sem alterar nada, quando os
  // passos vieram ilegíveis.
  const aplicarTour = useCallback((t: TourGuiado, tourId: string): boolean => {
    const formLido: FormState = {
      titulo: t.titulo,
      descricao: t.descricao ?? '',
      sistema: t.sistema,
      modo_identificacao: t.modo_identificacao,
      tela: t.tela ?? '',
      data_cy: t.data_cy ?? '',
      url_contem: t.url_contem ?? '',
      prioridade: String(t.prioridade ?? 0),
      ativo: t.ativo && (t.permite_autonomo ?? t.ativo),
      permite_autonomo: t.permite_autonomo ?? t.ativo,
      permite_jornada: t.permite_jornada ?? true,
      publico_geral: !(t.segmentacao_regras?.length),
      gatilhos: t.gatilhos ?? [],
      frequencia: t.frequencia ?? 'uma_vez_por_usuario',
      frequencia_intervalo_dias: t.frequencia_intervalo_dias != null ? String(t.frequencia_intervalo_dias) : '',
    }
    // Preserva a ordem já retornada pela API (buscarPorId ordena por
    // `ordem` — ver include em tours.ts) e o id de cada passo existente
    // (usado só pra exibir/copiar; o PUT sempre substitui a lista
    // inteira, não casa por id — ver handleSubmit).
    //
    // Cada passo é transformado isoladamente (try/catch por item, não um
    // único .map() para a lista inteira) — um passo com formato
    // inesperado (dado legado, campo em formato diferente) não pode
    // descartar TODOS os outros só porque um deles falhou.
    const passosRecebidos = t.passos ?? []
    const passosTransformados = passosRecebidos
      .map((p): PassoState | null => {
        try {
          return {
            id: p.id,
            titulo: p.titulo,
            descricao: p.descricao ?? '',
            seletor_tipo: p.seletor_tipo,
            seletor: p.seletor,
            tooltip_posicao: p.tooltip_posicao,
            acao_ao_avancar: p.acao_ao_avancar || 'apenas_avancar',
            modo_avanco_interacao: p.modo_avanco_interacao || 'manual',
            seletor_confirmacao: p.seletor_confirmacao ?? '',
            secao: p.secao ?? '',
            ...(p.navegacao ? { navegacao: p.navegacao } : {}),
            ...(p.politica_alvo === 1 ? { politica_alvo: 1 as const } : {}),
          }
        } catch (erroPasso) {
          const motivo = erroPasso instanceof Error ? erroPasso.message : String(erroPasso)
          // eslint-disable-next-line no-console
          console.error('[tours/Form] passo descartado por formato inesperado', { tourId, passo: p, motivo })
          return null
        }
      })
      .filter((p): p is PassoState => p !== null)
    // Só cai no fallback de "nenhum passo preenchido ainda" quando a API
    // de fato não devolveu nenhum passo — se ela devolveu passos mas
    // TODOS falharam a transformação (formato inesperado em massa), isso
    // é sinalizado como erro de carregamento em vez de simular um tour
    // vazio (que o usuário poderia salvar por cima, apagando os
    // originais de verdade).
    if (passosRecebidos.length > 0 && passosTransformados.length === 0) return false
    const caiuEmPassoVazio = passosTransformados.length === 0
    setForm(formLido)
    setPassos(caiuEmPassoVazio ? [{ ...PASSO_VAZIO }] : passosTransformados)
    setPassoSelecionado(0)
    setPendenciaSistema(null)
    setPassosPendentes(null)
    setPassosTrazidos(null)
    setManterCorrecao(false)
    const regrasRecebidas = t.segmentacao_regras ?? []
    setRegrasSegmentacao(regrasRecebidas)
    setModoSegmentacao(resolverModoSegmentacaoTour(regrasRecebidas))
    setConfirmarImpactoJornada(false)
    setAssinaturaSalva(assinaturaTour(formLido, caiuEmPassoVazio ? [PASSO_VAZIO] : passosTransformados, regrasRecebidas))
    setTokenEdicao(t.atualizado_em)
    setConflito(null)
    setIdCarregado(tourId)
    return true
  }, [])

  // Extraída (não só um corpo de useEffect) pra poder ser chamada de novo
  // pelo botão "Tentar novamente" do ErrorState, sem duplicar a lógica.
  const carregarTour = useCallback((tourId: string, sinal: { cancelado: boolean }) => {
    setLoadingTour(true)
    setLoadError(null)
    setTokenEdicao(null)
    setConflito(null)
    get<TourGuiado>(`/tours/${tourId}`)
      .then(t => {
        // Guarda contra resposta desatualizada: se o id mudou (ex.: usuário
        // navegou de uma edição pra outra sem a página recarregar — mesmo
        // componente reaproveitado pelo React Router) ou o componente já
        // desmontou antes desta resposta chegar, uma requisição antiga nunca
        // deve sobrescrever o formulário com dados de outro tour, nem apagar
        // visualmente os passos já preenchidos por uma resposta mais nova
        // que chegou primeiro.
        if (sinal.cancelado) return
        if (!aplicarTour(t, tourId)) {
          setLoadError('Os passos deste tour vieram em um formato inesperado e não puderam ser carregados. Nenhuma alteração foi salva — contate o suporte antes de tentar editar este tour.')
        }
      })
      .catch(e => {
        if (sinal.cancelado) return
        const mensagem = e instanceof Error ? e.message : 'Não foi possível carregar o tour guiado.'
        // Mensagem real do erro (ver services/api.ts) em vez de um texto fixo
        // de "não encontrado" — um erro de rede/servidor não é a mesma coisa
        // que o tour genuinamente não existir.
        setLoadError(mensagem)
      })
      .finally(() => {
        if (!sinal.cancelado) setLoadingTour(false)
      })
  }, [aplicarTour])

  useEffect(() => {
    if (!id) return
    const sinal = { cancelado: false }
    carregarTour(id, sinal)
    return () => { sinal.cancelado = true }
  }, [id, carregarTour, tentativa])

  const pronto = !isEdit || idCarregado === id
  const sujo = pronto && assinaturaSalva !== null && assinaturaSalva !== assinaturaTour(form, passos, regrasSegmentacao)
  const ocupado = submitting || salvandoNovaTela || recarregando
  const pedirSaida = useProtecaoSaida(sujo || jsonColadoTexto.trim() !== '', ocupado)
  const irPara = (destino: string) => pedirSaida(() => navigate(destino, retornoLista))

  // Conflito de versão: o rascunho (e o JSON colado) ficam; some o que daria a entender que foi salvo.
  const registrarConflito = (mensagem: string) => {
    setConflito(mensagem)
    setRevisaoAberta(false)
    setSuccess(false)
    setError(null)
  }

  // Descartar após conflito: o rascunho só é trocado se a leitura der certo (a falha sobe para o diálogo).
  const recarregarVersaoAtual = async () => {
    if (!id || emAcaoRef.current) throw new Error('Outra ação em andamento.') // o diálogo oferece tentar de novo
    emAcaoRef.current = true
    setRecarregando(true)
    // Sem limite, uma leitura pendurada manteria o editor travado; o abort rejeita e o diálogo oferece tentar de novo.
    const controller = new AbortController()
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    try {
      const atual = await get<TourGuiado>(`/tours/${id}`, { signal: controller.signal })
      if (!montadoRef.current) return // trocou de registro ou saiu: resposta obsoleta
      if (!aplicarTour(atual, id)) throw new Error('Passos em formato inesperado.')
      // O JSON colado faz parte do rascunho descartado: não pode sobrescrever a versão recém-lida.
      setJsonColadoTexto('')
      setErroColar(null)
      setAvisoColar(null)
      setErroTestarPassos(null)
      setAvisoTeste(null)
      setVersaoRecarregada(true)
      tituloPaginaRef.current?.focus() // o aviso (dono do foco) sai da tela
    } finally {
      window.clearTimeout(limite)
      emAcaoRef.current = false
      if (montadoRef.current) setRecarregando(false)
    }
  }

  // Rola até o passo (?passo=N, vindo de "Editar passo" no Funil por passo do
  // Dashboard) e destaca por alguns segundos — só depois que o tour real
  // carregou (loadingTour=false, sem loadError), nunca em criação de Tour
  // novo, e só uma vez (scrollParaPassoFeitoRef) pra não disparar de novo
  // quando `passos` muda por edição comum. passo inexistente/inválido (fora
  // do intervalo, não numérico, ausente) é ignorado silenciosamente.
  useEffect(() => {
    if (!isEdit || loadingTour || loadError || scrollParaPassoFeitoRef.current) return
    scrollParaPassoFeitoRef.current = true
    const passoParam = new URLSearchParams(location.search).get('passo')
    // !passoParam cobre ausente (null) e vazio ('') — Number('') seria 0
    // (primeiro passo) por acaso, o que não é a intenção de um valor vazio.
    if (!passoParam) return
    const indice = Number(passoParam)
    if (!Number.isInteger(indice) || indice < 0 || indice >= passos.length) return
    setPassoSelecionado(indice)
    const raf = window.requestAnimationFrame(() => {
      passoRefs.current[indice]?.scrollIntoView({ behavior: 'smooth', block: 'center' })
      setPassoDestacado(indice)
      window.setTimeout(() => {
        setPassoDestacado(prev => (prev === indice ? null : prev))
      }, 2500)
    })
    return () => window.cancelAnimationFrame(raf)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, loadingTour, loadError])

  const set = (key: keyof FormState, value: string | boolean) =>
    setForm(prev => ({ ...prev, [key]: value }))

  const sistemaSelecionado = form.sistema.trim()
  const telasDoSistema = catalogoTelas.filter(tela => tela.sistema === sistemaSelecionado)
  const telaSelecionada = telasDoSistema.find(tela =>
    tela.modo_identificacao === form.modo_identificacao &&
    (tela.tela ?? '') === form.tela &&
    (tela.url_contem ?? '') === form.url_contem &&
    (tela.data_cy ?? '') === form.data_cy
  )

  const selecionarTelaCatalogo = (telaId: string) => {
    const tela = catalogoTelas.find(item => item.id === telaId)
    if (!tela) return
    aplicarTelaDoCatalogo(tela)
  }

  // A tela escolhida é um destino conferido; gatilhos e domínios antigos continuam pendentes.
  const aplicarTelaDoCatalogo = (tela: TelaCatalogo) => {
    const destino = { tela: tela.tela ?? '', data_cy: tela.data_cy ?? '', url_contem: tela.url_contem ?? '' }
    const semDestino = { ...form, tela: '', data_cy: '', url_contem: '' }
    const dominios = valoresSegmentacao(regrasSegmentacao, 'dominio')
    setPendenciaSistema(pendencia => {
      const base = pendenciaAposTrocaDeSistema(pendencia, form.sistema, tela.sistema, semDestino, dominios)
      return base && pendenciaAposDestino({ ...base, destino: semDestino }, semDestino, dominios)
    })
    setForm(prev => ({ ...prev, sistema: tela.sistema, modo_identificacao: tela.modo_identificacao, ...destino }))
  }

  const abrirModalNovaTela = (busca?: string) => {
    const sistemaConfig = sistemasConfig.find(sistema => sistema.identificador === sistemaSelecionado)
    const nomeInicial = busca?.trim() ?? form.tela.trim()
    setErroNovaTela(null)
    setFormNovaTela({
      ...TELA_CATALOGO_EMPTY_FORM,
      nome: nomeInicial,
      sistema_id: sistemaConfig?.id ?? '',
      sistema: sistemaSelecionado,
      modo_identificacao: 'sistema_tela',
      tela: nomeInicial,
    })
    setModalNovaTelaAberto(true)
  }

  const usarTelaCriada = (tela: TelaCatalogo) => {
    setCatalogoTelas(prev => [tela, ...prev.filter(item => item.id !== tela.id)])
    aplicarTelaDoCatalogo(tela)
    setModalNovaTelaAberto(false)
  }

  const salvarNovaTela = async (event: React.FormEvent) => {
    event.preventDefault()
    if (emAcaoRef.current) return
    emAcaoRef.current = true
    setErroNovaTela(null)
    setSalvandoNovaTela(true)
    try {
      const urlConterNormalizada = normalizarPathUrl(formNovaTela.url_contem)
      if (formNovaTela.modo_identificacao === 'url_contem' && !pathUrlValido(urlConterNormalizada)) {
        setErroNovaTela('Informe apenas um caminho relativo, como /app/faturamento.')
        return
      }
      const criada = await post<TelaCatalogo>('/catalogo-telas', {
        ...formNovaTela,
        sistema: sistemasConfig.find(sistema => sistema.id === formNovaTela.sistema_id)?.identificador ?? formNovaTela.sistema,
        tela: formNovaTela.tela.trim() || null,
        url_contem: urlConterNormalizada || null,
        data_cy: formNovaTela.data_cy.trim() || null,
      })
      usarTelaCriada(criada)
    } catch (err) {
      setErroNovaTela(err instanceof Error ? err.message : 'Erro ao criar tela.')
    } finally {
      emAcaoRef.current = false
      setSalvandoNovaTela(false)
    }
  }

  // Trocar o sistema nunca apaga nada: a pessoa escolhe no aviso.
  const conferirTrocaDeSistema = (anterior: string, novo: string) =>
    setPendenciaSistema(pendencia => pendenciaAposTrocaDeSistema(pendencia, anterior, novo, form, valoresSegmentacao(regrasSegmentacao, 'dominio')))

  const alterarSistema = (novo: string) => {
    conferirTrocaDeSistema(form.sistema, novo)
    set('sistema', novo)
  }

  const mudarDestino = (mudanca: Partial<Pick<FormState, 'tela' | 'data_cy' | 'url_contem'>>) => {
    setPendenciaSistema(pendencia => pendenciaAposDestino(pendencia, { ...form, ...mudanca }, valoresSegmentacao(regrasSegmentacao, 'dominio')))
    setForm(prev => ({ ...prev, ...mudanca }))
  }

  const alterarGatilho = (index: number, mudanca: Partial<GatilhoTour>) =>
    setForm(prev => ({ ...prev, gatilhos: prev.gatilhos.map((item, i) => (i === index ? { ...item, ...mudanca } : item)) }))

  // ─── Segmentação por contexto ──────────────────────────────────────────
  const segmentado = regrasSegmentacao.length > 0
  const regrasSegmentacaoAvancadas = regrasSegmentacao.filter(regra => !CAMPOS_SEGMENTACAO_CAMPANHAS.includes(regra.campo as CampoSegmentacaoTour))

  const atualizarCampoSegmentacao = (campo: CampoSegmentacaoTour, valores: string[]) => {
    setRegrasSegmentacao(prev => [
      ...prev.filter(regra => regra.campo !== campo),
      ...(valores.length > 0 ? [{ campo, operador: 'em_lista' as const, valor: valores.join(',') }] : []),
    ])
  }

  const selecionarModoSegmentacao = (modo: ModoSegmentacaoTour) => {
    setModoSegmentacao(modo)
    setRegrasSegmentacao(prev => {
      const camposParaLimpar = modo === 'todos'
        ? [...CAMPOS_SEGMENTACAO_CLIENTE, ...CAMPOS_SEGMENTACAO_PERFIL, 'dominio']
        : modo === 'cliente'
          ? CAMPOS_SEGMENTACAO_PERFIL
          : modo === 'perfil'
            ? CAMPOS_SEGMENTACAO_CLIENTE
            : []
      return prev.filter(regra => !camposParaLimpar.includes(regra.campo as CampoSegmentacaoTour))
    })
  }

  useEffect(() => {
    setForm(prev => ({ ...prev, publico_geral: regrasSegmentacao.length === 0 }))
  }, [regrasSegmentacao.length])

  // MOTOR-01C2: o servidor diz se este ambiente grava alvo único; sem resposta, nada novo nasce estrito.
  const [alvoUnico, setAlvoUnico] = useState(false)
  useEffect(() => {
    Promise.resolve(get<{ alvo_unico?: boolean }>('/tours/recursos'))
      .then(r => setAlvoUnico(r?.alvo_unico === true))
      .catch(() => {})
  }, [])

  // Passo novo passa a exigir alvo único quando o item dele é informado pela primeira vez.
  const setPasso = (index: number, key: keyof PassoState, value: string) =>
    setPassos(prev => prev.map((p, i) => (i !== index ? p : {
      ...p,
      [key]: value,
      // "Próximo abre" só existe junto de "ao clicar" (o servidor recusa o resto).
      ...(key === 'acao_ao_avancar' && value === 'abrir_com_proximo' ? { modo_avanco_interacao: 'ao_clicar' } : {}),
      ...(key === 'modo_avanco_interacao' && value !== 'ao_clicar' && p.acao_ao_avancar === 'abrir_com_proximo' ? { acao_ao_avancar: 'apenas_avancar' } : {}),
      ...(alvoUnico && key === 'seletor' && !p.id && !p.seletor ? { politica_alvo: 1 as const } : {}),
    })))

  const removerNavegacao = (index: number) =>
    setPassos(prev => prev.map((p, i) => (i === index ? { ...p, navegacao: undefined } : p)))

  const addPasso = () => {
    setPassoSelecionado(passos.length)
    setPassos(prev => [...prev, { ...PASSO_VAZIO }])
  }

  // Cópia sem o id do original — é um passo novo, ainda não salvo. A ordem é
  // recalculada automaticamente no submit (payload envia os passos na ordem do
  // array, e o backend atribui `ordem` pela posição recebida).
  const duplicarPasso = (index: number) => {
    setPassoSelecionado(index + 1)
    setPassos(prev => {
      const original = prev[index]
      if (!original) return prev
      const copia: PassoState = {
        titulo: original.titulo,
        descricao: original.descricao,
        seletor_tipo: original.seletor_tipo,
        seletor: original.seletor,
        tooltip_posicao: original.tooltip_posicao,
        acao_ao_avancar: original.acao_ao_avancar,
        modo_avanco_interacao: original.modo_avanco_interacao,
        seletor_confirmacao: original.seletor_confirmacao,
        secao: original.secao,
        ...(original.navegacao ? { navegacao: original.navegacao } : {}),
        ...(original.politica_alvo ? { politica_alvo: original.politica_alvo } : {}),
      }
      const next = [...prev]
      next.splice(index + 1, 0, copia)
      return next
    })
  }

  const removePasso = (index: number) => {
    if (passos.length === 1) return
    setPassoSelecionado(prev => prev === index ? Math.min(index, passos.length - 2) : prev > index ? prev - 1 : prev)
    setPassos(prev => prev.filter((_, i) => i !== index))
  }

  const movePasso = (index: number, dir: -1 | 1) => {
    const target = index + dir
    if (target < 0 || target >= passos.length) return
    setPassoSelecionado(prev => prev === index ? target : prev === target ? index : prev)
    setPassos(prev => {
      const next = [...prev]
      if (target < 0 || target >= next.length) return prev
      ;[next[index], next[target]] = [next[target], next[index]]
      return next
    })
  }

  const reordenarPasso = (origem: number, destino: number) => {
    if (origem === destino || origem < 0 || destino < 0 || origem >= passos.length || destino >= passos.length) return
    setPassos(prev => {
      const next = [...prev]
      const [movido] = next.splice(origem, 1)
      next.splice(destino, 0, movido)
      return next
    })
    setPassoSelecionado(prev => prev === origem ? destino : prev > origem && prev <= destino ? prev - 1 : prev < origem && prev >= destino ? prev + 1 : prev)
  }

  // Mesmo formato usado no rascunho autorizado (gravador e teste) e no botão
  // "Copiar passos atuais (JSON)" abaixo — um só lugar pra não desalinhar.
  const passosParaGravadorPayload = (lista: PassoState[] = passos) => passosParaAutorizacao(lista)
  // Tour salvo ainda sem passos (ex.: criado dentro de uma Jornada) é apresentado como gravação, não edição.
  const temPassosGravados = isEdit && passosParaGravadorPayload().length > 0

  // Cada clique emite uma autorização nova (rascunho no corpo do POST) para o
  // sistema ativo do tour. Retorna null quando o clique foi ignorado/descartado.
  const abrirTourAutorizado = async (modo: 'previa' | 'gravador', lista: ReturnType<typeof passosParaGravadorPayload>) => {
    const preparo = prepararAberturaTour(
      {
        modo,
        titulo: form.titulo,
        descricao: form.descricao,
        prioridade: Number(form.prioridade || 0),
        // No gravador, ajusta apenas os textos do painel final do widget.
        tourExistente: modo === 'gravador' && isEdit,
        passos: lista,
      },
      urlInicialGravador,
      sistemasConfig.find(sistema => sistema.identificador === form.sistema.trim()),
      corpo => post<AutorizacaoPreviaResposta>('/tours/autorizacao', corpo),
    )
    if ('erro' in preparo) return { status: 'erro' as const, mensagem: preparo.erro, httpStatus: undefined }
    const resultado = await abrirAutorizado(preparo)
    return resultado.status === 'aberto' || resultado.status === 'erro' ? resultado : null
  }

  // Fluxo grande demais para autorizar com os passos atuais: nada é aberto
  // sozinho (um gravador vazio daria a impressão de passos perdidos); o aviso
  // oferece copiar o JSON ou abrir vazio conscientemente.
  const abrirGravador = async (semPassos = false) => {
    setErroGravador(null)
    setAvisoGravador(null)
    setGravadorExcedeu(false)
    const lista = semPassos ? [] : passosParaGravadorPayload()
    const sistemaId = sistemaDaGravacao?.id
    const resultado = await abrirTourAutorizado('gravador', lista)
    if (!resultado) return
    if (resultado.status === 'aberto') {
      setRetornoDireto(Boolean(resultado.entrega_id))
      let aviso = avisoGravadorAberto(resultado.expira_em)
      if (resultado.entrega_id && sistemaId) {
        aguardarGravacao(resultado.entrega_id, sistemaId, resultado.expira_em)
        aviso += ' Ao finalizar, use “Enviar para o editor” e volte a esta aba.'
      }
      setAvisoGravador(aviso)
      return
    }
    setErroGravador(resultado.mensagem)
    setGravadorExcedeu(lista.length > 0 && (lista.length > PASSOS_MAX || resultado.httpStatus === 413))
  }

  const abrirPainelGravador = () => {
    setFluxoSistemaAberto(true)
    window.requestAnimationFrame(() => {
      document.getElementById('tour-gravador-integrado')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    })
  }

  // Entrada por ?gravar=1: o painel já nasce aberto; só rola até ele quando o formulário aparece.
  const formularioVisivel = pronto && !loadingTour && !carregandoLimite && !carregandoCatalogo
  useEffect(() => {
    if (!formularioVisivel || !abrirNaGravacao.current) return
    abrirNaGravacao.current = false
    abrirPainelGravador()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formularioVisivel])

  // Endereço inicial a partir do cadastro do sistema ativo; o que a pessoa digitou fica.
  const sistemaDaGravacao = sistemaDoTour(sistemasConfig, form.sistema)
  const enderecos = sistemaDaGravacao ? enderecosSugeridos(sistemaDaGravacao) : []
  const chaveEnderecos = enderecos.join(' ')
  useEffect(() => {
    const proximo = sugerirUrl(campoUrl, enderecos)
    setCampoUrl(proximo)
    setUrlMantida(
      !!sistemaDaGravacao && !!proximo.url.trim() && proximo.url !== proximo.sugerida
        && 'erro' in validarDestino(proximo.url, sistemaDaGravacao),
    )
    // `enderecos` é um array novo a cada render; a chave representa o conteúdo.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sistemaDaGravacao?.id, chaveEnderecos])

  // Área manual aberta (clipboard negado ou conteúdo recusado): o foco vai para o campo.
  useEffect(() => {
    if (colarManualAberto) campoColarRef.current?.focus()
  }, [colarManualAberto, avisoColar, erroColar])

  // Alternativa segura quando os passos excedem o limite da autorização: os
  // passos atuais nunca são alterados por essa ação, só copiados — mesmo
  // envelope "userpulse.tour.v1" aceito por "Colar passos gravados" abaixo,
  // pra poder reimportar (aqui ou em outro tour) sem reescrever nada à mão.
  const copiarPassosAtuaisGravador = async () => {
    const copiados = passosParaGravadorPayload()
    const texto = JSON.stringify(envelopePassos(copiados), null, 2)
    try {
      await navigator.clipboard.writeText(texto)
      setCopiadoPassosGravador(true)
      window.setTimeout(() => setCopiadoPassosGravador(false), 2000)
    } catch {
      setJsonColadoTexto(texto)
      setAvisoColar('Não foi possível copiar automaticamente. Os passos atuais estão no campo abaixo: selecione todo o texto e copie.')
      setColarManualAberto(true)
    }
  }

  // Substitui só a lista local de passos — nunca chama o backend. A pessoa revisa e só persiste ao salvar.
  const aplicarPassosGravados = (novos: PassoState[]) => {
    setPassos(novos)
    setPassoSelecionado(0)
    setPassosPendentes(null)
    setJsonColadoTexto('')
    setErroColar(null)
    setAvisoColar(null)
    setErroTestarPassos(null)
    setAvisoTeste(null)
    setColarManualAberto(false)
    setPassosTrazidos(novos.length)
    // Consumo só depois de aplicar; se falhar, os passos já estão no editor e a entrega vence sozinha.
    const entrega = entregaRef.current
    if (entrega && entrega.conteudo === JSON.stringify(novos)) {
      entregaRef.current = null
      post(`/tours/gravacoes/${entrega.id}/consumir`, { sistema_id: entrega.sistemaId }).catch(() => {})
    }
  }

  // Só o passo vazio inicial é trocado direto; qualquer conteúdo existente pede confirmação.
  const usarPassosGravados = (texto: string): 'aplicado' | 'pendente' | 'recusado' => {
    setErroColar(null)
    setAvisoColar(null)
    setPassosTrazidos(null)
    const resultado = extrairPassosDoJson(texto)
    if ('erro' in resultado) {
      setErroColar(resultado.erro)
      setColarManualAberto(true)
      return 'recusado'
    }
    return proporPassos(resultado.passos)
  }

  const proporPassos = (novos: PassoState[]): 'aplicado' | 'pendente' => {
    if (temPassosPreenchidos(passosRef.current)) {
      setPassosPendentes(novos)
      return 'pendente'
    }
    aplicarPassosGravados(novos)
    return 'aplicado'
  }

  // TOUR-RET02: passos enviados pelo gravador passam pelo mesmo importador e confirmação da colagem.
  const receberGravacao = ({ id: entregaId, sistemaId, passos: recebidos }: EntregaRecebida) => {
    const texto = JSON.stringify(envelopePassos(recebidos as PassoState[]), null, 2)
    const resultado = extrairPassosDoJson(texto)
    setFluxoSistemaAberto(true)
    setAvisoGravador(null)
    if ('erro' in resultado) { setErroColar(resultado.erro); return }
    setErroColar(null)
    setPassosTrazidos(null)
    entregaRef.current = { id: entregaId, sistemaId, conteudo: JSON.stringify(resultado.passos) }
    // Se a substituição for cancelada, o texto fica no campo manual.
    if (proporPassos(resultado.passos) === 'pendente') setJsonColadoTexto(texto)
  }
  const aguardarGravacao = useRetornoGravacao({
    rascunho: `${user?.id}:${user?.tenant.id}:${id ?? 'novo'}`,
    sistemaId: sistemaDaGravacao?.id,
    ativo: formularioVisivel && !passosPendentes && !ocupado && !conflito && !revisaoAberta,
    aoReceber: receberGravacao,
  })

  // Um clique: lê a área de transferência e usa os passos. Conteúdo que não são passos não vai para o campo.
  const colarPassosGravados = async () => {
    setErroColar(null)
    setAvisoColar(null)
    setPassosTrazidos(null)
    let conteudo: string
    try {
      conteudo = await navigator.clipboard.readText()
    } catch {
      setAvisoColar('O navegador não liberou a área de transferência. Cole no campo abaixo com Ctrl+V (ou Cmd+V) e clique em “Usar passos colados”.')
      setColarManualAberto(true)
      return
    }
    if (!montadoRef.current) return
    if (!conteudo.trim()) {
      setAvisoColar('A área de transferência está vazia. Na aba do gravador, use o botão de copiar passos e tente novamente.')
      setColarManualAberto(true)
      return
    }
    // Se a substituição for cancelada, o texto continua no campo para testar.
    if (usarPassosGravados(conteudo) === 'pendente') setJsonColadoTexto(conteudo)
  }

  // "Testar estes passos" — prévia do JSON colado, sem salvar nada e sem
  // eventos, cliques ou captura no widget. Não chama setPassos: o estado do
  // formulário nunca muda só por testar.
  const testarPassosColados = async () => {
    setErroTestarPassos(null)
    setAvisoTeste(null)
    const colados = extrairPassosDoJson(jsonColadoTexto)
    if ('erro' in colados) {
      setErroTestarPassos(colados.erro)
      return
    }
    const versaoTestada = versaoJsonRef.current
    const resultado = await abrirTourAutorizado('previa', passosParaGravadorPayload(colados.passos))
    if (!resultado || versaoJsonRef.current !== versaoTestada) return
    if (resultado.status === 'aberto') setAvisoTeste(avisoPreviaAberta(resultado.expira_em))
    else setErroTestarPassos(resultado.mensagem)
  }

  // Ações discretas por passo — só copiam para a área de transferência, não
  // validam nada. O elemento real só existe na aplicação integrada.
  const copiarSeletor = (index: number) => {
    const passo = passos[index]
    if (!passo.seletor.trim()) return
    navigator.clipboard.writeText(passo.seletor).catch(() => {})
    setCopiadoPasso({ index, tipo: 'seletor' })
    window.setTimeout(() => {
      setCopiadoPasso(prev => (prev?.index === index && prev.tipo === 'seletor' ? null : prev))
    }, 2000)
  }

  const copiarComandoTeste = (index: number) => {
    const passo = passos[index]
    if (!passo.seletor.trim()) return
    navigator.clipboard.writeText(comandoTestarSeletor(passo.seletor_tipo, passo.seletor)).catch(() => {})
    setCopiadoPasso({ index, tipo: 'comando' })
    window.setTimeout(() => {
      setCopiadoPasso(prev => (prev?.index === index && prev.tipo === 'comando' ? null : prev))
    }, 2000)
  }

  // Payload do salvamento: tudo vem do estado do formulário, nunca direto do
  // gravador. `...form` já inclui `ativo` com o valor real escolhido.
  const montarPayloadTour = (passosParaEnviar: PassoState[]) => ({
    ...payloadTour(form, passosParaEnviar, regrasSegmentacao),
    ...(confirmarImpactoJornada && { confirmar_impacto: true }),
  })

  const alterarPermissaoJornada = async (permitir: boolean) => {
    if (permitir || !id) {
      setConfirmarImpactoJornada(false)
      set('permite_jornada', permitir)
      return
    }
    try {
      const dependencias = await get<TourDependenciaJornada[]>(`/tours/${id}/dependencias`)
      if (!montadoRef.current) return
      if (dependencias.length > 0 && !window.confirm(`Este Tour é usado em ${dependencias.length} etapa(s):\n\n${dependencias.map(item => `${item.jornada_titulo} · ${item.bloco_titulo} · ${item.etapa_titulo}`).join('\n')}\n\nDeseja remover a permissão de Jornada?`)) return
      setConfirmarImpactoJornada(dependencias.length > 0)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Não foi possível consultar o impacto nas Jornadas.')
      return
    }
    set('permite_jornada', false)
  }

  const focarEditorPassos = () => {
    document.getElementById('tour-passos-editor')?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }

  // Seleciona o passo (e abre o Avançado, se o campo for técnico) que impede salvar.
  const mostrarCampoDoPasso = (indice: number, campo: 'titulo' | 'seletor' | 'confirmacao') => {
    if (indice >= 0) setPassoSelecionado(indice)
    if (campo !== 'titulo') setAvancadoAberto(true)
    focarEditorPassos()
    setCampoComErro(`tour-passo-${campo}`)
  }

  const confirmarSalvar = async () => {
    if (!pronto || conflito || emAcaoRef.current) return
    emAcaoRef.current = true
    setRevisaoAberta(false)
    setSubmitting(true)
    setError(null)
    setSuccess(false)
    setPassosTrazidos(null)
    setVersaoRecarregada(false)
    try {
      const payload = montarPayloadTour(passos)
      const saved = isEdit
        ? await put<TourGuiado>(caminhoEdicaoTour(id!), { ...payload, atualizado_em: tokenEdicao ?? undefined })
        : await post<TourGuiado>('/tours?nav=2', payload) // MOTOR-01D3: passos colados podem trazer v2

      if (!montadoRef.current) return // saiu durante o envio: não puxa de volta
      setAssinaturaSalva(assinaturaTour(form, passos, regrasSegmentacao))
      if (isEdit) {
        setTokenEdicao(saved.atualizado_em)
        setSuccess(true)
        setConfirmarImpactoJornada(false)
      } else {
        navigate(`/tours/${saved.id}/editar`, { state: { ...retornoLista?.state, justSaved: true } })
      }
    } catch (e) {
      if (!montadoRef.current) return
      if (ehEdicaoConcorrente(e)) registrarConflito(e.message)
      else setError(e instanceof Error ? e.message : 'Não foi possível salvar o tour guiado. Tente novamente.')
    } finally {
      emAcaoRef.current = false
      setSubmitting(false)
    }
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (conflito) return
    setSuccess(false) // o sucesso de um save anterior esconderia a revisão desta nova tentativa
    if (!form.titulo.trim()) {
      setSecaoConfiguracao('geral')
      setError('Informe o título do tour.')
      return
    }
    if (!form.sistema.trim()) {
      setSecaoConfiguracao('geral')
      setError('Informe o sistema onde o tour será executado.')
      return
    }
    const destinoVazio = form.modo_identificacao === 'data_cy' ? !form.data_cy.trim()
      : form.modo_identificacao === 'url_contem' ? !form.url_contem.trim() : !form.tela.trim()
    if (form.permite_autonomo && destinoVazio) {
      setSecaoConfiguracao('geral')
      setError('Informe o destino do tour para o modo de identificação escolhido.')
      return
    }
    if (passos.length === 0 || passos.some(p => !p.titulo.trim())) {
      mostrarCampoDoPasso(passos.findIndex(p => !p.titulo.trim()), 'titulo')
      setError('Todo passo precisa de título preenchido.')
      return
    }
    if (!form.permite_autonomo && !form.permite_jornada) {
      setSecaoConfiguracao('exibicao')
      setError('Habilite ao menos uma origem: execução independente ou etapa de Jornada.')
      return
    }
    if (form.ativo && !form.permite_autonomo) {
      setSecaoConfiguracao('exibicao')
      setError('A exibição autônoma só pode ficar ativa quando o uso autônomo está marcado.')
      return
    }
    const erroGatilho = errosGatilhos(form.gatilhos)[0]
    if (erroGatilho) {
      setSecaoConfiguracao('exibicao')
      setCampoComErro(`tour-gatilho-${erroGatilho.indice}`)
      setError(`Gatilho ${erroGatilho.indice + 1}: ${erroGatilho.mensagem}`)
      return
    }
    if (intervaloInvalido(form.frequencia, form.frequencia_intervalo_dias)) {
      setSecaoConfiguracao('exibicao')
      setCampoComErro('tour-intervalo')
      setError('Informe um intervalo inteiro positivo em dias.')
      return
    }
    if (form.ativo && form.gatilhos.length === 0) {
      setSecaoConfiguracao('exibicao')
      setCampoComErro('tour-adicionar-gatilho')
      setError('Adicione ao menos um gatilho ou desative a exibição autônoma.')
      return
    }
    // Seletor só é exigido para ativar a exibição autônoma — com ela
    // inativa, o tour pode ficar com seletores vazios enquanto os passos são
    // revisados e ainda assim ser salvo e usado numa Jornada.
    if (form.ativo && passos.some(p => !p.navegacao && !p.seletor.trim())) {
      mostrarCampoDoPasso(passos.findIndex(p => !p.navegacao && !p.seletor.trim()), 'seletor')
      setError('Para ativar a exibição autônoma, todos os passos precisam do item da tela identificado (“Avançado” → Seletor).')
      return
    }
    const semRota = passos.findIndex(p => p.navegacao && !navegacaoVerificavel(p.navegacao))
    if (form.ativo && semRota >= 0) {
      setPassoSelecionado(semRota)
      focarEditorPassos()
      setError(`Passo ${semRota + 1}: esta navegação não pode ser verificada. Grave o trecho novamente ou remova a espera.`)
      return
    }
    const foraDaCadeia = passoForaDaCadeia(passos)
    if (form.ativo && foraDaCadeia >= 0) {
      setPassoSelecionado(foraDaCadeia)
      focarEditorPassos()
      setError(`Passo ${foraDaCadeia + 1}: a navegação não começa na tela onde a anterior terminou. Grave o trecho novamente.`)
      return
    }
    if (form.ativo && passos.some(p => MODOS_AVANCO_COM_CONFIRMACAO.includes(p.modo_avanco_interacao) && !p.seletor_confirmacao.trim())) {
      mostrarCampoDoPasso(passos.findIndex(p => MODOS_AVANCO_COM_CONFIRMACAO.includes(p.modo_avanco_interacao) && !p.seletor_confirmacao.trim()), 'confirmacao')
      setError('Para ativar a exibição autônoma, os passos com avanço "quando outro elemento aparecer/sumir" precisam do seletor de confirmação.')
      return
    }
    if (segmentado && regrasSegmentacao.some(r => !r.campo || !r.valor.trim())) {
      setSecaoConfiguracao('segmentacao')
      setError('Toda regra de segmentação precisa de campo e valor preenchidos.')
      return
    }
    setError(null)
    setRevisaoAberta(true)
  }

  if (loadingTour || carregandoLimite || carregandoCatalogo || (!pronto && !loadError)) return <div className="px-4 lg:px-margin-desktop py-stack-md"><LoadingSpinner /></div>

  // Fase 6E — trial no limite: bloqueia acesso direto à rota /tours/novo
  // (nunca a edição — isEdit já exclui esse caso). Mesma mensagem usada pelo
  // backend (que continua validando de verdade no POST) e pelo botão "Novo
  // Tour Guiado" da listagem (ver tours/Index.tsx).
  if (!isEdit && limiteTours.atingido) {
    return (
      <div className="px-4 lg:px-margin-desktop py-10">
        <EmptyState
          icon="lock"
          title="Limite do teste grátis atingido"
          description={limiteTours.mensagem!}
          action={<Button onClick={() => navigate('/tours', retornoLista)}>Voltar para Tours</Button>}
        />
      </div>
    )
  }

  // Nunca renderiza o formulário (nem o fallback de "nenhum passo
  // preenchido ainda") se o GET por id falhou — sem essa checagem, um erro
  // de carregamento e um tour genuinamente sem passos pareciam a MESMA
  // tela, e "Salvar" nesse estado substituiria os passos reais (ainda
  // salvos no banco, só não exibidos) pelo que estivesse preenchido ali.
  if (isEdit && loadError) {
    return (
      <div className="px-4 lg:px-margin-desktop py-stack-md">
        <ErrorState message={loadError} onRetry={() => setTentativa(n => n + 1)} />
      </div>
    )
  }

  if (erroCatalogo) {
    return (
      <div className="px-4 lg:px-margin-desktop py-stack-md">
        <ErrorState message={erroCatalogo} onRetry={() => carregarCatalogo()} />
      </div>
    )
  }

  const itensRevisao = montarChecklist(form, passos, pendenciaSistema?.origem ?? null)
  const errosDeGatilho = errosGatilhos(form.gatilhos)
  const intervaloComErro = intervaloInvalido(form.frequencia, form.frequencia_intervalo_dias)
  // Sem sugestão a partir de destino herdado e ainda não conferido.
  const gatilhoSugerido = destinoHerdado(pendenciaSistema, form) ? null : sugerirGatilho(form)
  const integracao = inicioPorIntegracao(form)
  const temPendenciaCritica = itensRevisao.some(item => item.status === 'critico')
  const temAvisoRevisao = itensRevisao.some(item => item.status === 'aviso')
  const classeBotaoRevisao = temPendenciaCritica
    ? '!bg-error !text-on-error'
    : temAvisoRevisao
      ? '!bg-[#e65100] !text-white'
      : '!bg-tertiary !text-on-tertiary'

  return (
    <div className="relative space-y-5 pt-6 pb-8 xl:pr-3">
      {/* Page action bar */}
      <div className="mx-auto w-full max-w-[1600px] rounded-3xl border border-outline-variant bg-surface-bright px-6 py-5 shadow-sm">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 ref={tituloPaginaRef} tabIndex={-1} className="text-title-lg font-bold text-on-surface">
              {isEdit ? 'Editar Tour Guiado' : 'Novo Tour Guiado'}
            </h2>
            <p className="text-body-md text-on-surface-variant mt-0.5">
              {isEdit
                ? 'Ajuste os passos e o destino deste tour guiado.'
                : 'Monte um passo a passo para guiar usuários dentro do produto.'}
            </p>
            <button
              type="button"
              onClick={() => irPara('/tours/guia')}
              disabled={ocupado}
              className="flex items-center gap-1 text-label-sm text-outline hover:text-primary transition-colors mt-1 disabled:opacity-50"
            >
              <span className="material-symbols-outlined text-[13px]">menu_book</span>
              Guia de Uso
            </button>
          </div>
          <div className="flex flex-wrap gap-2 min-w-0 max-w-full xl:shrink-0 xl:justify-end">
            <Button
              type="button"
              onClick={() => irPara('/tours')}
              disabled={ocupado}
              variant="ghost"
            >
              Cancelar
            </Button>
            {!revisaoAberta && (
              <Button
                type="button"
                onClick={abrirPainelGravador}
                disabled={ocupado}
                variant={fluxoSistemaAberto ? 'ghost' : 'primary'}
                iconLeft={<span className="material-symbols-outlined text-[18px]">videocam</span>}
              >
                {isEdit ? 'Editar fluxo' : 'Gravar fluxo'}
              </Button>
            )}
             {isEdit && (
              <Button
                type="button"
                onClick={() => irPara(`/tours/${id}/preview`)}
                disabled={ocupado}
                variant="ghost"
              >
                Testar tour
              </Button>
            )}
            {!revisaoAberta && (
              <Button
                form="tour-form"
                type="submit"
                disabled={ocupado || Boolean(conflito)}
                size="md"
                className={classeBotaoRevisao}
                iconLeft={<span className="material-symbols-outlined text-[18px]">fact_check</span>}
              >
                {submitting ? 'Salvando…' : isEdit ? 'Revisar e salvar' : 'Revisar e criar'}
              </Button>
            )}
          </div>
        </div>
      </div>

      <section className="w-full px-4 pt-0 pb-5">
         <div className="mx-auto w-full max-w-[1600px]">
        {conflito && (
          <AvisoEdicaoConcorrente mensagem={conflito} urlVersaoAtual={`/tours/${id}/editar`} onRecarregar={recarregarVersaoAtual} />
        )}
        {versaoRecarregada && !conflito && (
          <div role="status" className="mb-5 flex items-center gap-2 rounded-xl bg-tertiary/10 p-3 text-body-md text-tertiary">
            <span aria-hidden="true" className="material-symbols-outlined text-[18px]">check_circle</span>
            Versão atual carregada.
          </div>
        )}
        {!revisaoAberta && !conflito && (
          <div role="status" className="mb-5 flex flex-col gap-2 rounded-2xl border border-primary/30 bg-primary/5 p-4 sm:flex-row sm:items-center sm:justify-between">
            <p className="min-w-0 text-body-md text-on-surface">
              <strong>Próximo passo:</strong> {proximoPassoTour({ titulo: form.titulo, passos, isEdit, sujo })}
            </p>
            <span className={`w-fit shrink-0 rounded-full px-2.5 py-1 text-[12px] font-bold ${sujo ? 'bg-[#fff8e1] text-[#e65100]' : 'bg-surface-container-high text-on-surface-variant'}`}>
              {sujo ? 'Alterações não salvas' : isEdit ? 'Nada pendente para salvar' : 'Ainda não criado'}
            </span>
          </div>
        )}
        {!isEdit && !form.ativo && (
          <div className="mb-5 p-3 bg-[#fff8e1] border border-[#ffe082] text-[#e65100] rounded-xl text-body-md flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px]">info</span>
            Este tour começa com a exibição autônoma inativa. Teste antes de ativar; ele já pode ser usado como etapa de uma jornada normalmente.
          </div>
         )}
        {revisaoAberta && !success && (
          <div className="mb-5 rounded-3xl border border-primary/30 bg-primary/5 p-5">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
              <div>
                <p className="flex items-center gap-2 text-title-md font-bold text-on-surface">
                  <span className="material-symbols-outlined text-primary">fact_check</span>
                  Revise antes de {isEdit ? 'salvar' : 'criar'}
                </p>
                <p className="mt-1 text-body-sm text-on-surface-variant">Confira as informações abaixo e resolva as pendências críticas antes de confirmar.</p>
              </div>
              <span className={`inline-flex w-fit items-center rounded-full px-2.5 py-1 text-[11px] font-bold uppercase ${temPendenciaCritica ? 'bg-error-container text-on-error-container' : temAvisoRevisao ? 'bg-[#fff8e1] text-[#e65100]' : 'bg-tertiary/10 text-tertiary'}`}>
                {temPendenciaCritica ? 'Pendências críticas' : temAvisoRevisao ? 'Ajustes recomendados' : 'Tudo certo'}
              </span>
            </div>
            <div className="space-y-4">
              <InformacoesTour form={form} passos={passos} segmentado={segmentado} />
              <ChecklistCard items={itensRevisao} />
            </div>
            <div className="mt-5 flex flex-wrap justify-end gap-2 border-t border-primary/20 pt-4">
              <Button type="button" variant="ghost" onClick={() => setRevisaoAberta(false)}>Continuar editando</Button>
              <Button type="button" onClick={confirmarSalvar} disabled={ocupado || Boolean(conflito)} className={classeBotaoRevisao} iconLeft={<span className="material-symbols-outlined text-[18px]">check</span>}>
                {submitting ? 'Salvando…' : isEdit ? 'Confirmar salvamento' : 'Criar tour'}
              </Button>
            </div>
          </div>
        )}
        {success && (
          <div className="mb-5 p-4 bg-tertiary/10 rounded-xl">
            <p className="text-body-md text-tertiary font-semibold flex items-center gap-2 mb-3">
              <span className="material-symbols-outlined text-[18px]">check_circle</span>
              Tour salvo com sucesso.
            </p>
            <InformacoesTour form={form} passos={passos} segmentado={segmentado} />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => irPara(`/tours/${id}/preview`)}
                disabled={ocupado}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-surface-bright border border-outline-variant rounded-lg text-label-md font-bold text-on-surface hover:bg-surface-container-low transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">play_circle</span>
                Testar tour
              </button>
              <button
                type="button"
                onClick={() => irPara(`/tours/${id}/dashboard`)}
                disabled={ocupado}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-surface-bright border border-outline-variant rounded-lg text-label-md font-bold text-on-surface hover:bg-surface-container-low transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">monitoring</span>
                Ver dashboard
              </button>
              <button
                type="button"
                onClick={() => irPara('/tours')}
                disabled={ocupado}
                className="flex items-center gap-1.5 px-3.5 py-2 bg-surface-bright border border-outline-variant rounded-lg text-label-md font-bold text-on-surface hover:bg-surface-container-low transition-colors"
              >
                <span className="material-symbols-outlined text-[16px]">arrow_back</span>
                Voltar para listagem
              </button>
            </div>
          </div>
        )}
        {error && (
          <div role="alert" className="mb-5 p-3 bg-error-container text-on-error-container rounded-xl text-body-md flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px]">error</span>
            {error}
          </div>
        )}

        </div>

        {!revisaoAberta && (
        <div className="tour-editor mx-auto w-full min-w-0 max-w-[1600px]">
        <form id="tour-form" onSubmit={handleSubmit} aria-busy={ocupado} className="tour-editor-grade grid min-w-0 grid-cols-1 items-start gap-4">
          <fieldset disabled={ocupado} className="contents">
          {/* No tour novo, configurações vêm primeiro no DOM: em coluna única, a ordem
              visual, o Tab e o leitor de tela começam por nome e destino. Com espaço,
              o CSS (.tour-editor) fixa as colunas. As keys evitam remontar ao inverter. */}
          {emOrdemDeLeitura(isEdit, [
          <div key="passos" className="tour-editor-passos min-w-0 space-y-4">
             {/* Ferramenta auxiliar aberta explicitamente pela barra do topo. */}
              {fluxoSistemaAberto && (
              <div id="tour-gravador-integrado" className={`${card} min-w-0 scroll-mt-4`}>
                <CardHeader
                  icon="videocam"
                  iconBg="bg-secondary-fixed"
                  iconColor="text-secondary"
                  title={temPassosGravados ? 'Editar fluxo no sistema' : 'Gravar fluxo no sistema'}
                  description={temPassosGravados
                    ? 'Abra o sistema integrado para ajustar os passos deste tour visualmente.'
                    : `Capture os passos no sistema integrado e traga o resultado para este ${isEdit ? '' : 'novo '}tour.`}
                  action={(
                    <Tooltip label="Fechar">
                      <button
                        type="button"
                        onClick={() => setFluxoSistemaAberto(false)}
                        aria-label="Fechar painel de gravação do fluxo"
                        className="flex h-11 w-11 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-low hover:text-on-surface"
                      >
                        <span className="material-symbols-outlined">close</span>
                      </button>
                    </Tooltip>
                  )}
                />
                <div className="max-w-2xl space-y-4">
                  {sistemasConfig.length > 1 && (
                    <div>
                      <label htmlFor="tour-gravador-sistema" className="mb-1.5 block text-label-md text-on-surface-variant">Sistema onde gravar</label>
                      <Select
                        id="tour-gravador-sistema"
                        ariaLabel="Sistema onde gravar"
                        value={sistemaDaGravacao?.identificador ?? ''}
                        onChange={alterarSistema}
                        placeholder="Escolha o sistema"
                        options={sistemasConfig.map(sistema => ({ value: sistema.identificador, label: sistema.nome }))}
                      />
                      <p className="mt-1 text-[11px] text-on-surface-variant">É o mesmo sistema do tour, da seção Geral.</p>
                    </div>
                  )}
                  {!sistemaDaGravacao && (sistemasConfig.length > 1 && !form.sistema.trim() ? (
                    <p className="text-body-md text-on-surface">Escolha o sistema antes de iniciar a gravação.</p>
                  ) : (
                    <p className="text-body-md text-error">Escolha um sistema ativo para este tour. Sistemas são cadastrados em Configurações → Sistemas.</p>
                  ))}

                  <div>
                    <label htmlFor="tour-gravador-url" className="mb-1.5 block text-label-md text-on-surface-variant">Página onde o fluxo começa</label>
                    {urlMantida && (
                      <p role="status" className="mb-2 text-body-sm text-on-surface">
                        Mantivemos o endereço que você digitou, mas ele não pertence ao sistema escolhido. Corrija-o ou escolha um endereço cadastrado.
                      </p>
                    )}
                    {(enderecos.length > 1 || (urlMantida && enderecos.length === 1)) && (
                      <div role="group" aria-label="Endereços cadastrados neste sistema" className="mb-2 flex flex-wrap items-center gap-2">
                        <span className="w-full text-[11px] text-on-surface-variant">Endereços cadastrados neste sistema:</span>
                        {enderecos.map(endereco => (
                          <button
                            key={endereco}
                            type="button"
                            aria-pressed={urlInicialGravador === endereco}
                            onClick={() => { setCampoUrl({ url: endereco, sugerida: endereco }); setUrlMantida(false) }}
                            className={`min-h-10 max-w-full break-all rounded-full border px-3 py-1 text-left text-[12px] font-semibold ${urlInicialGravador === endereco ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant bg-white text-on-surface'}`}
                          >
                            {endereco}
                          </button>
                        ))}
                      </div>
                    )}
                    <input
                      id="tour-gravador-url"
                      value={urlInicialGravador}
                      onChange={e => { setCampoUrl(atual => ({ ...atual, url: e.target.value })); setUrlMantida(false) }}
                      placeholder="https://meusistema.com/app/agenda"
                      className={`${field} font-mono text-[13px]`}
                    />
                    <p className="mt-1 text-[11px] text-on-surface-variant">
                      Quando o sistema tem um só endereço cadastrado, ele já vem preenchido. Ajuste se o fluxo começar em outra página dele.
                    </p>
                  </div>

                  <div className="rounded-xl bg-surface-container-low p-3 text-body-sm text-on-surface-variant">
                    <ol className="list-inside list-decimal space-y-1">
                      <li>Clique em <strong>{temPassosGravados ? 'Editar fluxo no sistema' : 'Iniciar gravação no sistema'}</strong>: o seu sistema abre em uma nova aba.</li>
                      <li>{temPassosGravados ? `Ajuste lá os ${passos.length} passo${passos.length === 1 ? '' : 's'} deste tour` : 'Faça o caminho que quer ensinar'} e finalize a gravação.</li>
                      {retornoDireto ? (
                        <>
                          <li>Na aba do gravador, clique em <strong>Passos prontos</strong> e depois em <strong>Enviar para o editor</strong>.</li>
                          <li>Volte a esta aba, revise{isEdit ? '' : ', dê um nome ao tour'} e salve. Se o envio não funcionar, copie os passos no gravador e use <strong>Colar passos gravados</strong>.</li>
                        </>
                      ) : (
                        <>
                          <li>Na aba do gravador, clique em <strong>Passos prontos</strong> e depois em <strong>{isEdit ? 'Copiar passos para atualizar o Tour' : 'Copiar passos para o editor'}</strong>.</li>
                          <li>Volte a esta aba, clique em <strong>Colar passos gravados</strong>, revise{isEdit ? '' : ', dê um nome ao tour'} e salve.</li>
                        </>
                      )}
                    </ol>
                    <p className="mt-2 text-[11px]">
                      Valores digitados e capturas de tela não são gravados. Revise títulos e descrições: podem trazer textos da sua tela.
                      Nada é salvo nem publicado até você confirmar.
                    </p>
                  </div>

                  {gravadorExcedeu && (
                    <div className="flex items-start gap-2 rounded-xl border border-[#ffe082] bg-[#fff8e1] p-3 text-body-sm text-[#e65100]">
                      <span className="material-symbols-outlined mt-0.5 shrink-0 text-[18px]">warning</span>
                      <div className="space-y-2">
                        <p>
                          Os {passos.length} passo{passos.length === 1 ? '' : 's'} atuais excedem o limite para pré-carregar
                          o gravador. Aberto sem eles, ele começa <strong>vazio</strong>. Os passos deste formulário não
                          serão perdidos; apenas não aparecerão pré-carregados no gravador.
                        </p>
                        <p>
                          Você pode editar os passos existentes diretamente na lista &quot;Passos do tour&quot; logo abaixo (não
                          precisa do gravador pra isso), copiá-los agora antes de gravar um fluxo novo, ou
                          abrir o gravador mesmo assim sabendo que ele vai começar vazio.
                        </p>
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={copiarPassosAtuaisGravador}
                            className="flex items-center gap-1 rounded-lg border border-[#ffe082] bg-surface-bright px-3 py-1.5 text-label-sm font-bold text-[#e65100] transition-colors hover:bg-[#fff3d6]"
                          >
                            <span className="material-symbols-outlined text-[15px]">
                              {copiadoPassosGravador ? 'check' : 'content_copy'}
                            </span>
                            {copiadoPassosGravador ? 'Copiado!' : 'Copiar passos atuais'}
                          </button>
                          <button
                            type="button"
                            onClick={() => abrirGravador(true)}
                            disabled={autorizando}
                            className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-label-sm font-bold text-[#e65100] transition-colors hover:bg-[#fff3d6]"
                          >
                            <span className="material-symbols-outlined text-[15px]">videocam</span>
                            Abrir gravador mesmo assim (vazio)
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {erroGravador && (
                    <div role="alert" className="flex items-center gap-2 rounded-xl bg-error-container p-3 text-body-md text-on-error-container">
                      <span className="material-symbols-outlined text-[18px]">error</span>
                      {erroGravador}
                    </div>
                  )}

                  {avisoGravador && (
                    <div role="status" className="flex items-start gap-2 rounded-xl bg-tertiary/10 p-3 text-body-md text-tertiary">
                      <span className="material-symbols-outlined mt-0.5 shrink-0 text-[18px]">check_circle</span>
                      <span>{avisoGravador}</span>
                    </div>
                  )}

                  <button
                    type="button"
                    onClick={() => abrirGravador()}
                    disabled={autorizando}
                    className="flex items-center gap-1.5 rounded-xl bg-secondary px-4 py-2 text-label-md font-bold text-on-secondary shadow-md transition-all hover:opacity-90 active:scale-95 disabled:opacity-50"
                  >
                    <span className="material-symbols-outlined text-[18px]">videocam</span>
                    {autorizando ? 'Autorizando…' : temPassosGravados ? 'Editar fluxo no sistema' : 'Iniciar gravação no sistema'}
                  </button>

                  <details className="rounded-xl border border-outline-variant p-3 text-body-sm text-on-surface-variant">
                    <summary className="cursor-pointer font-bold text-on-surface">A aba não abriu ou a barra “Gravando Tour” não apareceu?</summary>
                    <ul className="mt-2 list-inside list-disc space-y-1">
                      <li>Permita pop-ups para o UserPulse e clique de novo no botão de gravação.</li>
                      <li>Se o sistema pedir login, entre nele e depois abra a gravação outra vez por aqui.</li>
                      <li>A página precisa ter o widget UserPulse ligado à mesma conta e ao mesmo sistema. Peça a conferência a quem cuida da integração.</li>
                      <li>Não reutilize a aba ou o link antigo: cada clique aqui cria uma nova autorização.</li>
                    </ul>
                  </details>

                  <div className="border-t border-outline-variant/40 pt-3">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      <Button
                        type="button"
                        variant="secondary"
                        onClick={colarPassosGravados}
                        iconLeft={<span className="material-symbols-outlined text-[18px]">content_paste_go</span>}
                      >
                        Colar passos gravados
                      </Button>
                      <button
                        type="button"
                        aria-expanded={colarManualAberto}
                        aria-controls="tour-colar-manual"
                        onClick={() => setColarManualAberto(aberto => !aberto)}
                        className="min-h-10 text-label-sm font-semibold text-primary hover:underline"
                      >
                        Colar manualmente ou testar antes
                      </button>
                    </div>
                    {passosTrazidos !== null && (
                      <div className="mt-2 rounded-xl bg-tertiary/10 p-3">
                        <p role="status" className="flex items-start gap-1 text-body-sm font-semibold text-tertiary">
                          <span aria-hidden="true" className="material-symbols-outlined shrink-0 overflow-hidden text-[16px]">check_circle</span>
                          {passosTrazidos} passo{passosTrazidos === 1 ? '' : 's'} no formulário, ainda não salvo{passosTrazidos === 1 ? '' : 's'}. Confira os títulos e depois revise e {isEdit ? 'salve' : 'crie o tour'}.
                        </p>
                        <button type="button" onClick={() => setCampoComErro('tour-passo-titulo')} className="min-h-11 text-label-md font-bold text-primary underline">
                          Conferir os passos
                        </button>
                      </div>
                    )}
                    {avisoColar && <p role="alert" className="mt-2 text-body-sm text-on-surface-variant">{avisoColar}</p>}
                    {erroColar && (
                      <div role="alert" className="mt-2 flex items-center gap-2 rounded-xl bg-error-container p-3 text-body-sm text-on-error-container">
                        <span className="material-symbols-outlined text-[16px]">error</span>
                        {erroColar}
                      </div>
                    )}
                    <div id="tour-colar-manual" hidden={!colarManualAberto}>
                    <label htmlFor="tour-colar-campo" className="mb-1.5 mt-3 block text-label-md text-on-surface-variant">
                      Passos copiados do gravador
                    </label>
                    <textarea
                      id="tour-colar-campo"
                      ref={campoColarRef}
                      value={jsonColadoTexto}
                      onChange={e => setJsonColadoTexto(e.target.value)}
                      rows={6}
                      placeholder="Cole aqui o que você copiou na aba do gravador"
                      className={`${field} !h-auto resize-none py-2 font-mono text-[12px]`}
                    />
                    {erroTestarPassos && (
                      <div className="mt-2 flex items-center gap-2 rounded-xl bg-error-container p-3 text-body-sm text-on-error-container">
                        <span className="material-symbols-outlined text-[16px]">error</span>
                        {erroTestarPassos}
                      </div>
                    )}
                    {avisoTeste && (
                      <div role="status" className="mt-2 flex items-start gap-2 rounded-xl bg-tertiary/10 p-3 text-body-sm text-tertiary">
                        <span className="material-symbols-outlined mt-0.5 shrink-0 text-[16px]">check_circle</span>
                        <span>{avisoTeste}</span>
                      </div>
                    )}
                    <div className="mt-2 flex flex-wrap justify-end gap-2">
                      <button
                        type="button"
                        onClick={testarPassosColados}
                        disabled={!jsonColadoTexto.trim() || autorizando}
                        title="Roda os passos colados como um tour temporário na URL informada acima, direto no sistema real — sem salvar nada aqui nem no banco."
                        className="flex items-center gap-1.5 rounded-xl border border-outline-variant px-4 py-2 text-label-md font-bold text-on-surface transition-all hover:bg-surface-container-low disabled:opacity-50"
                      >
                        <span className="material-symbols-outlined text-[18px]">play_circle</span>
                        Testar estes passos
                      </button>
                      <button
                        type="button"
                        onClick={() => usarPassosGravados(jsonColadoTexto)}
                        disabled={!jsonColadoTexto.trim()}
                        className="rounded-xl bg-primary px-4 py-2 text-label-md font-bold text-on-primary shadow-md transition-all hover:opacity-90 disabled:opacity-50"
                      >
                        Usar passos colados
                      </button>
                    </div>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Editor de passos: lista e editor ficam juntos na coluna principal. */}
            <div id="tour-passos-editor" className="scroll-mt-4">
              <PassosEditor
                passos={passos}
                selecionado={passoSelecionado}
                onSelecionar={setPassoSelecionado}
                onAdicionar={addPasso}
                onSetPasso={setPasso}
                onRemoverNavegacao={removerNavegacao}
                onMover={movePasso}
                onDuplicar={duplicarPasso}
                onRemover={removePasso}
                onReordenar={reordenarPasso}
                passoRefs={passoRefs}
                passoDestacado={passoDestacado}
                copiadoPasso={copiadoPasso}
                onCopiarSeletor={copiarSeletor}
                onCopiarComando={copiarComandoTeste}
                avancadoAberto={avancadoAberto}
                onAvancado={setAvancadoAberto}
              />
            </div>
          </div>,

          <div key="configuracoes" className="tour-editor-config tour-config min-w-0">
            <aside className="w-full self-start rounded-3xl border border-outline-variant bg-surface-bright p-5 shadow-[0_18px_50px_rgba(20,22,26,0.12)] backdrop-blur">
              <div className="mb-5 border-b border-outline-variant pb-4">
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-2xl bg-primary-fixed text-primary">
                    <span className="material-symbols-outlined text-[19px]">tune</span>
                  </span>
                  <div>
                    <p className="text-[22px] font-semibold leading-tight text-on-surface">Configurações</p>
                  </div>
                </div>
                <nav className="mt-4 rounded-2xl bg-surface-container-low p-2" aria-label="Seções de configuração">
                   <p className="px-2 pb-1.5 text-[11px] font-bold uppercase tracking-[0.12em] text-on-surface-variant">Configuração</p>
                  <div className="flex flex-wrap gap-2">
                    {SECOES_CONFIGURACAO.map(secao => {
                      const ativa = secaoConfiguracao === secao.id
                      return (
                        <button
                          key={secao.id}
                          type="button"
                          onClick={() => setSecaoConfiguracao(secao.id)}
                          aria-current={ativa ? 'page' : undefined}
                          title={secao.description}
                          className={`rounded-full border px-4 py-1.5 text-[14px] font-semibold transition ${ativa ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant bg-surface-bright text-on-surface hover:border-primary hover:text-primary'}`}
                        >
                          {secao.label}
                        </button>
                      )
                    })}
                  </div>
                </nav>
              </div>
            <div className="min-w-0 space-y-4">
            {pendenciaSistema && (
              <div role="status" className="rounded-2xl border border-[#ffe082] bg-[#fff8e1] p-4 text-body-sm text-[#e65100]">
                <p className="font-bold">O sistema mudou. Confira destino, gatilhos e domínios.</p>
                <p className="mt-1">
                  Há itens preenchidos para o sistema “{pendenciaSistema.origem}”. Nada foi apagado. Ajuste o que for
                  preciso e confirme em “Manter como está”.
                  {destinoHerdado(pendenciaSistema, form) && ' A sugestão de gatilho fica oculta até você confirmar ou atualizar o destino.'}
                </p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <button type="button" onClick={() => setPendenciaSistema(null)} className="min-h-11 rounded-lg border border-[#ffe082] bg-surface-bright px-3 font-bold">Manter como está</button>
                  {(form.tela || form.data_cy || form.url_contem) && <button type="button" onClick={() => mudarDestino({ tela: '', data_cy: '', url_contem: '' })} className="min-h-11 rounded-lg border border-[#ffe082] bg-surface-bright px-3 font-bold">Limpar tela de início</button>}
                </div>
              </div>
            )}
            {secaoConfiguracao === 'geral' && <div className={`${card} min-w-0`}>
            <CardHeader
              icon="info"
              iconBg="bg-primary-fixed"
              iconColor="text-primary"
             title="Geral do tour"
             description="Defina o contexto e onde este tour será executado."
            />
            <div className="grid grid-cols-1 gap-4 max-w-4xl">
               <div>
                 <label htmlFor="tour-titulo" className="block text-label-md text-on-surface-variant mb-1.5">Nome do Tour <span className="text-error">*</span></label>
                 <input id="tour-titulo" required value={form.titulo} onChange={e => set('titulo', e.target.value)} placeholder="Ex.: Conheça a nova agenda" className={field} />
                 <p className="mt-1 text-[11px] text-outline">Usado para identificar o tour e apresentado na introdução para o usuário.</p>
               </div>
               <div>
                 <label className="block text-label-md text-on-surface-variant mb-1.5">Descrição</label>
                <textarea
                  rows={2}
                  value={form.descricao}
                  onChange={e => set('descricao', e.target.value)}
                  placeholder="Para que serve este tour?"
                  className={`${field} resize-none`}
                />
                <p className="mt-1 text-[11px] text-outline">Essa descrição será exibida na introdução do tour para explicar o que será apresentado.</p>
              </div>
              </div>
              <div className="mt-6 border-t border-outline-variant/50 pt-6">
            <CardHeader
              icon="map"
              iconBg="bg-secondary-fixed"
              iconColor="text-secondary"
              title="Destino do tour"
              description="Registra o sistema e a tela de início. A abertura automática é definida pelos gatilhos, em Exibição e distribuição."
            />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 max-w-4xl">
               <div className="md:col-span-2">
                 <label className="block text-label-md text-on-surface-variant mb-1.5">
                   Sistema <span className="text-error">*</span>
                 </label>
                 {sistemasConfig.length > 0 ? (
                   <Select
                     value={form.sistema}
                     options={Array.from(new Map([
                       ...sistemasConfig.map(sistema => [sistema.identificador, sistema.nome] as const),
                       ...(form.sistema.trim() && !sistemasConfig.some(sistema => sistema.identificador === form.sistema.trim())
                         ? [[form.sistema.trim(), `${form.sistema.trim()} (atual)`] as const]
                         : []),
                     ]).entries()).map(([value, label]) => ({ value, label }))}
                     onChange={alterarSistema}
                     placeholder="Selecione um sistema"
                   />
                 ) : (
                   <input
                     value={form.sistema}
                     onChange={e => set('sistema', e.target.value)}
                     // Texto livre: compara só ao sair, não a cada tecla.
                     onFocus={() => { sistemaAoFocar.current = form.sistema }}
                     onBlur={() => conferirTrocaDeSistema(sistemaAoFocar.current, form.sistema)}
                     placeholder="Ex: portal, crm, mobile"
                     className={field}
                   />
                 )}
                 <p className="mt-1.5 text-[11px] leading-relaxed text-on-surface-variant">
                   {sistemasConfig.length > 0
                     ? 'Selecione o sistema cadastrado onde o tour será executado.'
                     : 'Cadastre um sistema em Configurações ou informe o identificador usado pelo widget.'}
                 </p>
               </div>

              {/* Só o uso autônomo exige a tela de início; no tour de Jornada ela fica recolhida. */}
              <details open={form.permite_autonomo} className="md:col-span-2">
                <summary className="min-h-11 cursor-pointer py-3 text-label-md font-bold text-on-surface">
                  {form.permite_autonomo
                    ? <>Onde o tour deve iniciar? <span className="text-error">*</span></>
                    : 'Tela de início (opcional): o tour abre pela Jornada'}
                </summary>
              <div className="grid grid-cols-1 gap-4">
              <div>
                 <div className="grid grid-cols-1 gap-2">
                  {MODOS.map(opt => {
                    const active = form.modo_identificacao === opt.value
                    return (
                       <label key={opt.value} className={`flex cursor-pointer items-start gap-3 rounded-xl border px-3 py-2.5 transition-all ${active ? 'border-primary bg-primary-fixed' : 'border-outline-variant bg-surface-container-low hover:border-primary/50'}`}>
                        <input
                          type="radio"
                          name="modo_identificacao"
                          value={opt.value}
                          checked={active}
                          onChange={e => set('modo_identificacao', e.target.value)}
                          className="mt-0.5 text-primary focus:ring-primary shrink-0"
                        />
                         <div className="min-w-0">
                          <p className={`text-body-md font-semibold ${active ? 'text-primary' : 'text-on-surface'}`}>{opt.label}</p>
                          <p className="text-[11px] text-on-surface-variant mt-0.5">{opt.desc}</p>
                        </div>
                      </label>
                    )
                  })}
                </div>
              </div>

               {form.modo_identificacao === 'sistema_tela' && (
                 <div>
                   <label className="block text-label-md text-on-surface-variant mb-1.5">
                     Tela cadastrada {form.permite_autonomo && <span className="text-error">*</span>}
                   </label>
                   {!sistemaSelecionado ? (
                     <p className="rounded-xl border border-dashed border-outline-variant bg-surface-container-low px-3 py-2.5 text-[12px] text-on-surface-variant">
                       Selecione um sistema para listar as telas cadastradas.
                     </p>
                    ) : (
                      <>
                        <SeletorTelaCatalogo
                          telas={telasDoSistema}
                          selecionada={telaSelecionada}
                          onSelecionar={selecionarTelaCatalogo}
                          onCriar={podeGerenciarConfiguracoes ? abrirModalNovaTela : undefined}
                        />
                      </>
                    )}
                   <p className="mt-1.5 text-[11px] leading-relaxed text-on-surface-variant">
                     Escolha uma tela do catálogo para preencher o identificador usado pelo widget.
                   </p>
                 </div>
               )}

              {form.modo_identificacao === 'data_cy' && (
                <div>
                  <label className="block text-label-md text-on-surface-variant mb-1.5">
                    Data-cy da tela {form.permite_autonomo && <span className="text-error">*</span>}
                  </label>
                  <input
                    value={form.data_cy}
                    onChange={e => mudarDestino({ data_cy: e.target.value })}
                    placeholder="Ex: agenda-page"
                    className={field}
                  />
                </div>
              )}

              {form.modo_identificacao === 'url_contem' && (
                <div>
                  <label className="block text-label-md text-on-surface-variant mb-1.5">
                    Caminho da URL {form.permite_autonomo && <span className="text-error">*</span>}
                  </label>
                  <input
                    value={form.url_contem}
                    onChange={e => mudarDestino({ url_contem: e.target.value })}
                    placeholder="/app/atendimento/agendamentos"
                    className={field}
                  />
                </div>
              )}
              </div>
              </details>
              </div>
              </div>
            </div>
            }

           {secaoConfiguracao === 'exibicao' && (
             <div className={`${card} min-w-0`}>
               <CardHeader
                 icon="tune"
                 iconBg="bg-tertiary-fixed"
                 iconColor="text-tertiary"
                 title="Exibição e distribuição"
                 description="Primeiro escolha onde usar o tour; depois, quando ele abre."
               />

               <fieldset>
                 <legend className="text-label-md font-bold text-on-surface">1. Onde este tour será usado?</legend>
                 <p className="mt-1 text-[12px] leading-relaxed text-on-surface-variant">Marque uma opção ou as duas.</p>
                 <div className="mt-2 grid gap-2">
                   <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${form.permite_jornada ? 'border-primary bg-primary/5' : 'border-outline-variant bg-surface-bright hover:border-primary/50'}`}>
                     <input type="checkbox" checked={form.permite_jornada} onChange={e => alterarPermissaoJornada(e.target.checked)} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
                     <span>
                       <span className="block text-body-md font-semibold text-on-surface">Dentro de uma Jornada</span>
                       <span className="mt-0.5 block text-[12px] leading-relaxed text-on-surface-variant">Como etapa. Não precisa ativar nem de gatilho.</span>
                     </span>
                   </label>
                   <label className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition-colors ${form.permite_autonomo ? 'border-primary bg-primary/5' : 'border-outline-variant bg-surface-bright hover:border-primary/50'}`}>
                     <input type="checkbox" checked={form.permite_autonomo} onChange={e => setForm(prev => ({ ...prev, permite_autonomo: e.target.checked, ativo: e.target.checked ? prev.ativo : false }))} className="mt-0.5 h-5 w-5 shrink-0 accent-primary" />
                     <span>
                       <span className="block text-body-md font-semibold text-on-surface">Autônomo, fora de Jornada</span>
                       <span className="mt-0.5 block text-[12px] leading-relaxed text-on-surface-variant">Abre por um gatilho ou é iniciado pela integração.</span>
                     </span>
                   </label>
                 </div>
               </fieldset>

               <div className="mt-5 border-t border-outline-variant/50 pt-5">
                 {form.permite_autonomo && (
                   <div className="mb-2">
                     <h3 className="mb-1 text-label-md font-bold text-on-surface">2. Exibição autônoma</h3>
                     <label className="relative inline-flex min-h-11 cursor-pointer items-center">
                       <input type="checkbox" checked={form.ativo} onChange={e => set('ativo', e.target.checked)} aria-describedby="tour-estado-uso" className="peer sr-only" />
                       <span aria-hidden="true" className="relative h-6 w-11 rounded-full bg-outline-variant after:absolute after:left-[2px] after:top-[2px] after:h-5 after:w-5 after:rounded-full after:bg-white after:transition-all after:content-[''] peer-checked:bg-primary peer-checked:after:translate-x-full peer-focus-visible:ring-2 peer-focus-visible:ring-primary peer-focus-visible:ring-offset-2" />
                       <span className="ml-3 text-body-md text-on-surface">{form.ativo ? 'Ativa' : 'Inativa'}</span>
                     </label>
                   </div>
                 )}
                 <p id="tour-estado-uso" role="status" className="rounded-xl bg-surface-container-low p-3 text-[12px] leading-relaxed text-on-surface">{descreverUsoIndependente(form)}</p>
               </div>

               {(form.permite_autonomo || errosDeGatilho.length > 0 || manterCorrecao) && (
                 <div className="mt-5 space-y-2 border-t border-outline-variant/50 pt-5">
                   {!form.permite_autonomo && <p className="text-[12px] text-on-surface-variant">Com o uso autônomo desmarcado, estes campos não abrem o tour, mas precisam estar válidos para salvar.</p>}
                   <div className="flex items-center justify-between gap-3">
                     <h3 className="text-label-md font-bold text-on-surface">3. Gatilhos: quando o tour abre</h3>
                     <button id="tour-adicionar-gatilho" type="button" onClick={() => setForm(prev => ({ ...prev, gatilhos: [...prev.gatilhos, { tipo: 'manual' }] }))} className="min-h-11 shrink-0 px-2 text-label-md font-bold text-primary">+ Adicionar</button>
                   </div>
                   <p className="text-[12px] leading-relaxed text-on-surface-variant">
                     O destino, na seção Geral, registra onde o tour começa. Quem abre o tour são os gatilhos abaixo; basta um deles ser atendido.
                   </p>
                   {gatilhoSugerido && (
                     <div className="rounded-xl border border-dashed border-primary/50 p-3">
                       <p className="text-[12px] text-on-surface-variant">Sugestão a partir do destino. Nada muda até você clicar.</p>
                       <button type="button" onClick={() => setForm(prev => ({ ...prev, gatilhos: [...prev.gatilhos, gatilhoSugerido] }))} className="min-h-11 break-all text-left text-label-md font-bold text-primary">
                         Adicionar gatilho {nomeGatilhoSugerido(gatilhoSugerido)}
                       </button>
                     </div>
                   )}
                   {form.gatilhos.length === 0 && <p className={`text-[12px] ${form.ativo ? 'text-error' : 'text-on-surface-variant'}`}>Nenhum gatilho. É obrigatório apenas para ativar.</p>}
                   {form.gatilhos.map((gatilho, index) => {
                     const campo = gatilho.tipo === 'botao_ajuda' || gatilho.tipo === 'manual' ? null : CAMPO_GATILHO[gatilho.tipo]
                     const erro = errosDeGatilho.find(item => item.indice === index)
                     const escolherTipoSeletor = tipoSeletorInvalido(gatilho)
                     // Alvo do foco ao revisar: o controle que resolve o erro.
                     const idFoco = `tour-gatilho-${index}`
                     return (
                       <div key={index} className={`space-y-2 rounded-xl border bg-surface-bright p-2 ${erro ? 'border-error' : 'border-outline-variant'}`}>
                         <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2">
                           <Select size="sm" id={GATILHOS[gatilho.tipo] ? undefined : idFoco} ariaLabel={`Tipo do gatilho ${index + 1}`} value={gatilho.tipo} options={OPCOES_GATILHO} onChange={valor => setForm(prev => ({ ...prev, gatilhos: prev.gatilhos.map((item, i) => i === index ? { tipo: valor as GatilhoTour['tipo'] } : item) }))} />
                           <button type="button" aria-label={`Remover gatilho ${index + 1}`} onClick={() => setForm(prev => ({ ...prev, gatilhos: prev.gatilhos.filter((_, i) => i !== index) }))} className="min-h-11 px-2 text-label-md font-bold text-error">Remover</button>
                         </div>
                         {escolherTipoSeletor && (
                           <Select size="sm" id={idFoco} ariaLabel={`Tipo de identificação do gatilho ${index + 1}`} placeholder="Escolha o tipo de identificação" value={gatilho.seletor_tipo ?? ''} options={OPCOES_TIPO_SELETOR_GATILHO} onChange={valor => alterarGatilho(index, { seletor_tipo: valor as GatilhoTour['seletor_tipo'] })} />
                         )}
                         {campo && (
                           <label className="block min-w-0 text-[11px] font-bold text-on-surface-variant">
                             {gatilho.tipo === 'elemento' ? ROTULOS_SELETOR_GATILHO[tipoSeletorGatilho(gatilho)] ?? campo.rotulo : campo.rotulo}
                             <input
                               id={escolherTipoSeletor ? undefined : idFoco}
                               value={gatilho[campo.chave] ?? ''}
                               onChange={e => alterarGatilho(index, gatilho.tipo === 'elemento'
                                 // Tipo recusado só muda pela escolha explícita acima.
                                 ? { ...(!escolherTipoSeletor && { seletor_tipo: tipoSeletorGatilho(gatilho) }), seletor: e.target.value }
                                 : { [campo.chave]: e.target.value })}
                               aria-invalid={Boolean(erro)}
                               aria-describedby={erro ? `tour-gatilho-${index}-erro` : undefined}
                               className={`${field} mt-1 font-normal`}
                             />
                           </label>
                         )}
                         {erro && <p id={`tour-gatilho-${index}-erro`} className="text-[12px] text-error">{erro.mensagem}</p>}
                         <p className="text-[11px] leading-relaxed text-on-surface-variant">{GATILHOS[gatilho.tipo]?.ajuda}</p>
                       </div>
                     )
                   })}
                   {integracao === 'disponivel' && <p className="text-[12px] text-on-surface-variant">Comando para a equipe técnica: salve e abra “Testar tour” → “Avançado”.</p>}
                   {integracao === 'sem_manual' && <p className="text-[12px] text-on-surface-variant">Para iniciar por comando da integração, adicione o gatilho “Manual (integração)”.</p>}
                 </div>
               )}

               {(form.permite_autonomo || intervaloComErro || manterCorrecao) && (
                 <div className="tour-config-par mt-5 grid grid-cols-1 gap-3 border-t border-outline-variant/50 pt-5">
                   <label className="text-label-md text-on-surface-variant">Frequência
                     <select value={form.frequencia} onChange={e => set('frequencia', e.target.value)} className={`${field} mt-1`}>
                       <option value="sempre">Sempre</option><option value="uma_vez_por_usuario">Uma vez por usuário</option><option value="uma_vez_por_sessao">Uma vez por sessão</option><option value="ate_concluir">Até concluir</option><option value="intervalo_dias">Intervalo em dias</option>
                     </select>
                   </label>
                   {form.frequencia === 'intervalo_dias' && <label className="text-label-md text-on-surface-variant">Intervalo em dias
                     <input id="tour-intervalo" type="number" min={1} step={1} value={form.frequencia_intervalo_dias} onChange={e => set('frequencia_intervalo_dias', e.target.value)} aria-invalid={intervaloComErro} className={`${field} mt-1`} />
                   </label>}
                   <label className="text-label-md text-on-surface-variant">Prioridade
                     <input type="number" min={0} step={1} value={form.prioridade} onChange={e => set('prioridade', e.target.value)} className={`${field} mt-1`} />
                     <span className="mt-1 block text-[12px]">Entre tours que podem abrir juntos, o de maior número vem primeiro.</span>
                   </label>
                 </div>
               )}
             </div>
           )}

            {secaoConfiguracao === 'segmentacao' && <div className={`${card} min-w-0`}>
              <CardHeader
                icon="target"
                iconBg="bg-secondary-fixed"
                iconColor="text-secondary"
                title="Segmentação"
                description="Defina para quais clientes, perfis e contextos este tour será elegível."
              />
              <div className="space-y-5">
                <div>
                  <span className="mb-2 block text-label-md font-semibold text-on-surface-variant">Para quem este tour deve aparecer?</span>
                  <div className="grid gap-2">
                    {[
                      { id: 'todos' as const, icon: 'groups', titulo: 'Todos', desc: 'Sem filtros. Aparece para qualquer contexto elegível.' },
                      { id: 'cliente' as const, icon: 'domain', titulo: 'Por cliente', desc: 'Filtra por IDs de clientes e unidades.' },
                      { id: 'perfil' as const, icon: 'person_search', titulo: 'Por perfil', desc: 'Filtra por perfis, tipos de usuário e estados.' },
                    ].map(opcao => (
                      <button
                        key={opcao.id}
                        type="button"
                        onClick={() => selecionarModoSegmentacao(opcao.id)}
                        className={`flex items-start gap-3 rounded-2xl border px-4 py-3 text-left transition ${modoSegmentacao === opcao.id ? 'border-primary bg-primary/5 text-primary' : 'border-outline-variant bg-surface-bright text-on-surface hover:border-primary'}`}
                      >
                        <span className={`material-symbols-outlined mt-0.5 text-[20px] ${modoSegmentacao === opcao.id ? 'text-primary' : 'text-outline'}`}>{opcao.icon}</span>
                        <span className="min-w-0">
                          <span className="block text-body-md font-bold leading-5">{opcao.titulo}</span>
                          <span className="mt-0.5 block text-[12px] font-semibold leading-4 text-on-surface-variant">{opcao.desc}</span>
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {modoSegmentacao !== 'todos' && (
                  <label className="flex items-start gap-3 rounded-2xl border border-outline-variant bg-surface-container-low p-3 text-body-md font-semibold text-on-surface">
                    <input
                      type="checkbox"
                      checked={modoSegmentacao === 'combinada'}
                      onChange={event => event.target.checked
                        ? selecionarModoSegmentacao('combinada')
                        : selecionarModoSegmentacao(valoresSegmentacao(regrasSegmentacao, 'cliente_id').length > 0 || valoresSegmentacao(regrasSegmentacao, 'unidade_id').length > 0 ? 'cliente' : 'perfil')}
                      className="mt-1 h-4 w-4 shrink-0 accent-primary"
                    />
                    <span>
                      <span className="block font-bold">Combinar filtros</span>
                      <span className="mt-0.5 block text-[12px] font-semibold leading-4 text-on-surface-variant">Use cliente, unidade, perfil, tipo de usuário e estado na mesma segmentação.</span>
                    </span>
                  </label>
                )}

                {(modoSegmentacao === 'cliente' || modoSegmentacao === 'combinada') && (
                  <div className="tour-config-par grid grid-cols-1 gap-3">
                    <CampoListaSegmentacao label="IDs de clientes" value={valoresSegmentacao(regrasSegmentacao, 'cliente_id')} onChange={valores => atualizarCampoSegmentacao('cliente_id', valores)} />
                    <CampoListaSegmentacao label="IDs de unidades" value={valoresSegmentacao(regrasSegmentacao, 'unidade_id')} onChange={valores => atualizarCampoSegmentacao('unidade_id', valores)} />
                  </div>
                )}

                {(modoSegmentacao === 'perfil' || modoSegmentacao === 'combinada') && (
                  <div className="space-y-4">
                    <CampoListaSegmentacao label="Perfis permitidos" value={valoresSegmentacao(regrasSegmentacao, 'perfil')} onChange={valores => atualizarCampoSegmentacao('perfil', valores)} />
                    <CampoListaSegmentacao label="Tipos permitidos" value={valoresSegmentacao(regrasSegmentacao, 'usuario_tipo')} onChange={valores => atualizarCampoSegmentacao('usuario_tipo', valores)} />
                    <CampoListaSegmentacao label="Estados permitidos" value={valoresSegmentacao(regrasSegmentacao, 'estado')} onChange={valores => atualizarCampoSegmentacao('estado', valores)} hint="Ex.: SP, RJ, MG." />
                  </div>
                )}

                <fieldset>
                  <legend className="mb-1 text-label-md font-bold text-on-surface-variant">Limitar por domínio (opcional)</legend>
                  <p className="mb-2 text-[11px] text-on-surface-variant">Endereços do sistema em que o tour pode aparecer. Sem marcação, não limita por domínio.</p>
                  <CampoDominiosRegra
                    catalogo={sistemasConfig.find(s => s.identificador === sistemaSelecionado)?.dominios ?? []}
                    value={valoresSegmentacao(regrasSegmentacao, 'dominio')}
                    onChange={valores => atualizarCampoSegmentacao('dominio', valores)}
                  />
                </fieldset>

                {regrasSegmentacaoAvancadas.length > 0 && (
                  <p className="flex items-start gap-1.5 rounded-lg border border-amber-100 bg-amber-50 px-3 py-2 text-[11px] text-amber-700">
                    <span className="material-symbols-outlined mt-0.5 text-[14px]">info</span>
                    Este tour possui regras avançadas de segmentação que continuam preservadas. Elas não são alteradas por esta configuração simplificada.
                  </p>
                )}
              </div>
            </div>}

              </div>
             </aside>
           </div>,
          ])}
          </fieldset>
          </form>
        </div>
        )}
        {passosPendentes && (
          <ConfirmDialog
            title="Substituir os passos atuais?"
            description={`Os passos deste formulário (${passos.length}) serão trocados pelos passos gravados (${passosPendentes.length}). Nada é salvo até você revisar e confirmar.`}
            confirmLabel="Substituir"
            cancelLabel="Manter atuais"
            variant="warning"
            onCancel={() => { setPassosPendentes(null); setColarManualAberto(true) }}
            onConfirm={() => aplicarPassosGravados(passosPendentes)}
          />
        )}
        {modalNovaTelaAberto && (
          <TelaCatalogoModal
            form={formNovaTela}
            sistemas={sistemasConfig}
            saving={salvandoNovaTela}
            error={erroNovaTela}
            titulo="Nova Tela"
            submitLabel="Criar e usar"
            onClose={() => setModalNovaTelaAberto(false)}
            onSubmit={salvarNovaTela}
            setForm={setFormNovaTela}
          />
        )}
      </section>
    </div>
  )
}
