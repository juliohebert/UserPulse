import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { get, post, put, HttpError } from '../../services/api'
import type { ConteudoAjuda, PastaConteudoAjuda, Sistema, StatusConteudoAjuda, TipoConteudoAjuda } from '../../types'
import { PastaConteudos, type PosicaoPasta } from './PastaConteudos'
import { formatDateTime } from '../../utils/campanha'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { useAvisoAoSair } from '../../hooks/useProtecaoSaida'
import { Select } from '../../components/ui/Select'
import { DesignStatusBadge } from '../../components/ui/DesignStatusBadge'
import type { DesignStatusBadgeVariant } from '../../components/ui/DesignStatusBadge'
import { useAuth } from '../../hooks/useAuth'
import { useRetornoLista } from '../../hooks/useMemoriaLista'
import { podeAtivarCentralAjuda, podeGerenciarModulo } from '../../utils/permissions'
import { AvisoEdicaoConcorrente } from '../../components/ui/AvisoEdicaoConcorrente'
import { ehEdicaoConcorrente } from '../../utils/edicaoConcorrente'
import { ConfigBotaoCentral } from './ConfigBotaoCentral'
import { ExibicaoCentral } from './ExibicaoCentral'
import { OrdemCentral } from './OrdemCentral'
import { chaveBloco } from '../../utils/exibicaoCentral'
import { aplicarConfigCentral, aplicarOptIn, conferirConteudo,recusaAjuda, registroDoItem, temAlteracoes, textoImpactoArquivar } from '../../utils/centralAjuda'
import type { CamposConteudo, Conferencia, RetornoOptIn } from '../../utils/centralAjuda'

// HELP-06 — gestão da Central de Ajuda dentro do módulo Jornadas. As regras (RBAC, tenant, estados, URL https) são do
// backend; aqui só a UI. O catálogo é PÚBLICO por public_key: nunca colocar dados privados, tokens ou links assinados.

const TIPOS: Array<{ value: TipoConteudoAjuda; label: string }> = [
  { value: 'DOCUMENTACAO', label: 'Documentações' },
  { value: 'NOVIDADE', label: 'Novidades' },
]
const STATUS: Array<{ value: '' | StatusConteudoAjuda; label: string }> = [
  { value: '', label: 'Todos os status' },
  { value: 'RASCUNHO', label: 'Rascunho' },
  { value: 'PUBLICADO', label: 'Publicado' },
  { value: 'ARQUIVADO', label: 'Arquivado' },
]
const ROTULO_STATUS: Record<StatusConteudoAjuda, string> = { RASCUNHO: 'Rascunho', PUBLICADO: 'Publicado', ARQUIVADO: 'Arquivado' }
const VARIANTE_STATUS: Record<StatusConteudoAjuda, DesignStatusBadgeVariant> = { RASCUNHO: 'promo', PUBLICADO: 'success', ARQUIVADO: 'neutral' }

// Documentações vêm em `pastas`; Novidades seguem como lista plana em `itens`.
interface Pagina { pastas?: PastaConteudoAjuda[]; itens?: ConteudoAjuda[]; proximo_cursor: string | null }
interface Formulario extends CamposConteudo {
  id: string | null
  tipo: TipoConteudoAjuda
  publicado: boolean
  base: CamposConteudo // valores carregados na abertura, para detectar alterações
  aviso: string | null // falha do último envio
  criacaoIncerta: boolean // POST sem resposta conclusiva: este formulário não reenvia (não há idempotência)
  incerto: 'salvar' | 'publicar' | 'arquivar' | null // ação sem resposta conclusiva: congelado até conferir por ID
  conflito: boolean // recusa 409 (não é incerteza): congelado até conferir por ID
  encerrado: boolean // conferido como arquivado/alterado: só consulta, copiar e fechar
  token: string | null // `atualizado_em` da versão sobre a qual o rascunho foi montado (CONS-02D)
  concorrencia: string | null // versão conhecida diferente: escritas bloqueadas até descartar e recarregar
}
const novoFormulario = (id: string | null, tipo: TipoConteudoAjuda, campos: CamposConteudo, publicado: boolean, token: string | null = null): Formulario =>
  ({ ...campos, id, tipo, publicado, base: campos, aviso: null, criacaoIncerta: false, incerto: null, conflito: false, encerrado: false, token, concorrencia: null })
const MENSAGEM_CONCORRENCIA = 'Este conteúdo foi alterado por outra pessoa ou em outra aba depois que você o abriu.'
const emConcorrencia = (f: Formulario, mensagem = MENSAGEM_CONCORRENCIA): Formulario =>
  ({ ...f, concorrencia: mensagem, aviso: null, incerto: null, conflito: false })
const AVISO_INCERTO = {
  salvar: 'Não foi possível confirmar se o salvamento foi aplicado.',
  publicar: 'Não foi possível confirmar a publicação: o conteúdo pode estar público.',
  arquivar: 'Não foi possível confirmar o arquivamento.',
}
const AVISO_CONFERIDO: Record<Exclude<Conferencia, 'aplicado' | 'publicado' | 'divergiu'>, string> = {
  intacto: 'O servidor continua com a versão e o status anteriores. O rascunho foi preservado; repita a ação se quiser.',
  arquivado: 'Este conteúdo está arquivado e não pode ser salvo. Copie o que precisar e feche quando decidir.',
  mudou: 'O registro mudou no servidor. Copie o que precisar, feche e reabra pela lista.',
  invalido: 'A resposta não corresponde a este conteúdo. Tente conferir novamente.',
}
const FORM_VAZIO = (tipo: TipoConteudoAjuda) => novoFormulario(null, tipo, { titulo: '', resumo: '', categoria: '', url: '' }, false)
const formDeConteudo = (c: ConteudoAjuda) =>
  novoFormulario(c.id, c.tipo, { titulo: c.titulo, resumo: c.resumo, categoria: c.categoria ?? '', url: c.url ?? '' }, c.status === 'PUBLICADO', c.atualizado_em)
const ERRO_INCERTO = 'Não foi possível confirmar o resultado. Nada será reenviado automaticamente; confira a lista antes de tentar de novo.'
// Só link https absoluto, sem credencial/controle/espaço (mesma regra do servidor); senão não renderiza href.
function urlSegura(u: string | null): string | null {
  if (typeof u !== 'string' || /[\s\u0000-\u001f\u007f-\u009f\\]/.test(u)) return null
  try {
    const p = new URL(u)
    return p.protocol === 'https:' && p.hostname && !p.username && !p.password ? p.href : null
  } catch { return null }
}
type Confirmacao =
  | { tipo: 'optin'; sistemaId: string; nome: string; valor: boolean; token: string }
  | { tipo: 'publicar'; sistemaId: string; id: string; titulo: string; reativar: boolean; token: string }
  | { tipo: 'arquivar'; id: string; titulo: string; status: 'RASCUNHO' | 'PUBLICADO'; token: string }
const campo = 'w-full rounded-xl border border-outline-variant bg-surface-bright px-3 py-2 text-body-md focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

export function CentralAjudaPage() {
  const { user } = useAuth()
  const podeEditar = podeGerenciarModulo(user, 'JORNADAS') // criar/editar/publicar/arquivar (ADMIN e EDITOR)
  // Opt-in = configuração do sistema: teto ADMIN + permissão CONFIGURACOES GERENCIAR (espelha os guards do backend).
  const podeAtivar = podeAtivarCentralAjuda(user)
  // Troca de identidade, tenant ou permissão remonta a tela e descarta formulário, diálogos e respostas antigas.
  return <CentralAjuda key={`${user?.id}:${user?.tenant.id}:${podeEditar}:${podeAtivar}`} podeEditar={podeEditar} podeAtivar={podeAtivar} />
}

function CentralAjuda({ podeEditar, podeAtivar }: { podeEditar: boolean; podeAtivar: boolean }) {
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()
  const [searchParams, setSearchParams] = useSearchParams()
  const [sistemas, setSistemas] = useState<Sistema[]>([])
  const [carregandoSistemas, setCarregandoSistemas] = useState(true)
  const [erroSistemas, setErroSistemas] = useState<string | null>(null)
  const [globalHabilitada, setGlobalHabilitada] = useState<boolean | null>(null)
  const [sistemaId, setSistemaId] = useState('')
  const [tipo, setTipo] = useState<TipoConteudoAjuda>('DOCUMENTACAO')
  const [status, setStatus] = useState<'' | StatusConteudoAjuda>('')
  const [cursor, setCursor] = useState<string | null>(null)
  const [pagina, setPagina] = useState(1)
  const [dados, setDados] = useState<Pagina | null>(null)
  const [abertas, setAbertas] = useState(() => new Map<string, PosicaoPasta>()) // pastas expandidas; '' = sem categoria. Map: categoria é texto livre
  const [carregando, setCarregando] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [recargaSis, setRecargaSis] = useState(0)
  const [recarga, setRecarga] = useState(0) // recarga só da lista de conteúdos
  const [form, setForm] = useState<Formulario | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [mensagem, setMensagem] = useState<{ tipo: 'sucesso' | 'erro'; texto: string } | null>(null)
  const [confirmar, setConfirmar] = useState<Confirmacao | null>(null)
  const [erroConfirmar, setErroConfirmar] = useState<string | null>(null)
  const [intencao, setIntencao] = useState<TipoConteudoAjuda | null>(null) // atalho "+ Novo" aguardando escolha explícita de sistema ativo
  const geracao = useRef(0) // invalida respostas de mutações iniciadas para um sistema que já não está selecionado
  const emAcao = useRef(false) // guarda síncrona contra duplo clique (o estado `salvando` só atualiza no próximo render)
  const montadoRef = useRef(true)
  const [descarte, setDescarte] = useState<(() => void) | null>(null) // saída aguardando confirmação de descarte
  const [abertura, setAbertura] = useState(0) // muda só ao abrir o formulário (foco/rolagem uma vez)
  const [config, setConfig] = useState({ sujo: false, ocupado: false }) // rascunho/envio da configuração do botão
  const formRef = useRef<HTMLDivElement>(null)
  const tituloRef = useRef<HTMLInputElement>(null)
  const focoAnterior = useRef<HTMLElement | null>(null)

  const sistema = sistemas.find(s => s.id === sistemaId) ?? null
  const alterado = !!form && temAlteracoes(form, form.base)
  const dialogoAberto = confirmar !== null || descarte !== null
  // Sem leitura concluída (em andamento ou com falha) não se age sobre o que está na tela.
  const sistemasPendentes = carregandoSistemas || erroSistemas !== null
  const leituraPendente = sistemasPendentes || carregando || erro !== null
  const formBloqueado = !!form && (form.incerto !== null || form.conflito || form.encerrado || form.concorrencia !== null)
  // Fechar sem conferir também pede confirmação, mesmo sem alterações.
  const semConferencia = !!form && (form.incerto !== null || form.conflito || form.criacaoIncerta)
  const exigeAviso = alterado || semConferencia

  useEffect(() => {
    montadoRef.current = true
    return () => { montadoRef.current = false }
  }, [])

  const lembrarFoco = () => { focoAnterior.current = document.activeElement as HTMLElement | null }
  const voltarFoco = () => { const alvo = focoAnterior.current; requestAnimationFrame(() => alvo?.focus()) }

  // Toda saída explícita que substituiria o formulário passa por aqui. Menu lateral, topo e histórico do navegador não.
  // `deixaSistema`: a ação também desmonta a configuração do botão (trocar de sistema ou sair da tela).
  const pedirSaida = (acao: () => void, deixaSistema = false) => {
    if (emAcao.current || (deixaSistema && config.ocupado)) return
    if (!exigeAviso && !(deixaSistema && config.sujo)) { acao(); return }
    lembrarFoco()
    setDescarte(() => acao)
  }

  useAvisoAoSair(exigeAviso || config.sujo)

  useEffect(() => {
    if (!abertura) return
    tituloRef.current?.focus({ preventScroll: true })
    formRef.current?.scrollIntoView({ block: 'nearest' })
  }, [abertura])

  useEffect(() => {
    const ctrl = new AbortController()
    setCarregandoSistemas(true)
    Promise.all([
      get<Sistema[]>('/sistemas', { signal: ctrl.signal }),
      get<{ global_habilitada: boolean }>('/ajuda/status', { signal: ctrl.signal }).catch(() => null),
    ])
      .then(([lista, st]) => { if (ctrl.signal.aborted) return; setSistemas(lista); setGlobalHabilitada(st ? st.global_habilitada : null); setErroSistemas(null) })
      .catch(e => { if (!ctrl.signal.aborted) setErroSistemas(recusaAjuda(e) ?? 'Erro ao carregar sistemas. Tente novamente.') })
      .finally(() => { if (!ctrl.signal.aborted) setCarregandoSistemas(false) })
    return () => ctrl.abort()
  }, [recargaSis])

  // Lista paginada por cursor (uma página por vez, ≤ 50). Trocar sistema/tipo/status/página cancela a requisição anterior.
  useEffect(() => {
    if (!sistemaId) { setDados(null); return }
    const ctrl = new AbortController()
    setCarregando(true); setErro(null)
    const qs = new URLSearchParams({ sistema_id: sistemaId, tipo })
    const emPastas = tipo === 'DOCUMENTACAO'
    if (emPastas) qs.set('pastas', 'true')
    if (status) qs.set('status', status)
    if (cursor) qs.set('cursor', cursor)
    get<Pagina>(`/ajuda/conteudos?${qs.toString()}`, { signal: ctrl.signal })
      .then(p => {
        if (ctrl.signal.aborted) return
        if (!Array.isArray(emPastas ? p.pastas : p.itens)) throw new Error('resposta inválida') // inclui servidor sem suporte a pastas
        setDados(p)
      })
      .catch(e => { if (!ctrl.signal.aborted) setErro(recusaAjuda(e) ?? 'Erro ao carregar conteúdos. Tente novamente.') })
      .finally(() => { if (!ctrl.signal.aborted) setCarregando(false) })
    return () => ctrl.abort()
  }, [sistemaId, tipo, status, cursor, recarga])

  const reiniciarLista = useCallback(() => { setCursor(null); setPagina(1); setDados(null); setAbertas(new Map()) }, [])
  const trocarSistema = (id: string) => { geracao.current++; setSistemaId(id); setForm(null); setMensagem(null); setCarregando(!!id); setErro(null); reiniciarLista() }
  // Marca a leitura como pendente no mesmo render, antes de o efeito rodar.
  const recarregar = () => { if (sistemaId) setCarregando(true); setRecarga(n => n + 1) }
  const recarregarSistemas = () => { setCarregandoSistemas(true); setRecargaSis(n => n + 1) }

  // Abre o formulário LOCAL de novo conteúdo (nada é salvo/publicado).
  const abrirNovoConteudo = useCallback((t: TipoConteudoAjuda) => {
    if (!montadoRef.current || !podeEditar) return
    setMensagem(null); setForm(FORM_VAZIO(t)); setIntencao(null); setAbertura(n => n + 1)
  }, [podeEditar])

  // Atalho "+ Novo" da Topbar (?novo=DOCUMENTACAO|NOVIDADE): intenção de uso único, sempre limpa da URL (replace). Sem permissão,
  // valor inválido, ação em curso ou modal aberto apenas descarta a intenção.
  useEffect(() => {
    const valor = searchParams.get('novo')
    if (valor === null) return
    const t = TIPOS.find(x => x.value === valor)?.value
    if (t && podeEditar && !emAcao.current && !dialogoAberto) setIntencao(t)
    setSearchParams(prev => { const p = new URLSearchParams(prev); p.delete('novo'); return p }, { replace: true })
  }, [searchParams, setSearchParams, podeEditar, dialogoAberto])

  // A intenção nunca escolhe sistema: espera um sistema ativo escolhido e a leitura concluída. Se o formulário exigir
  // aviso, pede o descarte; se o tipo for outro, troca a aba e só abre depois da nova leitura.
  useEffect(() => {
    if (!intencao || !podeEditar || !sistema?.ativo || leituraPendente || salvando || emAcao.current || dialogoAberto) return
    if (exigeAviso) {
      const t = intencao
      setIntencao(null); lembrarFoco(); setDescarte(() => () => { setForm(null); setIntencao(t) })
    } else if (intencao !== tipo) {
      setForm(null); reiniciarLista(); setCarregando(true); setTipo(intencao)
    } else abrirNovoConteudo(intencao)
  }, [intencao, podeEditar, sistema, leituraPendente, salvando, dialogoAberto, exigeAviso, tipo, reiniciarLista, abrirNovoConteudo])

  const salvar = async () => {
    if (!podeEditar || !form || !sistemaId || leituraPendente || form.criacaoIncerta || formBloqueado || emAcao.current) return // duplo clique / ação já em andamento
    emAcao.current = true
    const minha = geracao.current
    const vigente = () => montadoRef.current && minha === geracao.current
    const corpo = { titulo: form.titulo, resumo: form.resumo, categoria: form.categoria.trim() || null, url: form.url.trim() || null }
    setSalvando(true); setMensagem(null); setForm({ ...form, aviso: null })
    try {
      if (form.id) await put(`/ajuda/conteudos/${form.id}`, { ...corpo, atualizado_em: form.token ?? undefined })
      else await post('/ajuda/conteudos', { ...corpo, tipo: form.tipo, sistema_id: sistemaId })
      if (!vigente()) return
      if (form.tipo === 'DOCUMENTACAO') { // a pasta do item salvo fica aberta
        const chave = corpo.categoria ?? ''
        setAbertas(a => a.has(chave) ? a : new Map(a).set(chave, { cursor: null, pagina: 1 }))
      }
      setMensagem({ tipo: 'sucesso', texto: form.id ? 'Conteúdo atualizado.' : 'Rascunho criado.' }); setForm(null); recarregar()
    } catch (e) {
      if (!vigente()) return
      if (form.id && ehEdicaoConcorrente(e)) {
        setForm(emConcorrencia(form, recusaAjuda(e) ?? undefined)); recarregar()
        return
      }
      const recusa = recusaAjuda(e)
      const incerto = form.id
        ? AVISO_INCERTO.salvar
        : 'Não foi possível confirmar se o rascunho foi criado. Para evitar duplicata, este formulário não reenvia. Copie o que precisar, feche e confira a lista (não aparecer nesta página ou filtro não significa que não foi criado).'
      const conflito = !!form.id && e instanceof HttpError && e.status === 409
      const aviso = conflito ? `${recusa} Use "Conferir resultado" antes de salvar novamente.` : recusa ?? incerto
      setForm({ ...form, aviso, conflito, criacaoIncerta: !recusa && !form.id, incerto: !recusa && form.id ? 'salvar' : null })
      if (!recusa) recarregar() // só leitura
    } finally { emAcao.current = false; setSalvando(false) }
  }

  // Leitura por ID, só sob clique: não depende da página/filtro e nunca reenvia.
  const conferir = async () => {
    if (!podeEditar || !form?.id || (!form.incerto && !form.conflito) || emAcao.current) return
    emAcao.current = true
    const minha = geracao.current
    const vigente = () => montadoRef.current && minha === geracao.current
    setSalvando(true); setMensagem(null)
    try {
      const item = await get<ConteudoAjuda>(`/ajuda/conteudos/${form.id}`)
      if (!vigente()) return
      // Salvamento: os campos congelados são o que foi enviado.
      const resultado = conferirConteudo(item, {
        id: form.id, sistema_id: sistemaId, tipo: form.tipo, publicado: form.publicado, base: form.base,
        enviado: form.incerto === 'salvar' ? form : null, publicacao: form.incerto === 'publicar', token: form.token,
      })
      if (resultado === 'aplicado') {
        setForm(null); setMensagem({ tipo: 'sucesso', texto: 'Conteúdo atualizado (confirmado no servidor).' })
      } else if (resultado === 'publicado') {
        // Confirma o estado observado (não a autoria). Sem alterações, o formulário passa a ser o registro lido.
        setForm(alterado ? { ...form, publicado: true, incerto: null, aviso: null } : formDeConteudo(item))
        setMensagem({ tipo: 'sucesso', texto: 'Conferido no servidor: o conteúdo está publicado.' })
      } else if (resultado === 'divergiu') {
        setForm(emConcorrencia(form))
      } else {
        setForm({
          ...form, aviso: AVISO_CONFERIDO[resultado],
          incerto: resultado === 'invalido' ? form.incerto : null,
          conflito: resultado === 'invalido' && form.conflito,
          encerrado: resultado === 'arquivado' || resultado === 'mudou',
        })
      }
      if (resultado !== 'invalido') recarregar()
    } catch (e) {
      if (!vigente()) return
      setForm({ ...form, aviso: `Não foi possível conferir. ${recusaAjuda(e) ?? 'Tente novamente.'}` })
    } finally { emAcao.current = false; setSalvando(false) }
  }

  // Descartar após conflito: o rascunho só é trocado se a leitura der certo (a falha sobe para o diálogo).
  const recarregarVersaoAtual = async () => {
    if (!podeEditar || !form?.id || emAcao.current) throw new Error('Ação indisponível.')
    emAcao.current = true
    const minha = geracao.current
    const vigente = () => montadoRef.current && minha === geracao.current
    setSalvando(true); setMensagem(null)
    const controller = new AbortController()
    const limite = window.setTimeout(() => controller.abort(), 15_000)
    try {
      const item = await get<ConteudoAjuda>(`/ajuda/conteudos/${form.id}`, { signal: controller.signal })
      if (!vigente()) return
      if (!registroDoItem(item, { id: form.id, sistema_id: sistemaId, tipo: form.tipo })) throw new Error('Resposta inválida.')
      if (item.status === 'ARQUIVADO') {
        // Não há o que editar: o rascunho fica só para cópia.
        setForm({ ...form, concorrencia: null, encerrado: true, aviso: AVISO_CONFERIDO.arquivado })
      } else {
        setForm(formDeConteudo(item)); setMensagem({ tipo: 'sucesso', texto: 'Versão atual carregada.' })
      }
      setAbertura(n => n + 1) // o aviso (dono do foco) sai da tela
      recarregar()
    } finally {
      window.clearTimeout(limite)
      emAcao.current = false
      if (montadoRef.current) setSalvando(false)
    }
  }

  const permitido = (alvo: Confirmacao) =>(alvo.tipo === 'optin' ? podeAtivar && !sistemasPendentes : podeEditar)

  const abrirConfirmacao = (alvo: Confirmacao) => {
    if (emAcao.current || !permitido(alvo) || (alvo.tipo !== 'optin' && leituraPendente)) return
    // A lista mostra uma versão diferente da que está no formulário aberto: não age sobre o que não foi revisado.
    if (alvo.tipo !== 'optin' && form?.id === alvo.id && form.token && form.token !== alvo.token) {
      setMensagem(null); setForm(emConcorrencia(form))
      return
    }
    lembrarFoco(); setErroConfirmar(null); setConfirmar(alvo)
  }

  // Arquivar, publicar/reativar e ligar/desligar a Central passam por confirmação explícita; a ação usa o ALVO EXATO capturado ao
  // abrir o diálogo (nunca o item/sistema "atual"). Recusa aparece no diálogo, exceto 409 (alvo obsoleto): fecha, mostra, relê e
  // exige nova confirmação. Resultado incerto também fecha o diálogo e só relê.
  const confirmarAcao = async () => {
    const alvo = confirmar
    if (!alvo || emAcao.current || !permitido(alvo)) return
    emAcao.current = true
    setSalvando(true); setErroConfirmar(null); setMensagem(null)
    try {
      if (alvo.tipo === 'optin') {
        const retorno = await put<RetornoOptIn>(`/ajuda/sistemas/${alvo.sistemaId}/central-ajuda`, { central_ajuda: alvo.valor, atualizado_em: alvo.token })
        if (!montadoRef.current) return
        setSistemas(prev => aplicarOptIn(prev, retorno))
        setMensagem({ tipo: 'sucesso', texto: alvo.valor ? 'Central de Ajuda ativada para este sistema.' : 'Central de Ajuda desativada para este sistema.' })
      } else if (alvo.tipo === 'publicar') {
        const item = await post<ConteudoAjuda>(`/ajuda/conteudos/${alvo.id}/publicar`, { atualizado_em: alvo.token })
        if (!montadoRef.current) return
        // O item em edição (sem alterações: publicar fica bloqueado com elas) passa a refletir a base e o status publicados.
        setForm(f => (f?.id !== item.id ? f : temAlteracoes(f, f.base) ? { ...f, publicado: true } : formDeConteudo(item)))
        setMensagem({ tipo: 'sucesso', texto: alvo.reativar ? 'Conteúdo reativado e publicado.' : 'Conteúdo publicado.' })
        recarregar()
      } else {
        await post(`/ajuda/conteudos/${alvo.id}/arquivar`, { atualizado_em: alvo.token })
        if (!montadoRef.current) return
        setForm(f => (f?.id === alvo.id ? null : f)) // arquivar outro item não fecha o formulário
        setMensagem({ tipo: 'sucesso', texto: 'Conteúdo arquivado.' })
        recarregar()
      }
      setConfirmar(null)
    } catch (e) {
      if (!montadoRef.current) return
      const recusa = recusaAjuda(e)
      if (alvo.tipo !== 'optin' && ehEdicaoConcorrente(e)) {
        setConfirmar(null)
        // Item aberto: o aviso no formulário explica; outro item: mensagem na tela.
        if (form?.id === alvo.id) setForm(emConcorrencia(form, recusa ?? undefined))
        else setMensagem({ tipo: 'erro', texto: recusa ?? MENSAGEM_CONCORRENCIA })
        recarregar()
      } else if (recusa && e instanceof HttpError && e.status === 409) {
        setConfirmar(null)
        setMensagem({ tipo: 'erro', texto: recusa })
        if (alvo.tipo === 'optin') recarregarSistemas()
        else {
          recarregar()
          setForm(f => (f?.id === alvo.id ? { ...f, conflito: true, aviso: `${recusa} Use "Conferir resultado" antes de continuar.` } : f))
        }
      } else if (recusa) {
        setErroConfirmar(recusa)
        if (alvo.tipo !== 'optin') recarregar()
      } else {
        setConfirmar(null)
        setMensagem({ tipo: 'erro', texto: ERRO_INCERTO })
        if (alvo.tipo === 'optin') recarregarSistemas()
        else {
          recarregar()
          const acao = alvo.tipo
          setForm(f => (f?.id === alvo.id ? { ...f, incerto: acao, aviso: AVISO_INCERTO[acao] } : f))
        }
      }
    } finally { emAcao.current = false; setSalvando(false) }
  }

  // Rótulo do opt-in: configurado ≠ público (depende do rollout global).
  const rotuloOptIn = (s: Sistema) =>
    !s.central_ajuda ? 'Central desativada neste sistema'
      : globalHabilitada === true ? 'Central ativa e pública neste sistema'
      : globalHabilitada === false ? 'Central configurada, mas NÃO pública (rollout global desligado)'
      : 'Central configurada; exposição pública desconhecida (status global indisponível)'

  const renderItem = (c: ConteudoAjuda) => (
    <li key={c.id} className="flex flex-col gap-2 py-4 md:flex-row md:items-start md:justify-between">
      <div className="min-w-0">
        <div className="mb-1 flex flex-wrap items-center gap-2">
          <p className="text-body-md font-bold text-on-surface">{c.titulo}</p>
          <DesignStatusBadge variant={VARIANTE_STATUS[c.status]}>{ROTULO_STATUS[c.status]}</DesignStatusBadge>
        </div>
        {c.tipo === 'NOVIDADE' && c.categoria && <p className="text-label-md text-on-surface-variant">{c.categoria}</p>}
        <p className="whitespace-pre-line text-body-md text-on-surface-variant">{c.resumo}</p>
        {urlSegura(c.url) && <a href={urlSegura(c.url)!} target="_blank" rel="noopener noreferrer" className="break-all text-label-md font-bold text-primary hover:underline">{urlSegura(c.url)}</a>}
        {c.url && !urlSegura(c.url) && <p className="text-label-md text-error">Link inválido (não exibido): corrija ou arquive este conteúdo.</p>}
        <p className="text-label-sm text-outline">Atualizado {formatDateTime(c.atualizado_em)}{c.publicado_em ? ` · Publicado ${formatDateTime(c.publicado_em)}` : ''}</p>
        {podeEditar && sistema?.ativo && alterado && form?.id === c.id && c.status !== 'PUBLICADO' && (
          <p className="text-label-md text-on-surface-variant">Há alterações não salvas neste conteúdo: salve e revise antes de publicar.</p>
        )}
      </div>
      {podeEditar && (
        <div className="flex shrink-0 flex-wrap gap-2">
          {c.status !== 'ARQUIVADO' && <Button size="sm" variant="secondary" disabled={salvando || leituraPendente} onClick={() => pedirSaida(() => { setMensagem(null); setForm(formDeConteudo(c)); setAbertura(n => n + 1) })}>Editar</Button>}
          {c.status !== 'PUBLICADO' && sistema?.ativo && (
            <Button size="sm" disabled={salvando || leituraPendente || ((alterado || formBloqueado) && form?.id === c.id)} onClick={() => abrirConfirmacao({ tipo: 'publicar', sistemaId: c.sistema_id, id: c.id, titulo: c.titulo, reativar: c.status === 'ARQUIVADO', token: c.atualizado_em })}>
              {c.status === 'ARQUIVADO' ? 'Reativar' : 'Publicar'}
            </Button>
          )}
          {c.status !== 'ARQUIVADO' && <Button size="sm" variant="secondary" disabled={salvando || leituraPendente || (formBloqueado && form?.id === c.id)} onClick={() => abrirConfirmacao({ tipo: 'arquivar', id: c.id, titulo: c.titulo, status: c.status as 'RASCUNHO' | 'PUBLICADO', token: c.atualizado_em })}>Arquivar</Button>}
        </div>
      )}
    </li>
  )

  return (
    <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
      {/* Com diálogo aberto, o conteúdo atrás não recebe foco nem cliques (o ConfirmDialog não prende o Tab). */}
      <div ref={el => { el?.toggleAttribute('inert', dialogoAberto) }}>
      <div className="mb-4 flex items-center gap-2">
        <button type="button" disabled={salvando} onClick={() => pedirSaida(() => navigate('/jornadas', retornoLista), true)} className="text-label-md font-bold text-primary hover:underline disabled:opacity-60">← Jornadas</button>
      </div>
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm">
        <div className="px-5 py-4 border-b border-outline-variant/30">
          <h3 className="text-title-lg font-bold text-on-surface">Central de Ajuda</h3>
          <p className="text-label-md text-on-surface-variant">Documentações e novidades exibidas na Central do widget, por sistema.</p>
        </div>

        <div role="alert" className="mx-5 mt-4 flex items-start gap-2 rounded-xl border border-error/40 bg-error-container p-3 text-body-md text-on-error-container">
          <span className="material-symbols-outlined text-[18px]">public</span>
          <span><strong>Catálogo público.</strong> O que for publicado fica acessível a qualquer pessoa com a chave pública do sistema. Nunca inclua dados privados, tokens, chaves ou links assinados.</span>
        </div>
        {globalHabilitada === false && (
          <div className="mx-5 mt-3 rounded-xl border border-outline-variant bg-surface-container-low p-3 text-body-md text-on-surface-variant">
            A Central de Ajuda está <strong>desativada globalmente</strong> neste ambiente: mesmo com a opção ligada no sistema, o widget continua no modo atual até o rollout ser habilitado.
          </div>
        )}
        {intencao && podeEditar && (
          <div role="status" className="mx-5 mt-3 flex items-start gap-2 rounded-xl border border-primary/40 bg-primary/10 p-3 text-body-md text-on-surface">
            <span className="material-symbols-outlined text-[18px]">info</span>
            <span>Para criar {intencao === 'DOCUMENTACAO' ? 'uma documentação' : 'uma novidade'}, {sistema?.ativo ? 'aguarde a leitura da lista terminar.' : <>selecione um <strong>sistema ativo</strong> abaixo.</>} O conteúdo é criado como rascunho e só é publicado após confirmação.</span>
          </div>
        )}
        {mensagem && (
          <div role="status" className={`mx-5 mt-3 flex items-center justify-between gap-2 rounded-xl p-3 text-body-md ${mensagem.tipo === 'sucesso' ? 'bg-tertiary/10 text-tertiary' : 'bg-error-container text-on-error-container'}`}>
            <span>{mensagem.texto}</span>
            {mensagem.tipo === 'erro' && <button type="button" onClick={recarregar} className="font-bold underline">Recarregar</button>}
          </div>
        )}

        <div className="p-5 border-b border-outline-variant/30">
          {carregandoSistemas && <LoadingSpinner />}
          {erroSistemas && <ErrorState message={erroSistemas} onRetry={() => setRecargaSis(n => n + 1)} />}
          {!carregandoSistemas && !erroSistemas && (
            <div className="grid gap-3 md:grid-cols-[minmax(0,320px)_1fr] md:items-end">
              <div className="block">
                <span className="mb-1.5 block text-label-md font-bold text-on-surface-variant">Sistema (obrigatório)</span>
                <Select ariaLabel="Sistema (obrigatório)" value={sistemaId} disabled={salvando || config.ocupado}
                  onChange={id => { if (id !== sistemaId) pedirSaida(() => trocarSistema(id), true) }}
                  options={[{ value: '', label: 'Selecione um sistema…' }, ...sistemas.map(s => ({ value: s.id, label: `${s.nome}${s.ativo ? '' : ' (inativo)'}` }))]} />
              </div>
              {sistema && (
                <div className="flex flex-wrap items-center gap-3">
                  <span className={`inline-flex items-center gap-1.5 text-label-md font-bold ${sistema.central_ajuda ? 'text-tertiary' : 'text-on-surface-variant'}`}>
                    <span className={`h-2 w-2 rounded-full ${sistema.central_ajuda ? 'bg-tertiary' : 'bg-outline'}`} />
                    {rotuloOptIn(sistema)}
                  </span>
                  {!sistema.ativo ? (
                    <span className="text-label-md text-outline">Sistema inativo: conteúdo preservado, sem publicação nem ativação.</span>
                  ) : podeAtivar ? (
                    <Button size="sm" variant={sistema.central_ajuda ? 'secondary' : 'primary'} disabled={salvando || config.ocupado}
                      onClick={() => abrirConfirmacao({ tipo: 'optin', sistemaId: sistema.id, nome: sistema.nome, valor: !sistema.central_ajuda, token: sistema.atualizado_em })}>
                      {sistema.central_ajuda ? 'Desativar' : 'Ativar Central'}
                    </Button>
                  ) : (
                    <span className="text-label-md text-outline">Apenas administradores ativam a Central.</span>
                  )}
                </div>
              )}
            </div>
          )}
        </div>

        {sistema?.ativo && podeAtivar && (
          <ConfigBotaoCentral key={chaveBloco('botao', sistema.id)} sistema={sistema} bloqueado={salvando || sistemasPendentes} onEstado={setConfig}
            onSalvo={retorno => setSistemas(prev => aplicarConfigCentral(prev, retorno))}
            onRecarregado={atual => setSistemas(prev => prev.map(s => (s.id === atual.id ? atual : s)))} />
        )}

        {sistema && (
          <ExibicaoCentral key={chaveBloco('exibicao', sistema.id)} sistema={sistema} podeAlterar={podeAtivar} bloqueado={sistemasPendentes} versaoConteudos={recarga} />
        )}

        {sistema && (
          <OrdemCentral key={chaveBloco('ordem', sistema.id)} sistema={sistema} podeAlterar={podeAtivar} bloqueado={sistemasPendentes} versaoConteudos={recarga} />
        )}

        {!sistemaId && !carregandoSistemas && !erroSistemas && (
          <EmptyState icon="help" title="Selecione um sistema" description="Os conteúdos da Central são gerenciados por sistema." />
        )}

        {sistemaId && (
          <div className="p-5">
            <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div role="tablist" aria-label="Tipo de conteúdo" className="flex flex-wrap gap-2">
                {TIPOS.map(t => (
                  <button key={t.value} type="button" role="tab" aria-selected={tipo === t.value} disabled={salvando}
                    onClick={() => { if (t.value !== tipo) pedirSaida(() => { setTipo(t.value); reiniciarLista(); setForm(null); setIntencao(null) }) }}
                    className={`rounded-full border px-4 py-1.5 text-label-md font-bold ${tipo === t.value ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant'}`}>
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-full min-w-0 sm:w-48">
                  <Select size="sm" ariaLabel="Filtrar por status" value={status} disabled={salvando} options={STATUS}
                    onChange={v => { if (v !== status) { setStatus(v as '' | StatusConteudoAjuda); reiniciarLista() } }} />
                </div>
                {podeEditar && sistema?.ativo && (
                  <Button variant="gradient" size="lg" disabled={salvando || leituraPendente} iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>} onClick={() => pedirSaida(() => abrirNovoConteudo(tipo))}>Novo conteúdo</Button>
                )}
              </div>
            </div>

            {/* Fora do contêiner do formulário: o Escape do diálogo do aviso não passa pelo descarte do formulário. */}
            {form?.concorrencia && (
              <AvisoEdicaoConcorrente key={form.id} mensagem={form.concorrencia} onRecarregar={recarregarVersaoAtual} />
            )}

            {form && (
              <div ref={formRef} className="mb-5 scroll-mb-4 scroll-mt-24 rounded-2xl border border-outline-variant p-4"
                onKeyDown={e => {
                  if (e.key !== 'Escape' || e.nativeEvent.isComposing) return
                  e.preventDefault(); e.stopPropagation() // não deixa o mesmo Escape fechar o diálogo de descarte
                  pedirSaida(() => setForm(null))
                }}>
                <h4 className="mb-3 text-body-md font-bold text-on-surface">{form.id ? 'Editar conteúdo' : `Novo conteúdo — ${form.tipo === 'DOCUMENTACAO' ? 'Documentação' : 'Novidade'}`}</h4>
                {form.publicado && (
                  <p role="alert" className="mb-3 rounded-xl bg-error-container p-2 text-label-md text-on-error-container">
                    Este conteúdo está <strong>publicado</strong>: salvar atualiza o conteúdo público imediatamente.
                  </p>
                )}
                <fieldset disabled={salvando} className="grid min-w-0 gap-3">
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">Título (até 150)</span>
                    <input ref={tituloRef} readOnly={formBloqueado || form.criacaoIncerta} className={campo} maxLength={150} value={form.titulo} onChange={e => setForm({ ...form, titulo: e.target.value })} /></label>
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">Resumo (texto simples, até 500)</span>
                    <textarea readOnly={formBloqueado || form.criacaoIncerta} className={campo} rows={3} maxLength={500} value={form.resumo} onChange={e => setForm({ ...form, resumo: e.target.value })} /></label>
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">Categoria (opcional)</span>
                    <input readOnly={formBloqueado || form.criacaoIncerta} className={campo} maxLength={60} list={form.tipo === 'DOCUMENTACAO' ? 'categorias-ajuda' : undefined} placeholder={form.tipo === 'DOCUMENTACAO' ? 'Escolha uma existente ou escreva uma nova' : undefined} value={form.categoria} onChange={e => setForm({ ...form, categoria: e.target.value })} />
                    <datalist id="categorias-ajuda">{dados?.pastas?.map(p => p.categoria && <option key={p.categoria} value={p.categoria} />)}</datalist></label>
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">
                    Link HTTPS {form.tipo === 'DOCUMENTACAO' ? '(obrigatório)' : '(opcional)'}</span>
                    <input readOnly={formBloqueado || form.criacaoIncerta} className={campo} inputMode="url" placeholder="https://" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} /></label>
                </fieldset>
                {form.aviso && (
                  <p role="alert" className="mt-3 rounded-xl bg-error-container p-2 text-label-md text-on-error-container">
                    {form.aviso} <button type="button" onClick={recarregar} className="font-bold underline">Recarregar lista</button>
                  </p>
                )}
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="ghost" onClick={() => pedirSaida(() => setForm(null))} disabled={salvando}>Cancelar</Button>
                  <Button size="md" variant="gradient" onClick={() => void salvar()} disabled={salvando || leituraPendente || !podeEditar || form.criacaoIncerta || formBloqueado || !form.titulo.trim() || !form.resumo.trim() || (form.tipo === 'DOCUMENTACAO' && !form.url.trim())}>{salvando && !form.incerto && !form.conflito && !form.concorrencia ? 'Salvando…' : form.id ? 'Salvar alterações' : 'Salvar como rascunho'}</Button>
                  {(form.incerto || form.conflito) && <Button size="md" variant="secondary" onClick={() => void conferir()} disabled={salvando}>{salvando ? 'Conferindo…' : 'Conferir resultado'}</Button>}
                </div>
              </div>
            )}

            {carregando && <LoadingSpinner />}
            {erro && <ErrorState message={erro} onRetry={recarregar} />}
            {!carregando && !erro && dados && (dados.pastas ?? dados.itens)?.length === 0 && (
              <EmptyState icon="menu_book" title="Nenhum conteúdo" description={status || cursor ? 'Nada nesta página ou filtro.' : 'Crie o primeiro rascunho e publique quando estiver pronto.'} />
            )}
            {!carregando && !erro && dados?.itens && dados.itens.length > 0 && (
              <ul className="divide-y divide-outline-variant/30">{dados.itens.map(renderItem)}</ul>
            )}
            {!carregando && !erro && dados?.pastas && dados.pastas.length > 0 && (
              <ul>
                {dados.pastas.map((p, i) => {
                  const chave = p.categoria ?? ''
                  return (
                    <PastaConteudos key={`${sistemaId}:${tipo}:${status}:${chave}`} id={`pasta-ajuda-${i}`} pasta={p} sistemaId={sistemaId} tipo={tipo} status={status}
                      posicao={abertas.get(chave)} ocupado={salvando} renderItem={renderItem}
                      onPosicao={posicao => setAbertas(atuais => {
                        const novas = new Map(atuais)
                        if (posicao) novas.set(chave, posicao); else novas.delete(chave)
                        return novas
                      })} />
                  )
                })}
              </ul>
            )}
            {dados && (cursor || dados.proximo_cursor) && !carregando && (
              <div className="mt-4 flex items-center justify-between gap-2 text-label-md text-on-surface-variant">
                <Button size="sm" variant="ghost" disabled={!cursor || salvando} onClick={reiniciarLista}>Voltar ao início</Button>
                <span className="shrink-0 whitespace-nowrap">Página {pagina}</span>
                <Button size="sm" variant="ghost" disabled={!dados.proximo_cursor || salvando} onClick={() => { setCursor(dados.proximo_cursor); setPagina(p => p + 1) }}>Próxima página</Button>
              </div>
            )}
          </div>
        )}
      </div>
      </div>

      {confirmar && (
        <ConfirmDialog
          title={confirmar.tipo === 'optin'
            ? (confirmar.valor ? `Ativar a Central em "${confirmar.nome}"?` : `Desativar a Central em "${confirmar.nome}"?`)
            : confirmar.tipo === 'arquivar' ? `Arquivar "${confirmar.titulo}"?`
            : (confirmar.reativar ? `Reativar e publicar "${confirmar.titulo}"?` : `Publicar "${confirmar.titulo}"?`)}
          description={confirmar.tipo === 'optin'
            ? (confirmar.valor
              ? 'O widget deste sistema passará a abrir a Central de Ajuda (quando o rollout global estiver habilitado). O catálogo publicado é público: não publique dados privados.'
              : 'O widget deste sistema volta ao comportamento atual. O conteúdo cadastrado é preservado.')
            : confirmar.tipo === 'arquivar'
            ? textoImpactoArquivar(confirmar.status, !!sistema?.ativo, alterado && form?.id === confirmar.id)
            : 'Ao publicar, o conteúdo fica PÚBLICO imediatamente: acessível a qualquer pessoa com a chave pública do sistema. Confirme que não há dados privados, tokens, chaves ou links assinados.'}
          confirmLabel={confirmar.tipo === 'optin' ? (confirmar.valor ? 'Ativar' : 'Desativar')
            : confirmar.tipo === 'arquivar' ? (alterado && form?.id === confirmar.id ? 'Descartar e arquivar' : 'Arquivar')
            : (confirmar.reativar ? 'Reativar e publicar' : 'Publicar')}
          variant={confirmar.tipo === 'arquivar' ? 'warning' : 'default'}
          loading={salvando}
          erro={erroConfirmar}
          onConfirm={() => void confirmarAcao()}
          onCancel={() => { if (!emAcao.current) { setConfirmar(null); voltarFoco() } }}
        />
      )}

      {descarte && (
        <ConfirmDialog
          title={semConferencia ? 'Fechar sem conferir?' : 'Descartar alterações?'}
          description={semConferencia
            ? 'O resultado da última ação não foi conferido. O que não foi salvo neste formulário será perdido; confira a lista depois.'
            : 'O que foi digitado neste formulário e não foi salvo será perdido.'}
          confirmLabel={semConferencia ? 'Fechar sem conferir' : 'Descartar'}
          cancelLabel="Continuar editando"
          variant="warning"
          onConfirm={() => { setDescarte(null); descarte() }}
          onCancel={() => { setDescarte(null); voltarFoco() }}
        />
      )}
    </section>
  )
}
