import { createPortal } from 'react-dom'
import { cloneElement, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import type { ReactElement } from 'react'

const MARGEM = 8

// Tooltip compartilhado: portal no body (não é cortado por tabela/modal/header),
// acima do gatilho ou abaixo quando não cabe, sempre dentro da viewport. Só
// observa o gatilho: nunca cancela nem interrompe eventos do filho.
export function Tooltip({
  label,
  children,
  // Ajuda sem ação: clique/toque abre e fecha. Sem isto, o clique só fecha e o
  // toque nunca abre (a ação do filho dispara no primeiro tap).
  toggleOnClick = false,
  // Substitui o layout do wrapper (ex.: esconder junto com um filho responsivo).
  className = 'inline-flex',
  tooltipClassName = 'w-max max-w-[min(280px,calc(100vw-16px))]',
}: {
  label: string
  children: ReactElement<{ 'aria-describedby'?: string }>
  toggleOnClick?: boolean
  className?: string
  tooltipClassName?: string
}) {
  const [open, setOpen] = useState(false)
  const id = useId()
  const ref = useRef<HTMLSpanElement>(null)
  const tooltipRef = useRef<HTMLSpanElement>(null)
  const frame = useRef(0)

  const fechar = () => {
    cancelAnimationFrame(frame.current)
    setOpen(false)
  }

  useEffect(() => () => cancelAnimationFrame(frame.current), [])

  useLayoutEffect(() => {
    const balao = tooltipRef.current
    const alvo = ref.current?.firstElementChild
    if (!open || !balao || !alvo) return
    const rect = alvo.getBoundingClientRect()
    const { offsetWidth: largura, offsetHeight: altura } = balao
    const maxLeft = document.documentElement.clientWidth - largura - MARGEM
    const acima = rect.top - altura - MARGEM
    balao.style.left = `${Math.max(MARGEM, Math.min(rect.left + rect.width / 2 - largura / 2, maxLeft))}px`
    balao.style.top = `${acima >= MARGEM ? acima : rect.bottom + MARGEM}px`
  }, [open, label])

  // Listeners só enquanto aberto.
  useEffect(() => {
    if (!open) return
    const fecharAberto = () => setOpen(false)
    const onKeyDown = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const onPointerDown = (e: PointerEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('keydown', onKeyDown)
    document.addEventListener('pointerdown', onPointerDown, true)
    window.addEventListener('scroll', fecharAberto, true)
    window.addEventListener('resize', fecharAberto)
    return () => {
      document.removeEventListener('keydown', onKeyDown)
      document.removeEventListener('pointerdown', onPointerDown, true)
      window.removeEventListener('scroll', fecharAberto, true)
      window.removeEventListener('resize', fecharAberto)
    }
  }, [open])

  return (
    <span
      ref={ref}
      className={className}
      onPointerEnter={e => { if (e.pointerType !== 'touch') setOpen(true) }}
      onPointerLeave={e => { if (e.pointerType !== 'touch') fechar() }}
      onPointerDown={() => { if (!toggleOnClick) fechar() }}
      onClick={() => {
        if (!toggleOnClick) return fechar()
        cancelAnimationFrame(frame.current)
        setOpen(v => !v)
      }}
      onFocus={e => {
        // Só foco de teclado. Adiado um frame: o scroll que o navegador faz para
        // revelar o elemento focado não deve fechar o tooltip recém-aberto.
        if (!e.target.matches(':focus-visible')) return
        cancelAnimationFrame(frame.current)
        frame.current = requestAnimationFrame(() => setOpen(true))
      }}
      onBlur={fechar}
    >
      {toggleOnClick ? cloneElement(children, { 'aria-describedby': open ? id : undefined }) : children}
      {open && createPortal(
        <span
          ref={tooltipRef}
          id={id}
          role="tooltip"
          className={`pointer-events-none fixed left-0 top-0 z-[110] rounded-2xl bg-on-surface px-2.5 py-1.5 text-[11px] font-semibold text-surface shadow-panel ${tooltipClassName}`}
        >
          {label}
        </span>,
        document.body,
      )}
    </span>
  )
}
