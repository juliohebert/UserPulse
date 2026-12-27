import { useEffect, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { get, post } from '../../services/api'
import type { AutorizacaoPreviaResposta, Sistema } from '../../types'
import { Select } from '../../components/ui/Select'
import { useAutorizacaoPrevia } from '../../hooks/useAutorizacaoPrevia'
import { avisoGravadorAberto, prepararAberturaTour } from '../../utils/autorizacaoPrevia'
import { useRetornoLista } from '../../hooks/useMemoriaLista'

interface GravadorForm {
  titulo: string
  descricao: string
  sistemaId: string
  urlInicial: string
  prioridade: string
}

const EMPTY: GravadorForm = {
  titulo: '', descricao: '', sistemaId: '', urlInicial: '', prioridade: '0',
}

const field = 'w-full h-11 rounded-lg border border-[#ced0d4] bg-white px-3 text-body-md text-on-surface outline-none transition-colors focus:border-2 focus:border-primary'
const card = 'w-full bg-surface p-6 rounded-3xl border border-outline-variant'

// ─── Gravador de fluxo (MVP) ────────────────────────────────────────────────
// Esta tela só pede a autorização de gravação e abre numa nova aba — toda a gravação
// em si (barra flutuante, captura de cliques/campos, geração do JSON) roda
// dentro do widget.js na página real do sistema integrado. Isso evita
// depender de extensão de navegador ou de comunicação entre abas: ao
// finalizar, o próprio widget mostra o JSON pronto pra copiar/baixar, e o
// usuário importa pela tela de Tours Guiados (Importar JSON), sem nenhuma
// mudança no backend/importador existente.
export function TourGravador() {
  const navigate = useNavigate()
  const retornoLista = useRetornoLista()
  const [form, setForm] = useState<GravadorForm>(EMPTY)
  const [error, setError] = useState<string | null>(null)
  const [aviso, setAviso] = useState<string | null>(null)
  const [sistemas, setSistemas] = useState<Sistema[] | null>(null)
  const { abrir, abrindo } = useAutorizacaoPrevia()

  const set = (key: keyof GravadorForm, value: string) => setForm(prev => ({ ...prev, [key]: value }))

  useEffect(() => {
    let ativo = true
    get<Sistema[]>('/sistemas?ativo=true')
      .then(lista => { if (ativo) setSistemas(lista) })
      .catch(() => { if (ativo) setError('Não foi possível carregar os sistemas. Atualize a página.') })
    return () => { ativo = false }
  }, [])

  const iniciarGravacao = async () => {
    setError(null)
    setAviso(null)
    if (!form.titulo.trim() || !form.sistemaId) {
      setError('Informe ao menos o título e o sistema antes de iniciar a gravação.')
      return
    }
    if (!form.urlInicial.trim()) {
      setError('Informe a URL inicial (a página real onde o fluxo começa).')
      return
    }
    const preparo = prepararAberturaTour(
      {
        modo: 'gravador',
        titulo: form.titulo,
        descricao: form.descricao,
        prioridade: Number(form.prioridade || 0),
        passos: [],
      },
      form.urlInicial,
      sistemas?.find(sistema => sistema.id === form.sistemaId),
      corpo => post<AutorizacaoPreviaResposta>('/tours/autorizacao', corpo),
    )
    if ('erro' in preparo) { setError(preparo.erro); return }
    const resultado = await abrir(preparo)
    if (resultado.status === 'erro') setError(resultado.mensagem)
    if (resultado.status === 'aberto') setAviso(avisoGravadorAberto(resultado.expira_em))
  }

  return (
    <div className="relative">
      <div className="px-4 lg:px-margin-desktop py-5">
        <h2 className="text-title-lg font-bold text-on-surface">Gravador de Fluxo (MVP)</h2>
        <p className="text-body-md text-on-surface-variant mt-0.5">
          Grave um fluxo navegando pelo sistema real e gere um tour para ativar a exibição autônoma ou usar como etapa de uma jornada.
        </p>
      </div>

      <section className="w-full px-4 lg:px-margin-desktop pt-0 pb-5 max-w-[1400px] space-y-4">
        <div className={card}>
          <div className="flex items-center justify-between gap-3 mb-4">
            <div className="flex items-center gap-3">
              <span className="p-1.5 bg-primary-fixed rounded-lg text-primary material-symbols-outlined text-[20px]">radio_button_checked</span>
              <div>
                <h3 className="text-title-lg font-bold text-on-surface">Como funciona</h3>
              </div>
            </div>
            <button
              onClick={() => navigate('/tours/guia', retornoLista)}
              className="flex items-center gap-1 text-label-sm font-semibold text-primary hover:underline shrink-0"
            >
              Ver guia completo
              <span className="material-symbols-outlined text-[16px]">open_in_new</span>
            </button>
          </div>
          <ol className="space-y-2 text-body-md text-on-surface-variant list-decimal list-inside">
            <li>Preencha os dados abaixo e clique em "Iniciar gravação" — abre a URL informada numa nova aba, já em modo de gravação.</li>
            <li>Na aba aberta, uma barra flutuante "Gravando Tour" aparece. Navegue e interaja normalmente com o sistema (clique em botões/links, preencha campos, selecione opções).</li>
            <li>Use "Pausar/Continuar" para ignorar temporariamente suas próprias interações, e "Desfazer último passo" se capturar algo por engano.</li>
            <li>Clique em "Finalizar" — o widget mostra o JSON gerado, com botões para copiar ou baixar.</li>
            <li>Volte para <button onClick={() => navigate('/tours', retornoLista)} className="underline hover:text-primary">Tours Guiados</button> e use "Importar JSON" para criar o tour, revisando título, descrição e seletores antes de ativar a exibição autônoma ou usar em uma jornada.</li>
          </ol>
        </div>

        <div className={card}>
          <div className="flex items-center gap-3 mb-4">
            <span className="p-1.5 bg-tertiary/10 rounded-lg text-tertiary material-symbols-outlined text-[20px]">privacy_tip</span>
            <h3 className="text-title-lg font-bold text-on-surface">Privacidade</h3>
          </div>
          <ul className="space-y-1.5 text-body-md text-on-surface-variant list-disc list-inside">
            <li>Nenhum valor digitado é capturado — só a interação (clique/preenchimento) e o seletor do elemento.</li>
            <li>Campos identificados como senha, CPF, e-mail, telefone ou cartão são ignorados automaticamente.</li>
            <li>Nenhuma captura de tela é feita em nenhum momento.</li>
          </ul>
        </div>

        <form onSubmit={e => { e.preventDefault(); void iniciarGravacao() }} className={card}>
          <div className="flex items-center gap-3 mb-4">
            <span className="p-1.5 bg-secondary-fixed rounded-lg text-secondary material-symbols-outlined text-[20px]">tune</span>
            <h3 className="text-title-lg font-bold text-on-surface">Dados do tour</h3>
          </div>
          <div className="space-y-4 max-w-2xl">
            <div>
              <label className="block text-label-md text-on-surface-variant mb-1.5">
                Título do Tour <span className="text-error">*</span>
              </label>
              <input
                value={form.titulo}
                onChange={e => set('titulo', e.target.value)}
                placeholder="Ex: Como criar um agendamento"
                className={field}
              />
            </div>
            <div>
              <label className="block text-label-md text-on-surface-variant mb-1.5">Descrição</label>
              <textarea
                rows={2}
                value={form.descricao}
                onChange={e => set('descricao', e.target.value)}
                placeholder="Para que serve este tour?"
                className={`${field} resize-none`}
              />
            </div>
            <div>
              <label className="block text-label-md text-on-surface-variant mb-1.5">
                Sistema <span className="text-error">*</span>
              </label>
              <Select
                ariaLabel="Sistema"
                value={form.sistemaId}
                onChange={id => setForm(prev => ({
                  ...prev,
                  sistemaId: id,
                  urlInicial: prev.urlInicial || (sistemas?.find(s => s.id === id)?.url_base ?? ''),
                }))}
                disabled={sistemas === null}
                placeholder={sistemas === null ? 'Carregando…' : 'Escolha o sistema'}
                options={(sistemas ?? []).map(s => ({ value: s.id, label: s.nome }))}
              />
              {sistemas?.length === 0 && (
                <p className="text-[11px] text-error mt-1">Cadastre um sistema ativo, com URL base ou domínios, em Sistemas.</p>
              )}
            </div>
            <div>
              <label className="block text-label-md text-on-surface-variant mb-1.5">
                URL inicial <span className="text-error">*</span>
              </label>
              <input
                value={form.urlInicial}
                onChange={e => set('urlInicial', e.target.value)}
                placeholder="https://meusistema.com/app/agenda"
                className={`${field} font-mono text-[13px]`}
              />
              <p className="text-[11px] text-on-surface-variant mt-1">
                A página real onde o fluxo começa: endereço cadastrado no sistema escolhido, com o widget informando a
                public_key e o identificador dele no init().
              </p>
            </div>
            <div className="max-w-[160px]">
              <label className="block text-label-md text-on-surface-variant mb-1.5">Prioridade</label>
              <input
                type="number"
                min={0}
                step={1}
                value={form.prioridade}
                onChange={e => set('prioridade', e.target.value)}
                className={field}
              />
            </div>
          </div>

          {error && (
            <div className="mt-4 p-3 bg-error-container text-on-error-container rounded-xl text-body-md flex items-center gap-2">
              <span className="material-symbols-outlined text-[18px]">error</span>
              {error}
            </div>
          )}

          {aviso && (
            <div role="status" className="mt-4 p-3 bg-tertiary/10 rounded-xl text-body-md text-tertiary flex items-start gap-2">
              <span className="material-symbols-outlined text-[18px] shrink-0 mt-0.5">check_circle</span>
              <span>{aviso}</span>
            </div>
          )}

          <div className="flex justify-end mt-5">
            <button
              type="submit"
              disabled={abrindo || sistemas === null}
              className="px-5 py-2 bg-primary text-on-primary rounded-xl text-label-md font-bold shadow-md hover:opacity-90 transition-all active:scale-95 disabled:opacity-50"
            >
              {abrindo ? 'Autorizando…' : 'Iniciar gravação'}
            </button>
          </div>
        </form>
      </section>
    </div>
  )
}
