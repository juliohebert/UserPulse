import { Request, Response } from 'express'
import bcrypt from 'bcryptjs'
import { AdminRole, Plano, Prisma, TenantStatus } from '@prisma/client'
import prisma from '../lib/prisma'
import { checarLimiteUsuariosAdmin, comLockDeCapacidade, planoEfetivoSobLock } from '../lib/tenantGuards'
import { validarBooleanosEstritos } from '../lib/validacao'
import { MENSAGEM_TENANT_INTERNO } from '../middleware/bloquearTenantInterno'

// Mesmo custo de hash usado em prisma/seedAdmin.ts — sem lib compartilhada de
// bcrypt no projeto ainda, duplicar essa constante é o padrão já existente.
const SALT_ROUNDS = 10

const STATUS_VALIDOS = new Set<TenantStatus>(['TRIAL', 'ACTIVE', 'EXPIRED', 'SUSPENDED', 'CANCELED'])

// Papéis que o Super Admin pode atribuir a um usuário DO CLIENTE — SUPER_ADMIN
// nunca é aceito por essas rotas (criar/editar acesso), mesmo que alguém
// force o valor no body: só existe fora desse fluxo (seedAdmin.ts/login).
// Exportada — controllers/usuarios.ts (fluxo self-service) reusa a mesma
// constante, nunca uma segunda declaração divergente.
export const ROLES_ACESSO_CLIENTE = new Set<AdminRole>(['ADMIN', 'EDITOR', 'VIEWER'])

interface TenantBody {
  nome?: string
  slug?: string
  plano_id?: string | null
  status?: string
  trial_inicio?: string | null
  trial_fim?: string | null
  licenca_inicio?: string | null
  licenca_fim?: string | null
  proxima_cobranca?: string | null
  ultimo_pagamento_em?: string | null
  observacao_comercial?: string | null
  // Só lidos por criar() (ver validarAdminInicial) — atualizar() nunca toca
  // neles, mesmo que venham no body.
  admin_nome?: string
  admin_email?: string
  admin_password?: string
}

interface TenantCampos {
  nome: string
  slug: string
  plano_id: string | null
  status: TenantStatus
  trial_inicio: Date | null
  trial_fim: Date | null
  licenca_inicio: Date | null
  licenca_fim: Date | null
  proxima_cobranca: Date | null
  ultimo_pagamento_em: Date | null
  observacao_comercial: string | null
}

const parseData = (valor: string | null | undefined): { ok: true; data: Date | null } | { ok: false } => {
  if (!valor) return { ok: true, data: null }
  const d = new Date(valor)
  if (Number.isNaN(d.getTime())) return { ok: false }
  return { ok: true, data: d }
}

// Nunca lê codigo/id/public_key do body — mesmo que o cliente envie esses
// campos, eles não entram no retorno desta função, então nunca alcançam o
// `data` de um create/update do Prisma (codigo/public_key só existem via
// @default do schema).
function validarCamposTenant(body: TenantBody): { ok: true; data: TenantCampos } | { ok: false; erro: string } {
  const nome = body.nome?.trim()
  const slug = body.slug?.trim().toLowerCase()
  if (!nome || !slug) return { ok: false, erro: 'nome e slug são obrigatórios.' }

  const status = (body.status?.trim().toUpperCase() || 'TRIAL') as TenantStatus
  if (!STATUS_VALIDOS.has(status)) {
    return { ok: false, erro: `status inválido. Valores aceitos: ${[...STATUS_VALIDOS].join(', ')}.` }
  }

  const planoId = body.plano_id?.trim() || null

  const trialInicio = parseData(body.trial_inicio)
  if (!trialInicio.ok) return { ok: false, erro: 'trial_inicio inválido.' }
  const trialFim = parseData(body.trial_fim)
  if (!trialFim.ok) return { ok: false, erro: 'trial_fim inválido.' }

  // Controle de licença paga (ver comentário no schema.prisma) — datas
  // ajustadas manualmente pelo super admin, sem cobrança automática nenhuma.
  const licencaInicio = parseData(body.licenca_inicio)
  if (!licencaInicio.ok) return { ok: false, erro: 'licenca_inicio inválido.' }
  const licencaFim = parseData(body.licenca_fim)
  if (!licencaFim.ok) return { ok: false, erro: 'licenca_fim inválido.' }
  const proximaCobranca = parseData(body.proxima_cobranca)
  if (!proximaCobranca.ok) return { ok: false, erro: 'proxima_cobranca inválido.' }
  const ultimoPagamento = parseData(body.ultimo_pagamento_em)
  if (!ultimoPagamento.ok) return { ok: false, erro: 'ultimo_pagamento_em inválido.' }

  return {
    ok: true,
    data: {
      nome,
      slug,
      plano_id: planoId,
      status,
      trial_inicio: trialInicio.data,
      trial_fim: trialFim.data,
      licenca_inicio: licencaInicio.data,
      licenca_fim: licencaFim.data,
      proxima_cobranca: proximaCobranca.data,
      ultimo_pagamento_em: ultimoPagamento.data,
      observacao_comercial: body.observacao_comercial?.trim() || null,
    },
  }
}

// Admin inicial é opcional no POST /admin/tenants — usado pelo fluxo
// comercial de "vender e já liberar acesso" (ver Tenants.tsx, seção
// "Administrador do cliente" no modal de criação). Se nada vier preenchido,
// o cliente é criado sem admin (fluxo antigo, ainda válido — criarAdmin()
// abaixo continua disponível pra criar depois).
async function validarAdminInicial(body: TenantBody): Promise<
  | { ok: true; data: null }
  | { ok: true; data: { nome: string; email: string; password_hash: string } }
  | { ok: false; erro: string }
> {
  const { admin_nome, admin_email, admin_password } = body
  const algumPreenchido = admin_nome?.trim() || admin_email?.trim() || admin_password
  if (!algumPreenchido) return { ok: true, data: null }

  if (!admin_nome?.trim() || !admin_email?.trim() || !admin_password) {
    return { ok: false, erro: 'admin_nome, admin_email e admin_password são obrigatórios juntos.' }
  }
  if (admin_password.length < 8) {
    return { ok: false, erro: 'admin_password precisa ter pelo menos 8 caracteres.' }
  }

  const password_hash = await bcrypt.hash(admin_password, SALT_ROUNDS)
  return { ok: true, data: { nome: admin_nome.trim(), email: admin_email.trim().toLowerCase(), password_hash } }
}

// Recorte devolvido pro admin de usuários já criados num tenant — nunca
// password_hash. permissoes_personalizadas (Fase 3 de permissões
// personalizadas) entra aqui pra listarAdmins alimentar o indicador
// "PERSONALIZADO" na tela de Acessos (ver Tenants.tsx) sem precisar de uma
// chamada extra por usuário.
const SELECAO_ADMIN = { id: true, nome: true, email: true, role: true, ativo: true, permissoes_personalizadas: true, criado_em: true, atualizado_em: true } as const

export async function listar(req: Request, res: Response) {
  try {
    const busca = (req.query.busca as string | undefined)?.trim()
    const status = (req.query.status as string | undefined)?.trim().toUpperCase()

    const where: Prisma.TenantWhereInput = {}
    if (status && STATUS_VALIDOS.has(status as TenantStatus)) where.status = status as TenantStatus
    if (busca) {
      where.OR = [
        { nome: { contains: busca, mode: 'insensitive' } },
        { slug: { contains: busca, mode: 'insensitive' } },
      ]
    }

    const tenants = await prisma.tenant.findMany({
      where,
      include: { plano: true, _count: { select: { admins: true } } },
      orderBy: { criado_em: 'desc' },
    })
    res.json(tenants)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar tenants.' })
  }
}

export async function obter(req: Request, res: Response) {
  try {
    const id = req.params.id as string
    const tenant = await prisma.tenant.findUnique({
      where: { id },
      include: {
        plano: true,
        admins: { select: SELECAO_ADMIN, orderBy: { criado_em: 'asc' } },
      },
    })
    if (!tenant) { res.status(404).json({ erro: 'Tenant não encontrado.' }); return }
    res.json(tenant)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao buscar tenant.' })
  }
}

// Cria o tenant e, se dados de admin vierem no body, o primeiro AdminUser
// dele na mesma transaction — fluxo comercial de "vender e já liberar
// acesso" numa única chamada (ver Tenants.tsx). Se a criação do admin falhar
// (ex.: e-mail duplicado), a transaction inteira reverte: nunca fica tenant
// órfão sem admin por causa de um erro nessa segunda etapa.
export async function criar(req: Request, res: Response) {
  try {
    const validado = validarCamposTenant(req.body as TenantBody)
    if (!validado.ok) { res.status(400).json({ erro: validado.erro }); return }

    if (validado.data.plano_id) {
      const plano = await prisma.plano.findUnique({ where: { id: validado.data.plano_id } })
      if (!plano) { res.status(400).json({ erro: 'Plano informado não existe.' }); return }
    }

    const adminValidado = await validarAdminInicial(req.body as TenantBody)
    if (!adminValidado.ok) { res.status(400).json({ erro: adminValidado.erro }); return }

    const criado = await prisma.$transaction(async tx => {
      const tenant = await tx.tenant.create({ data: validado.data })
      if (adminValidado.data) {
        await tx.adminUser.create({
          data: {
            nome: adminValidado.data.nome,
            email: adminValidado.data.email,
            password_hash: adminValidado.data.password_hash,
            role: 'ADMIN',
            tenant_id: tenant.id,
            ativo: true,
            // Senha definida pelo super admin, não pelo próprio usuário —
            // troca obrigatória no primeiro login (ver POST /auth/trocar-senha).
            senha_temporaria: true,
          },
        })
      }
      return tx.tenant.findUniqueOrThrow({
        where: { id: tenant.id },
        include: { plano: true, _count: { select: { admins: true } } },
      })
    })
    res.status(201).json(criado)
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const target = Array.isArray(err.meta?.target) ? (err.meta.target as string[]) : []
      if (target.includes('email')) {
        res.status(400).json({ erro: 'E-mail do administrador já cadastrado.' })
        return
      }
      res.status(400).json({ erro: 'Slug já em uso.' })
      return
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao criar tenant.' })
  }
}

// ─── SELF-05A: provisionamento do tenant DEDICADO de onboarding interno ─────────────────────────────────────────────
// Ação explícita e separada (SUPER_ADMIN via router): cria SOMENTE um tenant novo, com valores FIXOS no servidor — o body só
// traz os dados do admin inicial (admin_nome/admin_email/admin_password). Nunca marca nem altera tenant existente; criar() e
// atualizar() seguem sem aceitar onboarding_interno. Sem envio de mensagem/credencial: a senha é a informada pelo SUPER_ADMIN
// e o primeiro login força a troca (senha_temporaria), mesmo fluxo de criar().
export const ONBOARDING_TENANT = { nome: 'UserPulse', slug: 'userpulse-onboarding', planoSlug: 'interno-quark' } as const
export const ONBOARDING_SISTEMA = { nome: 'Painel UserPulse', slug: 'painel-userpulse', identificador: 'painel-userpulse' } as const

export type PlanoParaOnboarding = Pick<Plano, 'interno' | 'ativo' | 'permite_tours' | 'permite_jornadas' | 'limite_campanhas_ativas' | 'limite_tours_ativos' | 'limite_jornadas_ativas' | 'limite_eventos_mes' | 'limite_usuarios_admin'>

// Só o plano interno, ativo, sem nenhum limite e com tours/jornadas habilitados serve — nunca um plano comercial.
export function planoServeParaOnboarding(plano: PlanoParaOnboarding | null | undefined): boolean {
  return Boolean(plano)
    && plano!.interno === true && plano!.ativo === true
    && plano!.permite_tours === true && plano!.permite_jornadas === true
    && plano!.limite_campanhas_ativas === null && plano!.limite_tours_ativos === null && plano!.limite_jornadas_ativas === null
    && plano!.limite_eventos_mes === null && plano!.limite_usuarios_admin === null
}

// Dados fixos do tenant (sem trial/licença/Asaas; marca só aqui). Nada vem do body.
export function dadosTenantOnboarding(planoId: string) {
  return { nome: ONBOARDING_TENANT.nome, slug: ONBOARDING_TENANT.slug, plano_id: planoId, status: 'ACTIVE' as TenantStatus, onboarding_interno: true }
}

export function dadosSistemaOnboarding(tenantId: string) {
  return { tenant_id: tenantId, ...ONBOARDING_SISTEMA, ativo: true, central_ajuda: true }
}

class ProvisionamentoConflito extends Error {}

export async function provisionarOnboardingInterno(req: Request, res: Response) {
  try {
    const body = (req.body ?? {}) as TenantBody
    const adminValidado = await validarAdminInicial({ admin_nome: body.admin_nome, admin_email: body.admin_email, admin_password: body.admin_password })
    if (!adminValidado.ok) { res.status(400).json({ erro: adminValidado.erro }); return }
    if (!adminValidado.data) { res.status(400).json({ erro: 'admin_nome, admin_email e admin_password são obrigatórios.' }); return }
    const adminInicial = adminValidado.data

    const plano = await prisma.plano.findUnique({ where: { slug: ONBOARDING_TENANT.planoSlug } })
    if (!plano || !planoServeParaOnboarding(plano)) {
      res.status(422).json({ erro: 'O plano interno ilimitado (interno-quark) não existe ou não atende aos requisitos.' })
      return
    }

    const criado = await prisma.$transaction(async tx => {
      // Já existe tenant marcado ou com o slug fixo → nada é alterado. A corrida entre duas chamadas é fechada pelo
      // unique do slug (P2002 abaixo) — sem upsert.
      const existente = await tx.tenant.findFirst({
        where: { OR: [{ onboarding_interno: true }, { slug: ONBOARDING_TENANT.slug }] }, select: { id: true },
      })
      if (existente) throw new ProvisionamentoConflito()
      const tenant = await tx.tenant.create({ data: dadosTenantOnboarding(plano.id) })
      await tx.sistema.create({ data: dadosSistemaOnboarding(tenant.id) })
      await tx.adminUser.create({
        data: {
          nome: adminInicial.nome, email: adminInicial.email, password_hash: adminInicial.password_hash,
          role: 'ADMIN', tenant_id: tenant.id, ativo: true, senha_temporaria: true,
        },
      })
      return tx.tenant.findUniqueOrThrow({ where: { id: tenant.id }, include: { plano: true, _count: { select: { admins: true } } } })
    })
    res.status(201).json(criado)
  } catch (err) {
    if (err instanceof ProvisionamentoConflito) { res.status(409).json({ erro: 'O tenant de onboarding interno já foi provisionado.' }); return }
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const target = Array.isArray(err.meta?.target) ? (err.meta.target as string[]) : []
      if (target.includes('email')) { res.status(400).json({ erro: 'E-mail do administrador já cadastrado.' }); return }
      res.status(409).json({ erro: 'O tenant de onboarding interno já foi provisionado.' })
      return
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao provisionar o tenant de onboarding interno.' })
  }
}

export async function atualizar(req: Request, res: Response) {
  try {
    const id = req.params.id as string
    const validado = validarCamposTenant(req.body as TenantBody)
    if (!validado.ok) { res.status(400).json({ erro: validado.erro }); return }

    const existente = await prisma.tenant.findUnique({ where: { id } })
    if (!existente) { res.status(404).json({ erro: 'Tenant não encontrado.' }); return }
    // Tenant dedicado de onboarding interno: sem edição comercial (plano/slug/status/trial/licença). Só acessos e a flag de ambiente.
    if (existente.onboarding_interno) { res.status(403).json({ erro: MENSAGEM_TENANT_INTERNO }); return }

    if (validado.data.plano_id) {
      const plano = await prisma.plano.findUnique({ where: { id: validado.data.plano_id } })
      if (!plano) { res.status(400).json({ erro: 'Plano informado não existe.' }); return }
    }

    const atualizado = await prisma.tenant.update({
      where: { id },
      data: validado.data,
      include: { plano: true, _count: { select: { admins: true } } },
    })
    res.json(atualizado)
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      res.status(400).json({ erro: 'Slug já em uso.' })
      return
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao atualizar tenant.' })
  }
}

// ─── Gestão de acessos (usuários ADMIN/EDITOR/VIEWER de um cliente) ────────
// Painel Gestão SaaS é exclusivo do SUPER_ADMIN interno — estas rotas
// gerenciam os usuários DO CLIENTE (nunca o próprio super admin, nunca
// promovem alguém a SUPER_ADMIN). Sem checagem de motivoBloqueioEscrita/
// motivoBloqueioAtivacao de propósito: são ações administrativas do super
// admin sobre o cliente, sempre permitidas independente do status do
// tenant — suspender um tenant bloqueia o CLIENTE de escrever no próprio
// painel, não o super admin de geri-lo.

export async function listarAdmins(req: Request, res: Response) {
  try {
    const tenantId = req.params.id as string
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) { res.status(404).json({ erro: 'Tenant não encontrado.' }); return }

    const admins = await prisma.adminUser.findMany({
      where: { tenant_id: tenantId },
      select: SELECAO_ADMIN,
      orderBy: { criado_em: 'asc' },
    })
    res.json(admins)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao listar acessos do tenant.' })
  }
}

// Relê tenant e plano (com downgrade agendado) dentro do lock de capacidade.
async function checarCapacidadeSobLock(tx: Prisma.TransactionClient, tenantId: string): Promise<string | null> {
  return checarLimiteUsuariosAdmin(tenantId, await planoEfetivoSobLock(tx, tenantId), tx)
}

// Cria um novo acesso pro cliente — role escolhida pelo super admin (ADMIN,
// EDITOR ou VIEWER); substitui o antigo criar-admin (que só criava ADMIN).
export async function criarAcesso(req: Request, res: Response) {
  try {
    const tenantId = req.params.id as string
    const tenant = await prisma.tenant.findUnique({ where: { id: tenantId } })
    if (!tenant) { res.status(404).json({ erro: 'Tenant não encontrado.' }); return }

    const { nome, email, senha, role } = req.body as { nome?: string; email?: string; senha?: string; role?: string }
    if (!nome?.trim() || !email?.trim() || !senha) {
      res.status(400).json({ erro: 'nome, email e senha são obrigatórios.' })
      return
    }
    if (senha.length < 8) {
      res.status(400).json({ erro: 'senha precisa ter pelo menos 8 caracteres.' })
      return
    }
    const roleNormalizada = (role?.trim().toUpperCase() || '') as AdminRole
    if (!ROLES_ACESSO_CLIENTE.has(roleNormalizada)) {
      res.status(400).json({ erro: `role inválida. Valores aceitos: ${[...ROLES_ACESSO_CLIENTE].join(', ')}.` })
      return
    }

    const password_hash = await bcrypt.hash(senha, SALT_ROUNDS)
    const resultado = await comLockDeCapacidade(tenantId, async tx => {
      const limiteErro = await checarCapacidadeSobLock(tx, tenantId)
      if (limiteErro) return { limiteErro }
      const criado = await tx.adminUser.create({
        data: {
          nome: nome.trim(),
          email: email.trim().toLowerCase(),
          password_hash,
          role: roleNormalizada,
          tenant_id: tenantId,
          ativo: true,
          // Senha definida pelo super admin, não pelo próprio usuário —
          // troca obrigatória no primeiro login (ver POST /auth/trocar-senha).
          senha_temporaria: true,
        },
        select: SELECAO_ADMIN,
      })
      return { criado }
    })
    if ('limiteErro' in resultado) { res.status(400).json({ erro: resultado.limiteErro }); return }
    res.status(201).json(resultado.criado)
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      res.status(400).json({ erro: 'E-mail já cadastrado.' })
      return
    }
    console.error(err)
    res.status(500).json({ erro: 'Erro ao criar acesso.' })
  }
}

// Edita nome/role/ativo de um acesso já existente — nunca email nem
// tenant_id (não fazem parte do body lido/aceito aqui).
export async function atualizarAcesso(req: Request, res: Response) {
  try {
    const tenantId = req.params.id as string
    const adminId = req.params.adminId as string
    // findFirst com os dois filtros juntos — nunca revela se o adminId existe
    // em OUTRO tenant, sempre um 404 genérico de "não encontrado".
    const existente = await prisma.adminUser.findFirst({ where: { id: adminId, tenant_id: tenantId } })
    if (!existente) { res.status(404).json({ erro: 'Acesso não encontrado.' }); return }

    const { nome, role, ativo } = req.body as { nome?: string; role?: string; ativo?: boolean }
    const erroBooleanos = validarBooleanosEstritos(req.body, ['ativo'])
    if (erroBooleanos) return res.status(400).json({ erro: erroBooleanos })
    if (!nome?.trim()) { res.status(400).json({ erro: 'nome é obrigatório.' }); return }
    const roleNormalizada = (role?.trim().toUpperCase() || '') as AdminRole
    if (!ROLES_ACESSO_CLIENTE.has(roleNormalizada)) {
      res.status(400).json({ erro: `role inválida. Valores aceitos: ${[...ROLES_ACESSO_CLIENTE].join(', ')}.` })
      return
    }

    const dados = { nome: nome.trim(), role: roleNormalizada, ativo: ativo === true }
    if (!dados.ativo) {
      // Desativar (ou editar inativo) nunca consome vaga.
      res.json(await prisma.adminUser.update({ where: { id: adminId }, data: dados, select: SELECAO_ADMIN }))
      return
    }

    // Estado relido sob o lock: `existente` pode estar desatualizado. O FOR
    // UPDATE no acesso segura uma desativação concorrente, que não trava o tenant.
    const resultado = await comLockDeCapacidade(tenantId, async tx => {
      await tx.$queryRaw`SELECT id FROM admin_users WHERE id = ${adminId} AND tenant_id = ${tenantId} FOR UPDATE`
      const atual = await tx.adminUser.findFirst({ where: { id: adminId, tenant_id: tenantId } })
      if (!atual) return { status: 404, erro: 'Acesso não encontrado.' }
      if (!atual.ativo) {
        const limiteErro = await checarCapacidadeSobLock(tx, tenantId)
        if (limiteErro) return { status: 400, erro: limiteErro }
      }
      return { atualizado: await tx.adminUser.update({ where: { id: adminId }, data: dados, select: SELECAO_ADMIN }) }
    })
    if ('erro' in resultado) { res.status(resultado.status!).json({ erro: resultado.erro }); return }
    res.json(resultado.atualizado)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao atualizar acesso.' })
  }
}

// Dados de update do reset administrativo de senha — extraído só pra poder
// testar a invariante sem Prisma (ver adminTenants.test.ts): senha_temporaria
// sempre volta a true e senha_alterada_em SEMPRE é atualizada junto com o
// hash novo (correção de segurança pós-revisão — antes este campo não
// mudava aqui, deixando sessões JWT antigas do usuário resetado válidas
// mesmo depois do reset, ver comentário em requireAdminAuth.ts).
export function montarDadosResetSenhaAdministrativo(
  passwordHash: string,
  agora: Date = new Date()
): { password_hash: string; senha_temporaria: true; senha_alterada_em: Date } {
  return { password_hash: passwordHash, senha_temporaria: true, senha_alterada_em: agora }
}

// Senha temporária definida pelo super admin — nunca envia e-mail (fora de
// escopo), o aviso de "repassar manualmente" é só texto fixo no frontend.
export async function resetarSenha(req: Request, res: Response) {
  try {
    const tenantId = req.params.id as string
    const adminId = req.params.adminId as string
    const existente = await prisma.adminUser.findFirst({ where: { id: adminId, tenant_id: tenantId } })
    if (!existente) { res.status(404).json({ erro: 'Acesso não encontrado.' }); return }

    const { nova_senha } = req.body as { nova_senha?: string }
    if (!nova_senha || nova_senha.length < 8) {
      res.status(400).json({ erro: 'nova_senha precisa ter pelo menos 8 caracteres.' })
      return
    }

    const password_hash = await bcrypt.hash(nova_senha, SALT_ROUNDS)
    // Não exige senha forte pra nova_senha (só 8 caracteres) de propósito —
    // é temporária, o próprio usuário troca de novo no primeiro login e SÓ
    // ENTÃO passa pela regra forte (ver motivoSenhaFraca em auth.ts).
    const atualizado = await prisma.adminUser.update({
      where: { id: adminId },
      data: montarDadosResetSenhaAdministrativo(password_hash),
      select: SELECAO_ADMIN,
    })
    res.json(atualizado)
  } catch (err) {
    console.error(err)
    res.status(500).json({ erro: 'Erro ao redefinir senha.' })
  }
}
