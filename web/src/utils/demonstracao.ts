// Liga cada página pública à demonstração de /apresentacao que corresponde ao assunto dela.
const DEMOS_VALIDAS = ['campanha', 'confirmacao', 'nps', 'tour', 'jornada'] as const

export type DemoId = (typeof DEMOS_VALIDAS)[number]

const DEMO_POR_SLUG: Record<string, DemoId> = {
  'campanhas-in-app': 'campanha',
  'feedback': 'nps',
  'como-coletar-feedback-in-app': 'nps',
  'como-medir-satisfacao-no-software': 'nps',
  'tours-guiados': 'tour',
  'criar-tours-sem-codigo': 'tour',
  'onboarding-de-usuarios': 'jornada',
  'onboarding-saas': 'jornada',
  'jornadas': 'jornada',
  'central-de-ajuda': 'jornada',
  'reduzir-chamados-de-suporte': 'jornada',
}

const NOMES: Record<DemoId, string> = {
  campanha: 'campanha', confirmacao: 'confirmação', nps: 'NPS', tour: 'tour', jornada: 'jornada',
}

// Parâmetro ausente ou desconhecido mantém a aba padrão.
export const demoDaBusca = (valor: string | null): DemoId => DEMOS_VALIDAS.find(id => id === valor) ?? 'campanha'

export function ctaDemonstracao(slug: string) {
  const demo = Object.prototype.hasOwnProperty.call(DEMO_POR_SLUG, slug) ? DEMO_POR_SLUG[slug] : 'campanha'
  return { para: `/apresentacao?demo=${demo}#demonstracao`, texto: `Ver demonstração de ${NOMES[demo]}` }
}
