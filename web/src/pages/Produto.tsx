import { useEffect } from 'react'
import { Link, useLocation, useNavigationType } from 'react-router-dom'
import { PAGINAS_CONTEUDO, PAGINAS_PRODUTO, paginasRelacionadas } from '../data/paginasPublicas'
import { useMetadadosPublicos } from '../hooks/useMetadadosPublicos'
import { useCadastroConfig } from '../hooks/useCadastroConfig'
import { ctaDemonstracao } from '../utils/demonstracao'
import { Marca, focusRing, focusRingDark, linkTexto, pillBase, pillOutline, pillPrimary, tituloBase, tituloSecao } from './Apresentacao'

export function ProdutoPage() {
  const { pathname } = useLocation()
  const pagina = PAGINAS_CONTEUDO.find(p => p.caminho === pathname.replace(/\/$/, ''))
  const tipoNavegacao = useNavigationType()
  const { config } = useCadastroConfig()
  const textoTrial = config ? `Teste grátis por ${config.dias} ${config.dias === 1 ? 'dia' : 'dias'}` : 'Teste grátis'

  useMetadadosPublicos(pagina)

  useEffect(() => {
    if (tipoNavegacao !== 'POP') window.scrollTo(0, 0)
  }, [pagina, tipoNavegacao])

  return (
    <div className="min-h-screen bg-white font-sans text-on-background">
      <header className="border-b border-outline-variant">
        <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-2 px-4 sm:px-6">
          <Link to="/apresentacao" aria-label="UserPulse: apresentação" className={`rounded-lg ${focusRing}`}><Marca /></Link>
          <div className="flex items-center gap-2">
            <Link to="/login" className={`${linkTexto} !hidden sm:!inline-flex`}>Entrar</Link>
            <Link to="/cadastro" className={`${pillPrimary} !px-4 sm:!px-6`}>Testar grátis</Link>
          </div>
        </div>
      </header>

      {!pagina ? (
        <main className="px-4 py-20 text-center sm:px-6">
          <h1 className={tituloSecao}>Página não encontrada</h1>
          <Link to="/apresentacao" className={`${pillOutline} mt-8`}>Conhecer o UserPulse</Link>
        </main>
      ) : (
        <main>
          <section className="bg-primary-fixed px-4 py-12 sm:px-6 sm:py-20">
            <div className="mx-auto max-w-3xl">
              <p className="mb-4 text-label-md uppercase tracking-widest text-primary">{pagina.nome}</p>
              <h1 className="text-[32px] font-semibold leading-[1.18] tracking-tight sm:text-[44px]">{pagina.h1}</h1>
              <p className="mt-5 text-body-lg text-on-surface-variant">{pagina.intro}</p>
              <div className="mt-8 flex flex-col gap-3 sm:flex-row">
                <Link to="/cadastro" className={pillPrimary}>Testar grátis</Link>
                <Link to={ctaDemonstracao(pagina.slug).para} className={`${pillOutline} text-center`}>{ctaDemonstracao(pagina.slug).texto}</Link>
              </div>
            </div>
          </section>

          <div className="mx-auto max-w-3xl space-y-5 px-4 py-12 sm:px-6 sm:py-16">
            {pagina.secoes.map(s => (
              <section key={s.titulo} className="rounded-3xl border border-outline-variant p-5 sm:p-7">
                <h2 className="text-title-lg font-semibold tracking-tight">{s.titulo}</h2>
                <p className="mt-2 text-body-md text-on-surface-variant">{s.texto}</p>
                {s.itens && (
                  <ul className="mt-3 list-disc space-y-1.5 pl-5 text-body-md text-on-surface-variant">
                    {s.itens.map(item => <li key={item}>{item}</li>)}
                  </ul>
                )}
                {s.imagem && (
                  <figure className="mt-5">
                    <img src={s.imagem.src} alt={s.imagem.alt} width={s.imagem.largura} height={s.imagem.altura} loading="lazy" decoding="async" className="block h-auto w-full rounded-xl border border-outline-variant" />
                    <figcaption className="mt-2 text-body-sm text-on-surface-variant">{s.imagem.legenda} <a href={s.imagem.src} className={`${linkTexto} !px-0 underline`}>Ver imagem em tamanho original</a>.</figcaption>
                  </figure>
                )}
                {s.link && <p className="mt-2"><Link to={s.link.para} className={`${linkTexto} !px-0 underline`}>{s.link.texto}</Link></p>}
              </section>
            ))}
            <nav aria-label="Leia também" className="flex flex-wrap gap-3">
              {paginasRelacionadas(pagina).map(p => <Link key={p.caminho} to={p.caminho} className={`${pillOutline} py-2 text-center`}>{p.nome}</Link>)}
            </nav>
            <p className="text-label-sm text-on-surface-variant">A disponibilidade de recursos pode depender do plano e da configuração da conta.</p>
          </div>

          <section className="px-4 pb-16 sm:px-6">
            <div className="mx-auto max-w-6xl rounded-4xl bg-primary px-5 py-14 text-center sm:px-10">
              <h2 className={`${tituloBase} text-white`}>Experimente no seu produto</h2>
              <p className="mt-4 text-body-lg text-white">{textoTrial}. Sem necessidade de cartão no cadastro.</p>
              <Link to="/cadastro" className={`${pillBase} mt-8 bg-white text-on-primary-fixed-variant hover:bg-primary-fixed ${focusRingDark}`}>Testar grátis</Link>
            </div>
          </section>
        </main>
      )}

      <footer className="border-t border-outline-variant px-4 py-8 sm:px-6">
        <nav aria-label="Produto" className="mx-auto flex max-w-6xl flex-wrap justify-center">
          <Link to="/apresentacao" className={linkTexto}>Apresentação</Link>
          {PAGINAS_PRODUTO.map(p => (
            <Link key={p.slug} to={p.caminho} aria-current={p === pagina ? 'page' : undefined} className={linkTexto}>{p.nome}</Link>
          ))}
        </nav>
      </footer>
    </div>
  )
}
