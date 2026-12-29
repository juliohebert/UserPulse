import { Request, Response } from 'express'
import prisma from '../../lib/prisma'
import { resolverTenantPublico } from '../../lib/tenantGuards'
import { sessaoInvalidadaPorTrocaSenha } from '../../lib/auth'
import { ocultarTenantId } from '../../lib/respostaPublica'
import { neutralizarUrlsCampanha } from '../../lib/validacao'
import {
  assinarGravadorSessao, motivoRequerenteNegado, origemAutorizada, resgateSchema, verificarGravadorSessao, verificarJornada,
  verificarTour, type ClaimsGravadorSessao, type UsoAutorizacao,
} from '../../lib/autorizacaoPrevia'
import { INCLUDE_PREVIEW_JORNADA } from './jornadas'
import { navegacaoHabilitada, widgetCompativel } from '../../lib/tourNavegacao'
import { alvoEntregavel, alvoUnicoHabilitado } from '../../lib/tourAlvo'

// SEC-PREVIEW-01A — resgate PÚBLICO das autorizações. Sem cookie: token + public_key + header Origin, com usuário,
// RBAC, situação comercial, sistema e origem relidos do banco. Somente leitura; toda recusa tem a MESMA resposta.
// Origin só restringe navegadores: o token é ao portador e um cliente fora do browser pode forjar o header.

type Vinculo = Pick<ClaimsGravadorSessao, 'tenant_id' | 'public_key' | 'admin_user_id' | 'sistema_id' | 'origin' | 'iat' | 'exp'>

function recusar(res: Response) {
  res.status(404).json({ erro: 'Autorização inválida ou expirada.', codigo: 'AUTORIZACAO_INVALIDA' })
}

/** Devolve o sistema atual se o vínculo do token continua válido; senão null. */
async function revalidar(req: Request, publicKey: string, claims: Vinculo, uso: UsoAutorizacao) {
  if (publicKey !== claims.public_key || req.get('origin') !== claims.origin) return null
  const tenant = await resolverTenantPublico(publicKey)
  if (!tenant.ok || tenant.tenantId !== claims.tenant_id) return null
  const usuario = await prisma.adminUser.findUnique({
    where: { id: claims.admin_user_id },
    include: { tenant: { include: { plano: true, plano_downgrade: true } }, permissoes: true },
  })
  if (!usuario || !usuario.ativo || usuario.tenant_id !== claims.tenant_id) return null
  if (sessaoInvalidadaPorTrocaSenha(claims.iat, usuario.senha_alterada_em)) return null
  if (motivoRequerenteNegado(usuario, uso)) return null
  const sistema = await prisma.sistema.findFirst({
    where: { id: claims.sistema_id, tenant_id: claims.tenant_id, ativo: true },
    select: { identificador: true, url_base: true, dominios: true },
  })
  // A própria origem do token precisa continuar cadastrada.
  return sistema && origemAutorizada(claims.origin, sistema) === claims.origin ? sistema : null
}

function rota<C extends Vinculo>(
  verificar: (token: string) => C | null,
  uso: UsoAutorizacao,
  responder: (res: Response, claims: C, sistema: { identificador: string }, cap: unknown, alvo: unknown, nav: unknown) => unknown,
) {
  return async (req: Request, res: Response) => {
    res.setHeader('Cache-Control', 'no-store')
    try {
      const corpo = resgateSchema.safeParse(req.body)
      if (!corpo.success) return recusar(res)
      const claims = verificar(corpo.data.token) // assinatura antes de qualquer consulta
      if (!claims) return recusar(res)
      const sistema = await revalidar(req, corpo.data.public_key, claims, uso)
      if (!sistema) return recusar(res)
      // `cap` vai na query: o corpo tem schema estrito, e um servidor anterior ignora a query.
      await responder(res, claims, sistema, req.query?.cap, req.query?.alvo, req.query?.nav)
    } catch (err) {
      console.error('Erro ao resgatar autorização de prévia:', err instanceof Error ? err.name : typeof err)
      res.status(500).json({ erro: 'Erro ao validar a autorização.' })
    }
  }
}

const iso = (exp: number) => new Date(exp * 1000).toISOString()

export const resgatarTour = rota(verificarTour, 'tour', (res, claims, sistema, cap, alvo, nav) => {
  // MOTOR-01D2/01C2: widget sem a capacidade não recebe rascunho com navegação nem com política de alvo.
  if (!widgetCompativel(claims.rascunho.passos, cap, nav) || !alvoEntregavel(claims.rascunho.passos, alvo)) return recusar(res)
  const { tenant_id, public_key, admin_user_id, sistema_id, origin, modo, rascunho } = claims
  res.json({
    modo,
    sistema: sistema.identificador,
    expira_em: iso(claims.exp),
    rascunho,
    // Só o gravador ganha sessão de retomada; a retomada não a renova.
    ...(modo === 'gravador' && { sessao: assinarGravadorSessao({ v: 1, modo, tenant_id, public_key, admin_user_id, sistema_id, origin }) }),
    ...recursosDoGravador(modo),
  })
})

// O gravador só sugere navegação e só grava alvo único quando este servidor aceita gravá-los.
const recursosDoGravador = (modo: string) => (modo !== 'gravador' ? {} : {
  ...(navegacaoHabilitada() && { navegacao: true, transicao: true }), // MOTOR-01D3: o gravador só emite v2 se anunciado
  ...(alvoUnicoHabilitado() && { alvo_unico: true }),
})

export const retomarGravador = rota(verificarGravadorSessao, 'tour', (res, claims, sistema) => {
  res.json({ modo: claims.modo, sistema: sistema.identificador, expira_em: iso(claims.exp), ...recursosDoGravador(claims.modo) })
})

export const resgatarJornada = rota(verificarJornada, 'jornada', async (res, claims, sistema, cap, alvo, nav) => {
  const jornada = await prisma.jornada.findFirst({
    where: { id: claims.jornada_id, tenant_id: claims.tenant_id },
    include: INCLUDE_PREVIEW_JORNADA,
  })
  // O vínculo pode ter mudado depois da emissão.
  if (!jornada || (jornada.sistema_id && jornada.sistema_id !== claims.sistema_id)) return recusar(res)
  const doDestino = (r: { tenant_id: string; sistema: string } | null) =>
    Boolean(r && r.tenant_id === claims.tenant_id && r.sistema === sistema.identificador)
  if (!jornada.blocos.every(b => b.etapas.every(e => !e.tour || !doDestino(e.tour) || (widgetCompativel(e.tour.passos, cap, nav) && alvoEntregavel(e.tour.passos, alvo))))) return recusar(res)
  // Conteúdo de outro sistema não sai na prévia (nem o id): a etapa permanece, marcada como indisponível.
  const blocos = jornada.blocos.map(b => ({
    ...b,
    etapas: b.etapas.map(e => {
      const tour = doDestino(e.tour) ? e.tour : null
      const campanha = doDestino(e.campanha) ? e.campanha : null
      return {
        ...e,
        tour,
        tour_id: tour ? e.tour_id : null,
        campanha: campanha && neutralizarUrlsCampanha(campanha),
        campanha_id: campanha ? e.campanha_id : null,
        indisponivel_no_destino: (e.tipo === 'tour' && !tour) || (e.tipo === 'campanha' && !campanha),
      }
    }),
  }))
  res.json({ modo_teste: true, sistema: sistema.identificador, expira_em: iso(claims.exp), jornada: ocultarTenantId({ ...jornada, blocos }) })
})
