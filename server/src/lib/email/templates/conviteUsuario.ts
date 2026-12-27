import type { EmailMessage } from '../EmailProvider'
import { montarLayoutEmail } from './layout'

// Dados sempre já resolvidos pelo chamador (nunca lidos de novo aqui) —
// mesma convenção de redefinirSenha.ts/boasVindas.ts. urlConvite já vem
// pronta (com o token na query string), o template nunca monta a URL
// sozinho e nunca repete o token cru fora dela.
export interface DadosConviteUsuario {
  tenantNome: string
  convidadoPorNome: string
  urlConvite: string
  validadeDias: number
}

// Sem travessão/em dash em nenhum texto (mesma regra de redefinirSenha.ts) —
// só vírgula e ponto final.
export function montarEmailConviteUsuario(destinatario: string, dados: DadosConviteUsuario): EmailMessage {
  const subject = `Convite para acessar o UserPulse (${dados.tenantNome})`

  const text = [
    `Olá.`,
    '',
    `${dados.convidadoPorNome} convidou você para acessar o UserPulse da equipe ${dados.tenantNome}.`,
    '',
    `Este link é válido por ${dados.validadeDias} dias. Depois disso, peça um novo convite.`,
    '',
    `Aceitar convite: ${dados.urlConvite}`,
    '',
    'Se você não esperava este convite, pode ignorar este e-mail com segurança.',
  ].join('\n')

  const html = montarLayoutEmail({
    titulo: 'Você foi convidado',
    saudacao: 'Olá.',
    paragrafos: [`${dados.convidadoPorNome} convidou você para acessar o UserPulse da equipe ${dados.tenantNome}.`],
    cta: { rotulo: 'Aceitar convite', url: dados.urlConvite },
    destaque: {
      titulo: `Este link é válido por ${dados.validadeDias} dias.`,
      texto: 'Depois disso, peça um novo convite.',
    },
    aviso: 'Se você não esperava este convite, pode ignorar este e-mail com segurança.',
  })

  return { to: destinatario, subject, html, text }
}
