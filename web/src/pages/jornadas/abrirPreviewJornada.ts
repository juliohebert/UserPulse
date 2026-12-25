import { post } from '../../services/api'
import type { JornadaPreviewTokenResposta } from '../../types'
import { urlComTokenPreviewJornada, validarUrlPreviewJornada } from './jornadaForm.utils'

interface OpcoesPreview {
  jornadaId: string
  dominios: string[]
  setErro: (mensagem: string | null) => void
  setGerando: (gerando: boolean) => void
}

// Fluxo único do preview hospedado (Form e listagem). O chamador valida o que é só dele (ID, alterações não salvas).
// A aba about:blank abre de forma síncrona (antes de qualquer await) para não ser bloqueada; o token só é
// usado no redirecionamento — nunca é guardado em estado nem logado.
export async function abrirPreviewJornada({ jornadaId, dominios, setErro, setGerando }: OpcoesPreview): Promise<void> {
  const alvo = window.prompt('URL da aplicação onde o widget está instalado:')
  if (!alvo) return
  const validacao = validarUrlPreviewJornada(alvo, dominios)
  if ('erro' in validacao) {
    setErro(validacao.erro)
    return
  }
  const abaPreview = window.open('about:blank', '_blank')
  if (!abaPreview) {
    setErro('O navegador bloqueou a nova aba. Permita pop-ups para o UserPulse e tente novamente.')
    return
  }
  abaPreview.opener = null
  abaPreview.document.title = 'Preparando preview da Jornada...'
  setGerando(true)
  setErro(null)
  try {
    const resposta = await post<JornadaPreviewTokenResposta>(`/jornadas/${jornadaId}/preview-token`, {})
    abaPreview.location.replace(urlComTokenPreviewJornada(validacao.url, resposta.token).toString())
  } catch (e) {
    abaPreview.close()
    setErro(e instanceof Error ? e.message : 'Não foi possível iniciar o teste da Jornada.')
  } finally {
    setGerando(false)
  }
}
