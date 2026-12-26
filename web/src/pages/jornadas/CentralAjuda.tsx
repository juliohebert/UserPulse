import { useCallback, useEffect, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { get, post, put } from '../../services/api'
import type { ConteudoAjuda, Sistema, StatusConteudoAjuda, TipoConteudoAjuda } from '../../types'
import { formatDateTime } from '../../utils/campanha'
import { LoadingSpinner, ErrorState, EmptyState } from '../../components/ui/EmptyState'
import { Button } from '../../components/ui/Button'
import { ConfirmDialog } from '../../components/ui/ConfirmDialog'
import { Select } from '../../components/ui/Select'
import { DesignStatusBadge } from '../../components/ui/DesignStatusBadge'
import type { DesignStatusBadgeVariant } from '../../components/ui/DesignStatusBadge'
import { useAuth } from '../../hooks/useAuth'
import { useRetornoLista } from '../../hooks/useMemoriaLista'
import { podeAtivarCentralAjuda, podeGerenciarModulo } from '../../utils/permissions'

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

interface Pagina { itens: ConteudoAjuda[]; proximo_cursor: string | null }
interface Formulario { id: string | null; tipo: TipoConteudoAjuda; titulo: string; resumo: string; categoria: string; url: string; publicado: boolean }
const FORM_VAZIO = (tipo: TipoConteudoAjuda): Formulario => ({ id: null, tipo, titulo: '', resumo: '', categoria: '', url: '', publicado: false })
// Só link https absoluto, sem credencial/controle/espaço (mesma regra do servidor); senão não renderiza href.
function urlSegura(u: string | null): string | null {
  if (typeof u !== 'string' || /[\s\u0000-\u001f\u007f-\u009f\\]/.test(u)) return null
  try {
    const p = new URL(u)
    return p.protocol === 'https:' && p.hostname && !p.username && !p.password ? p.href : null
  } catch { return null }
}
type Confirmacao =
  | { tipo: 'optin'; sistemaId: string; nome: string; valor: boolean }
  | { tipo: 'publicar'; sistemaId: string; id: string; titulo: string; reativar: boolean }
const campo = 'w-full rounded-xl border border-outline-variant bg-surface-bright px-3 py-2 text-body-md focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20'

export function CentralAjudaPage() {
  const { user } = useAuth()
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()
  const [searchParams, setSearchParams] = useSearchParams()
  const podeEditar = podeGerenciarModulo(user, 'JORNADAS') // criar/editar/publicar/arquivar (ADMIN e EDITOR)
  // Opt-in = configuração do sistema: teto ADMIN + permissão CONFIGURACOES GERENCIAR (espelha os guards do backend).
  const podeAtivar = podeAtivarCentralAjuda(user)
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

  const sistema = sistemas.find(s => s.id === sistemaId) ?? null


  useEffect(() => {
    const ctrl = new AbortController()
    setCarregandoSistemas(true)
    Promise.all([
      get<Sistema[]>('/sistemas', { signal: ctrl.signal }),
      get<{ global_habilitada: boolean }>('/ajuda/status', { signal: ctrl.signal }).catch(() => null),
    ])
      .then(([lista, st]) => { if (ctrl.signal.aborted) return; setSistemas(lista); setGlobalHabilitada(st ? st.global_habilitada : null); setErroSistemas(null) })
      .catch(e => { if (!ctrl.signal.aborted) setErroSistemas(e instanceof Error ? e.message : 'Erro ao carregar sistemas.') })
      .finally(() => { if (!ctrl.signal.aborted) setCarregandoSistemas(false) })
    return () => ctrl.abort()
  }, [recargaSis])

  // Lista paginada por cursor (uma página por vez, ≤ 50). Trocar sistema/tipo/status/página cancela a requisição anterior.
  useEffect(() => {
    if (!sistemaId) { setDados(null); return }
    const ctrl = new AbortController()
    setCarregando(true); setErro(null)
    const qs = new URLSearchParams({ sistema_id: sistemaId, tipo })
    if (status) qs.set('status', status)
    if (cursor) qs.set('cursor', cursor)
    get<Pagina>(`/ajuda/conteudos?${qs.toString()}`, { signal: ctrl.signal })
      .then(p => { if (!ctrl.signal.aborted) setDados(p) })
      .catch(e => { if (!ctrl.signal.aborted) setErro(e instanceof Error ? e.message : 'Erro ao carregar conteúdos.') })
      .finally(() => { if (!ctrl.signal.aborted) setCarregando(false) })
    return () => ctrl.abort()
  }, [sistemaId, tipo, status, cursor, recarga])

  const reiniciarLista = useCallback(() => { setCursor(null); setPagina(1); setDados(null) }, [])
  const trocarSistema = (id: string) => { geracao.current++; setSistemaId(id); setForm(null); setMensagem(null); reiniciarLista() }
  const recarregar = () => setRecarga(n => n + 1)

  // Abre o formulário LOCAL de novo conteúdo (nada é salvo/publicado). Só reinicia a lista/troca a aba se o tipo mudar.
  const abrirNovoConteudo = useCallback((t: TipoConteudoAjuda) => {
    if (t !== tipo) { reiniciarLista(); setTipo(t) }
    setMensagem(null); setForm(FORM_VAZIO(t)); setIntencao(null)
  }, [tipo, reiniciarLista])

  // Atalho "+ Novo" da Topbar (?novo=DOCUMENTACAO|NOVIDADE): intenção de uso único, sempre limpa da URL (replace). Nunca escolhe
  // sistema: sem sistema ativo já selecionado fica pendente (com orientação) até a escolha explícita. Sem permissão, valor
  // inválido, edição/ação em curso ou modal aberto apenas descarta a intenção.
  useEffect(() => {
    const valor = searchParams.get('novo')
    if (valor === null) return
    const t = TIPOS.find(x => x.value === valor)?.value
    if (t && podeEditar && !form && !salvando && confirmar === null) {
      if (sistema?.ativo) abrirNovoConteudo(t)
      else setIntencao(t)
    }
    setSearchParams(prev => { const p = new URLSearchParams(prev); p.delete('novo'); return p }, { replace: true })
  }, [searchParams, setSearchParams, podeEditar, form, salvando, confirmar, sistema, abrirNovoConteudo])

  const executar = async (acao: () => Promise<unknown>, sucesso: string) => {
    if (emAcao.current) return // duplo clique / ação já em andamento
    emAcao.current = true
    const minha = geracao.current
    setSalvando(true); setMensagem(null)
    try {
      await acao()
      if (minha !== geracao.current) return
      setMensagem({ tipo: 'sucesso', texto: sucesso }); setForm(null); recarregar()
    } catch (e) {
      if (minha !== geracao.current) return
      const texto = e instanceof Error ? e.message : 'Não foi possível concluir a ação.'
      setMensagem({ tipo: 'erro', texto }) // 409 (mudou de estado): a mensagem do servidor orienta a recarregar
    } finally { emAcao.current = false; setSalvando(false) }
  }

  const salvar = () => {
    if (!form || !sistemaId) return
    const corpo = { titulo: form.titulo, resumo: form.resumo, categoria: form.categoria.trim() || null, url: form.url.trim() || null }
    void executar(
      () => (form.id ? put(`/ajuda/conteudos/${form.id}`, corpo) : post('/ajuda/conteudos', { ...corpo, tipo: form.tipo, sistema_id: sistemaId })),
      form.id ? 'Conteúdo atualizado.' : 'Rascunho criado.',
    )
  }
  const arquivar = (c: ConteudoAjuda) => executar(() => post(`/ajuda/conteudos/${c.id}/arquivar`, {}), 'Conteúdo arquivado.')

  // Publicar/reativar e ligar/desligar a Central passam por confirmação explícita; a ação usa o ALVO EXATO capturado ao abrir o
  // diálogo (nunca o item/sistema "atual"), e o erro aparece no próprio diálogo (sem misturar com a mensagem da página).
  const confirmarAcao = async () => {
    const alvo = confirmar
    if (!alvo || emAcao.current) return
    emAcao.current = true
    setSalvando(true); setErroConfirmar(null); setMensagem(null)
    try {
      if (alvo.tipo === 'optin') {
        await put(`/ajuda/sistemas/${alvo.sistemaId}/central-ajuda`, { central_ajuda: alvo.valor })
        setSistemas(prev => prev.map(s => (s.id === alvo.sistemaId ? { ...s, central_ajuda: alvo.valor } : s)))
        setMensagem({ tipo: 'sucesso', texto: alvo.valor ? 'Central de Ajuda ativada para este sistema.' : 'Central de Ajuda desativada para este sistema.' })
      } else {
        await post(`/ajuda/conteudos/${alvo.id}/publicar`, {})
        setMensagem({ tipo: 'sucesso', texto: alvo.reativar ? 'Conteúdo reativado e publicado.' : 'Conteúdo publicado.' })
        recarregar()
      }
      setConfirmar(null)
    } catch (e) {
      setErroConfirmar(e instanceof Error ? e.message : 'Não foi possível concluir a ação.')
    } finally { emAcao.current = false; setSalvando(false) }
  }

  // Rótulo do opt-in: configurado ≠ público (depende do rollout global).
  const rotuloOptIn = (s: Sistema) =>
    !s.central_ajuda ? 'Central desativada neste sistema'
      : globalHabilitada === true ? 'Central ativa e pública neste sistema'
      : globalHabilitada === false ? 'Central configurada, mas NÃO pública (rollout global desligado)'
      : 'Central configurada; exposição pública desconhecida (status global indisponível)'

  return (
    <section className="px-4 lg:px-margin-desktop py-5 overflow-x-hidden">
      <div className="mb-4 flex items-center gap-2">
        <button type="button" onClick={() => navigate('/jornadas', retornoLista)} className="text-label-md font-bold text-primary hover:underline">← Jornadas</button>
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
            <span>Para criar {intencao === 'DOCUMENTACAO' ? 'uma documentação' : 'uma novidade'}, selecione um <strong>sistema ativo</strong> abaixo. O conteúdo é criado como rascunho e só é publicado após confirmação.</span>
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
                <Select ariaLabel="Sistema (obrigatório)" value={sistemaId} disabled={salvando}
                  onChange={id => {
                    trocarSistema(id)
                    // Escolha explícita de sistema ATIVO + atalho pendente: abre o formulário local do tipo pedido.
                    if (intencao && podeEditar && sistemas.find(s => s.id === id)?.ativo) abrirNovoConteudo(intencao)
                  }}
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
                    <Button size="sm" variant={sistema.central_ajuda ? 'secondary' : 'primary'} disabled={salvando}
                      onClick={() => { setErroConfirmar(null); setConfirmar({ tipo: 'optin', sistemaId: sistema.id, nome: sistema.nome, valor: !sistema.central_ajuda }) }}>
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

        {!sistemaId && !carregandoSistemas && !erroSistemas && (
          <EmptyState icon="help" title="Selecione um sistema" description="Os conteúdos da Central são gerenciados por sistema." />
        )}

        {sistemaId && (
          <div className="p-5">
            <div className="mb-4 flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
              <div role="tablist" aria-label="Tipo de conteúdo" className="flex flex-wrap gap-2">
                {TIPOS.map(t => (
                  <button key={t.value} type="button" role="tab" aria-selected={tipo === t.value} disabled={salvando}
                    onClick={() => { setTipo(t.value); reiniciarLista(); setForm(null); setIntencao(null) }}
                    className={`rounded-full border px-4 py-1.5 text-label-md font-bold ${tipo === t.value ? 'border-primary bg-primary/10 text-primary' : 'border-outline-variant text-on-surface-variant'}`}>
                    {t.label}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <div className="w-full min-w-0 sm:w-48">
                  <Select size="sm" ariaLabel="Filtrar por status" value={status} disabled={salvando} options={STATUS}
                    onChange={v => { setStatus(v as '' | StatusConteudoAjuda); reiniciarLista() }} />
                </div>
                {podeEditar && sistema?.ativo && (
                  <Button variant="gradient" size="lg" disabled={salvando} iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>} onClick={() => abrirNovoConteudo(tipo)}>Novo conteúdo</Button>
                )}
              </div>
            </div>

            {form && (
              <div className="mb-5 rounded-2xl border border-outline-variant p-4">
                <h4 className="mb-3 text-body-md font-bold text-on-surface">{form.id ? 'Editar conteúdo' : `Novo conteúdo — ${form.tipo === 'DOCUMENTACAO' ? 'Documentação' : 'Novidade'}`}</h4>
                {form.publicado && (
                  <p role="alert" className="mb-3 rounded-xl bg-error-container p-2 text-label-md text-on-error-container">
                    Este conteúdo está <strong>publicado</strong>: salvar atualiza o conteúdo público imediatamente.
                  </p>
                )}
                <div className="grid gap-3">
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">Título (até 150)</span>
                    <input className={campo} maxLength={150} value={form.titulo} onChange={e => setForm({ ...form, titulo: e.target.value })} /></label>
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">Resumo (texto simples, até 500)</span>
                    <textarea className={campo} rows={3} maxLength={500} value={form.resumo} onChange={e => setForm({ ...form, resumo: e.target.value })} /></label>
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">Categoria (opcional)</span>
                    <input className={campo} maxLength={60} value={form.categoria} onChange={e => setForm({ ...form, categoria: e.target.value })} /></label>
                  <label className="block"><span className="mb-1 block text-label-md font-bold text-on-surface-variant">
                    Link HTTPS {form.tipo === 'DOCUMENTACAO' ? '(obrigatório)' : '(opcional)'}</span>
                    <input className={campo} inputMode="url" placeholder="https://" value={form.url} onChange={e => setForm({ ...form, url: e.target.value })} /></label>
                </div>
                <div className="mt-4 flex flex-wrap gap-2">
                  <Button variant="ghost" onClick={() => setForm(null)} disabled={salvando}>Cancelar</Button>
                  <Button size="md" variant="gradient" onClick={salvar} disabled={salvando || !form.titulo.trim() || !form.resumo.trim() || (form.tipo === 'DOCUMENTACAO' && !form.url.trim())}>{salvando ? 'Salvando…' : form.id ? 'Salvar alterações' : 'Salvar como rascunho'}</Button>
                </div>
              </div>
            )}

            {carregando && <LoadingSpinner />}
            {erro && <ErrorState message={erro} onRetry={recarregar} />}
            {!carregando && !erro && dados && dados.itens.length === 0 && (
              <EmptyState icon="menu_book" title="Nenhum conteúdo" description={status || cursor ? 'Nada nesta página ou filtro.' : 'Crie o primeiro rascunho e publique quando estiver pronto.'} />
            )}
            {!carregando && !erro && dados && dados.itens.length > 0 && (
              <ul className="divide-y divide-outline-variant/30">
                {dados.itens.map(c => (
                  <li key={c.id} className="flex flex-col gap-2 py-4 md:flex-row md:items-start md:justify-between">
                    <div className="min-w-0">
                      <div className="mb-1 flex flex-wrap items-center gap-2">
                        <p className="text-body-md font-bold text-on-surface">{c.titulo}</p>
                        <DesignStatusBadge variant={VARIANTE_STATUS[c.status]}>{ROTULO_STATUS[c.status]}</DesignStatusBadge>
                      </div>
                      {c.categoria && <p className="text-label-md text-on-surface-variant">{c.categoria}</p>}
                      <p className="whitespace-pre-line text-body-md text-on-surface-variant">{c.resumo}</p>
                      {urlSegura(c.url) && <a href={urlSegura(c.url)!} target="_blank" rel="noopener noreferrer" className="break-all text-label-md font-bold text-primary hover:underline">{urlSegura(c.url)}</a>}
                      {c.url && !urlSegura(c.url) && <p className="text-label-md text-error">Link inválido (não exibido): corrija ou arquive este conteúdo.</p>}
                      <p className="text-label-sm text-outline">Atualizado {formatDateTime(c.atualizado_em)}{c.publicado_em ? ` · Publicado ${formatDateTime(c.publicado_em)}` : ''}</p>
                    </div>
                    {podeEditar && (
                      <div className="flex shrink-0 flex-wrap gap-2">
                        {c.status !== 'ARQUIVADO' && <Button size="sm" variant="secondary" disabled={salvando} onClick={() => { setMensagem(null); setForm({ id: c.id, tipo: c.tipo, titulo: c.titulo, resumo: c.resumo, categoria: c.categoria ?? '', url: c.url ?? '', publicado: c.status === 'PUBLICADO' }) }}>Editar</Button>}
                        {c.status !== 'PUBLICADO' && sistema?.ativo && (
                          <Button size="sm" disabled={salvando} onClick={() => { setErroConfirmar(null); setConfirmar({ tipo: 'publicar', sistemaId: c.sistema_id, id: c.id, titulo: c.titulo, reativar: c.status === 'ARQUIVADO' }) }}>
                            {c.status === 'ARQUIVADO' ? 'Reativar' : 'Publicar'}
                          </Button>
                        )}
                        {c.status !== 'ARQUIVADO' && <Button size="sm" variant="secondary" disabled={salvando} onClick={() => void arquivar(c)}>Arquivar</Button>}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {dados && (cursor || dados.proximo_cursor) && !carregando && (
              <div className="mt-4 flex items-center justify-between text-label-md text-on-surface-variant">
                <Button size="sm" variant="ghost" disabled={!cursor || salvando} onClick={reiniciarLista}>Voltar ao início</Button>
                <span>Página {pagina}</span>
                <Button size="sm" variant="ghost" disabled={!dados.proximo_cursor || salvando} onClick={() => { setCursor(dados.proximo_cursor); setPagina(p => p + 1) }}>Próxima página</Button>
              </div>
            )}
          </div>
        )}
      </div>

      {confirmar && (
        <ConfirmDialog
          title={confirmar.tipo === 'optin'
            ? (confirmar.valor ? `Ativar a Central em "${confirmar.nome}"?` : `Desativar a Central em "${confirmar.nome}"?`)
            : (confirmar.reativar ? `Reativar e publicar "${confirmar.titulo}"?` : `Publicar "${confirmar.titulo}"?`)}
          description={confirmar.tipo === 'optin'
            ? (confirmar.valor
              ? 'O widget deste sistema passará a abrir a Central de Ajuda (quando o rollout global estiver habilitado). O catálogo publicado é público: não publique dados privados.'
              : 'O widget deste sistema volta ao comportamento atual. O conteúdo cadastrado é preservado.')
            : 'Ao publicar, o conteúdo fica PÚBLICO imediatamente: acessível a qualquer pessoa com a chave pública do sistema. Confirme que não há dados privados, tokens, chaves ou links assinados.'}
          confirmLabel={confirmar.tipo === 'optin' ? (confirmar.valor ? 'Ativar' : 'Desativar') : (confirmar.reativar ? 'Reativar e publicar' : 'Publicar')}
          loading={salvando}
          erro={erroConfirmar}
          onConfirm={() => void confirmarAcao()}
          onCancel={() => { if (!emAcao.current) setConfirmar(null) }}
        />
      )}
    </section>
  )
}
