import { HttpError } from '../services/api'

// Só o conflito de versão (CONS-02). Outros 409 (ex.: troca de sistema da jornada) seguem como erro comum.
export function ehEdicaoConcorrente(erro: unknown): erro is HttpError {
  return erro instanceof HttpError && erro.status === 409 && erro.codigo === 'EDICAO_CONCORRENTE'
}
