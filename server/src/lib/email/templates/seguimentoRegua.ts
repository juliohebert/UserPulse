import type { EmailMessage } from '../EmailProvider'
import { montarLayoutEmail } from './layout'

// REG-06B — diz O QUE foi avaliado (título público) e ONDE (nome do sistema); sem nome da pessoa, nota, comentário ou
// identificador. Precisa ser determinístico: a retentativa reusa a Idempotency-Key e o provider recusa a mesma chave com
// corpo diferente.
export interface DadosSeguimentoRegua {
  mensagem: string // texto simples da regra (snapshot da entrega)
  sistemaNome?: string | null
  campanhaTitulo?: string | null
  urlResposta: string
  urlSair: string
}

const AVISO = 'Você recebeu este e-mail porque autorizou contato sobre o seu feedback.'
const SAIR = 'Não quero mais receber estes e-mails'

// Cadastro do tenant em uma linha (vai também no assunto); vazio vira ausente.
const umaLinha = (v?: string | null) => v?.replace(/[\p{Cc}\s]+/gu, ' ').trim() || null

export function montarEmailSeguimentoRegua(destinatario: string, dados: DadosSeguimentoRegua): EmailMessage {
  const sistema = umaLinha(dados.sistemaNome)
  const avaliado = umaLinha(dados.campanhaTitulo)
  const subject = sistema ? `Sobre a sua avaliação no ${sistema}` : 'Sobre o seu feedback'
  const contexto = avaliado
    ? `Você avaliou “${avaliado}”${sistema ? ` no ${sistema}` : ''}.`
    : sistema ? `Você enviou uma avaliação no ${sistema}.` : null
  const paragrafos = contexto ? [contexto, dados.mensagem] : [dados.mensagem]
  const text = [
    'Olá.', '', ...paragrafos.flatMap(p => [p, '']), `Responder: ${dados.urlResposta}`, '', AVISO, `${SAIR}: ${dados.urlSair}`,
    '', 'Enviado pela plataforma UserPulse.',
  ].join('\n')
  const html = montarLayoutEmail({
    titulo: subject,
    marca: sistema ?? 'UserPulse',
    logoPlataforma: sistema ? 'via' : 'marca',
    saudacao: 'Olá.',
    paragrafos,
    cta: { rotulo: 'Responder', url: dados.urlResposta },
    aviso: AVISO,
    linkSecundario: { rotulo: SAIR, url: dados.urlSair },
  })
  return { to: destinatario, subject, html, text }
}
