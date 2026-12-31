import { useEffect } from 'react'
import { urlCanonica, type PaginaPublica } from '../data/paginasPublicas'

function obter<T extends 'meta' | 'link'>(tag: T, atributo: string, valor: string) {
  const existente = document.head.querySelector<HTMLElementTagNameMap[T]>(`${tag}[${atributo}="${valor}"]`)
  if (existente) return existente
  const novo = document.createElement(tag)
  novo.setAttribute(atributo, valor)
  return document.head.appendChild(novo)
}

// Ao sair, remove description/canonical e as tags do site (inclusive os do prerender) para não vazarem às telas privadas.
export function useMetadadosPublicos(pagina: PaginaPublica | undefined) {
  useEffect(() => {
    document.title = pagina?.titulo ?? 'Página não encontrada | UserPulse'
    const descricao = obter('meta', 'name', 'description')
    const canonico = obter('link', 'rel', 'canonical')
    const remover = () => {
      descricao.remove()
      canonico.remove()
      document.head.querySelectorAll('[data-seo-site]').forEach(tag => tag.remove())
    }
    if (pagina) {
      descricao.content = pagina.descricao
      canonico.href = urlCanonica(pagina)
    } else remover()
    return () => { document.title = 'UserPulse'; remover() }
  }, [pagina])
}
