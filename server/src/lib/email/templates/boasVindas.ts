import type { EmailMessage } from '../EmailProvider'
import { montarLayoutEmail } from './layout'

// Dados que o template precisa — sempre valores já resolvidos pelo chamador
// (nunca lidos de novo aqui, nunca uma segunda fonte de verdade sobre plano/
// trial). Mesma convenção de "backend decide, template só formata" do resto
// do cadastro público (ver auth.ts).
export interface DadosBoasVindas {
  nomeResponsavel: string
  diasTrial: number
  limiteCampanhas: number | null
  limiteTours: number | null
  limiteJornadas: number | null
  urlProduto: string
}

function contagem(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`
}

function beneficiosTexto(dados: DadosBoasVindas): string[] {
  const itens: string[] = []
  itens.push(dados.limiteCampanhas != null ? `Até ${contagem(dados.limiteCampanhas, 'campanha', 'campanhas')} ativas` : 'Campanhas ilimitadas')
  itens.push(dados.limiteTours != null ? `${contagem(dados.limiteTours, 'tour guiado', 'tours guiados')} ativo(s)` : 'Tours guiados ilimitados')
  itens.push(dados.limiteJornadas != null ? `${contagem(dados.limiteJornadas, 'jornada', 'jornadas')} ativa(s)` : 'Jornadas ilimitadas')
  return itens
}

// Sem travessão/em dash em nenhum texto (regra explícita da tarefa) — só
// vírgula e ponto final.
export function montarEmailBoasVindas(destinatario: string, dados: DadosBoasVindas): EmailMessage {
  const subject = 'Bem-vindo ao UserPulse'
  const beneficios = beneficiosTexto(dados)

  const text = [
    `Olá, ${dados.nomeResponsavel}.`,
    '',
    'Bem-vindo ao UserPulse. Você já pode criar campanhas, tours guiados e jornadas dentro do seu produto, sem instalar nada além do widget.',
    '',
    `Seu teste grátis começou e vale por ${contagem(dados.diasTrial, 'dia', 'dias')}. Durante esse período você pode explorar:`,
    ...beneficios.map(b => `- ${b}`),
    '',
    `Acesse o UserPulse: ${dados.urlProduto}`,
  ].join('\n')

  const html = montarLayoutEmail({
    titulo: 'Bem-vindo ao UserPulse',
    saudacao: `Olá, ${dados.nomeResponsavel}.`,
    paragrafos: ['Você já pode criar campanhas, tours guiados e jornadas dentro do seu produto, sem instalar nada além do widget.'],
    cta: { rotulo: 'Acessar o UserPulse', url: dados.urlProduto },
    destaque: {
      titulo: `Seu teste grátis começou e vale por ${contagem(dados.diasTrial, 'dia', 'dias')}.`,
      texto: 'Durante esse período você pode explorar:',
      itens: beneficios,
    },
  })

  return { to: destinatario, subject, html, text }
}
