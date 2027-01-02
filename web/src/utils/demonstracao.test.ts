import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ctaDemonstracao, demoDaBusca } from './demonstracao'
import { PAGINAS_CONTEUDO } from '../data/paginasPublicas'

test('cada página pública abre a demonstração do próprio assunto', () => {
  const porDemo: Record<string, string[]> = {}
  for (const { slug } of PAGINAS_CONTEUDO) {
    const demo = new URL(ctaDemonstracao(slug).para, 'https://exemplo.com').searchParams.get('demo')!
    ;(porDemo[demo] ??= []).push(slug)
  }
  for (const lista of Object.values(porDemo)) lista.sort()
  assert.deepEqual(porDemo, {
    campanha: ['campanhas-in-app'],
    nps: ['como-coletar-feedback-in-app', 'como-medir-satisfacao-no-software', 'feedback'],
    tour: ['criar-tours-sem-codigo', 'tours-guiados'],
    jornada: ['central-de-ajuda', 'jornadas', 'onboarding-de-usuarios', 'onboarding-saas', 'reduzir-chamados-de-suporte'],
  })
})

test('página sem mapeamento cai em campanha', () => {
  for (const slug of ['outra', 'toString', '__proto__']) assert.deepEqual(ctaDemonstracao(slug), { para: '/apresentacao?demo=campanha#demonstracao', texto: 'Ver demonstração de campanha' })
})

test('parâmetro ausente ou inválido mantém a aba padrão', () => {
  for (const valor of [null, '', 'x', 'NPS', 'toString']) assert.equal(demoDaBusca(valor), 'campanha')
  assert.equal(demoDaBusca('nps'), 'nps')
  assert.equal(demoDaBusca('confirmacao'), 'confirmacao')
})
