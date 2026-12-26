import { useEffect, useRef, useState, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import { get, del } from "../services/api";
import type { AdminUser, Campanha, PrimeiraExibicao, TourGuiado } from "../types";
import { getStatus, formatDateTime } from "../utils/campanha";
import { estadoAtivacao, type AcaoAtivacao } from "../utils/ativacao";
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

const ROTULO_ACAO_ATIVACAO: Record<AcaoAtivacao, { label: string; rota: string }> = {
  ver_integracao: { label: "Ver integração", rota: "/integracao" },
  ver_campanhas: { label: "Ver campanhas", rota: "/campanhas" },
  ativar_campanha: { label: "Ativar uma campanha", rota: "/campanhas" },
  criar_campanha: { label: "Criar campanha", rota: "/campanhas/nova" },
};

// Marco de ativação (ONB-01): só afirma o que o evento persistido prova — uma exibição registrada pelo widget.
// A ausência de evento NÃO diz que o widget está desconectado (pode não haver tráfego elegível ainda).
function CardAtivacao({
  estado,
  primeira,
  navigate,
}: {
  estado: NonNullable<ReturnType<typeof estadoAtivacao>>;
  primeira: PrimeiraExibicao | null;
  navigate: (to: string) => void;
}) {
  const marco = estado.estado === "com_exibicao" ? primeira : null;
  const atingido = marco !== null;
  const semCampanha = estado.estado === "sem_campanha";
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-4 p-4 sm:p-5 rounded-3xl bg-white border border-outline-variant">
      <span
        className={`w-10 h-10 rounded-full flex items-center justify-center shrink-0 ${atingido ? "bg-tertiary/15 text-tertiary" : "bg-primary/10 text-primary"}`}
      >
        <span className="material-symbols-outlined text-[20px]">
          {atingido ? "check_circle" : "flag"}
        </span>
      </span>
      <div className="flex-1 min-w-0">
        <p className="text-body-md font-semibold text-on-surface break-words">
          {marco
            ? `Primeira exibição registrada em ${formatDateTime(marco.criado_em)}`
            : semCampanha
              ? "Você já tem tours guiados, mas ainda não criou uma campanha"
              : "Ainda sem exibição registrada pelo widget"}
        </p>
        <p className="text-body-sm text-on-surface-variant break-words">
          {marco
            ? `Campanha "${marco.campanha.nome}". Registrada pelo widget; não confirma leitura nem interação.`
            : semCampanha
              ? "Crie a primeira campanha para acompanhar a primeira exibição registrada pelo widget."
              : "Prévia e teste de elegibilidade no painel não contam como exibição. Assim que o widget registrar a primeira, ela aparece aqui."}
        </p>
      </div>
      <div className="flex flex-wrap gap-2">
        {estado.acoes.map((acao) => (
          <Button
            key={acao}
            variant="ghost"
            fullWidthMobile
            onClick={() => navigate(ROTULO_ACAO_ATIVACAO[acao].rota)}
          >
            {ROTULO_ACAO_ATIVACAO[acao].label}
          </Button>
        ))}
      </div>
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
  onComecar,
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
  onComecar: () => void;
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
            <Button fullWidthMobile onClick={onComecar} className="sm:flex-1">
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

  const campanhasReq = useRecurso<Campanha[]>(verCampanhas ? "/campanhas" : null);
  const toursReq = useRecurso<TourGuiado[]>(verTours ? "/tours" : null);
  const primeiraReq = useRecurso<{ primeira: PrimeiraExibicao | null }>(
    verCampanhas ? "/dashboard/primeira-exibicao" : null,
  );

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
  const gravarFluxo = () => abrirCriacao("/tours/gravador", "tour");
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

  const [campanhaInativar, setCampanhaInativar] = useState<Campanha | null>(null);
  const [inativando, setInativando] = useState(false);
  const [erroConfirmacao, setErroConfirmacao] = useState<string | null>(null);
  const inativandoRef = useRef(false);

  const confirmarInativacao = async () => {
    if (!campanhaInativar || inativandoRef.current) return;
    const id = campanhaInativar.id;
    inativandoRef.current = true;
    setInativando(true);
    setErroConfirmacao(null);
    try {
      await del(`/campanhas/${id}`);
      // Mesmo efeito persistido pelo DELETE (status INATIVA); indicadores, badge e alertas derivam dele.
      campanhasReq.atualizar((lista) =>
        lista.map((c) => (c.id === id ? { ...c, status: "INATIVA", ativo: false } : c)),
      );
      setCampanhaInativar(null);
    } catch {
      setErroConfirmacao("Erro ao inativar campanha. Tente novamente.");
    } finally {
      inativandoRef.current = false;
      setInativando(false);
    }
  };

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

  // Sem campanhas, o card de ativação depende também do total de tours; com campanhas, não espera por eles.
  const primeira = primeiraReq.estado.status === "ok" ? primeiraReq.estado.dados.primeira : undefined;
  const ativacaoBruta =
    resumo && primeira !== undefined && (resumo.total > 0 || !verTours || tours)
      ? estadoAtivacao({
          totalCampanhas: resumo.total,
          totalTours: tours?.length ?? 0,
          campanhasAtivas: resumo.ativas,
          primeira,
          podeGerenciarCampanhas: criarCampanha,
          podeVerIntegracao: verIntegracao,
        })
      : null;
  // "Criar campanha" já está no cabeçalho.
  const ativacao = ativacaoBruta && {
    ...ativacaoBruta,
    acoes: ativacaoBruta.acoes.filter((a) => a !== "criar_campanha"),
  };

  const algumModulo = verCampanhas || verTours;
  const tudoCarregado = algumModulo && (!verCampanhas || !!campanhas) && (!verTours || !!tours);
  const vazio = tudoCarregado && !campanhas?.length && !tours?.length;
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
        <Bloco className="text-center">
          <h3 className="text-title-lg font-semibold text-on-surface mb-1">
            {criarCampanha || criarTour ? "Vamos começar" : "Nada cadastrado ainda"}
          </h3>
          <p className="text-body-md text-on-surface-variant max-w-md mx-auto">
            {criarCampanha || criarTour
              ? "Crie o primeiro conteúdo para orientar e ouvir os usuários dentro do produto."
              : "Quando houver conteúdo, ele aparece aqui."}
          </p>
          {(criarTour || verIntegracao) && (
            <div className="flex flex-wrap justify-center gap-3 mt-4">
              {criarTour && (
                <Button variant="ghost" onClick={novoTour}>
                  Criar tour guiado
                </Button>
              )}
              {verIntegracao && (
                <Button variant="ghost" onClick={() => navigate("/integracao")}>
                  Ver integração
                </Button>
              )}
            </div>
          )}
        </Bloco>
      ) : (
        algumModulo && (
          <>
            {ativacao && (
              <CardAtivacao estado={ativacao} primeira={primeira ?? null} navigate={navigate} />
            )}
            {verCampanhas && primeiraReq.estado.status === "erro" && (
              <Bloco>
                <AvisoModulo estado="erro" oQue="a primeira exibição" onRetry={primeiraReq.recarregar} />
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
                              <Tooltip label="Inativar">
                                <button
                                  onClick={() => {
                                    setErroConfirmacao(null);
                                    setCampanhaInativar(c);
                                  }}
                                  aria-label={`Inativar ${c.nome_interno}`}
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
          onComecar={() => {
            fecharModalTrial();
            if (criarCampanha) novaCampanha();
          }}
          onClose={fecharModalTrial}
        />
      )}
      {campanhaInativar && criarCampanha && (
        <ConfirmDialog
          title={`Inativar "${campanhaInativar.nome_interno}"?`}
          description="Ela deixará de ser exibida para os usuários, mas o histórico de respostas será preservado."
          confirmLabel="Inativar campanha"
          variant="danger"
          loading={inativando}
          erro={erroConfirmacao}
          onConfirm={confirmarInativacao}
          onCancel={() => {
            setCampanhaInativar(null);
            setErroConfirmacao(null);
          }}
        />
      )}
    </section>
  );
}
