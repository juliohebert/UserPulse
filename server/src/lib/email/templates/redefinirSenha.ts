import type { EmailMessage } from '../EmailProvider'
import { montarLayoutEmail } from './layout'

// Dados sempre já resolvidos pelo chamador (nunca lidos de novo aqui) —
// mesma convenção de boasVindas.ts. urlRedefinicao já vem pronta (com o
// token na query string), o template nunca monta a URL sozinho.
export interface DadosRedefinicaoSenha {
  nomeResponsavel: string
  urlRedefinicao: string
  validadeMinutos: number
}

// Sem travessão/em dash em nenhum texto (regra explícita da tarefa) — só
// vírgula e ponto final. Nunca inclui o token cru fora da URL (não repete o
// valor em nenhum outro lugar do corpo).
export function montarEmailRedefinicaoSenha(destinatario: string, dados: DadosRedefinicaoSenha): EmailMessage {
  const subject = 'Redefinir sua senha do UserPulse'

  const text = [
    `Olá, ${dados.nomeResponsavel}.`,
    '',
    'Recebemos uma solicitação para redefinir a senha da sua conta no UserPulse.',
    '',
    `Este link é válido por ${dados.validadeMinutos} minutos. Depois disso, você precisa solicitar um novo.`,
    '',
    `Redefinir minha senha: ${dados.urlRedefinicao}`,
    '',
    'Se você não solicitou essa alteração, pode ignorar este e-mail com segurança. Sua senha continua a mesma.',
  ].join('\n')

  const html = montarLayoutEmail({
    titulo: 'Redefina sua senha',
    saudacao: `Olá, ${dados.nomeResponsavel}.`,
    paragrafos: ['Recebemos uma solicitação para redefinir a senha da sua conta no UserPulse.'],
    cta: { rotulo: 'Redefinir minha senha', url: dados.urlRedefinicao },
    destaque: {
      titulo: `Este link é válido por ${dados.validadeMinutos} minutos.`,
      texto: 'Depois disso, você precisa solicitar um novo.',
    },
    aviso: 'Se você não solicitou essa alteração, pode ignorar este e-mail com segurança. Sua senha continua a mesma.',
  })

  return { to: destinatario, subject, html, text }
}
