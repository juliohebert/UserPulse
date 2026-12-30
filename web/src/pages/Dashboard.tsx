import { useEffect, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { get } from "../services/api";
import { useAcaoStatusCampanha } from "./campanhas/useAcaoStatusCampanha";
import { mesclarStatus } from "./campanhas/versaoCampanha";
import { ConferenciasPendentes } from "./campanhas/ConferenciasPendentes";
import type { AdminUser, CampanhaResumo, PrimeiraExibicao, PrimeiroInicioTour, Sistema, TourGuiado } from "../types";
import { getStatus, formatDateTime } from "../utils/campanha";
import {
  evidenciaAtivacao,
  passosAtivacao,
  type AcaoAtivacao,
  type MarcoAtivacao,
  type PassoAtivacao,
  type SituacaoPasso,
} from "../utils/ativacao";
import { acessoComercial, avisoCriacao, resumoCampanhas } from "../utils/dashboard";
import { StatusBadge } from "../components/ui/StatusBadge";
import { TypeBadge } from "../components/ui/TypeBadge";
import { Button } from "../components/ui/Button";
import { CardHeader } from "../components/ui/CardHeader";
import { ListPageHeader } from "../components/ui/PageHeader";
import { ConfirmDialog } from "../components/ui/ConfirmDialog";
import { Tooltip } from "../components/ui/Tooltip";
import { useAuth } from "../hooks/useAuth";
import {
  podeEscreverConfiguracao,
  podeGerenciarModulo,
  podeVisualizarModulo,
} from "../utils/permissions";

// ─── Dados ──────────────────────────────────────────────────────────────────

type EstadoRecurso<T> =
  | { status: "carregando" }
  | { status: "erro" }
  | { status: "ok"; dados: T };

// Um GET por módulo autorizado (caminho null = nenhuma requisição), com carregamento, erro e retry próprios.
// Troca de identidade/permissão remonta a tela inteira (ver `key` em Dashboard), descartando dados e respostas tardias.
function useRecurso<T>(caminho: string | null) {
  const [estado, setEstado] = useState<EstadoRecurso<T>>({ status: "carregando" });
  const [tentativa, setTentativa] = useState(0);
  useEffect(() => {
    if (!caminho) return;
    let atual = true;
    setEstado({ status: "carregando" });
    get<T>(caminho)
      .then((dados) => {
        if (atual) setEstado({ status: "ok", dados });
      })
      .catch(() => {
        if (atual) setEstado({ status: "erro" });
      });
    return () => {
      atual = false;
    };
  }, [caminho, tentativa]);

  return {
    estado,
    recarregar: () => setTentativa((t) => t + 1),
    atualizar: (fn: (dados: T) => T) =>
      setEstado((e) => (e.status === "ok" ? { status: "ok", dados: fn(e.dados) } : e)),
  };
}

// ─── Building blocks ────────────────────────────────────────────────────────

function Indicador({
  label,
  icon,
  estado,
  valor,
  hint,
}: {
  label: string;
  icon: string;
  estado: EstadoRecurso<unknown>["status"];
  valor: string;
  hint?: string;
}) {
  return (
    <div className="flex items-center gap-3 rounded-2xl border border-outline-variant bg-surface px-4 py-3 min-w-0">
      <span className="w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 bg-primary/10 text-primary">
        <span className="material-symbols-outlined text-[18px]">{icon}</span>
      </span>
      <div className="min-w-0">
        <p className="text-label-md font-medium text-on-surface-variant leading-tight break-words">
          {label}
        </p>
        <p className="text-title-lg font-semibold text-on-surface break-words">
          {estado === "ok" ? valor : estado === "erro" ? "Indisponível" : "Carregando…"}
        </p>
        {hint && <p className="text-label-sm text-outline">{hint}</p>}
      </div>
    </div>
  );
}

function AvisoModulo({
  estado,
  oQue,
  onRetry,
}: {
  estado: "carregando" | "erro";
  oQue: string;
  onRetry: () => void;
}) {
  if (estado === "carregando") {
    return (
      <p role="status" className="text-body-md text-on-surface-variant py-2">
        Carregando {oQue}…
      </p>
    );
  }
  return (
    <div role="alert" className="flex flex-wrap items-center justify-between gap-3 py-2">
      <p className="text-body-md text-on-surface-variant">
        Não foi possível carregar {oQue}.
      </p>
      <Button variant="ghost" onClick={onRetry} aria-label={`Tentar novamente: ${oQue}`}>
        Tentar novamente
      </Button>
    </div>
  );
}

function Bloco({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <div className={`min-w-0 bg-surface rounded-3xl border border-outline-variant p-4 sm:p-5 ${className}`}>
      {children}
    </div>
  );
}

function VerTodos({ rotulo, onClick }: { rotulo: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="text-primary text-label-md font-bold hover:underline">
      {rotulo}
    </button>
  );
}

function InsightCard({
  icon,
  iconBg,
  iconColor,
  title,
  description,
  ctaLabel,
  onCta,
}: Omit<Insight, "id">) {
  return (
    <div className="flex items-start gap-3 p-4 rounded-3xl bg-surface border border-outline-variant">
      <span
        className={`w-9 h-9 rounded-2xl flex items-center justify-center shrink-0 ${iconBg} ${iconColor}`}
      >
        <span className="material-symbols-outlined text-[18px]">{icon}</span>
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-body-md font-bold text-on-surface break-words">{title}</p>
        <p className="text-label-md text-on-surface-variant mt-0.5">
          {description}
        </p>
        <button
          onClick={onCta}
          className="text-label-md font-bold text-primary hover:underline mt-1.5"
        >
          {ctaLabel}
        </button>
      </div>
    </div>
  );
}

const ROTULO_ACAO_ATIVACAO: Record<AcaoAtivacao, string> = {
  configurar_sistema: "Configurar sistema",
  ver_sistemas: "Ver sistemas",
  ver_integracao: "Ver integração",
  criar_campanha: "Criar campanha",
  criar_tour: "Criar tour guiado",
  ver_campanhas: "Ver campanhas",
  ver_tours: "Ver tours",
};

const SITUACAO_PASSO: Record<SituacaoPasso, { rotulo: string; icon: string; cor: string }> = {
  feito: { rotulo: "Feito", icon: "check_circle", cor: "text-tertiary" },
  pendente: { rotulo: "Pendente", icon: "radio_button_unchecked", cor: "text-primary" },
  nao_verificado: { rotulo: "Não verificado", icon: "help", cor: "text-on-surface-variant" },
};

// Guia opcional até o primeiro uso registrado (ver utils/ativacao.ts). Não bloqueia nada no painel.
function GuiaAtivacao({
  titulo,
  passos,
  onAcao,
  onDispensar,
}: {
  titulo: string;
  passos: PassoAtivacao[];
  onAcao: (acao: AcaoAtivacao) => void;
  onDispensar: () => void;
}) {
  return (
    <Bloco>
      <div className="flex items-start justify-between gap-2">
        <h3 className="text-title-lg font-semibold text-on-surface">{titulo}</h3>
        <Button variant="ghost" onClick={onDispensar}>
          Dispensar
        </Button>
      </div>
      <p className="text-body-sm text-on-surface-variant">
        Do cadastro ao primeiro uso no seu sistema. Você pode usar o painel em qualquer ordem.
      </p>
      <ol className="divide-y divide-outline-variant/30 mt-2">
        {passos.map((passo, i) => {
          const situacao = SITUACAO_PASSO[passo.situacao];
          return (
            <li key={passo.id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-3 last:pb-0">
              <div className="flex items-start gap-3 flex-1 min-w-0">
                <span aria-hidden="true" className={`material-symbols-outlined text-[20px] shrink-0 ${situacao.cor}`}>
                  {situacao.icon}
                </span>
                <div className="min-w-0">
                  <p className="text-body-md font-semibold text-on-surface break-words">
                    {i + 1}. {passo.titulo}
                    <span className="ml-2 text-label-sm font-medium text-on-surface-variant">{situacao.rotulo}</span>
                  </p>
                  <p className="text-body-sm text-on-surface-variant break-words">{passo.detalhe}</p>
                </div>
              </div>
              {passo.acoes.length > 0 && (
                <div className="flex flex-wrap gap-2">
                  {passo.acoes.map((acao) => (
                    <Button key={acao} variant="ghost" fullWidthMobile onClick={() => onAcao(acao)}>
                      {ROTULO_ACAO_ATIVACAO[acao]}
                    </Button>
                  ))}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </Bloco>
  );
}

// Marco de ativação (ONB-01): só afirma o que o evento persistido prova — exibição de campanha ou início de tour.
function CardPrimeiroUso({
  marco,
  onVerResultados,
}: {
  marco: MarcoAtivacao;
  onVerResultados: () => void;
}) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 sm:p-5 rounded-3xl bg-white border border-outline-variant">
      <span className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 bg-tertiary/15 text-tertiary">
        <span className="material-symbols-outlined text-[20px]">check_circle</span>
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-body-md font-semibold text-on-surface break-words">
          {marco.tipo === "campanha" ? "Primeira exibição registrada" : "Primeiro início de tour registrado"} em{" "}
          {formatDateTime(marco.criado_em)}
        </p>
        <p className="text-body-sm text-on-surface-variant break-words">
          {marco.tipo === "campanha"
            ? `Campanha "${marco.campanha.nome}". Registrada pelo widget; não confirma leitura nem interação.`
            : `Tour "${marco.tour.nome}". Registrado pelo widget; não confirma a conclusão do tour.`}
        </p>
      </div>
      <Button variant="ghost" fullWidthMobile onClick={onVerResultados}>
        Ver resultados
      </Button>
    </div>
  );
}

// Modal de boas-vindas do trial (Fase de melhoria visual) — mostrado uma
// única vez por trial, ver mostrarModalTrial/fecharModalTrial abaixo.
// Limites vêm sempre de user.tenant.plano (já devolvido em /auth/me), nunca
// hardcoded aqui (mesmo raciocínio de TrialCard em MinhaAssinatura.tsx).
function fmtLimiteModal(n: number | null): string {
  return n != null ? String(n) : "Ilimitado";
}

function TrialWelcomeModal({
  dias,
  plano,
  onVerPlanos,
  onClose,
}: {
  dias: number | null;
  plano: {
    limite_campanhas_ativas: number | null;
    limite_tours_ativos: number | null;
    limite_jornadas_ativas: number | null;
  } | null;
  // Ausente para quem não acessa Minha Assinatura.
  onVerPlanos?: () => void;
  onClose: () => void;
}) {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);

  // Mesmos ícones já usados pelos itens de navegação equivalentes na
  // Sidebar (campaign/map/route) — mantém consistência visual sem inventar
  // um novo conjunto de ícones só para este modal.
  const limites = plano
    ? [
        {
          icon: "campaign",
          valor: fmtLimiteModal(plano.limite_campanhas_ativas),
          label: plano.limite_campanhas_ativas === 1 ? "Campanha" : "Campanhas",
        },
        {
          icon: "map",
          valor: fmtLimiteModal(plano.limite_tours_ativos),
          label:
            plano.limite_tours_ativos === 1 ? "Tour Guiado" : "Tours Guiados",
        },
        {
          icon: "route",
          valor: fmtLimiteModal(plano.limite_jornadas_ativas),
          label: plano.limite_jornadas_ativas === 1 ? "Jornada" : "Jornadas",
        },
      ]
    : [];

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/40"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="trial-modal-title"
    >
      <div className="bg-surface rounded-2xl shadow-xl w-full max-w-md overflow-hidden max-h-[90vh] overflow-y-auto">
        <div className="bg-gradient-to-br from-primary/15 to-secondary/15 py-8 flex items-center justify-center">
          <div className="w-16 h-16 rounded-2xl bg-surface shadow-md flex items-center justify-center">
            <span className="material-symbols-outlined text-primary text-[30px]">
              rocket_launch
            </span>
          </div>
        </div>
        <div className="p-6 text-center">
          <h3
            id="trial-modal-title"
            className="text-headline-md font-bold text-on-surface mb-2"
          >
            Seu teste grátis começou
          </h3>
          <p className="text-body-md text-on-surface-variant mb-5">
            {dias != null
              ? `Você tem ${dias} dia${dias === 1 ? "" : "s"} para explorar o UserPulse e conhecer os principais recursos.`
              : "Explore o UserPulse e conheça os principais recursos."}
          </p>

          {limites.length > 0 && (
            <div className="bg-surface-container-low rounded-xl border border-outline-variant/40 p-4 mb-5 text-left">
              <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-on-surface-variant mb-3">
                <span className="material-symbols-outlined text-[16px]">
                  fact_check
                </span>
                Limites do plano
              </p>
              <div className="grid grid-cols-3 gap-2">
                {limites.map((l) => (
                  <div
                    key={l.label}
                    className="text-center bg-surface rounded-lg border border-outline-variant/30 py-3 px-1"
                  >
                    <span className="material-symbols-outlined text-primary text-[20px]">
                      {l.icon}
                    </span>
                    <p className="text-title-md font-bold text-on-surface mt-1">
                      {l.valor}
                    </p>
                    <p className="text-[11px] text-on-surface-variant leading-tight">
                      {l.label}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex flex-col sm:flex-row gap-3">
            {onVerPlanos && (
              <Button
                variant="ghost"
                fullWidthMobile
                onClick={onVerPlanos}
                className="sm:flex-1"
              >
                Ver planos
              </Button>
            )}
            <Button fullWidthMobile onClick={onClose} className="sm:flex-1">
              Começar a explorar
            </Button>
          </div>
          <p className="flex items-center justify-center gap-1 text-label-sm text-on-surface-variant mt-4">
            <span className="material-symbols-outlined text-[14px]">lock</span>
            Não é necessário cadastrar cartão agora.
          </p>
        </div>
      </div>
    </div>
  );
}

interface Insight {
  id: string;
  icon: string;
  iconBg: string;
  iconColor: string;
  title: string;
  description: string;
  ctaLabel: string;
  onCta: () => void;
}

// Persistência mínima local (mesmo mecanismo já usado no projeto pra "visto
// uma vez" — ver localStorage de sidebar collapsed em Layout.tsx e wasShown
// do widget.js) — não existe nenhum flag de onboarding no backend/AdminUser
// pra reaproveitar, então não criamos migration nova só pra isto. Chave
// composta por tenant + usuário + trial_fim: um trial FUTURO (trial_fim
// diferente, ex.: reativação manual por suporte) nunca fica bloqueado por
// uma flag de um trial anterior já visto. Nenhum dado sensível armazenado,
// só a marca "1".
const TRIAL_MODAL_KEY_PREFIX = "userpulse:trial-modal-visto:";

function trialModalKey(
  tenantId: string,
  userId: string,
  trialFim: string | null,
): string {
  return `${TRIAL_MODAL_KEY_PREFIX}${tenantId}:${userId}:${trialFim ?? "sem-data"}`;
}

// Dispensa do guia: por tenant, só neste navegador.
const GUIA_DISPENSADO_KEY_PREFIX = "userpulse:guia-ativacao-dispensado:";

const plural = (n: number, palavra: string) => `${n} ${palavra}${n === 1 ? "" : "s"}`;

export function Dashboard() {
  const { user } = useAuth();
  if (!user) return null;
  // Remonta quando muda quem está vendo ou o que pode ler: nada do contexto anterior sobrevive.
  const chave = [
    user.id,
    user.tenant.id,
    user.role,
    podeVisualizarModulo(user, "CAMPANHAS"),
    podeVisualizarModulo(user, "TOURS"),
    acessoComercial(user).leituraBloqueada,
    // Escrita em campanhas: perder (ou recuperar) descarta a confirmação de inativação pendente.
    acessoComercial(user).podeOperar && podeGerenciarModulo(user, "CAMPANHAS"),
  ].join(":");
  return <ConteudoDashboard key={chave} user={user} />;
}

function ConteudoDashboard({ user }: { user: AdminUser }) {
  const navigate = useNavigate();
  const { podeOperar, leituraBloqueada } = acessoComercial(user);
  // Só UX (o backend valida): módulos independentes; escrita também depende da situação comercial.
  const verCampanhas = !leituraBloqueada && podeVisualizarModulo(user, "CAMPANHAS");
  const verTours = !leituraBloqueada && podeVisualizarModulo(user, "TOURS");
  const verIntegracao = !leituraBloqueada && podeVisualizarModulo(user, "CONFIGURACOES");
  const criarCampanha = verCampanhas && podeOperar && podeGerenciarModulo(user, "CAMPANHAS");
  const criarTour = verTours && podeOperar && podeGerenciarModulo(user, "TOURS");

  const campanhasReq = useRecurso<CampanhaResumo[]>(verCampanhas ? "/campanhas?visao=resumo" : null);
  const toursReq = useRecurso<TourGuiado[]>(verTours ? "/tours" : null);
  const primeiraReq = useRecurso<{ primeira: PrimeiraExibicao | null }>(
    verCampanhas ? "/dashboard/primeira-exibicao" : null,
  );
  const primeiroTourReq = useRecurso<{ primeiro: PrimeiroInicioTour | null }>(
    verTours ? "/dashboard/primeiro-inicio-tour" : null,
  );
  const [guiaDispensado, setGuiaDispensado] = useState(() => {
    try {
      return localStorage.getItem(GUIA_DISPENSADO_KEY_PREFIX + user.tenant.id) === "1";
    } catch {
      return false;
    }
  });
  const dispensarGuia = () => {
    setGuiaDispensado(true);
    try {
      localStorage.setItem(GUIA_DISPENSADO_KEY_PREFIX + user.tenant.id, "1");
    } catch {}
  };

  const sistemasReq = useRecurso<Sistema[]>(verIntegracao ? "/sistemas?ativo=true" : null);

  const campanhas = campanhasReq.estado.status === "ok" ? campanhasReq.estado.dados : null;
  const tours = toursReq.estado.status === "ok" ? toursReq.estado.dados : null;
  const resumo = campanhas ? resumoCampanhas(campanhas) : null;

  // Mesma regra de limite do trial das listagens: avisa em vez de navegar.
  const avisoDe = (entidade: "campanha" | "tour") =>
    entidade === "campanha"
      ? avisoCriacao(user.tenant.plano, user.tenant.plano?.limite_campanhas_ativas, campanhas?.length, entidade)
      : avisoCriacao(user.tenant.plano, user.tenant.plano?.limite_tours_ativos, tours?.length, entidade);
  // Guarda a entidade, não o texto: o aviso acompanha a consulta (some ou vira "limite atingido" ao carregar).
  const [avisoEntidade, setAvisoEntidade] = useState<"campanha" | "tour" | null>(null);
  const avisoLimite = avisoEntidade && avisoDe(avisoEntidade);
  const abrirCriacao = (rota: string, entidade: "campanha" | "tour") => {
    if (avisoDe(entidade)) setAvisoEntidade(entidade);
    else navigate(rota);
  };
  const novaCampanha = () => abrirCriacao("/campanhas/nova", "campanha");
  const gravarFluxo = () => abrirCriacao("/tours/novo?gravar=1", "tour");
  const novoTour = () => abrirCriacao("/tours/novo", "tour");

  // Modal de boas-vindas do trial — só quando o tenant está em trial ATIVO (situacao_comercial vem do backend) e o
  // usuário ainda não viu essa apresentação deste trial específico (ver trialModalKey acima).
  const [mostrarModalTrial, setMostrarModalTrial] = useState(false);
  useEffect(() => {
    if (user.tenant.situacao_comercial !== "trial_ativo") return;
    const chave = trialModalKey(user.tenant.id, user.id, user.tenant.trial_fim);
    try {
      if (localStorage.getItem(chave) !== "1") setMostrarModalTrial(true);
    } catch {
      /* localStorage indisponível (modo privado, etc.) — nunca bloqueia a tela por isso */
    }
  }, [user.id, user.tenant.id, user.tenant.trial_fim, user.tenant.situacao_comercial]);

  const fecharModalTrial = () => {
    setMostrarModalTrial(false);
    try {
      localStorage.setItem(trialModalKey(user.tenant.id, user.id, user.tenant.trial_fim), "1");
    } catch {}
  };

  // Mesmo fluxo de desativar da listagem: sem resposta, só GET (ver useAcaoStatusCampanha).
  // A troca de identidade/permissão remonta a tela (ver `key` em Dashboard).
  const acaoStatus = useAcaoStatusCampanha({
    rota: "dashboard",
    podeEscrever: criarCampanha,
    // Indicadores, badge e alertas derivam do status.
    aplicar: (id, dados, origem) =>
      campanhasReq.atualizar((lista) =>
        lista.map((c) => (c.id === id ? mesclarStatus(c, dados, origem) : c)),
      ),
    // Versão antiga: relê as campanhas; a ação não é reenviada.
    aoConflito: (_id, mensagem) => {
      campanhasReq.recarregar();
      return `${mensagem} As campanhas serão atualizadas; confira antes de tentar de novo.`;
    },
  });

  // "O que merece atenção" — só a partir dos módulos já carregados.
  const insights: Insight[] = [];
  const verListaCampanhas = { ctaLabel: "Ver campanhas", onCta: () => navigate("/campanhas") };
  if (resumo && resumo.ativasSemResposta > 0) {
    const n = resumo.ativasSemResposta;
    insights.push({
      id: "sem-resposta",
      icon: "forum",
      iconBg: "bg-secondary/10",
      iconColor: "text-secondary",
      title: `${plural(n, "campanha")} ${n === 1 ? "ativa" : "ativas"} sem resposta`,
      description: "Com feedback habilitado e ainda sem respostas.",
      ...verListaCampanhas,
    });
  }
  if (resumo && resumo.inativas > 0) {
    const n = resumo.inativas;
    insights.push({
      id: "inativas",
      icon: "pause_circle",
      iconBg: "bg-outline-variant/40",
      iconColor: "text-on-surface-variant",
      title: `${plural(n, "campanha")} ${n === 1 ? "inativa" : "inativas"}`,
      description: criarCampanha
        ? "Reative ou revise para manter o painel organizado."
        : "Fora de exibição para os usuários.",
      ...verListaCampanhas,
    });
  }
  if (tours && tours.length === 0 && criarTour) {
    insights.push({
      id: "sem-tours",
      icon: "map",
      iconBg: "bg-primary/10",
      iconColor: "text-primary",
      title: "Nenhum tour guiado criado ainda",
      description: "Tours ajudam a orientar usuários direto no seu sistema.",
      ctaLabel: "Criar tour guiado",
      onCta: novoTour,
    });
  }
  if (resumo?.nenhumaRespostaColetada) {
    insights.push({
      id: "sem-resposta-global",
      icon: "forum",
      iconBg: "bg-yellow-500/10",
      iconColor: "text-yellow-600",
      title: "Nenhuma resposta coletada",
      description: "As campanhas encerradas ou inativas com feedback não receberam respostas.",
      ...verListaCampanhas,
    });
  }

  const algumModulo = verCampanhas || verTours;
  const tudoCarregado = algumModulo && (!verCampanhas || !!campanhas) && (!verTours || !!tours);
  const vazio = tudoCarregado && !campanhas?.length && !tours?.length;

  // Guia até o primeiro uso; só monta quando nada mais está carregando, para não piscar estado errado.
  const primeira = primeiraReq.estado.status === "ok" ? primeiraReq.estado.dados.primeira : undefined;
  const primeiroTour = primeiroTourReq.estado.status === "ok" ? primeiroTourReq.estado.dados.primeiro : undefined;
  const { marco, ausenciaConfirmada } = evidenciaAtivacao(primeira, primeiroTour);
  const guiaPronto =
    algumModulo &&
    (!verCampanhas || (campanhasReq.estado.status !== "carregando" && primeiraReq.estado.status !== "carregando")) &&
    (!verTours || (toursReq.estado.status !== "carregando" && primeiroTourReq.estado.status !== "carregando")) &&
    (!verIntegracao || sistemasReq.estado.status !== "carregando");
  const passos =
    guiaPronto && !marco && !guiaDispensado
      ? passosAtivacao({
          sistemasAtivos: verIntegracao && sistemasReq.estado.status === "ok" ? sistemasReq.estado.dados.length : null,
          campanhas: resumo ? { total: resumo.total, ativas: resumo.ativas } : null,
          tours: tours ? { total: tours.length, ativos: tours.filter((t) => t.ativo).length } : null,
          ausenciaConfirmada,
          podeVerConfiguracoes: verIntegracao,
          podeGerenciarConfiguracoes: verIntegracao && podeOperar && podeGerenciarModulo(user, "CONFIGURACOES"),
          podeGerenciarCampanhas: criarCampanha,
          podeGerenciarTours: criarTour,
        })
      : null;
  const executarAcao: Record<AcaoAtivacao, () => void> = {
    configurar_sistema: () => navigate("/configuracoes/sistemas"),
    ver_sistemas: () => navigate("/configuracoes/sistemas"),
    ver_integracao: () => navigate("/configuracoes/integracao"),
    criar_campanha: novaCampanha,
    criar_tour: novoTour,
    ver_campanhas: () => navigate("/campanhas"),
    ver_tours: () => navigate("/tours"),
  };
  const guia = passos && (
    <GuiaAtivacao
      titulo={vazio && (criarCampanha || criarTour) ? "Vamos começar" : "Próximos passos"}
      passos={passos}
      onAcao={(acao) => executarAcao[acao]()}
      onDispensar={dispensarGuia}
    />
  );
  const cardMarco = marco && (
    <CardPrimeiroUso
      marco={marco}
      onVerResultados={() =>
        navigate(
          marco.tipo === "campanha"
            ? `/campanhas/${marco.campanha.id}/dashboard`
            : `/tours/${marco.tour.id}/dashboard`,
        )
      }
    />
  );
  const qtdIndicadores = (verCampanhas ? 2 : 0) + (verTours ? 1 : 0);
  const duasListas = verCampanhas && verTours;

  return (
    <section className="px-4 lg:px-margin-desktop py-5 sm:py-6 space-y-4">
      <div className="bg-surface-container-lowest rounded-2xl border border-outline-variant/30 shadow-sm">
        <ListPageHeader
          title="Visão geral"
          secondaryActions={
            criarTour ? [{ label: "Gravar fluxo", icon: "radio_button_checked", onClick: gravarFluxo }] : []
          }
          primaryAction={criarCampanha ? { label: "Nova campanha", onClick: novaCampanha } : undefined}
        />
        {avisoLimite && (
          <p role="alert" className="px-5 py-3 text-body-sm bg-error-container text-on-error-container">
            {avisoLimite}
          </p>
        )}
        {algumModulo ? (
          <div
            className={`grid grid-cols-1 gap-3 p-4 sm:p-5 ${
              qtdIndicadores === 3 ? "sm:grid-cols-3" : qtdIndicadores === 2 ? "sm:grid-cols-2" : ""
            }`}
          >
            {verCampanhas && (
              <>
                <Indicador
                  label="Campanhas ativas"
                  icon="play_circle"
                  estado={campanhasReq.estado.status}
                  valor={resumo ? `${resumo.ativas} de ${resumo.total}` : ""}
                />
                <Indicador
                  label="Respostas e avaliações"
                  icon="forum"
                  estado={campanhasReq.estado.status}
                  valor={resumo ? resumo.respostas.toLocaleString("pt-BR") : ""}
                />
              </>
            )}
            {verTours && (
              <Indicador
                label="Tours cadastrados"
                icon="map"
                estado={toursReq.estado.status}
                valor={tours ? tours.length.toLocaleString("pt-BR") : ""}
                hint="Inclui inativos"
              />
            )}
          </div>
        ) : (
          <p className="p-5 text-body-md text-on-surface-variant">
            {leituraBloqueada
              ? "Os dados do painel ficam indisponíveis enquanto o acesso estiver bloqueado."
              : "Seu acesso não inclui campanhas nem tours guiados."}
          </p>
        )}
      </div>

      {vazio ? (
        guia || cardMarco || (
          <p role="status" className="text-body-md text-on-surface-variant">
            {guiaPronto ? "Nada cadastrado no momento." : "Carregando próximos passos…"}
          </p>
        )
      ) : (
        algumModulo && (
          <>
            {guia}
            {cardMarco}
            {verCampanhas && primeiraReq.estado.status === "erro" && (
              <Bloco>
                <AvisoModulo estado="erro" oQue="a primeira exibição" onRetry={primeiraReq.recarregar} />
              </Bloco>
            )}
            {verTours && primeiroTourReq.estado.status === "erro" && (
              <Bloco>
                <AvisoModulo estado="erro" oQue="o primeiro início de tour" onRetry={primeiroTourReq.recarregar} />
              </Bloco>
            )}

            {(insights.length > 0 || tudoCarregado) && (
              <div>
                <h3 className="text-title-lg font-semibold text-on-surface mb-2">O que merece atenção</h3>
                {insights.length === 0 ? (
                  <Bloco>
                    <p className="text-body-md text-on-surface-variant">Nenhum alerta no momento.</p>
                  </Bloco>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {insights.map(({ id, ...insight }) => (
                      <InsightCard key={id} {...insight} />
                    ))}
                  </div>
                )}
              </div>
            )}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-4 items-start">
              {verCampanhas && (
                <Bloco className={duasListas ? "xl:col-span-8" : "xl:col-span-12"}>
                  <CardHeader
                    icon="campaign"
                    iconBg="bg-primary/10"
                    iconColor="text-primary"
                    title="Campanhas recentes"
                    action={<VerTodos rotulo="Ver todas" onClick={() => navigate("/campanhas")} />}
                  />
                  {/* Sempre montada para leitores de tela anunciarem o texto. */}
                  <p role="status" className="text-body-md text-on-surface-variant break-words">
                    {acaoStatus.aviso?.texto}
                  </p>
                  <ConferenciasPendentes
                    incertas={acaoStatus.incertas}
                    conferindo={acaoStatus.conferindo}
                    onConferir={acaoStatus.conferir}
                  />
                  {campanhasReq.estado.status !== "ok" ? (
                    <AvisoModulo
                      estado={campanhasReq.estado.status}
                      oQue="as campanhas"
                      onRetry={campanhasReq.recarregar}
                    />
                  ) : campanhasReq.estado.dados.length === 0 ? (
                    <p className="text-body-md text-on-surface-variant">Nenhuma campanha criada ainda.</p>
                  ) : (
                    <ul className="divide-y divide-outline-variant/30">
                      {campanhasReq.estado.dados.slice(0, 5).map((c) => (
                        <li key={c.id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-3 last:pb-0">
                          <div className="min-w-0 flex-1">
                            <p className="text-body-md font-bold text-on-surface break-words">{c.nome_interno}</p>
                            <p className="text-label-sm text-on-surface-variant break-all">
                              {c.sistema} · {c.tela}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 mt-1.5">
                              <StatusBadge status={getStatus(c)} dataInicio={c.data_inicio} />
                              <TypeBadge tipo={c.tipo} />
                              <span className="text-label-md text-on-surface-variant">
                                {plural(c._count?.feedbacks ?? 0, "resposta")}
                              </span>
                            </div>
                          </div>
                          <div className="flex items-center justify-end gap-0.5 shrink-0">
                            {criarCampanha && (
                              <Tooltip label="Editar">
                                <button
                                  onClick={() => navigate(`/campanhas/${c.id}/editar`)}
                                  aria-label={`Editar ${c.nome_interno}`}
                                  className="p-2 text-on-surface-variant hover:text-primary rounded-lg transition-colors"
                                >
                                  <span className="material-symbols-outlined text-[18px]">edit</span>
                                </button>
                              </Tooltip>
                            )}
                            <Tooltip label="Dashboard">
                              <button
                                onClick={() => navigate(`/campanhas/${c.id}/dashboard`)}
                                aria-label={`Abrir dashboard de ${c.nome_interno}`}
                                className="p-2 text-on-surface-variant hover:text-secondary rounded-lg transition-colors"
                              >
                                <span className="material-symbols-outlined text-[18px]">query_stats</span>
                              </button>
                            </Tooltip>
                            {/* O backend só inativa o que está publicado (status ATIVA). */}
                            {criarCampanha && c.status === "ATIVA" && (
                              <Tooltip label="Desativar">
                                <button
                                  onClick={() => acaoStatus.solicitar("desativar", c)}
                                  aria-label={`Desativar ${c.nome_interno}`}
                                  className="p-2 text-on-surface-variant hover:text-error rounded-lg transition-colors"
                                >
                                  <span className="material-symbols-outlined text-[18px]">block</span>
                                </button>
                              </Tooltip>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                </Bloco>
              )}

              {verTours && (
                <Bloco className={duasListas ? "xl:col-span-4" : "xl:col-span-12"}>
                  <CardHeader
                    icon="map"
                    iconBg="bg-primary/10"
                    iconColor="text-primary"
                    title="Tours recentes"
                    action={<VerTodos rotulo="Ver todos" onClick={() => navigate("/tours")} />}
                  />
                  {toursReq.estado.status !== "ok" ? (
                    <AvisoModulo
                      estado={toursReq.estado.status}
                      oQue="os tours guiados"
                      onRetry={toursReq.recarregar}
                    />
                  ) : toursReq.estado.dados.length === 0 ? (
                    <p className="text-body-md text-on-surface-variant">Nenhum tour guiado criado ainda.</p>
                  ) : (
                    <div className="space-y-1">
                      {toursReq.estado.dados.slice(0, 3).map((t) => (
                        <button
                          key={t.id}
                          onClick={() => navigate(`/tours/${t.id}/${criarTour ? "editar" : "dashboard"}`)}
                          className="w-full flex items-center justify-between gap-2 py-1.5 rounded-lg hover:bg-surface-container-low/60 transition-colors text-left"
                        >
                          <span className="min-w-0">
                            <span className="block text-body-md font-semibold text-on-surface break-words">
                              {t.titulo}
                            </span>
                            <span className="block text-label-sm text-on-surface-variant">
                              {plural(t._count?.passos ?? 0, "passo")}
                            </span>
                          </span>
                          <span className="material-symbols-outlined text-[18px] text-outline shrink-0">
                            chevron_right
                          </span>
                        </button>
                      ))}
                    </div>
                  )}
                </Bloco>
              )}
            </div>
          </>
        )
      )}

      {mostrarModalTrial && (
        <TrialWelcomeModal
          dias={user.tenant.trial_dias_restantes ?? null}
          plano={user.tenant.plano ?? null}
          onVerPlanos={
            // Mesmo guard da rota Minha Assinatura.
            podeEscreverConfiguracao(user.role) && !user.tenant.onboarding_interno
              ? () => {
                  fecharModalTrial();
                  navigate("/minha-assinatura");
                }
              : undefined
          }
          onClose={fecharModalTrial}
        />
      )}
      {acaoStatus.dialogo && criarCampanha && <ConfirmDialog {...acaoStatus.dialogo} />}
    </section>
  );
}
