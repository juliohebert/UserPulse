import { useCallback, useEffect, useState, type ReactNode } from 'react'
import { del, get } from '../services/api'
import { ListPageHeader } from '../components/ui/PageHeader'
import { Button } from '../components/ui/Button'
import { ConfirmDialog } from '../components/ui/ConfirmDialog'
import { EmptyState, ErrorState, LoadingSpinner } from '../components/ui/EmptyState'
import { TooltipIconButton } from '../components/ui/TooltipIconButton'
import { rotuloEscopoMcp } from '../utils/mcp'
import type { McpConexao, McpConexoesPagina, McpDisponibilidade } from '../types'

const botaoIcone = 'flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-low'

// Caixa fixa: sem a fonte de ícones, o nome do ícone aparece como texto e não pode alargar a página.
const icone = 'material-symbols-outlined block shrink-0 overflow-hidden whitespace-nowrap leading-none'

const ESTADO: Record<McpConexao['estado'], { rotulo: string; classe: string }> = {
  ativa: { rotulo: 'Ativa', classe: 'bg-tertiary/10 text-tertiary' },
  bloqueada: { rotulo: 'Bloqueada pelo acesso atual', classe: 'bg-amber-100 text-amber-800' },
  invalidada: { rotulo: 'Invalidada por troca de senha', classe: 'bg-error-container text-on-error-container' },
}

const data = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })

// Compacta só os estados reutilizados (EmptyState/ErrorState têm padding vertical grande por padrão).
const Compacto = ({ children }: { children: ReactNode }) => <div className="[&>div]:py-8">{children}</div>

function CampoCopiavel({ rotulo, valor }: { rotulo: string; valor: string }) {
  // Objeto novo a cada tentativa: reinicia o timer mesmo com o mesmo resultado.
  const [copia, setCopia] = useState<{ ok: boolean } | null>(null)
  useEffect(() => {
    if (!copia) return
    const timer = setTimeout(() => setCopia(null), 4000)
    return () => clearTimeout(timer)
  }, [copia])
  const copiar = async () => {
    setCopia(null)
    try {
      // Clipboard ausente (contexto inseguro) também cai no catch.
      await navigator.clipboard.writeText(valor)
      setCopia({ ok: true })
    } catch {
      setCopia({ ok: false })
    }
  }
  const dica = !copia ? 'Copiar' : copia.ok ? 'Copiado' : 'Falha ao copiar'
  const nomeIcone = !copia ? 'content_copy' : copia.ok ? 'check' : 'error'
  return (
    <div className="min-w-0">
      <p className="text-label-sm text-on-surface-variant">{rotulo}</p>
      <div className="mt-1 flex items-center gap-2 rounded-2xl border border-outline-variant bg-white py-1 pl-4 pr-1">
        <code className="min-w-0 flex-1 select-all break-all text-body-sm text-on-surface">{valor}</code>
        <TooltipIconButton label={dica} ariaLabel={`Copiar ${rotulo}`} onClick={() => void copiar()} className={botaoIcone}>
          <span aria-hidden="true" className={`${icone} h-[18px] w-[18px] text-[18px]`}>{nomeIcone}</span>
        </TooltipIconButton>
      </div>
      <p aria-live="polite" className={`mt-1 min-h-[18px] text-body-sm ${copia && !copia.ok ? 'text-error' : 'text-on-surface-variant'}`}>
        {copia && (copia.ok ? 'Copiado.' : 'Não foi possível copiar. Selecione o valor e copie manualmente.')}
      </p>
    </div>
  )
}

export function ConexoesMcpPage() {
  const [disponibilidade, setDisponibilidade] = useState<McpDisponibilidade | null>(null)
  const [itens, setItens] = useState<McpConexao[]>([])
  const [cursor, setCursor] = useState<string | null>(null)
  const [carregando, setCarregando] = useState(true)
  const [carregandoMais, setCarregandoMais] = useState(false)
  const [erro, setErro] = useState<string | null>(null)
  const [erroMais, setErroMais] = useState<string | null>(null)
  const [revogando, setRevogando] = useState<McpConexao | null>(null)
  const [salvando, setSalvando] = useState(false)
  const [erroRevogar, setErroRevogar] = useState<string | null>(null)

  const carregar = useCallback(async () => {
    setCarregando(true)
    setErro(null)
    setErroMais(null)
    try {
      const d = await get<McpDisponibilidade>('/mcp/disponibilidade')
      setDisponibilidade(d)
      if (d.disponivel) {
        const pagina = await get<McpConexoesPagina>('/mcp/conexoes')
        setItens(pagina.itens)
        setCursor(pagina.proximo_cursor)
      }
    } catch {
      setErro('Não foi possível carregar as conexões MCP.')
    } finally {
      setCarregando(false)
    }
  }, [])

  useEffect(() => { void carregar() }, [carregar])

  const carregarMais = async () => {
    if (!cursor || carregandoMais) return
    setCarregandoMais(true)
    setErroMais(null)
    try {
      const pagina = await get<McpConexoesPagina>(`/mcp/conexoes?cursor=${encodeURIComponent(cursor)}`)
      setItens(atuais => [...atuais, ...pagina.itens])
      setCursor(pagina.proximo_cursor)
    } catch {
      setErroMais('Não foi possível carregar mais conexões.')
    } finally {
      setCarregandoMais(false)
    }
  }

  const fecharDialogo = useCallback(() => { setRevogando(null); setErroRevogar(null) }, [])

  const revogar = async () => {
    if (!revogando || salvando) return
    setSalvando(true)
    setErroRevogar(null)
    const { id } = revogando
    try {
      await del(`/mcp/conexoes/${encodeURIComponent(id)}`)
    } catch (e) {
      // Já expirada ou revogada em outra aba: o resultado desejado já vale.
      if (!(e instanceof Error && e.message === 'nao_encontrado')) {
        setErroRevogar('Não foi possível revogar. Tente novamente.')
        setSalvando(false)
        return
      }
    }
    setItens(atuais => atuais.filter(i => i.id !== id))
    setSalvando(false)
    setRevogando(null)
  }

  const conexao = disponibilidade?.conexao

  return (
    <div className="px-4 lg:px-margin-desktop py-5">
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm overflow-visible">
        <ListPageHeader title="MCP" description="Conexões que leem dados do UserPulse em seu nome, somente leitura." />

        {carregando ? (
          <LoadingSpinner />
        ) : erro ? (
          <Compacto><ErrorState message={erro} onRetry={() => void carregar()} /></Compacto>
        ) : !disponibilidade?.disponivel ? (
          <Compacto><EmptyState icon="link_off" title="MCP indisponível" description="A integração MCP não está disponível para este workspace no momento." /></Compacto>
        ) : (
          <div className="divide-y divide-outline-variant/30">
            {conexao && (
              <section className="p-5">
                <h4 className="text-title-md font-bold text-on-surface">Conectar</h4>
                <p className="mt-1 text-body-md text-on-surface-variant">
                  Configure o Claude Code com os dados abaixo. O navegador abrirá o UserPulse para você revisar e autorizar o acesso.
                </p>
                <div className="mt-4 grid grid-cols-1 md:grid-cols-2 gap-x-3 gap-y-1">
                  <CampoCopiavel rotulo="URL do servidor MCP" valor={conexao.url} />
                  <CampoCopiavel rotulo="Client ID" valor={conexao.client_id} />
                  <CampoCopiavel rotulo="Porta de callback" valor={String(conexao.porta)} />
                  <CampoCopiavel rotulo="Endereço de callback" valor={conexao.redirect_uri} />
                </div>
                <p className="mt-3 rounded-2xl bg-amber-100 p-3 text-body-sm text-amber-900">
                  O nome interno da campanha é texto livre e pode conter dados pessoais, que serão transferidos ao cliente conectado e ao modelo de IA que ele utiliza.
                </p>
              </section>
            )}

            <section className="p-5">
              <h4 className="text-title-md font-bold text-on-surface">Minhas conexões</h4>
              {itens.length === 0 && !cursor ? (
                <Compacto><EmptyState icon="hub" title="Nenhuma conexão" description="Você ainda não autorizou nenhum cliente MCP, ou as autorizações já expiraram." /></Compacto>
              ) : (
                <ul className="mt-3 divide-y divide-outline-variant/60">
                  {itens.map(item => (
                    <li key={item.id} className="flex items-start gap-3 py-4">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="min-w-0 max-w-full text-body-md font-bold text-on-surface [overflow-wrap:anywhere]">{item.cliente}</p>
                          <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${ESTADO[item.estado].classe}`}>{ESTADO[item.estado].rotulo}</span>
                        </div>
                        <p className="mt-1 text-body-sm text-on-surface-variant [overflow-wrap:anywhere]">{item.escopos.map(rotuloEscopoMcp).join(' · ')}</p>
                        <p className="mt-1 text-body-sm text-on-surface-variant">Criada em {data(item.criada_em)} · expira em {data(item.expira_em)}</p>
                      </div>
                      <TooltipIconButton label="Revogar" ariaLabel={`Revogar conexão de ${item.cliente}, criada em ${data(item.criada_em)}`} onClick={() => setRevogando(item)} className={`${botaoIcone} hover:text-error`}>
                        <span aria-hidden="true" className={`${icone} h-5 w-5 text-[20px]`}>delete</span>
                      </TooltipIconButton>
                    </li>
                  ))}
                </ul>
              )}
              {erroMais && <p role="alert" className="mt-2 text-body-sm text-error">{erroMais}</p>}
              {cursor && (
                <Button variant="ghost" onClick={() => void carregarMais()} disabled={carregandoMais} fullWidthMobile className="mt-3 min-h-[44px]">
                  {carregandoMais ? 'Carregando…' : 'Carregar mais'}
                </Button>
              )}
            </section>
          </div>
        )}
      </div>

      {revogando && (
        <ConfirmDialog
          title="Revogar conexão?"
          description="O cliente perde o acesso imediatamente. Para voltar a usar, será preciso autorizar de novo."
          confirmLabel="Revogar"
          variant="danger"
          loading={salvando}
          erro={erroRevogar}
          onConfirm={() => void revogar()}
          onCancel={fecharDialogo}
        />
      )}
    </div>
  )
}
