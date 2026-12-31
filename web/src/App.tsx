import { Navigate, Routes, Route, useLocation } from 'react-router-dom'
import { Component, lazy, Suspense, type ComponentType, type ReactNode } from 'react'
import { Layout } from './components/layout/Layout'
import { RequireAuth } from './components/auth/RequireAuth'
import { RequireSuperAdmin } from './components/auth/RequireSuperAdmin'
import { RequireSenhaAtualizada } from './components/auth/RequireSenhaAtualizada'
import { RequireAcessoModulo } from './components/auth/RequireAcessoModulo'
import { RequireEscritaConfiguracao } from './components/auth/RequireEscritaConfiguracao'
import { LoginPage } from './pages/Login'
import { CadastroPage } from './pages/Cadastro'
import { EsqueciSenhaPage } from './pages/EsqueciSenha'
import { RedefinirSenhaPage } from './pages/RedefinirSenha'
import { TrocarSenhaPage } from './pages/TrocarSenha'
import { MinhaContaPage } from './pages/MinhaConta'
import { Dashboard } from './pages/Dashboard'
import { ApresentacaoPage } from './pages/Apresentacao'
import { ProdutoPage } from './pages/Produto'
import { AceitarConvitePage } from './pages/AceitarConvite'

class FalhaDeCarregamento extends Error {}

// React.lazy guarda a rejeição: tentar de novo sem recarregar a página não adianta.
function lazyTela<T extends ComponentType<any>>(carregar: () => Promise<{ default: T }>) {
  return lazy(() => carregar().catch(() => { throw new FalhaDeCarregamento() }))
}

class LimiteDeCarregamento extends Component<{ caminho: string; children: ReactNode }, { erro: unknown }> {
  state: { erro: unknown } = { erro: null }

  static getDerivedStateFromError(erro: unknown) {
    return { erro }
  }

  // Ao navegar, libera o aviso sem remontar (via key) telas que estão funcionando.
  componentDidUpdate(anterior: { caminho: string }) {
    if (this.state.erro && anterior.caminho !== this.props.caminho) this.setState({ erro: null })
  }

  render() {
    const { erro } = this.state
    if (!erro) return this.props.children
    // Só trata falha de importação; os demais erros seguem como antes.
    if (!(erro instanceof FalhaDeCarregamento)) throw erro
    return (
      <div role="alert" className="px-4 py-8 text-body-md text-on-surface">
        <p>Não foi possível carregar esta tela. O sistema pode ter sido atualizado ou a conexão falhou.</p>
        <p className="mt-2 text-on-surface-variant">
          Você pode navegar para outro módulo pelo menu. Para abrir esta tela, recarregue a página;
          dados não salvos serão perdidos.
        </p>
        <button type="button" onClick={() => window.location.reload()} className="mt-4 rounded-lg bg-primary px-4 py-2 text-on-primary">
          Recarregar página
        </button>
      </div>
    )
  }
}

function TelaProtegida({ texto, children }: { texto: string; children: ReactNode }) {
  const { pathname } = useLocation()
  return (
    <LimiteDeCarregamento caminho={pathname}>
      <Suspense fallback={<div className="px-4 py-8 text-body-md text-on-surface-variant">{texto}</div>}>{children}</Suspense>
    </LimiteDeCarregamento>
  )
}

// Telas do painel saem do JS inicial; cada uma já vem embrulhada no Suspense de `carregando`.
function telaSobDemanda(carregar: () => Promise<ComponentType>) {
  const Tela = lazyTela(() =>carregar().then(componente => ({ default: componente })))
  return () => carregando(<Tela />)
}

const CampanhasIndex = telaSobDemanda(() => import('./pages/campanhas/Index').then(m => m.CampanhasIndex))
const CampanhaDashboard = telaSobDemanda(() => import('./pages/campanhas/CampanhaDashboard').then(m => m.CampanhaDashboard))
const CampanhaPreview = telaSobDemanda(() => import('./pages/campanhas/Preview').then(m => m.CampanhaPreview))
const CatalogoTelasIndex = telaSobDemanda(() => import('./pages/catalogo/Index').then(m => m.CatalogoTelasIndex))
const IntegracaoPage = telaSobDemanda(() => import('./pages/Integracao').then(m => m.IntegracaoPage))
const ToursIndex = telaSobDemanda(() => import('./pages/tours/Index').then(m => m.ToursIndex))
const TourForm = telaSobDemanda(() => import('./pages/tours/Form').then(m => m.TourForm))
const TourPreview = telaSobDemanda(() => import('./pages/tours/Preview').then(m => m.TourPreview))
const TourDashboard = telaSobDemanda(() => import('./pages/tours/Dashboard').then(m => m.TourDashboard))
const TourGuide = telaSobDemanda(() => import('./pages/tours/Guide').then(m => m.TourGuide))
const JornadasIndex = telaSobDemanda(() => import('./pages/jornadas/Index').then(m => m.JornadasIndex))
const JornadaForm = telaSobDemanda(() => import('./pages/jornadas/Form').then(m => m.JornadaForm))
const AparenciaWidgetPage = telaSobDemanda(() => import('./pages/AparenciaWidget').then(m => m.AparenciaWidgetPage))
const SistemasPage = telaSobDemanda(() => import('./pages/Sistemas').then(m => m.SistemasPage))
const MinhaAssinatura = telaSobDemanda(() => import('./pages/MinhaAssinatura').then(m => m.MinhaAssinatura))
const Usuarios = telaSobDemanda(() => import('./pages/Usuarios').then(m => m.Usuarios))
const AdminTenantsIndex = telaSobDemanda(() => import('./pages/admin/Tenants').then(m => m.AdminTenantsIndex))
const AdminPlanosIndex = telaSobDemanda(() => import('./pages/admin/Planos').then(m => m.AdminPlanosIndex))

const SuporteLista = lazyTela(() => import('./pages/suporte/Suporte').then(m => ({ default: m.SuporteLista })))
const SuporteNovo = lazyTela(() => import('./pages/suporte/Suporte').then(m => ({ default: m.SuporteNovo })))
const SuporteDetalhe = lazyTela(() => import('./pages/suporte/Suporte').then(m => ({ default: m.SuporteDetalhe })))
const FilaLista = lazyTela(() => import('./pages/suporte/Fila').then(m => ({ default: m.FilaLista })))
const FilaDetalhe = lazyTela(() => import('./pages/suporte/Fila').then(m => ({ default: m.FilaDetalhe })))

const carregando = (tela: ReactNode, texto = 'Carregando...') => <TelaProtegida texto={texto}>{tela}</TelaProtegida>

const CampanhaFormIndex = lazyTela(() => import('./pages/campanhas/CampanhaForm').then(modulo => ({ default: modulo.CampanhaFormIndex })))

const ReguaFeedbackPage = lazyTela(() => import('./pages/regua/ReguaFeedback').then(modulo => ({ default: modulo.ReguaFeedbackPage })))

const ReguaResultadosPage = lazyTela(() => import('./pages/regua/ReguaResultados').then(modulo => ({ default: modulo.ReguaResultadosPage })))

function ReguaResultadosLazy() {
  return carregando(<ReguaResultadosPage />)
}

function ReguaFeedbackLazy() {
  return carregando(<ReguaFeedbackPage />)
}

const CentralAjudaPage = lazyTela(() => import('./pages/jornadas/CentralAjuda').then(modulo => ({ default: modulo.CentralAjudaPage })))

function CentralAjudaLazy() {
  return carregando(<CentralAjudaPage />)
}

const JornadaResultadosPage = lazyTela(() => import('./pages/jornadas/Resultados').then(modulo => ({ default: modulo.JornadaResultados })))

function JornadaResultadosLazy() {
  return carregando(<JornadaResultadosPage />)
}

const ConexoesMcpPage = lazyTela(() => import('./pages/ConexoesMcp').then(modulo => ({ default: modulo.ConexoesMcpPage })))

function ConexoesMcpLazy() {
  return carregando(<ConexoesMcpPage />)
}

// A antiga tela do gravador virou o painel do editor; o link continua válido.
function GravadorNoEditor() {
  const { state } = useLocation()
  return <Navigate replace to="/tours/novo?gravar=1" state={state} />
}

function CampanhaFormLazy() {
  return carregando(<CampanhaFormIndex />, 'Carregando editor...')
}

export default function App() {
  return (
    <Routes>
      <Route path="apresentacao" element={<ApresentacaoPage />} />
      <Route path="produto/:slug" element={<ProdutoPage />} />
      <Route path="recursos/:slug" element={<ProdutoPage />} />
      <Route path="login" element={<LoginPage />} />
      {/* Fase 6B — cadastro público self-service. Pública pelo mesmo motivo
          de /login: é o próprio ato de criar a conta, sem sessão ainda (ver
          server/src/routes/auth.ts). */}
      <Route path="cadastro" element={<CadastroPage />} />
      {/* "Esqueci minha senha" — mesmo motivo, sem sessão ainda. */}
      <Route path="esqueci-senha" element={<EsqueciSenhaPage />} />
      <Route path="redefinir-senha" element={<RedefinirSenhaPage />} />
      {/* Aceite de convite de acesso self-service — mesmo motivo: quem
          chega aqui ainda não tem conta (ver server/src/routes/auth.ts,
          convite criado em controllers/usuarios.ts). */}
      <Route path="convite/:token" element={<AceitarConvitePage />} />
      {/* Todo o painel exige sessão — RequireAuth redireciona pra /login sem
          usuário logado (ver web/src/components/auth/RequireAuth.tsx). */}
      <Route element={<RequireAuth />}>
        {/* /trocar-senha fica FORA de RequireSenhaAtualizada de propósito —
            é o próprio destino do redirect obrigatório, entraria em loop se
            estivesse dentro do guard (ver RequireSenhaAtualizada.tsx). */}
        <Route path="trocar-senha" element={<TrocarSenhaPage />} />
        {/* Usuário com senha temporária não navega pro painel antes de
            trocar a própria senha (ver RequireSenhaAtualizada.tsx). */}
        <Route element={<RequireSenhaAtualizada />}>
          <Route element={<Layout />}>
            <Route index element={<Dashboard />} />
            {/* Minha conta — sem guard de escrita/configuração: qualquer
                papel autenticado só edita a própria senha aqui, nunca dados
                de outra pessoa nem nada administrativo (ver MinhaConta.tsx,
                reaproveita POST /auth/trocar-senha). */}
            <Route path="minha-conta" element={<MinhaContaPage />} />
            {/* Suporte do painel: qualquer usuário autenticado, sem módulo nem bloqueio comercial. */}
            <Route path="suporte" element={carregando(<SuporteLista />)} />
            <Route path="suporte/novo" element={carregando(<SuporteNovo />)} />
            <Route path="suporte/:id" element={carregando(<SuporteDetalhe />)} />
            {/* Conexões MCP do PRÓPRIO usuário — de propósito fora do guard de CONFIGURACOES: quem foi rebaixado
                precisa continuar conseguindo revogar. A API decide o que cada um vê (ver routes/mcpConexoes.ts). */}
            <Route path="configuracoes/integracao/mcp" element={<ConexoesMcpLazy />} />

            {/* Fase 4 de permissões personalizadas — cada módulo (Campanhas/
                Tours/Jornadas/Configurações) tem seu próprio guard de
                VISUALIZAR (leitura, inclusive a rota em si) e de GERENCIAR
                (criar/editar/gravador), em vez do antigo grupo único
                "conteúdo" que tratava os 3 como uma coisa só (ver
                RequireAcessoModulo.tsx). NENHUM no módulo bloqueia a rota
                inteira, mesmo o acesso direto por URL — o backend
                (requireAcessoModulo/requireEscritaConteudo, ver
                server/src/middleware/) já bloqueia com 403 mesmo que
                alguém contorne esta tela. */}
            <Route element={<RequireAcessoModulo modulo="CAMPANHAS" nivel="VISUALIZAR" />}>
              <Route path="campanhas" element={<CampanhasIndex />} />
              <Route path="campanhas/:id/dashboard" element={<CampanhaDashboard />} />
              <Route path="campanhas/:id/preview" element={<CampanhaPreview />} />
            </Route>
            <Route element={<RequireAcessoModulo modulo="REGUA_FEEDBACK" nivel="VISUALIZAR" />}>
              <Route path="regua-feedback" element={<ReguaFeedbackLazy />} />
              <Route path="regua-feedback/:id/resultados" element={<ReguaResultadosLazy />} />
            </Route>
            <Route element={<RequireAcessoModulo modulo="CAMPANHAS" nivel="GERENCIAR" />}>
              <Route path="campanhas/nova" element={<CampanhaFormLazy />} />
              <Route path="campanhas/:id/editar" element={<CampanhaFormLazy />} />
            </Route>

            {/* tours/guia fica dentro do VISUALIZAR (é só documentação de
                como criar tours, sem ação de escrita, mas ainda é conteúdo
                do módulo TOURS — sem VISUALIZAR em TOURS, nem a documentação
                aparece). */}
            <Route element={<RequireAcessoModulo modulo="TOURS" nivel="VISUALIZAR" />}>
              <Route path="tours" element={<ToursIndex />} />
              <Route path="tours/:id/preview" element={<TourPreview />} />
              <Route path="tours/:id/dashboard" element={<TourDashboard />} />
              <Route path="tours/guia" element={<TourGuide />} />
            </Route>
            <Route element={<RequireAcessoModulo modulo="TOURS" nivel="GERENCIAR" />}>
              <Route path="tours/gravador" element={<GravadorNoEditor />} />
              <Route path="tours/novo" element={<TourForm />} />
              <Route path="tours/:id/editar" element={<TourForm />} />
            </Route>

            <Route element={<RequireAcessoModulo modulo="JORNADAS" nivel="VISUALIZAR" />}>
              <Route path="jornadas" element={<JornadasIndex />} />
              <Route path="jornadas/:id/resultados" element={<JornadaResultadosLazy />} />
              <Route path="jornadas/central-ajuda" element={<CentralAjudaLazy />} />
            </Route>
            <Route element={<RequireAcessoModulo modulo="JORNADAS" nivel="GERENCIAR" />}>
              <Route path="jornadas/novo" element={<JornadaForm />} />
              <Route path="jornadas/:id/editar" element={<JornadaForm />} />
            </Route>

            {/* Configuração do tenant (aparência do widget, catálogo de
                telas, sistemas, integração) — desde a Fase 4, VISUALIZAR já
                dá acesso de leitura à rota (antes era ADMIN/SUPER_ADMIN-only
                mesmo pra ler, um mismatch com o backend que sempre deixou o
                GET aberto, ver relatório da Fase 1); GERENCIAR (criar/
                editar/excluir) é checado botão a botão dentro de cada
                página (ver SistemasPage.tsx/catalogo/Index.tsx/
                AparenciaWidget.tsx), não a rota inteira. */}
            <Route element={<RequireAcessoModulo modulo="CONFIGURACOES" nivel="VISUALIZAR" />}>
              <Route path="configuracoes" element={<Navigate to="/configuracoes/sistemas" replace />} />
              <Route path="configuracoes/sistemas" element={<SistemasPage />} />
              <Route path="configuracoes/telas" element={<CatalogoTelasIndex />} />
              <Route path="configuracoes/aparencia" element={<AparenciaWidgetPage />} />
              <Route path="configuracoes/integracao" element={<IntegracaoPage />} />
              <Route path="sistemas" element={<Navigate to="/configuracoes/sistemas" replace />} />
              <Route path="catalogo-telas" element={<Navigate to="/configuracoes/telas" replace />} />
              <Route path="aparencia-widget" element={<Navigate to="/configuracoes/aparencia" replace />} />
              <Route path="integracao" element={<Navigate to="/configuracoes/integracao" replace />} />
            </Route>

            {/* Fase 5 — "Minha assinatura" (billing self-service). Fica DE
                PROPÓSITO fora do módulo CONFIGURACOES/da personalização (ver
                RequireEscritaConfiguracao.tsx) — regra fechada da Fase 4:
                Billing mantém exatamente o comportamento anterior
                (ADMIN/SUPER_ADMIN, sem personalização), a mesma regra já
                aplicada no backend (requireEscritaConfiguracao em
                routes/billing.ts, nunca tocado pela Fase 1/2/4). */}
            <Route element={<RequireEscritaConfiguracao bloquearInterno />}>
              <Route path="minha-assinatura" element={<MinhaAssinatura />} />
            </Route>

            {/* Gestão de usuários self-service — mesmo guard de Minha
                Assinatura (ADMIN-only dentro do próprio tenant, sem
                personalização, ver requireEscritaConfiguracao em
                routes/usuarios.ts). */}
            <Route element={<RequireEscritaConfiguracao />}>
              <Route path="usuarios" element={<Usuarios />} />
            </Route>

            {/* Painel Super Admin — RequireSuperAdmin manda ADMIN comum de
                volta pro dashboard; o backend (requireSuperAdmin.ts) também
                bloqueia com 403, então nenhuma chamada de API teria sucesso
                mesmo pulando este guard. */}
            <Route element={<RequireSuperAdmin />}>
              <Route path="admin/tenants" element={<AdminTenantsIndex />} />
              <Route path="admin/planos" element={<AdminPlanosIndex />} />
              <Route path="admin/chamados" element={carregando(<FilaLista />)} />
              <Route path="admin/chamados/:id" element={carregando(<FilaDetalhe />)} />
            </Route>
          </Route>
        </Route>
      </Route>
    </Routes>
  )
}
