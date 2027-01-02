import { useState, useRef, useEffect } from 'react'
import type { ComponentType, KeyboardEvent, ReactNode } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { demoDaBusca, type DemoId } from '../utils/demonstracao'
import { useCadastroConfig } from '../hooks/useCadastroConfig'
import { TELA_PADRAO, tagLoader } from '../utils/snippetIntegracao'
import { APRESENTACAO, PAGINAS_PRODUTO, PAGINAS_RECURSOS } from '../data/paginasPublicas'
import { useMetadadosPublicos } from '../hooks/useMetadadosPublicos'

// Página pública de marketing (docs/arquitetura/frontend.md). Só o que está em
// "Demonstração" é simulado; nada aqui chama a API além da config de cadastro.

// Mesma receita de classes do Button.tsx / Login.tsx (pill rounded-full, cobalt
// primary), reescrita aqui porque os CTAs precisam ser <Link>/<a> e o
// Button.tsx só renderiza <button>.
export const focusRing = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary'
export const focusRingDark = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white'
export const pillBase = 'inline-flex min-h-11 items-center justify-center gap-2 rounded-full px-6 text-label-md font-bold tracking-[-0.14px] transition motion-reduce:transition-none'
export const pillPrimary = `${pillBase} bg-primary text-on-primary hover:bg-on-primary-fixed-variant ${focusRing}`
export const pillOutline = `${pillBase} border-2 border-outline-variant bg-white text-on-background hover:bg-surface-variant ${focusRing}`
export const linkTexto = `inline-flex min-h-11 items-center rounded-lg px-3 text-body-sm font-semibold text-on-surface-variant hover:text-on-background ${focusRing}`
export const tituloBase = 'text-[28px] sm:text-[40px] font-semibold leading-[1.15] tracking-tight'
export const tituloSecao = `${tituloBase} text-on-background`
const secao = 'scroll-mt-20 px-4 py-16 sm:px-6 sm:py-24'

const NAV_LINKS = [
  { label: 'Demonstração', id: 'demonstracao' },
  { label: 'Recursos', id: 'recursos' },
  { label: 'Integração', id: 'integracao' },
  { label: 'Governança', id: 'governanca' },
] as const

// ── dados fictícios ──────────────────────────────────────────────────────
// Uma única fonte para o mockup do topo e para as miniaturas.
const VISUALIZACOES = 320
const GRUPOS_NPS = [
  { grupo: 'Promotores', total: 120, cor: 'bg-tertiary' },
  { grupo: 'Neutros', total: 56, cor: 'bg-outline' },
  { grupo: 'Detratores', total: 24, cor: 'bg-error' },
]
const RESPOSTAS = GRUPOS_NPS.reduce((soma, g) => soma + g.total, 0)
const percentual = (parte: number, todo: number) => (parte / todo) * 100
const formatar = (n: number) => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 })
const NPS = Math.round(percentual(GRUPOS_NPS[0].total - GRUPOS_NPS[2].total, RESPOSTAS))

const METRICAS = [
  { label: 'Visualizações', valor: formatar(VISUALIZACOES) },
  { label: 'Respostas', valor: formatar(RESPOSTAS) },
  { label: 'NPS', valor: formatar(NPS) },
]

// Padrão por papel (docs/arquitetura/multi-tenant.md, "RBAC efetivo").
const MATRIZ = [
  { modulo: 'Campanhas', niveis: ['Gerencia', 'Gerencia', 'Vê'] },
  { modulo: 'Tours', niveis: ['Gerencia', 'Gerencia', 'Vê'] },
  { modulo: 'Jornadas', niveis: ['Gerencia', 'Gerencia', 'Vê'] },
  { modulo: 'Configurações', niveis: ['Gerencia', '—', '—'] },
]

const PASSOS_INTEGRACAO = [
  { icone: 'code', titulo: 'Adicione o script', texto: 'Uma tag no HTML do seu produto.' },
  { icone: 'person_check', titulo: 'Identifique o usuário', texto: 'Chame init após o login, com a chave pública da sua conta.' },
  { icone: 'rocket_launch', titulo: 'Publique pelo painel', texto: 'Crie campanhas, tours e jornadas sem editar o snippet.' },
]

const CODE_INTEGRACAO = `${tagLoader(window.location.hostname)}

<script>
  // Chame após o login, com o loader já carregado.
  function iniciarUserPulse(usuario) {
    window.UserPulse.init({
      public_key: "00000000-0000-0000-0000-000000000000", // fictícia
      sistema: "MeuProduto",
      tela: "${TELA_PADRAO}", // nome da tela atual
      usuario_id: usuario.id,
      contexto: { perfil: usuario.perfil }
    });
  }
</script>`

// ── blocos ───────────────────────────────────────────────────────────────

function Icone({ nome, className = '' }: { nome: string; className?: string }) {
  return <span aria-hidden="true" className={`material-symbols-outlined ${className}`}>{nome}</span>
}

export function Marca() {
  return (
    <span className="flex items-center gap-2 text-[15px] font-bold tracking-tight text-on-background">
      <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-on-primary">
        <Icone nome="pulse_alert" className="ms-fill !text-[16px]" />
      </span>
      UserPulse
    </span>
  )
}

function Janela({ endereco, children }: { endereco: string; children: ReactNode }) {
  return (
    <div className="overflow-hidden rounded-3xl border border-outline-variant bg-white shadow-panel">
      <div className="flex items-center gap-3 border-b border-outline-variant bg-surface-variant px-4 py-2.5">
        <span aria-hidden="true" className="flex gap-1.5">
          {[0, 1, 2].map(i => <span key={i} className="h-2.5 w-2.5 rounded-full bg-surface-dim" />)}
        </span>
        <span className="min-w-0 flex-1 truncate text-label-sm text-on-surface-variant">{endereco}</span>
        <span className="shrink-0 rounded-full bg-primary-fixed px-3 py-1 text-label-sm font-bold text-on-primary-fixed-variant">Demonstração</span>
      </div>
      {children}
    </div>
  )
}

function MockupTopo() {
  return (
    <figure className="min-w-0">
      <Janela endereco="app.exemplo.com/relatorios">
        <div className="flex">
          <div aria-hidden="true" className="hidden w-14 shrink-0 flex-col items-center gap-3 border-r border-outline-variant py-4 sm:flex">
            {['home', 'bar_chart', 'group', 'settings'].map(icone => (
              <Icone key={icone} nome={icone} className="!text-[20px] text-outline" />
            ))}
          </div>
          <div className="min-w-0 flex-1 bg-surface-variant p-4 sm:p-5">
            <div aria-hidden="true" className="mb-4 space-y-2">
              <div className="h-3 w-28 rounded-full bg-surface-dim" />
              <div className="h-9 rounded-xl bg-white" />
              <div className="h-9 rounded-xl bg-white" />
            </div>
            <div className="ml-auto max-w-[300px] rounded-2xl border border-outline-variant bg-white p-4 shadow-panel">
              <p className="mb-1 flex items-center gap-1.5 text-label-sm font-bold text-primary">
                <Icone nome="campaign" className="ms-fill !text-[16px]" />
                Novidade
              </p>
              <p className="text-body-md font-bold text-on-background">Filtros salvos nos relatórios</p>
              <p className="mt-1 text-body-sm text-on-surface-variant">Guarde sua combinação de filtros e reutilize quando precisar.</p>
              <p className="mt-3 rounded-full bg-primary py-2 text-center text-label-md text-on-primary">Ver como funciona</p>
            </div>
          </div>
        </div>
        <dl className="grid grid-cols-3 divide-x divide-outline-variant border-t border-outline-variant">
          {METRICAS.map(m => (
            <div key={m.label} className="flex flex-col-reverse px-2 py-3 sm:px-5">
              <dt className="text-label-sm text-on-surface-variant">{m.label}</dt>
              <dd className="text-title-lg font-bold text-on-background">{m.valor}</dd>
            </div>
          ))}
        </dl>
      </Janela>
      <figcaption className="mt-3 text-center text-label-sm text-on-surface-variant">Tela e números fictícios.</figcaption>
    </figure>
  )
}

// ── pilares (miniaturas ilustrativas, sem controles) ─────────────────────

function Pilar({ icone, verbo, titulo, texto, className, children }: {
  icone: string
  verbo: string
  titulo: string
  texto: string
  className: string
  children: ReactNode
}) {
  return (
    <article className={`flex min-w-0 flex-col overflow-hidden rounded-3xl border border-outline-variant bg-white ${className}`}>
      <div className="p-5 sm:p-7">
        <p className="flex items-center gap-2 text-label-md uppercase tracking-widest text-primary">
          <Icone nome={icone} className="!text-[20px]" />
          {verbo}
        </p>
        <h3 className="mt-3 text-title-lg font-semibold tracking-tight text-on-background">{titulo}</h3>
        <p className="mt-2 text-body-sm text-on-surface-variant">{texto}</p>
      </div>
      <div aria-hidden="true" className="mx-3 mt-auto rounded-t-2xl border border-b-0 border-outline-variant bg-surface-variant p-3 sm:mx-7 sm:p-5">
        {children}
      </div>
    </article>
  )
}

function MiniComunicar() {
  return (
    <div className="grid items-center gap-3 sm:grid-cols-[1fr_auto_1.3fr]">
      <div className="space-y-2">
        <p className="text-label-sm font-bold text-on-surface-variant">Quem vê</p>
        {[['group', 'Perfil: gestor'], ['apartment', 'Unidade: centro'], ['schedule', 'A partir de segunda']].map(([icone, rotulo]) => (
          <p key={rotulo} className="flex items-center gap-2 rounded-full border border-outline-variant bg-white px-3 py-1.5 text-label-sm text-on-background">
            <Icone nome={icone} className="!text-[16px] text-primary" />
            {rotulo}
          </p>
        ))}
      </div>
      <Icone nome="arrow_forward" className="hidden text-primary sm:block" />
      <div className="rounded-2xl bg-white p-4 shadow-panel">
        <div className="mb-3 flex h-14 items-center justify-center rounded-xl bg-primary-fixed">
          <Icone nome="play_circle" className="ms-fill !text-[30px] text-primary" />
        </div>
        <p className="text-body-sm font-bold text-on-background">Nova política de acesso</p>
        <p className="mt-3 rounded-full bg-primary py-2 text-center text-label-md text-on-primary">Li e confirmo</p>
      </div>
    </div>
  )
}

function MiniOrientar() {
  return (
    <div>
      <p className="mb-3 inline-flex items-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-label-sm font-bold text-on-background">
        <span className="h-2 w-2 rounded-full bg-error" />
        Gravando fluxo · 3 passos
      </p>
      <div className="rounded-2xl bg-white p-4 shadow-panel">
        {['Conhecer o painel', 'Criar um projeto', 'Convidar a equipe'].map((etapa, i) => (
          <div key={etapa} className="flex gap-3">
            <div className="flex flex-col items-center">
              <span className={`flex h-6 w-6 items-center justify-center rounded-full text-label-sm font-bold ${
                i === 0 ? 'bg-tertiary text-on-tertiary' : i === 1 ? 'bg-primary text-on-primary ring-4 ring-primary/20' : 'bg-surface-variant text-on-surface-variant'
              }`}>
                {i === 0 ? <Icone nome="check" className="!text-[14px]" /> : i + 1}
              </span>
              {i < 2 && <span className="h-5 w-0.5 bg-outline-variant" />}
            </div>
            <p className={`pt-0.5 text-body-sm ${i === 1 ? 'font-bold text-on-background' : 'text-on-surface-variant'}`}>{etapa}</p>
          </div>
        ))}
      </div>
    </div>
  )
}

function MiniOuvir() {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-panel">
      <p className="text-body-sm font-bold text-on-background">Quanto você recomendaria?</p>
      <div className="mt-3 flex gap-0.5">
        {Array.from({ length: 11 }, (_, n) => (
          <span key={n} className={`flex h-7 min-w-0 flex-1 items-center justify-center rounded-md text-[10px] font-bold ${n === 9 ? 'bg-primary text-on-primary' : 'bg-surface-variant text-on-surface-variant'}`}>
            {n}
          </span>
        ))}
      </div>
      <p className="mt-3 rounded-2xl rounded-tl-sm bg-primary-fixed p-3 text-body-sm text-on-background">“Os filtros salvos encurtaram minha rotina.”</p>
    </div>
  )
}

function MiniMedir() {
  return (
    <div className="rounded-2xl bg-white p-4 shadow-panel">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="text-label-sm text-on-surface-variant">NPS</p>
          <p className="text-display-lg font-bold tracking-tight text-on-background">{NPS}</p>
        </div>
        <div className="flex gap-6">
          {[['Respostas', formatar(RESPOSTAS)], ['Taxa de resposta', `${formatar(percentual(RESPOSTAS, VISUALIZACOES))}%`]].map(([rotulo, valor]) => (
            <div key={rotulo}>
              <p className="text-label-sm text-on-surface-variant">{rotulo}</p>
              <p className="text-title-lg font-bold text-on-background">{valor}</p>
            </div>
          ))}
        </div>
      </div>
      <div className="mt-3 flex h-3 overflow-hidden rounded-full">
        {GRUPOS_NPS.map(g => <span key={g.grupo} className={g.cor} style={{ width: `${percentual(g.total, RESPOSTAS)}%` }} />)}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1">
        {GRUPOS_NPS.map(g => (
          <p key={g.grupo} className="flex items-center gap-1.5 text-label-sm text-on-surface-variant">
            <span className={`h-2 w-2 rounded-full ${g.cor}`} />
            {g.grupo} {formatar(percentual(g.total, RESPOSTAS))}%
          </p>
        ))}
      </div>
      <p className="mt-3 border-t border-outline-variant pt-3 text-label-sm text-on-surface-variant">
        Resultados de campanhas exportáveis em CSV
      </p>
    </div>
  )
}

// ── demonstração interativa ──────────────────────────────────────────────

const DEMOS = [
  { id: 'campanha', aba: 'Campanha', icone: 'campaign', dica: 'Anuncie uma novidade.', palco: 'items-center justify-center bg-on-background/40' },
  { id: 'confirmacao', aba: 'Confirmação', icone: 'verified', dica: 'Peça a confirmação de leitura.', palco: 'items-center justify-center bg-on-background/40' },
  { id: 'nps', aba: 'NPS', icone: 'star', dica: 'Escolha uma nota de 0 a 10.', palco: 'items-center justify-center bg-on-background/40' },
  { id: 'tour', aba: 'Tour', icone: 'ads_click', dica: 'Avance pelo passo a passo.', palco: 'items-start justify-end' },
  { id: 'jornada', aba: 'Jornada', icone: 'route', dica: 'Conclua os primeiros passos.', palco: 'items-end justify-end bg-on-background/20' },
] as const

const TOUR_PASSOS = [
  { titulo: 'Crie um relatório', texto: 'Comece por este botão.' },
  { titulo: 'Escolha os filtros', texto: 'Defina o período e a equipe que quer analisar.' },
  { titulo: 'Salve para depois', texto: 'O filtro salvo fica disponível no próximo acesso.' },
]

const ETAPAS = ['Conhecer o painel', 'Criar o primeiro projeto', 'Convidar a equipe']

const botaoDemo = `${pillPrimary} w-full`

function Cartao({ rotulo, children }: { rotulo: string; children: ReactNode }) {
  return (
    <div className="mx-auto w-full max-w-sm rounded-2xl border border-outline-variant bg-white p-4 shadow-panel sm:p-5">
      <p className="mb-2 text-label-sm font-bold uppercase tracking-wider text-primary">{rotulo}</p>
      {children}
    </div>
  )
}

function Retorno({ children }: { children: ReactNode }) {
  return (
    <p role="status" className="my-3 flex items-start gap-2 text-body-sm font-semibold text-on-tertiary-container">
      <Icone nome="check_circle" className="ms-fill !text-[20px] text-tertiary" />
      {children}
    </p>
  )
}

function DemoCampanha() {
  const [estado, setEstado] = useState<'aberta' | 'clicada' | 'adiada'>('aberta')
  const principal = useRef<HTMLButtonElement>(null)

  return (
    <Cartao rotulo="Novidade">
      <h3 className="text-body-lg font-bold text-on-background">Filtros salvos nos relatórios</h3>
      {estado === 'aberta' && <p className="my-3 text-body-sm text-on-surface-variant">Guarde sua combinação de filtros e reutilize quando precisar.</p>}
      {estado === 'clicada' && <Retorno>Clique registrado no exemplo.</Retorno>}
      {estado === 'adiada' && <Retorno>Adiada. Volta a aparecer conforme a regra de reexibição.</Retorno>}
      <button ref={principal} type="button" className={botaoDemo} onClick={() => setEstado(estado === 'aberta' ? 'clicada' : 'aberta')}>
        {estado === 'aberta' ? 'Ver novidade' : 'Reiniciar exemplo'}
      </button>
      {estado === 'aberta' && (
        <button
          type="button"
          className={`${linkTexto} mt-1 w-full justify-center`}
          onClick={() => { principal.current?.focus(); setEstado('adiada') }}
        >
          Lembrar depois
        </button>
      )}
    </Cartao>
  )
}

function DemoConfirmacao() {
  const [confirmado, setConfirmado] = useState(false)
  return (
    <Cartao rotulo="Comunicado">
      <h3 className="text-body-lg font-bold text-on-background">Nova política de acesso</h3>
      {confirmado
        ? <Retorno>Leitura confirmada no exemplo.</Retorno>
        : <p className="my-3 text-body-sm text-on-surface-variant">A partir do próximo mês, convites de equipe passam a expirar. Confirme que leu.</p>}
      <button type="button" className={botaoDemo} onClick={() => setConfirmado(c => !c)}>
        {confirmado ? 'Reiniciar exemplo' : 'Li e confirmo'}
      </button>
    </Cartao>
  )
}

function DemoNps() {
  const [nota, setNota] = useState<number | null>(null)
  const [comentario, setComentario] = useState('')
  const [enviado, setEnviado] = useState(false)

  const acao = () => {
    if (enviado) { setNota(null); setComentario('') }
    setEnviado(e => !e)
  }

  return (
    <Cartao rotulo="Pesquisa NPS">
      <h3 id="demo-nps-pergunta" className="text-body-md font-bold text-on-background">De 0 a 10, quanto você recomendaria o produto a um colega?</h3>
      {enviado ? (
        <Retorno>Nota {nota} registrada no exemplo.</Retorno>
      ) : (
        <>
          <div role="group" aria-labelledby="demo-nps-pergunta" className="mt-3 grid grid-cols-4 gap-1 sm:grid-cols-6">
            {Array.from({ length: 11 }, (_, n) => (
              <button
                key={n}
                type="button"
                aria-pressed={nota === n}
                onClick={() => setNota(n)}
                className={`min-h-11 rounded-lg border text-body-sm font-bold ${focusRing} ${
                  nota === n ? 'border-primary bg-primary text-on-primary' : 'border-outline-variant bg-white text-on-surface-variant hover:border-primary'
                }`}
              >
                {n}
              </button>
            ))}
          </div>
          <label htmlFor="demo-nps-comentario" className="mb-1 mt-3 block text-label-sm text-on-surface-variant">Comentário (opcional)</label>
          <textarea
            id="demo-nps-comentario"
            rows={2}
            value={comentario}
            onChange={e => setComentario(e.target.value)}
            className="up-input !h-auto mb-3 w-full resize-none py-2"
          />
        </>
      )}
      <button type="button" className={`${botaoDemo} disabled:cursor-not-allowed disabled:opacity-50`} disabled={nota === null} onClick={acao}>
        {enviado ? 'Reiniciar exemplo' : nota === null ? 'Selecione uma nota' : 'Enviar avaliação'}
      </button>
    </Cartao>
  )
}

function DemoTour() {
  const [passo, setPasso] = useState(0)
  const concluido = passo === TOUR_PASSOS.length
  return (
    <div className="w-full">
      <div aria-hidden="true" className="mb-4 flex justify-end">
        <span className={`rounded-full bg-primary px-4 py-2 text-label-md text-on-primary ${concluido ? '' : 'ring-4 ring-primary/30'}`}>Novo relatório</span>
      </div>
      <Cartao rotulo={concluido ? 'Tour concluído' : `Passo ${passo + 1} de ${TOUR_PASSOS.length}`}>
        {concluido ? (
          <Retorno>Você percorreu o fluxo de relatórios.</Retorno>
        ) : (
          <div aria-live="polite">
            <h3 className="text-body-lg font-bold text-on-background">{TOUR_PASSOS[passo].titulo}</h3>
            <p className="my-3 text-body-sm text-on-surface-variant">{TOUR_PASSOS[passo].texto}</p>
          </div>
        )}
        <button type="button" className={botaoDemo} onClick={() => setPasso(concluido ? 0 : passo + 1)}>
          {concluido ? 'Reiniciar exemplo' : passo === TOUR_PASSOS.length - 1 ? 'Concluir' : 'Próximo'}
        </button>
      </Cartao>
    </div>
  )
}

function DemoJornada() {
  const [feitas, setFeitas] = useState(0)
  const concluida = feitas === ETAPAS.length
  return (
    <Cartao rotulo="Jornada de primeiros passos">
      <p role="status" className="text-body-sm text-on-surface-variant">{feitas} de {ETAPAS.length} etapas concluídas</p>
      <ol className="my-3 space-y-2">
        {ETAPAS.map((etapa, i) => (
          <li
            key={etapa}
            aria-current={i === feitas ? 'step' : undefined}
            className={`flex items-center gap-3 rounded-xl border p-3 text-body-sm ${i === feitas ? 'border-primary bg-primary-fixed font-bold text-on-background' : 'border-outline-variant text-on-surface-variant'}`}
          >
            <Icone nome={i < feitas ? 'check_circle' : 'radio_button_unchecked'} className={`!text-[20px] ${i < feitas ? 'ms-fill text-tertiary' : 'text-outline'}`} />
            {etapa}
            {i < feitas && <span className="sr-only">(concluída)</span>}
          </li>
        ))}
      </ol>
      <button type="button" className={botaoDemo} onClick={() => setFeitas(concluida ? 0 : feitas + 1)}>
        {concluida ? 'Reiniciar exemplo' : 'Concluir etapa'}
      </button>
    </Cartao>
  )
}

const DEMO_CONTEUDO: Record<DemoId, ComponentType> = {
  campanha: DemoCampanha,
  confirmacao: DemoConfirmacao,
  nps: DemoNps,
  tour: DemoTour,
  jornada: DemoJornada,
}

// Tela fictícia atrás do widget.
function TelaProduto() {
  return (
    <div aria-hidden="true" className="flex [grid-area:1/1]">
      <div className="hidden w-14 shrink-0 flex-col items-center gap-4 border-r border-outline-variant bg-white py-4 sm:flex">
        {['home', 'folder', 'bar_chart', 'group', 'settings'].map((icone, i) => (
          <Icone key={icone} nome={icone} className={`!text-[20px] ${i === 1 ? 'text-primary' : 'text-outline'}`} />
        ))}
      </div>
      <div className="min-w-0 flex-1 p-4 sm:p-6">
        <p className="text-title-md font-bold text-on-background">Projetos</p>
        <div className="mt-6 grid grid-cols-3 gap-3">
          {['Ativos', 'Em revisão', 'Concluídos'].map((rotulo, i) => (
            <div key={rotulo} className="rounded-xl bg-white p-3">
              <p className="truncate text-label-sm text-on-surface-variant">{rotulo}</p>
              <p className="text-title-lg font-bold text-on-background">{[12, 4, 31][i]}</p>
            </div>
          ))}
        </div>
        <div className="mt-3 space-y-2">
          {[70, 45, 60, 35, 55, 40].map((largura, i) => (
            <div key={i} className="flex items-center gap-3 rounded-xl bg-white p-3">
              <span className="h-6 w-6 shrink-0 rounded-lg bg-primary-fixed" />
              <span className="h-2.5 rounded-full bg-surface-dim" style={{ width: `${largura}%` }} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}

function Demonstracao() {
  const pedida = useSearchParams()[0].get('demo')
  const [ativa, setAtiva] = useState<DemoId>(() => demoDaBusca(pedida))
  // Só a mudança do parâmetro reposiciona a aba: âncoras e cliques preservam a escolha do visitante.
  useEffect(() => setAtiva(demoDaBusca(pedida)), [pedida])
  const abas = useRef<(HTMLButtonElement | null)[]>([])
  const indice = DEMOS.findIndex(d => d.id === ativa)
  const Conteudo = DEMO_CONTEUDO[ativa]

  const teclado = (e: KeyboardEvent) => {
    const proxima = (indice + 1) % DEMOS.length
    const anterior = (indice - 1 + DEMOS.length) % DEMOS.length
    const destino = { ArrowRight: proxima, ArrowDown: proxima, ArrowLeft: anterior, ArrowUp: anterior, Home: 0, End: DEMOS.length - 1 }[e.key]
    if (destino === undefined) return
    e.preventDefault()
    setAtiva(DEMOS[destino].id)
    abas.current[destino]?.focus()
  }

  return (
    <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-8 lg:grid-cols-[320px_minmax(0,1fr)] lg:gap-12">
      <div>
        <h2 id="titulo-demo" className={`${tituloBase} text-white`}>Veja como seu usuário recebe</h2>
        <p className="mt-4 text-body-md text-white/75">Escolha um formato e interaja. Nada é enviado.</p>
        <div role="tablist" aria-label="Formatos de demonstração" onKeyDown={teclado} className="mt-7 grid grid-cols-2 gap-2 sm:grid-cols-5 lg:grid-cols-1">
          {DEMOS.map((demo, i) => (
            <button
              key={demo.id}
              ref={el => { abas.current[i] = el }}
              id={`aba-${demo.id}`}
              type="button"
              role="tab"
              aria-selected={ativa === demo.id}
              aria-controls="demo-painel"
              tabIndex={ativa === demo.id ? 0 : -1}
              onClick={() => setAtiva(demo.id)}
              className={`flex min-h-11 items-center justify-center gap-3 rounded-2xl border px-3 py-2 text-left last:col-span-2 sm:last:col-span-1 lg:justify-start lg:px-4 lg:py-3 ${focusRingDark} ${
                ativa === demo.id ? 'border-white bg-white text-on-background' : 'border-white/15 text-white hover:bg-white/10'
              }`}
            >
              <Icone nome={demo.icone} className={`!text-[20px] ${ativa === demo.id ? 'text-primary' : ''}`} />
              <span className="min-w-0">
                <span className="block text-body-sm font-bold">{demo.aba}</span>
                <span className={`hidden text-label-sm lg:block ${ativa === demo.id ? 'text-on-surface-variant' : 'text-white/75'}`}>{demo.dica}</span>
              </span>
            </button>
          ))}
        </div>
      </div>

      <div className="min-w-0">
        <Janela endereco="app.exemplo.com/projetos">
          <div className="grid min-h-[520px] grid-cols-1 bg-surface-variant">
            <TelaProduto />
            <div id="demo-painel" role="tabpanel" aria-labelledby={`aba-${ativa}`} className={`flex min-w-0 p-3 [grid-area:1/1] sm:p-6 ${DEMOS[indice].palco}`}>
              <div className="w-full max-w-sm">
                <Conteudo key={ativa} />
              </div>
            </div>
          </div>
        </Janela>
        <p className="mt-3 text-center text-label-sm text-white/75">Sistema fictício. O visual no seu produto depende da configuração.</p>
      </div>
    </div>
  )
}

// ── central de ajuda (miniatura) ─────────────────────────────────────────

function MiniCentral() {
  return (
    <div aria-hidden="true" className="grid min-w-0 gap-4 sm:grid-cols-[1.4fr_1fr] sm:items-end">
      <div className="overflow-hidden rounded-3xl bg-white shadow-panel">
        <div className="flex items-center justify-between bg-primary px-4 py-3 text-on-primary">
          <p className="text-body-md font-bold">Central de Ajuda</p>
          <Icone nome="close" className="!text-[18px]" />
        </div>
        <div className="flex gap-1 border-b border-outline-variant p-2">
          {['Jornadas', 'Documentações', 'Novidades'].map((aba, i) => (
            <span key={aba} className={`min-w-0 flex-1 truncate rounded-full px-1 py-1.5 text-center text-[11px] font-bold sm:text-label-sm ${i === 0 ? 'bg-primary-fixed text-on-primary-fixed-variant' : 'text-on-surface-variant'}`}>{aba}</span>
          ))}
        </div>
        <div className="space-y-3 p-4">
          {[
            { titulo: 'Primeiros passos', feitas: 2, total: 3 },
            { titulo: 'Relatórios na prática', feitas: 1, total: 4 },
            { titulo: 'Gestão da equipe', feitas: 0, total: 2 },
          ].map(j => (
            <div key={j.titulo} className="rounded-2xl border border-outline-variant p-3">
              <p className="flex justify-between gap-2 text-body-sm font-bold text-on-background">
                <span className="min-w-0 truncate">{j.titulo}</span>
                <span className="shrink-0 text-label-sm font-normal text-on-surface-variant">{j.feitas}/{j.total}</span>
              </p>
              <div className="mt-2 h-1.5 rounded-full bg-surface-variant">
                <div className="h-full rounded-full bg-primary" style={{ width: `${percentual(j.feitas, j.total)}%` }} />
              </div>
            </div>
          ))}
        </div>
      </div>
      <div className="space-y-4">
        <div className="rounded-2xl bg-white p-4 shadow-panel">
          <p className="flex items-center gap-2 text-label-sm font-bold text-primary">
            <Icone nome="article" className="!text-[18px]" />
            Documentação
          </p>
          <p className="mt-2 text-body-sm font-bold text-on-background">Como exportar um relatório</p>
          <div className="mt-3 space-y-1.5">
            <div className="h-2 rounded-full bg-surface-variant" />
            <div className="h-2 w-2/3 rounded-full bg-surface-variant" />
          </div>
        </div>
        <div className="rounded-2xl bg-white p-4 shadow-panel">
          <p className="flex items-center gap-2 text-label-sm font-bold text-primary">
            <Icone nome="new_releases" className="!text-[18px]" />
            Novidade
          </p>
          <p className="mt-2 text-body-sm font-bold text-on-background">Filtros salvos nos relatórios</p>
        </div>
        <span className="ml-auto flex h-12 w-12 items-center justify-center rounded-full bg-primary text-on-primary shadow-panel">
          <Icone nome="help" />
        </span>
      </div>
    </div>
  )
}

function Codigo() {
  const [aviso, setAviso] = useState('')
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(CODE_INTEGRACAO)
      setAviso('Código copiado.')
    } catch {
      setAviso('Não foi possível copiar. Selecione o texto.')
    }
  }
  return (
    <div className="min-w-0 overflow-hidden rounded-3xl bg-on-background">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/15 px-4 py-2">
        <span className="font-mono text-label-sm uppercase tracking-wider text-white/75">HTML</span>
        <span role="status" className="text-label-sm text-white/75">{aviso}</span>
        <button type="button" onClick={copiar} className={`${pillBase} border border-white/30 text-white hover:bg-white/10 ${focusRingDark}`}>
          <Icone nome="content_copy" className="!text-[16px]" />
          Copiar
        </button>
      </div>
      <pre tabIndex={0} aria-label="Exemplo de integração" className={`overflow-x-auto p-4 sm:p-6 ${focusRingDark}`}>
        <code className="font-mono text-[13px] leading-relaxed text-white">{CODE_INTEGRACAO}</code>
      </pre>
    </div>
  )
}

// ── página ───────────────────────────────────────────────────────────────

export function ApresentacaoPage() {
  const [menuAberto, setMenuAberto] = useState(false)
  const botaoMenu = useRef<HTMLButtonElement>(null)
  const { config } = useCadastroConfig()
  // Sem config (carregando ou falha) o texto fica neutro, sem prometer duração.
  const textoTrial = config ? `Teste grátis por ${config.dias} ${config.dias === 1 ? 'dia' : 'dias'}` : 'Teste grátis'

  useMetadadosPublicos(APRESENTACAO)

  useEffect(() => {
    const raiz = document.documentElement
    const rolagemAnterior = raiz.style.scrollBehavior
    if (!window.matchMedia('(prefers-reduced-motion: reduce)').matches) raiz.style.scrollBehavior = 'smooth'
    // Acesso direto com #âncora: o alvo só existe depois do primeiro render.
    if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView()
    return () => {
      raiz.style.scrollBehavior = rolagemAnterior
    }
  }, [])

  return (
    <div className="min-h-screen bg-white font-sans text-on-background">
      <a href="#conteudo" className={`sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-3 focus:z-[60] focus:rounded-full focus:bg-primary focus:px-5 focus:py-3 focus:text-on-primary ${focusRing}`}>
        Pular para o conteúdo
      </a>

      <header
        className="sticky top-0 z-50 border-b border-outline-variant bg-white"
        onKeyDown={e => {
          if (e.key === 'Escape' && menuAberto) {
            setMenuAberto(false)
            botaoMenu.current?.focus()
          }
        }}
      >
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <Marca />
          <nav aria-label="Seções" className="hidden items-center lg:flex">
            {NAV_LINKS.map(link => <a key={link.id} href={`#${link.id}`} className={linkTexto}>{link.label}</a>)}
          </nav>
          <div className="flex items-center gap-2">
            <Link to="/login" className={`${linkTexto} !hidden sm:!inline-flex`}>Entrar</Link>
            <Link to="/cadastro" className={`${pillPrimary} !px-4 sm:!px-6`}>Testar grátis</Link>
            <button
              ref={botaoMenu}
              type="button"
              aria-label={menuAberto ? 'Fechar menu' : 'Abrir menu'}
              aria-expanded={menuAberto}
              aria-controls="menu-apresentacao"
              onClick={() => setMenuAberto(a => !a)}
              className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-outline-variant lg:hidden ${focusRing}`}
            >
              <Icone nome={menuAberto ? 'close' : 'menu'} />
            </button>
          </div>
        </div>
        <nav id="menu-apresentacao" aria-label="Menu" hidden={!menuAberto} className="border-t border-outline-variant px-4 py-2 lg:hidden">
          {NAV_LINKS.map(link => (
            <a key={link.id} href={`#${link.id}`} onClick={() => setMenuAberto(false)} className={`${linkTexto} w-full`}>{link.label}</a>
          ))}
          <Link to="/login" className={`${linkTexto} w-full`}>Entrar</Link>
        </nav>
      </header>

      <main id="conteudo" tabIndex={-1} className="outline-none">
        <section className="px-4 py-12 sm:px-6 sm:py-20">
          <div className="mx-auto grid max-w-6xl items-center gap-10 lg:grid-cols-2 lg:gap-14">
            <div className="min-w-0">
              <p className="mb-4 text-label-md uppercase tracking-widest text-primary">Comunicação in-app para produtos SaaS</p>
              <h1 className="text-[32px] font-semibold leading-[1.18] tracking-tight sm:text-[44px] xl:text-[52px]">
                Comunique, oriente e ouça seus usuários <span className="text-primary">dentro do produto</span>
              </h1>
              <p className="mt-5 max-w-xl text-body-lg text-on-surface-variant">
                O UserPulse é uma plataforma brasileira de onboarding e comunicação in-app para produtos SaaS. Publique avisos, crie jornadas e tours guiados e colete NPS e feedback no contexto de uso; depois de integrar uma vez, o conteúdo é gerenciado pelo painel.
              </p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row sm:flex-wrap">
                <Link to="/cadastro" className={pillPrimary}>Testar grátis</Link>
                <a href="#demonstracao" className={pillOutline}>Ver demonstração</a>
                <Link to="/login" className={`${linkTexto} justify-center`}>Entrar</Link>
              </div>
              <p className="mt-4 min-h-10 text-body-sm text-on-surface-variant">{textoTrial}. Sem necessidade de cartão no cadastro.</p>
            </div>
            <MockupTopo />
          </div>
        </section>

        <section id="recursos" aria-labelledby="titulo-recursos" className={`${secao} bg-surface-variant`}>
          <div className="mx-auto max-w-6xl">
            <h2 id="titulo-recursos" className={`${tituloSecao} mx-auto max-w-2xl text-center`}>Da novidade publicada à resposta do usuário</h2>
            <div className="mt-10 grid gap-5 lg:grid-cols-12">
              <Pilar className="lg:col-span-7" icone="campaign" verbo="Comunicar" titulo="O aviso certo, para quem precisa" texto="Segmente, agende e peça confirmação de leitura quando fizer diferença.">
                <MiniComunicar />
              </Pilar>
              <Pilar className="lg:col-span-5" icone="route" verbo="Orientar" titulo="Mostre o caminho na própria tela" texto="Grave fluxos, revise no preview e organize tours em jornadas, conforme o plano.">
                <MiniOrientar />
              </Pilar>
              <Pilar className="lg:col-span-5" icone="forum" verbo="Ouvir" titulo="Pergunte enquanto está fresco" texto="NPS e avaliações no contexto de uso, com comentário opcional.">
                <MiniOuvir />
              </Pilar>
              <Pilar className="lg:col-span-7" icone="monitoring" verbo="Medir" titulo="Decida com o que aconteceu" texto="Acompanhe visualizações, respostas, conclusão de tours e resultados de jornadas.">
                <MiniMedir />
              </Pilar>
            </div>
            <p className="mt-4 text-center text-label-sm text-on-surface-variant">Miniaturas ilustrativas, com dados fictícios.</p>
            <nav aria-label="Recursos em detalhe" className="mt-8 flex flex-wrap justify-center gap-3">
              {PAGINAS_PRODUTO.map(p => <Link key={p.slug} to={p.caminho} className={pillOutline}>{p.nome}</Link>)}
            </nav>
            <nav aria-label="Guias práticos" className="mt-4 flex flex-wrap justify-center">
              {PAGINAS_RECURSOS.map(p => <Link key={p.slug} to={p.caminho} className={linkTexto}>{p.nome}</Link>)}
            </nav>
          </div>
        </section>

        <section id="demonstracao" aria-labelledby="titulo-demo" className={`${secao} bg-on-background`}>
          <Demonstracao />
        </section>

        <section aria-labelledby="titulo-central" className={`${secao} bg-primary-fixed`}>
          <div className="mx-auto grid max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-[2fr_3fr] lg:gap-14">
            <div>
              <p className="inline-flex rounded-full bg-white px-4 py-2 text-label-md text-on-primary-fixed-variant">Recurso configurável · quando habilitado</p>
              <h2 id="titulo-central" className={`${tituloSecao} mt-5`}>Ajuda a um clique, sem sair do produto</h2>
              <p className="mt-4 text-body-lg text-on-surface-variant">A Central de Ajuda reúne jornadas, documentações e novidades em um só painel.</p>
              <p className="mt-4 text-body-sm text-on-surface-variant">A disponibilidade depende de habilitação para a conta.</p>
            </div>
            <MiniCentral />
          </div>
        </section>

        <section id="integracao" aria-labelledby="titulo-integracao" className={secao}>
          <div className="mx-auto max-w-6xl">
            <div className="mx-auto max-w-2xl text-center">
              <h2 id="titulo-integracao" className={tituloSecao}>Integre em três passos</h2>
              <p className="mt-3 text-body-md text-on-surface-variant">Pouco código no seu produto. O restante acontece no painel.</p>
            </div>
            <ol className="relative mt-10 grid gap-8 md:grid-cols-3">
              <li aria-hidden="true" className="absolute left-[16%] right-[16%] top-7 hidden border-t-2 border-dashed border-primary-fixed-dim md:block" />
              {PASSOS_INTEGRACAO.map((passo, i) => (
                <li key={passo.titulo} className="relative text-center">
                  <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary text-on-primary">
                    <Icone nome={passo.icone} />
                  </span>
                  <h3 className="mt-4 text-body-lg font-bold text-on-background">{i + 1}. {passo.titulo}</h3>
                  <p className="mx-auto mt-1 max-w-xs text-body-sm text-on-surface-variant">{passo.texto}</p>
                </li>
              ))}
            </ol>
            <div className="mx-auto mt-10 max-w-3xl">
              <Codigo />
              <p className="mt-4 text-center text-body-sm text-on-surface-variant">
                Valores de exemplo. Não envie senhas, tokens nem dados sensíveis no contexto. Use <code className="font-bold">updateContext</code> e <code className="font-bold">track</code> para mudanças de contexto e eventos.
              </p>
            </div>
          </div>
        </section>

        <section id="governanca" aria-labelledby="titulo-governanca" className={`${secao} bg-surface-variant`}>
          <div className="mx-auto max-w-6xl">
            <h2 id="titulo-governanca" className={`${tituloSecao} mx-auto max-w-2xl text-center`}>Cada pessoa no seu nível de acesso</h2>
            <div className="mt-10 grid grid-cols-1 gap-5 lg:grid-cols-[3fr_2fr]">
              <div className="min-w-0 rounded-3xl border border-outline-variant bg-white p-4 sm:p-7">
                <h3 className="text-body-lg font-bold text-on-background">Permissões por módulo</h3>
                <table className="mt-4 w-full text-left text-[11px] sm:text-label-sm">
                  <caption className="sr-only">Acesso padrão de cada papel por módulo</caption>
                  <thead>
                    <tr className="text-on-surface-variant">
                      <th scope="col" className="py-2 font-normal">Módulo</th>
                      {['Admin', 'Editor', 'Leitor'].map(p => <th key={p} scope="col" className="px-1 py-2 text-center font-bold">{p}</th>)}
                    </tr>
                  </thead>
                  <tbody>
                    {MATRIZ.map(linha => (
                      <tr key={linha.modulo} className="border-t border-outline-variant">
                        <th scope="row" className="py-3 font-bold text-on-background">{linha.modulo}</th>
                        {linha.niveis.map((nivel, i) => (
                          <td key={i} className="py-3 text-center sm:px-1">
                            <span className={`inline-block rounded-full px-0.5 py-1 sm:px-3 ${
                              nivel === 'Gerencia' ? 'bg-primary-fixed font-bold text-on-primary-fixed-variant' : 'text-on-surface-variant'
                            }`}>
                              {nivel === '—' ? <><span aria-hidden="true">—</span><span className="sr-only">Sem acesso</span></> : nivel}
                            </span>
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-3 text-label-sm text-on-surface-variant">Padrão por papel, ajustável por usuário. Exclusão definitiva e importação ficam com administradores.</p>
              </div>

              <div className="grid min-w-0 gap-5 sm:grid-cols-2 lg:grid-cols-1">
                <div className="rounded-3xl border border-outline-variant bg-white p-5 sm:p-7">
                  <h3 className="text-body-lg font-bold text-on-background">Vários sistemas, uma conta</h3>
                  <div className="mt-4 text-center text-label-sm font-bold">
                    <p className="inline-flex items-center gap-2 rounded-full bg-primary px-4 py-2 text-on-primary">
                      <Icone nome="apartment" className="!text-[16px]" />
                      Sua empresa
                    </p>
                    <div aria-hidden="true" className="mx-auto h-4 w-0.5 bg-outline-variant" />
                    <ul className="flex flex-wrap justify-center gap-2 border-t-2 border-outline-variant pt-3 text-on-background">
                      {['Portal', 'App web', 'Backoffice'].map(s => <li key={s} className="rounded-xl bg-surface-variant px-3 py-2">{s}</li>)}
                    </ul>
                  </div>
                </div>
                <div className="rounded-3xl border border-outline-variant bg-white p-5 sm:p-7">
                  <h3 className="text-body-lg font-bold text-on-background">Dados separados por empresa</h3>
                  <div aria-hidden="true" className="mt-4 flex items-center gap-2 text-center text-label-sm font-bold text-on-background">
                    <span className="min-w-0 flex-1 rounded-xl border-2 border-primary bg-primary-fixed py-4">Empresa A</span>
                    <Icone nome="lock" className="ms-fill text-primary" />
                    <span className="min-w-0 flex-1 rounded-xl border-2 border-dashed border-surface-dim py-4">Empresa B</span>
                  </div>
                  <p className="mt-3 text-label-sm text-on-surface-variant">Uma conta não enxerga o conteúdo da outra.</p>
                </div>
              </div>
            </div>
          </div>
        </section>

        <section aria-labelledby="titulo-final" className="px-4 py-16 sm:px-6 sm:py-20">
          <div className="mx-auto max-w-6xl rounded-4xl bg-primary px-5 py-14 text-center sm:px-10 sm:py-20">
            <h2 id="titulo-final" className={`${tituloBase} mx-auto max-w-2xl text-white`}>Leve a próxima novidade até quem usa</h2>
            <p className="mt-4 text-body-lg text-white">{textoTrial}. Crie sua conta e experimente no seu produto.</p>
            <div className="mt-8 flex flex-col justify-center gap-3 sm:flex-row">
              <Link to="/cadastro" className={`${pillBase} bg-white text-on-primary-fixed-variant hover:bg-primary-fixed ${focusRingDark}`}>Testar grátis</Link>
              <Link to="/login" className={`${pillBase} border-2 border-white/60 text-white hover:bg-white/10 ${focusRingDark}`}>Entrar</Link>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-outline-variant px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
          <Marca />
          <p className="text-center text-body-sm text-on-surface-variant">Comunicação, orientação e feedback in-app.</p>
          <nav aria-label="Rodapé" className="flex">
            <a href="#integracao" className={linkTexto}>Integração</a>
            <Link to="/login" className={linkTexto}>Entrar</Link>
          </nav>
        </div>
      </footer>
    </div>
  )
}
