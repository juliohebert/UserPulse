import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Button } from '../../components/ui/Button'
import { useRetornoLista } from '../../hooks/useMemoriaLista'

const card = 'w-full bg-surface p-6 rounded-3xl border border-outline-variant'

function CodeBlock({ code }: { code: string }) {
  const [copied, setCopied] = useState(false)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  const copy = () => {
    navigator.clipboard.writeText(code).catch(() => {})
    setCopied(true)
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setCopied(false), 2000)
  }

  return (
    <div className="w-full max-w-4xl rounded-xl overflow-hidden border border-[#313244]">
      <div className="flex items-center justify-between bg-[#1e1e2e] px-4 py-2 border-b border-[#313244]">
        <span className="text-[11px] text-[#6c7086] font-mono uppercase tracking-wider select-none">javascript</span>
        <button
          onClick={copy}
          className="flex items-center gap-1.5 text-[11px] text-[#6c7086] hover:text-[#cdd6f4] transition-colors"
        >
          <span className="material-symbols-outlined text-[14px]">{copied ? 'check_circle' : 'content_copy'}</span>
          <span>{copied ? 'Copiado!' : 'Copiar'}</span>
        </button>
      </div>
      <pre className="bg-[#1e1e2e] px-4 py-4 overflow-x-auto">
        <code className="text-[13px] text-[#cdd6f4] font-mono leading-relaxed whitespace-pre">{code}</code>
      </pre>
    </div>
  )
}

function SectionCard({
  icon, iconBg, iconColor, title, subtitle, children,
}: {
  icon: string
  iconBg: string
  iconColor: string
  title: string
  subtitle?: string
  children: React.ReactNode
}) {
  return (
    <div className={card}>
      <div className="flex items-center gap-3 mb-4">
        <span className={`p-1.5 ${iconBg} rounded-lg ${iconColor} material-symbols-outlined text-[20px] shrink-0`}>
          {icon}
        </span>
        <div>
          <h3 className="text-title-lg font-bold text-on-surface leading-tight">{title}</h3>
          {subtitle && <p className="text-label-md text-on-surface-variant mt-0.5">{subtitle}</p>}
        </div>
      </div>
      <div className="space-y-3">{children}</div>
    </div>
  )
}

function Tip({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex items-start gap-1.5 text-[12px] text-on-surface-variant">
      <span className="material-symbols-outlined text-[14px] text-outline shrink-0 mt-0.5">info</span>
      {children}
    </p>
  )
}

const CODE_INICIAR_TOUR = `window.UserPulse.iniciarTour("slug-do-tour");`

const BOAS_PRATICAS = [
  { icon: 'timer', text: 'Crie tours curtos — poucos passos, direto ao ponto. Tours longos cansam e fazem o usuário abandonar no meio.' },
  { icon: 'code', text: 'Use data-cy sempre que possível. É o seletor mais estável — sobrevive a mudanças de estilo que quebrariam um seletor CSS.' },
  { icon: 'warning', text: 'Evite CSS frágil (classes geradas automaticamente, seletores muito específicos). Se mudar o layout, o passo para de encontrar o elemento.' },
  { icon: 'play_circle', text: 'Teste antes de ativar a exibição autônoma ou de usar o tour numa jornada. Use o botão "Testar tour" para percorrer o fluxo real.' },
  { icon: 'alt_route', text: 'Um tour aparece para o usuário de duas formas: sozinho, quando a exibição autônoma está ativa, um gatilho é atendido e a segmentação permite; ou como etapa de uma jornada, a qualquer momento.' },
  { icon: 'monitoring', text: 'Revise o dashboard depois que o tour estiver em uso, autônomo ou numa jornada. "Elementos não encontrados" alto é sinal de seletor frágil ou tela que mudou.' },
]

const COMO_CRIAR = [
  { titulo: 'Defina o nome e a distribuição', desc: 'Em "Novo Tour Guiado", informe o nome e escolha se ele será executado de forma independente, como etapa de Jornada ou nos dois contextos.' },
  { titulo: 'Preencha o destino', desc: 'Defina sistema e como o tour deve ser identificado: tela informada pelo sistema, data-cy ou caminho da URL.' },
  { titulo: 'Cadastre os passos', desc: 'Cada passo aponta para um elemento (seletor) com título e descrição do que destacar.' },
  { titulo: 'Teste', desc: 'Use "Testar tour" para percorrer o fluxo real e confirmar que cada passo encontra seu elemento.' },
  { titulo: 'Ative a exibição autônoma (opcional)', desc: 'Só é possível ativar quando todos os passos têm seletor preenchido. Ela exige ao menos um gatilho; para iniciar por window.UserPulse.iniciarTour(slug), inclua o gatilho Manual.' },
  { titulo: 'Ou use como etapa de uma jornada', desc: 'Independentemente da exibição autônoma, adicione este tour como etapa de uma jornada a qualquer momento. Os dois usos não se excluem.' },
]

const GRAVADOR_PASSO_A_PASSO = [
  { titulo: 'Iniciar gravação', desc: 'No editor do tour, clique em "Gravar fluxo", confira o sistema e a página onde o fluxo começa e clique em "Iniciar gravação no sistema" — a página real abre numa nova aba, já em modo de gravação.' },
  { titulo: 'Navegar pelo sistema', desc: 'Use o sistema normalmente: clique em botões/links, preencha campos, selecione opções. Cada interação vira um passo automaticamente, sem nenhuma configuração manual.' },
  { titulo: 'Finalizar', desc: 'Clique em "Finalizar" na barra flutuante quando terminar o fluxo — a gravação continua ativa (nada é descartado), só abre o painel de revisão com todos os passos capturados.' },
  { titulo: 'Revisar passos', desc: 'Ajuste título, descrição e ordem de cada passo antes de concluir. Posição do tooltip, como avançar e ação ao clicar em Próximo ficam em "Avançado".' },
  { titulo: 'Analisar passos', desc: 'Clique em "Analisar passos" para ver sugestões automáticas por passo: seletor CSS frágil, título genérico, descrição vazia, passo duplicado ou modo de avanço inadequado pro tipo de elemento.' },
  { titulo: 'Apontar novamente, se necessário', desc: 'Se um passo ficou no item errado, clique em "Apontar novamente" e clique no item certo na tela real. Se ele for reconhecido com segurança, a troca é feita na hora; se não for, clique em um controle que fica sempre na tela ou cancele a troca.' },
  { titulo: 'Passos prontos', desc: 'Com os passos revisados, clique em "Passos prontos", copie os passos e cole no editor. Se fechar, dá para reabrir a revisão ou descartar na barra, enquanto a gravação estiver válida.' },
  { titulo: 'Copiar e voltar ao editor', desc: 'Use o botão de copiar do gravador e volte à aba do editor, onde o rascunho continua.' },
  { titulo: 'Colar, revisar e salvar', desc: 'Clique em "Colar passos gravados". Se já houver passos, o painel pede confirmação antes de substituir. Confira os passos e salve; nada é publicado sozinho.' },
]

const GRAVADOR_BOAS_PRATICAS = [
  { icon: 'code', text: 'Prefira telas com data-cy. É o seletor mais estável — sobrevive a mudanças de estilo/layout que quebrariam um seletor CSS.' },
  { icon: 'edit_note', text: 'Revise títulos e descrições. O gravador extrai um rótulo automático do próprio elemento — nem sempre é a melhor explicação pro usuário final.' },
  { icon: 'content_copy', text: 'Evite passos duplicados. Cliques acidentais ou dois passos apontando pro mesmo elemento poluem o tour — "Analisar passos" sinaliza esses casos.' },
  { icon: 'text_fields', text: 'Use "Ao alterar valor" para campos e autocomplete. Passos em inputs/selects avançam melhor quando o usuário preenche, não quando clica.' },
  { icon: 'ads_click', text: 'Use "Ao clicar" para botões. É o comportamento natural pra ações — o tour avança assim que o usuário confirma a ação.' },
  { icon: 'warning', text: 'Confira seletores frágeis. "Analisar passos" e o próprio chip do seletor já sinalizam quando ele pode quebrar com uma mudança de layout.' },
  { icon: 'play_circle', text: 'Teste o tour antes de ativar a exibição autônoma ou adicioná-lo a uma jornada. Depois de importar, use "Testar tour" pra confirmar que cada passo encontra seu elemento.' },
]

const COMO_TESTAR = [
  { icon: 'play_circle', titulo: 'Testar no sistema real', desc: 'Para quem gerencia Tours. Abra "Testar tour", confira a URL e clique em "Testar no sistema real": o tour salvo abre na sua aplicação (que precisa ter o widget) em modo teste, sem ativar o tour e sem registrar eventos ou cliques.' },
  { icon: 'terminal', titulo: 'Avançado: comando da integração (uso real)', desc: 'window.UserPulse.iniciarTour("slug") não é um teste: inicia o tour de verdade e registra resultados. Disponível apenas com a exibição autônoma ativa e o gatilho Manual.' },
  { icon: 'route', titulo: 'Preview pela jornada', desc: 'Para validar a experiência final como etapa de jornada, adicione o tour a uma jornada e use o preview real da criação de jornada. Funciona com exibição autônoma ativa ou inativa.' },
]

const DASHBOARD_METRICAS = [
  { icon: 'play_circle', iconColor: 'text-primary', iconBg: 'bg-primary/10', label: 'Iniciados', desc: 'Quantas vezes o tour começou a ser exibido.' },
  { icon: 'check_circle', iconColor: 'text-tertiary', iconBg: 'bg-tertiary/10', label: 'Concluídos', desc: 'Usuários que chegaram até o fim do tour.' },
  { icon: 'skip_next', iconColor: 'text-secondary', iconBg: 'bg-secondary/10', label: 'Pulados', desc: 'Usuários que fecharam o tour antes de terminar.' },
  { icon: 'search_off', iconColor: 'text-error', iconBg: 'bg-error/10', label: 'Elementos não encontrados', desc: 'O widget não achou o seletor de algum passo na tela do usuário — revise o seletor ou a condição de exibição.' },
]

export function TourGuide() {
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()

  return (
    <div className="relative">
      {/* Header */}
      <div className="px-4 lg:px-margin-desktop py-5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-title-lg font-bold text-on-surface">Guia de Tours Guiados</h2>
            <p className="text-body-md text-on-surface-variant mt-0.5">
              Aprenda quando usar tours guiados, como configurar passos e como validar a experiência.
            </p>
          </div>
          <Button
            onClick={() => navigate('/tours/novo', retornoLista)}
            className="shrink-0"
            fullWidthMobile
            iconLeft={<span className="material-symbols-outlined text-[18px]">add</span>}
          >
            Criar Tour Guiado
          </Button>
        </div>
      </div>

      <section className="w-full px-4 lg:px-margin-desktop pt-0 pb-5 max-w-[1400px] space-y-4">
        {/* A — O que é / quando usar */}
        <SectionCard
          icon="map"
          iconBg="bg-primary-fixed"
          iconColor="text-primary"
          title="O que é e quando usar"
        >
          <p className="text-body-md text-on-surface-variant leading-relaxed max-w-3xl">
            Um tour guiado é uma sequência de passos que destaca elementos reais da tela, um de cada vez, com um tooltip
            explicando o que fazer. Diferente de uma campanha (modal isolado), ele guia o usuário{' '}
            <span className="font-semibold text-on-surface">dentro do próprio fluxo</span> do sistema.
          </p>
          <p className="text-body-md text-on-surface-variant leading-relaxed max-w-3xl">
            Use quando o objetivo é ensinar um caminho — apresentar uma funcionalidade nova, orientar o primeiro acesso,
            explicar um fluxo operacional com várias etapas ou mostrar uma tela de configuração pela primeira vez.
          </p>
        </SectionCard>

        {/* A2 — Os dois usos de um Tour */}
        <SectionCard
          icon="alt_route"
          iconBg="bg-tertiary-fixed"
          iconColor="text-tertiary"
          title="Dois jeitos de usar um Tour"
          subtitle="Tour.ativo controla só a exibição autônoma, nunca se o tour existe ou pode ser usado."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/50">
              <p className="flex items-center gap-2 text-label-md font-bold text-on-surface mb-2">
                <span className="material-symbols-outlined text-[18px] text-primary">bolt</span>
                Tour autônomo
              </p>
              <ul className="space-y-1.5 text-body-md text-on-surface-variant leading-relaxed list-disc list-inside">
                <li>Abre automaticamente quando um gatilho (tela, URL ou elemento) é atendido e a segmentação permite.</li>
                <li>
                  Pode ser iniciado manualmente pela integração: <code className="bg-surface-container px-1 py-0.5 rounded text-[12px] font-mono">window.UserPulse.iniciarTour("slug")</code>.
                </li>
                <li>Exige a exibição autônoma ativa (seção "Exibição e distribuição") e todos os passos com seletor preenchido. O comando também exige o gatilho Manual.</li>
              </ul>
            </div>
            <div className="p-4 rounded-xl bg-surface-container-low border border-outline-variant/50">
              <p className="flex items-center gap-2 text-label-md font-bold text-on-surface mb-2">
                <span className="material-symbols-outlined text-[18px] text-secondary">route</span>
                Tour em Jornada
              </p>
              <ul className="space-y-1.5 text-body-md text-on-surface-variant leading-relaxed list-disc list-inside">
                <li>Usado como uma etapa dentro de uma jornada, inicia quando o usuário clica na etapa.</li>
                <li>Funciona independentemente do status de exibição autônoma: um tour inativo continua utilizável numa jornada normalmente.</li>
                <li>Revise os seletores antes de publicar, mesmo sem ativar a exibição autônoma. Eles são necessários pro tour funcionar em qualquer um dos dois usos.</li>
              </ul>
            </div>
          </div>
        </SectionCard>

        {/* B — Boas práticas */}
        <SectionCard
          icon="tips_and_updates"
          iconBg="bg-[#fef3c7]"
          iconColor="text-[#b45309]"
          title="Boas práticas"
        >
          <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {BOAS_PRATICAS.map((bp, i) => (
              <li key={i} className="flex items-start gap-3 p-3 rounded-xl bg-surface-container-low border border-outline-variant/50">
                <span className="material-symbols-outlined text-[20px] text-primary shrink-0 mt-0.5">{bp.icon}</span>
                <p className="text-body-md text-on-surface leading-snug">{bp.text}</p>
              </li>
            ))}
          </ul>
        </SectionCard>

        {/* C — Como criar */}
        <SectionCard
          icon="checklist"
          iconBg="bg-secondary-fixed"
          iconColor="text-secondary"
          title="Como criar"
          subtitle="Cinco passos, da configuração até a publicação."
        >
          <ol className="space-y-3">
            {COMO_CRIAR.map((passo, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-primary-fixed text-primary flex items-center justify-center text-[12px] font-bold shrink-0 mt-0.5">
                  {i + 1}
                </span>
                <div>
                  <p className="text-body-md font-semibold text-on-surface">{passo.titulo}</p>
                  <p className="text-[12px] text-on-surface-variant mt-0.5 leading-relaxed">{passo.desc}</p>
                </div>
              </li>
            ))}
          </ol>
        </SectionCard>

        {/* C2 — Gravador de Fluxo */}
        <SectionCard
          icon="radio_button_checked"
          iconBg="bg-primary-fixed"
          iconColor="text-primary"
          title="Gravador de Fluxo"
          subtitle="Grave o fluxo navegando pelo sistema real e gere um rascunho de tour automaticamente."
        >
          <p className="text-body-md text-on-surface-variant leading-relaxed max-w-3xl">
            O Gravador de Fluxo é uma alternativa a criar os passos manualmente: em vez de preencher seletor por
            seletor, você navega pelo sistema real numa aba separada e cada clique/preenchimento vira um passo do tour
            sozinho. Use quando o fluxo tem muitas etapas, quando não quer levantar seletores um a um, ou pra ter um
            rascunho inicial rápido pra depois refinar.
          </p>
          <ol className="space-y-3">
            {GRAVADOR_PASSO_A_PASSO.map((passo, i) => (
              <li key={i} className="flex items-start gap-3">
                <span className="w-6 h-6 rounded-full bg-primary-fixed text-primary flex items-center justify-center text-[12px] font-bold shrink-0 mt-0.5">
                  {i + 1}
                </span>
                <div>
                  <p className="text-body-md font-semibold text-on-surface">{passo.titulo}</p>
                  <p className="text-[12px] text-on-surface-variant mt-0.5 leading-relaxed">{passo.desc}</p>
                </div>
              </li>
            ))}
          </ol>
          <div>
            <p className="text-label-md font-bold text-on-surface mb-2">Boas práticas do gravador</p>
            <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {GRAVADOR_BOAS_PRATICAS.map((bp, i) => (
                <li key={i} className="flex items-start gap-3 p-3 rounded-xl bg-surface-container-low border border-outline-variant/50">
                  <span className="material-symbols-outlined text-[20px] text-primary shrink-0 mt-0.5">{bp.icon}</span>
                  <p className="text-body-md text-on-surface leading-snug">{bp.text}</p>
                </li>
              ))}
            </ul>
          </div>
          <button
            onClick={() => navigate('/tours/novo?gravar=1', retornoLista)}
            className="flex items-center justify-center gap-1.5 px-4 py-2 bg-primary text-on-primary rounded-xl text-label-md font-bold shadow-md hover:opacity-90 transition-all active:scale-95 w-full sm:w-auto"
          >
            <span className="material-symbols-outlined text-[18px]">radio_button_checked</span>
            Gravar fluxo
          </button>
        </SectionCard>

        {/* D — Como testar */}
        <SectionCard
          icon="play_circle"
          iconBg="bg-tertiary-fixed"
          iconColor="text-tertiary"
          title="Como testar"
          subtitle="Valide o conteúdo do tour e a experiência final, autônoma ou pela jornada."
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {COMO_TESTAR.map((m, i) => (
              <div key={i} className="flex flex-col gap-2 p-3.5 rounded-xl bg-surface-container-low border border-outline-variant/50">
                <span className="material-symbols-outlined text-[22px] text-primary">{m.icon}</span>
                <p className="text-label-md font-semibold text-on-surface">{m.titulo}</p>
                <p className="text-[12px] text-on-surface-variant leading-relaxed">{m.desc}</p>
              </div>
            ))}
          </div>
          <CodeBlock code={CODE_INICIAR_TOUR} />
          <Tip>Troque "slug-do-tour" pelo slug do tour, visível na tela de preview de cada tour. Exige a exibição autônoma ativa e o gatilho Manual.</Tip>
        </SectionCard>

        {/* E — Como interpretar o dashboard */}
        <SectionCard
          icon="monitoring"
          iconBg="bg-primary-fixed"
          iconColor="text-primary"
          title="Como interpretar o dashboard"
          subtitle="Cada tour tem seu próprio dashboard, acessível pela listagem."
        >
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            {DASHBOARD_METRICAS.map(m => (
              <div key={m.label} className="p-3.5 rounded-xl bg-surface-container-low border border-outline-variant/50">
                <span className={`w-8 h-8 rounded-lg ${m.iconBg} flex items-center justify-center mb-2`}>
                  <span className={`material-symbols-outlined ${m.iconColor} text-[18px]`}>{m.icon}</span>
                </span>
                <p className="text-label-md font-semibold text-on-surface">{m.label}</p>
                <p className="text-[12px] text-on-surface-variant mt-0.5 leading-relaxed">{m.desc}</p>
              </div>
            ))}
          </div>
          <Tip>
            Taxa de conclusão baixa com "Elementos não encontrados" alto geralmente indica seletor frágil — revise o passo
            correspondente.
          </Tip>
        </SectionCard>
      </section>
    </div>
  )
}
