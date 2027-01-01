/**
 * REG-06B — canal EMAIL da régua. `regua_feedback_entregas` é a outbox; o destinatário vem SEMPRE de `contatoElegivel`
 * (REG-06A), a cada tentativa, e nunca é gravado (só o hash). Contrato: docs/produto/regua-pos-feedback.md §10.
 * Nunca logar e-mail, token ou texto de resposta.
 */
import crypto from 'node:crypto'
import prisma from './prisma'
import { resolverAparenciaDoSistema } from './aparenciaResolucao'
import { emailService, type EmailService } from './email/EmailService'
import { tentarBloquearPorChave } from './bloqueioIdempotencia'
import { motivoBloqueioAtivacao } from './tenantGuards'
import {
  avaliacaoComEscala, calcularJanelaEntrega, INTERVALO_RETENTATIVA_MINUTOS, reguaFeedbackHabilitada, selecionarRegra, validarRespostaComplementar,
  type CapacidadesCanal, type RegraParaSelecao,
} from './reguaFeedback'
import { PERFIL_SUPER_USUARIO } from './reguaFeedbackEnqueue'
import { observacaoPosterior } from './reguaFeedbackEntrega'
import { contatoElegivel, hashSegredo, pilotoValido, registrarOptout, reguaEmailHabilitado, sistemaNoPiloto } from './reguaIdentidade'

type Env = Record<string, string | undefined>

export const LOTE_EMAIL = 10
/** O Resend guarda a Idempotency-Key por 24 h; com folga, depois disso um envio ambíguo nunca é repetido. */
export const PRAZO_REENVIO_MS = 23 * 3_600_000
/** No máximo um e-mail por endereço no tenant neste intervalo. */
export const INTERVALO_POR_ENDERECO_MS = 7 * 86_400_000
const LEASE_MS = 5 * 60_000
const TIMEOUT_ENVIO_MS = 30_000
const VALIDADE_PENDENCIA_MS = 24 * 3_600_000

/** Estado real do ambiente: flag, piloto bem formado, provider, segredo do link e origem pública. Faltando um, nada é ativado nem enviado. */
export function reguaEmailDisponivel(env: Env = process.env, email: Pick<EmailService, 'providerConfigurado'> = emailService): boolean {
  return reguaEmailHabilitado(env) && pilotoValido(env) && email.providerConfigurado
    && (env.REGUA_EMAIL_TOKEN_SECRET?.length ?? 0) >= 32 && /^https?:\/\//.test(env.APP_URL ?? '')
}

export function capacidadesEmail(env: Env = process.env, email: Pick<EmailService, 'providerConfigurado'> = emailService): CapacidadesCanal {
  const ok = reguaEmailDisponivel(env, email)
  return { EMAIL: { configurado: ok, consentimentoConfirmado: ok } }
}

/**
 * Sistemas do tenant que de fato integraram: ativos, com credencial vigente e ao menos um contato atestado por ela.
 * Ambiente pronto (flag/provider/segredo) não basta para ativar uma regra de e-mail.
 */
export async function sistemasIntegradosEmail(
  tenantId: string,
  env: Env = process.env,
  email: Pick<EmailService, 'providerConfigurado'> = emailService,
): Promise<Set<string>> {
  if (!reguaEmailDisponivel(env, email)) return new Set()
  const linhas = await prisma.$queryRaw<{ id: string; identificador: string }[]>`
    SELECT s.id, s.identificador FROM regua_credenciais c
    JOIN sistemas s ON s.id = c.sistema_id AND s.tenant_id = c.tenant_id
    WHERE c.tenant_id = ${tenantId} AND s.ativo
      AND EXISTS (SELECT 1 FROM regua_contatos k WHERE k.tenant_id = c.tenant_id AND k.sistema_id = c.sistema_id AND k.chave_id = c.chave_id)`
  return new Set(linhas.filter(l => sistemaNoPiloto(l.id, env)).map(l => l.identificador))
}

// ── Token do link: determinístico (mesmo corpo na retentativa) e sem PII. O segredo só GERA; a validação compara com o
// hash gravado na 1ª tentativa, então links já enviados sobrevivem à rotação do segredo. ──────────────────────────────
const TOKEN_REGEX = /^([A-Za-z0-9-]{1,64})\.[A-Za-z0-9_-]{43}$/

export const tokenSeguimento = (entregaId: string, env: Env = process.env) =>
  `${entregaId}.${crypto.createHmac('sha256', env.REGUA_EMAIL_TOKEN_SECRET!).update(`regua-email:${entregaId}`).digest('base64url')}`

async function entregaDoToken(token: unknown) {
  if (typeof token !== 'string') return null
  const id = TOKEN_REGEX.exec(token)?.[1]
  if (!id) return null
  const e = await prisma.reguaFeedbackEntrega.findFirst({ where: { id, canal: 'EMAIL' }, select: { id: true, tenant_id: true, feedback_id: true, email_hash: true, token_hash: true } })
  if (!e?.token_hash) return null
  const gravado = Buffer.from(e.token_hash)
  const recebido = Buffer.from(hashSegredo(token))
  return gravado.length === recebido.length && crypto.timingSafeEqual(gravado, recebido) ? e : null
}

// ── Enqueue: depois do commit do feedback e do vínculo da comprovação ────────────────────────────────────────────────
/**
 * Se a regra vencedora do feedback é de e-mail e há contato elegível, assume a entrega in-app ainda intocada (ou cria).
 * Em qualquer outro caso a in-app já enfileirada permanece. Idempotente; `email_pendente_em` só é limpo ao decidir.
 */
export async function enfileirarEmailRegua(
  feedbackId: string,
  env: Env = process.env,
  email: Pick<EmailService, 'providerConfigurado'> = emailService,
): Promise<void> {
  if (!reguaEmailDisponivel(env, email)) return
  const prova = await prisma.reguaComprovacao.findUnique({
    where: { feedback_id: feedbackId },
    select: {
      email_pendente_em: true,
      contato: { select: { tenant_id: true } },
      feedback: { select: { campanha_id: true, tipo_avaliacao: true, nota: true, observacao: true, usuario_id: true, sistema: true, contexto: true, criado_em: true } },
    },
  })
  const f = prova?.feedback
  if (!prova?.email_pendente_em || !f) return
  const tenantId = prova.contato.tenant_id
  const superUsuario = (f.contexto as { usuario_tipo?: unknown } | null)?.usuario_tipo === PERFIL_SUPER_USUARIO

  const canais = reguaFeedbackHabilitada(env) ? ['EMAIL', 'IN_APP'] : ['EMAIL']
  const regras = superUsuario ? [] : await prisma.reguaFeedbackRegra.findMany({
    where: { tenant_id: tenantId, campanha_id: f.campanha_id, status: 'ATIVA', canal: { in: canais }, campanha: { tenant_id: tenantId } },
  })
  const candidatas = regras.map(r => ({ ...r, status: r.status as RegraParaSelecao['status'], canal: r.canal as RegraParaSelecao['canal'], publico: r.publico as RegraParaSelecao['publico'], notaMin: r.nota_min, notaMax: r.nota_max, criadoEm: r.criado_em }))
  const regra = selecionarRegra(candidatas, { tipoAvaliacao: f.tipo_avaliacao, nota: f.nota, observacao: f.observacao, usuarioId: f.usuario_id, sistema: f.sistema }, capacidadesEmail(env, email))

  if (regra?.canal === 'EMAIL' && await contatoElegivel(tenantId, feedbackId, env)) {
    const { disponivelEm, expiraEm } = calcularJanelaEntrega(f.criado_em, { atrasoMinutos: regra.atraso_minutos, validadeHoras: regra.validade_horas })
    const dados = {
      regra_id: regra.id, regra_versao: regra.versao, canal: 'EMAIL', publico: regra.publico, mensagem: regra.mensagem,
      max_tentativas: regra.max_tentativas, disponivel_em: disponivelEm, expira_em: expiraEm,
    }
    // Só toma a in-app que ninguém reivindicou nem viu (UPDATE condicional: concorre com segurança com o claim).
    const assumida = await prisma.reguaFeedbackEntrega.updateMany({
      where: { feedback_id: feedbackId, tenant_id: tenantId, canal: 'IN_APP', estado: 'PENDENTE', tentativas: 0, claim_hash: null },
      data: dados,
    })
    if (!assumida.count) {
      await prisma.reguaFeedbackEntrega.createMany({
        data: [{ ...dados, tenant_id: tenantId, feedback_id: feedbackId, usuario_id: f.usuario_id!, sistema: f.sistema! }],
        skipDuplicates: true,
      })
    }
  }
  await prisma.reguaComprovacao.updateMany({ where: { feedback_id: feedbackId }, data: { email_pendente_em: null } })
}

/** Rede de segurança do enqueue: retoma o que falhou depois do commit (por até 24 h). */
export async function retomarEnfileiramentos(
  env: Env = process.env,
  agora: Date = new Date(),
  email: Pick<EmailService, 'providerConfigurado'> = emailService,
): Promise<void> {
  await prisma.reguaComprovacao.updateMany({ where: { email_pendente_em: { lt: new Date(agora.getTime() - VALIDADE_PENDENCIA_MS) } }, data: { email_pendente_em: null } })
  const pendentes = await prisma.reguaComprovacao.findMany({
    where: { email_pendente_em: { not: null }, feedback_id: { not: null } },
    orderBy: { email_pendente_em: 'asc' }, take: LOTE_EMAIL, select: { feedback_id: true },
  })
  for (const p of pendentes) {
    await enfileirarEmailRegua(p.feedback_id!, env, email).catch(err => console.error('[regua-email] enqueue:', err instanceof Error ? err.name : 'erro'))
  }
}

// ── Envio ────────────────────────────────────────────────────────────────────────────────────────────────────────────
interface Reivindicada {
  id: string; tenant_id: string; feedback_id: string; usuario_id: string; sistema: string; publico: string; mensagem: string
  expira_em: Date; tentativas: number; max_tentativas: number; ultima_tentativa_em: Date | null
  email_hash: string | null; envio_iniciado_em: Date | null; token_hash: string | null; envio_hash: string | null
  regra_versao_atual: number // versão da regra no momento do claim: mudou até o envio, não envia nesta rodada
}

/** Um UPDATE atômico: dois workers nunca pegam a mesma entrega. Fora da janela de idempotência não é mais candidata. */
async function reivindicar(claim: string, agora: Date): Promise<Reivindicada | null> {
  const [e] = await prisma.$queryRaw<Reivindicada[]>`
    UPDATE regua_feedback_entregas SET claim_hash = ${claim}, claim_expira_em = ${new Date(agora.getTime() + LEASE_MS)}
    WHERE id = (
      SELECT e.id FROM regua_feedback_entregas e
      WHERE e.canal = 'EMAIL' AND e.estado = 'PENDENTE' AND e.disponivel_em <= ${agora} AND e.expira_em > ${agora}
        AND e.tentativas < e.max_tentativas
        AND (e.claim_expira_em IS NULL OR e.claim_expira_em <= ${agora})
        AND (e.envio_iniciado_em IS NULL OR e.envio_iniciado_em > ${new Date(agora.getTime() - PRAZO_REENVIO_MS)})
        AND EXISTS (SELECT 1 FROM regua_feedback_regras r WHERE r.id = e.regra_id AND r.tenant_id = e.tenant_id AND r.status = 'ATIVA' AND r.canal = 'EMAIL')
      ORDER BY e.disponivel_em, e.id LIMIT 1 FOR UPDATE OF e SKIP LOCKED)
    RETURNING id, tenant_id, feedback_id, usuario_id, sistema, publico, mensagem, expira_em, tentativas, max_tentativas,
      ultima_tentativa_em, email_hash, envio_iniciado_em, token_hash, envio_hash,
      (SELECT r.versao FROM regua_feedback_regras r WHERE r.id = regua_feedback_entregas.regra_id) AS regra_versao_atual`
  return e ?? null
}

function comTempoLimite(envio: Promise<void>): Promise<void> {
  let timer: NodeJS.Timeout
  return Promise.race([
    envio,
    new Promise<never>((_, rejeitar) => { timer = setTimeout(() => rejeitar(new Error('timeout')), TIMEOUT_ENVIO_MS) }),
  ]).finally(() => clearTimeout(timer))
}

/** Estado ATUAL de tudo que autoriza o envio; chamada antes de reservar e de novo imediatamente antes do provider. */
async function verificar(e: Reivindicada, claim: string, env: Env, email: EmailService, agora: Date) {
  if (!reguaEmailDisponivel(env, email)) return 'adiar' as const
  // Lease ainda meu (com folga para o envio), pendente, na validade e regra ATIVA, de e-mail e não editada.
  const vigente = await prisma.reguaFeedbackEntrega.findFirst({
    where: {
      id: e.id, tenant_id: e.tenant_id, claim_hash: claim, estado: 'PENDENTE', expira_em: { gt: agora },
      claim_expira_em: { gt: new Date(agora.getTime() + TIMEOUT_ENVIO_MS) },
      regra: { status: 'ATIVA', canal: 'EMAIL', versao: e.regra_versao_atual },
    },
    select: { id: true },
  })
  if (!vigente) return 'adiar' as const
  const tenant = await prisma.tenant.findUnique({ where: { id: e.tenant_id } })
  if (!tenant || motivoBloqueioAtivacao(tenant, agora)) return 'adiar' as const
  if (e.publico === 'SEM_OBSERVACAO'
    && await observacaoPosterior(prisma, e.feedback_id, { tenantId: e.tenant_id, sistema: e.sistema, usuarioId: e.usuario_id }) !== false) {
    return 'cancelar' as const
  }
  // Revogação, troca de endereço/versão/credencial, sistema inativo e opt-out caem aqui: cancela, nunca redireciona.
  const contato = await contatoElegivel(e.tenant_id, e.feedback_id, env)
  return !contato || (e.email_hash && e.email_hash !== contato.emailHash) ? 'cancelar' as const : contato
}

async function processar(e: Reivindicada, claim: string, env: Env, email: EmailService, relogio: () => Date): Promise<void> {
  const agora = relogio()
  const minha = { id: e.id, claim_hash: claim }
  const liberar = async (data: object = {}) => {
    await prisma.reguaFeedbackEntrega.updateMany({ where: minha, data: { claim_hash: null, claim_expira_em: null, ...data } })
  }
  // Sempre antes de expira_em (CHECK da janela).
  const adiar = (data: object = {}) => liberar({ ...data, disponivel_em: new Date(Math.min(agora.getTime() + INTERVALO_RETENTATIVA_MINUTOS * 60_000, e.expira_em.getTime() - 1)) })

  const contato = await verificar(e, claim, env, email, agora)
  if (contato === 'adiar') return adiar()
  if (contato === 'cancelar') return liberar({ estado: 'CANCELADO' })

  const token = tokenSeguimento(e.id, env)
  const url = `${env.APP_URL!.replace(/\/+$/, '')}/email/regua#t=${token}`
  const envio = email.prepararSeguimentoRegua(contato.email, {
    mensagem: e.mensagem, sistemaNome: contato.sistemaNome, campanhaTitulo: contato.campanhaTitulo, urlResposta: url, urlSair: `${url}&sair=1`,
  })
  // Retentativa só com o MESMO conteúdo (URL, segredo, remetente e template). Mudou depois de um envio ambíguo: encerra as
  // tentativas sem reenviar; continua PENDENTE para o link que possa ter chegado.
  const envioHash = hashSegredo(envio.impressao)
  if (e.envio_hash && e.envio_hash !== envioHash) {
    console.error(`[regua-email] conteúdo mudou após tentativa; entrega ${e.id} não será reenviada.`)
    return liberar({ tentativas: e.max_tentativas })
  }

  // Limite por endereço e registro da tentativa sob o mesmo lock; a tentativa conta ANTES de chamar o provider.
  const reservado = await prisma.$transaction(async tx => {
    if (!(await tentarBloquearPorChave(tx, `regua_email:${e.tenant_id}:${contato.emailHash}`))) return 'ocupado' as const
    const recente = await tx.reguaFeedbackEntrega.findFirst({
      where: { tenant_id: e.tenant_id, email_hash: contato.emailHash, id: { not: e.id }, ultima_tentativa_em: { gt: new Date(agora.getTime() - INTERVALO_POR_ENDERECO_MS) } },
      select: { id: true },
    })
    if (recente) return 'limite' as const
    const { count } = await tx.reguaFeedbackEntrega.updateMany({
      where: { ...minha, estado: 'PENDENTE' },
      data: {
        tentativas: { increment: 1 }, ultima_tentativa_em: agora, email_hash: contato.emailHash, envio_iniciado_em: e.envio_iniciado_em ?? agora,
        token_hash: e.token_hash ?? hashSegredo(token), envio_hash: envioHash,
      },
    })
    return count === 1 ? 'ok' as const : 'ocupado' as const
  })
  if (reservado === 'limite') return liberar({ estado: 'CANCELADO' })
  if (reservado === 'ocupado') return adiar()

  // Algo pode ter mudado durante a reserva. Nada saiu nesta rodada, então a reserva volta exatamente como estava.
  const atual = await verificar(e, claim, env, email, relogio())
  if (typeof atual === 'string' || atual.emailHash !== contato.emailHash) {
    const anterior = {
      tentativas: e.tentativas, ultima_tentativa_em: e.ultima_tentativa_em, email_hash: e.email_hash,
      envio_iniciado_em: e.envio_iniciado_em, token_hash: e.token_hash, envio_hash: e.envio_hash,
    }
    return atual === 'adiar' ? adiar(anterior) : liberar({ ...anterior, estado: 'CANCELADO' })
  }

  try {
    await comTempoLimite(envio.enviar({ idempotencyKey: `regua:${e.id}` }))
  } catch {
    // Texto fixo: o erro do provider pode repetir o destinatário.
    console.error(`[regua-email] falha no envio da entrega ${e.id}.`)
    return adiar()
  }
  // "Entregue" = aceita pelo provider (vale mesmo com o lease já vencido). RESPONDIDO prevalece.
  await prisma.reguaFeedbackEntrega.updateMany({
    where: { id: e.id, estado: 'PENDENTE' },
    data: { estado: 'ENTREGUE', primeira_entrega_em: agora, claim_hash: null, claim_expira_em: null },
  })
}

/** Uma rodada: no máximo LOTE_EMAIL entregas, em sequência. */
export async function enviarEmailsRegua(env: Env = process.env, email: EmailService = emailService, relogio: () => Date = () => new Date()): Promise<void> {
  for (let i = 0; i < LOTE_EMAIL; i++) {
    if (!reguaEmailDisponivel(env, email)) return
    const claim = crypto.randomUUID()
    const e = await reivindicar(claim, relogio())
    if (!e) return
    // Erro inesperado: o lease vence sozinho e a entrega volta, dentro dos mesmos limites.
    await processar(e, claim, env, email, relogio).catch(err => console.error('[regua-email] envio:', err instanceof Error ? err.name : 'erro'))
  }
}

// ── Destinatário (sem sessão; a autoridade é o token) ────────────────────────────────────────────────────────────────
const luminancia = (hex: string) => [0.2126, 0.7152, 0.0722].reduce((soma, peso, n) => {
  const v = parseInt(hex.slice(1 + n * 2, 3 + n * 2), 16) / 255
  return soma + peso * (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
}, 0)

/** Só imagem estática HTTPS da própria origem do painel (a CSP não libera outra). Devolve o caminho; nada é buscado aqui. */
function logoLocal(url: string | null | undefined, appUrl: string | undefined): string | null {
  if (!url || !appUrl || /[?#\\]/.test(url)) return null
  try {
    const u = new URL(url)
    const seguro = u.protocol === 'https:' && u.origin === new URL(appUrl).origin && !u.username && !u.password
      && /^\/(?!api\/)(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.(?:png|jpe?g|webp|gif)$/i.test(u.pathname)
    return seguro ? u.pathname : null
  } catch {
    return null
  }
}

/**
 * White label da página: exige o plano EM VIGOR do tenant (nunca o pendente). `texto` é o preto ou branco de maior
 * contraste sobre `cor`; `destaque` é a cor usada sobre fundo branco (marca e foco), escura se `cor` não alcançar 4,5:1.
 * Falha aqui não derruba o contexto: a página fica no padrão.
 */
async function aparenciaDaPagina(tenantId: string, sistema: string, env: Env) {
  try {
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId }, select: { plano: { select: { permite_white_label: true } } } })
    if (tenant?.plano?.permite_white_label !== true) return null
    const { aparencia } = await resolverAparenciaDoSistema(tenantId, sistema)
    const cor = /^#[0-9a-f]{6}$/i.test(aparencia?.cor_principal ?? '') ? aparencia!.cor_principal!.toLowerCase() : null
    const logo = logoLocal(aparencia?.logo_url, env.APP_URL)
    if (!cor && !logo) return null
    const l = cor ? luminancia(cor) : 0
    const comBranco = 1.05 / (l + 0.05)
    return {
      ...(cor && { cor, texto: (l + 0.05) / 0.05 >= comBranco ? '#000000' : '#ffffff', destaque: comBranco >= 4.5 ? cor : '#0a1317' }),
      ...(logo && { logo }),
    }
  } catch (err) {
    console.error('[regua-email] aparência:', err instanceof Error ? err.name : 'erro')
    return null
  }
}

/**
 * Somente leitura: o que a página mostra sobre a avaliação original. Exige entrega na validade e contato ainda elegível
 * (flag, piloto, tenant, sistema, consentimento, credencial, opt-out). Não há snapshot: textos são os atuais do cadastro.
 */
export async function contextoPorToken(token: unknown, env: Env = process.env, agora: Date = new Date()) {
  const e = await entregaDoToken(token)
  if (!e) return null
  const vigente = await prisma.reguaFeedbackEntrega.findFirst({
    where: { id: e.id, tenant_id: e.tenant_id, expira_em: { gt: agora }, OR: [{ estado: 'ENTREGUE' }, { estado: 'RESPONDIDO' }, { estado: 'PENDENTE', tentativas: { gt: 0 } }] },
    select: { id: true },
  })
  const c = vigente ? await contatoElegivel(e.tenant_id, e.feedback_id, env) : null
  if (!c || c.emailHash !== e.email_hash) return null
  const sistema = c.sistemaNome?.trim() || null
  const aparencia = sistema ? await aparenciaDaPagina(e.tenant_id, c.sistemaIdentificador, env) : null
  return {
    sistema,
    titulo: c.campanhaTitulo?.trim() || null,
    pergunta: c.campanhaPergunta?.trim() || null,
    avaliacao: avaliacaoComEscala(c.tipoAvaliacao, c.nota),
    ...(aparencia && { aparencia }),
  }
}

/** Grava só a resposta complementar (nunca Feedback/nota). Repetir não sobrescreve. */
export async function responderPorToken(token: unknown, texto: unknown, agora: Date = new Date()): Promise<'ok' | 'indisponivel' | 'invalido'> {
  const e = await entregaDoToken(token)
  if (!e) return 'indisponivel'
  const resposta = validarRespostaComplementar(texto)
  if (!resposta) return 'invalido'
  const { count } = await prisma.reguaFeedbackEntrega.updateMany({
    // PENDENTE com tentativa: envio ambíguo que mesmo assim chegou.
    where: { id: e.id, canal: 'EMAIL', expira_em: { gt: agora }, OR: [{ estado: 'ENTREGUE' }, { estado: 'PENDENTE', tentativas: { gt: 0 } }] },
    data: { estado: 'RESPONDIDO', respondido_em: agora, resposta_texto: resposta, claim_hash: null, claim_expira_em: null },
  })
  if (count !== 1 && !(await prisma.reguaFeedbackEntrega.findFirst({ where: { id: e.id, estado: 'RESPONDIDO' }, select: { id: true } }))) return 'indisponivel'
  // A resposta prova a entrega, mesmo que o provider nunca tenha confirmado.
  await prisma.reguaFeedbackEntrega.updateMany({ where: { id: e.id, estado: 'RESPONDIDO', primeira_entrega_em: null }, data: { primeira_entrega_em: agora } })
  return 'ok'
}

/** Opt-out permanente do endereço no tenant. Vale com a flag desligada, após rotação do segredo, resposta ou expiração. */
export async function sairPorToken(token: unknown): Promise<boolean> {
  const e = await entregaDoToken(token)
  if (!e?.email_hash) return false
  await registrarOptout(e.tenant_id, e.email_hash)
  return true
}
