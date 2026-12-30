import type { EmailMessage } from '../EmailProvider'
import { montarLayoutEmail } from './layout'

// REG-06B — neutro de propósito: sem nome, nota, comentário ou identificador. Precisa ser determinístico: a retentativa
// reusa a Idempotency-Key e o provider recusa a mesma chave com corpo diferente.
export interface DadosSeguimentoRegua {
  mensagem: string // texto simples da regra (snapshot da entrega)
  urlResposta: string
  urlSair: string
}

const AVISO = 'Você recebeu este e-mail porque autorizou contato sobre o seu feedback.'
const SAIR = 'Não quero mais receber estes e-mails'

export function montarEmailSeguimentoRegua(destinatario: string, dados: DadosSeguimentoRegua): EmailMessage {
  const subject = 'Sobre o seu feedback'
  const text = ['Olá.', '', dados.mensagem, '', `Responder: ${dados.urlResposta}`, '', AVISO, `${SAIR}: ${dados.urlSair}`].join('\n')
  const html = montarLayoutEmail({
    titulo: subject,
    saudacao: 'Olá.',
    paragrafos: [dados.mensagem],
    cta: { rotulo: 'Responder', url: dados.urlResposta },
    aviso: AVISO,
    linkSecundario: { rotulo: SAIR, url: dados.urlSair },
  })
  return { to: destinatario, subject, html, text }
}
