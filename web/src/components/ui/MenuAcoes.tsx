import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { createPortal } from 'react-dom'
import { Tooltip } from './Tooltip'
import { ICONE_CONTIDO } from './iconeContido'

const MARGEM = 8

export type ItemMenuAcoes = {
  label: string
  icon: string
  onSelect: () => void
  disabled?: boolean
  carregando?: boolean
  perigo?: boolean
}

// Menu "⋮" de ações de linha: portal no body com posição fixed, para não ser
// cortado pelo overflow da tabela. Cliques e teclas não chegam à linha.
export function MenuAcoes({ ariaLabel, itens }: { ariaLabel: string; itens: ItemMenuAcoes[] }) {
  const [aberto, setAberto] = useState(false)
  const id = useId()
  const gatilhoRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  // O menu fecha ao escolher um item; o andamento da ação aparece no gatilho.
  const carregando = itens.some(item => item.carregando)

  const habilitados = () => Array.from(menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not(:disabled)') ?? [])

  function fecharDevolvendoFoco() {
    setAberto(false)
    gatilhoRef.current?.focus({ preventScroll: true })
  }

  useLayoutEffect(() => {
    const menu = menuRef.current
    const gatilho = gatilhoRef.current
    if (!aberto || !menu || !gatilho) return
    const rect = gatilho.getBoundingClientRect()
    const { offsetWidth: largura, offsetHeight: altura } = menu
    const maxLeft = document.documentElement.clientWidth - largura - MARGEM
    const abaixo = rect.bottom + 4
    const top = abaixo + altura <= window.innerHeight - MARGEM ? abaixo : rect.top - altura - 4
    menu.style.left = `${Math.max(MARGEM, Math.min(rect.right - largura, maxLeft))}px`
    menu.style.top = `${Math.max(MARGEM, top)}px`
    habilitados()[0]?.focus({ preventScroll: true })
  }, [aberto])

  useEffect(() => {
    if (!aberto) return
    const dentro = (alvo: EventTarget | null) => !!menuRef.current?.contains(alvo as Node)
    const fechar = () => setAberto(false)
    const onPointerDown = (e: PointerEvent) => {
      if (!dentro(e.target) && !gatilhoRef.current?.contains(e.target as Node)) fechar()
    }
    const onScroll = (e: Event) => { if (!dentro(e.target)) fechar() }
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') fecharDevolvendoFoco() }
    document.addEventListener('pointerdown', onPointerDown, true)
    document.addEventListener('keydown', onKeyDown)
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', fechar)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true)
      document.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('resize', fechar)
    }
  }, [aberto])

  function navegar(e: ReactKeyboardEvent) {
    // Sem preventDefault: o foco volta ao gatilho e o Tab segue a partir dele.
    if (e.key === 'Tab') return fecharDevolvendoFoco()
    const opcoes = habilitados()
    const atual = opcoes.indexOf(document.activeElement as HTMLButtonElement)
    const destino = e.key === 'ArrowDown' ? (atual + 1) % opcoes.length
      : e.key === 'ArrowUp' ? (atual <= 0 ? opcoes.length : atual) - 1
      : e.key === 'Home' ? 0
      : e.key === 'End' ? opcoes.length - 1
      : null
    if (destino === null) return
    e.preventDefault()
    opcoes[destino]?.focus()
  }

  return (
    <span
      className="inline-flex"
      onClick={e => e.stopPropagation()}
      onKeyDown={e => {
        // O stopPropagation impede o listener do document; o Escape é tratado aqui.
        e.stopPropagation()
        if (aberto && e.key === 'Escape') fecharDevolvendoFoco()
      }}
    >
      <Tooltip label="Mais ações">
        <button
          ref={gatilhoRef}
          type="button"
          onClick={() => setAberto(v => !v)}
          aria-label={ariaLabel}
          aria-haspopup="menu"
          aria-expanded={aberto}
          aria-controls={aberto ? id : undefined}
          aria-busy={carregando}
          className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-on-surface-variant transition-colors hover:bg-surface-container-high"
        >
          <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] ${carregando ? 'animate-spin' : ''}`}>
            {carregando ? 'progress_activity' : 'more_vert'}
          </span>
        </button>
      </Tooltip>
      {aberto && createPortal(
        <div
          ref={menuRef}
          id={id}
          role="menu"
          aria-label={ariaLabel}
          onKeyDown={navegar}
          className="fixed left-0 top-0 z-[100] max-h-[calc(100dvh-16px)] w-64 max-w-[calc(100vw-16px)] overflow-y-auto rounded-2xl border border-outline-variant bg-surface-container-lowest p-2 shadow-panel"
        >
          {itens.map(item => (
            <button
              key={item.label}
              type="button"
              role="menuitem"
              tabIndex={-1}
              disabled={item.disabled}
              onClick={() => { fecharDevolvendoFoco(); item.onSelect() }}
              className={`flex w-full items-center gap-2 rounded-xl px-3 py-2.5 text-left text-body-md transition-colors disabled:opacity-40 ${
                item.perigo
                  ? 'text-error hover:bg-error-container focus:bg-error-container'
                  : 'text-on-surface hover:bg-surface-container-low focus:bg-surface-container-low'
              }`}
            >
              <span aria-hidden="true" className={`${ICONE_CONTIDO} text-[18px] ${item.carregando ? 'animate-spin' : ''}`}>
                {item.carregando ? 'progress_activity' : item.icon}
              </span>
              {item.label}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </span>
  )
}
