import type { TourGuiado } from '../types'
import { montarTestEmbedUrl, resolverOrigemTestador } from './tourTestador'

// Usa o domínio configurado para o widget; sem configuração, aponta para a API
// em :3333 no Vite dev e para a própria origem no build de produção.
const WIDGET_ORIGIN = resolverOrigemTestador({
  widgetUrl: import.meta.env.VITE_USERPULSE_WIDGET_URL,
  appOrigin: window.location.origin,
  dev: import.meta.env.DEV,
})

export function comandoIniciarTour(tour: Pick<TourGuiado, 'slug'>): string {
  return `window.UserPulse.iniciarTour("${tour.slug}");`
}

// URL do test-embed.html servido pelo mesmo Express que expõe /widget-loader.js,
// com widget local, tour auto-iniciado e tenant resolvido pela public_key.
export function testEmbedUrl(tour: Pick<TourGuiado, 'slug'>, publicKey: string): string {
  return montarTestEmbedUrl(WIDGET_ORIGIN, tour.slug, publicKey)
}

// Comando de diagnóstico para colar no console do navegador — na página real
// do sistema integrado, não aqui no admin, já que o dashboard roda em outra
// origem e não enxerga o DOM da aplicação hospedeira. Mesma lógica de busca
// usada por selecionarElementoPasso() em widget.js, mas reportando TODOS os
// resultados (não só "o melhor candidato") para expor ambiguidade — e
// destaca temporariamente o alvo encontrado por alguns segundos.
export function comandoTestarSeletor(seletorTipo: string, seletor: string): string {
  const valorEscapado = seletor.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
  // 'area' usa o mesmo formato de seletor CSS do 'css' — só muda o que o
  // widget faz com o elemento encontrado (destaca o container inteiro em vez
  // de um único elemento), não como ele é localizado.
  let expressaoBusca: string
  if (seletorTipo === 'css' || seletorTipo === 'area') {
    expressaoBusca = `document.querySelectorAll('${valorEscapado}')`
  } else if (seletorTipo === 'id') {
    expressaoBusca = `(function(){var v='${valorEscapado}'.replace(/^#/,'');var e=document.getElementById(v);return e?[e]:[];})()`
  } else {
    expressaoBusca = `document.querySelectorAll('[data-cy="${valorEscapado}"]')`
  }
  return [
    '(function(){',
    `  var els = Array.prototype.slice.call(${expressaoBusca});`,
    '  if (els.length === 0) { console.log("%c[UserPulse] Seletor NÃO encontrado", "color:#c62828;font-weight:bold"); return; }',
    '  if (els.length > 1) console.log("%c[UserPulse] " + els.length + " elementos encontrados (seletor ambíguo)", "color:#e65100;font-weight:bold", els);',
    '  var el = els[0];',
    '  var r = el.getBoundingClientRect();',
    '  var estilo = window.getComputedStyle(el);',
    '  var invisivel = r.width === 0 || r.height === 0 || estilo.visibility === "hidden" || estilo.display === "none" || Number(estilo.opacity) === 0;',
    '  console.log(',
    '    "%c[UserPulse] " + (els.length === 1 ? "Elemento encontrado" : "1º elemento de " + els.length) + (invisivel ? " — mas está INVISÍVEL" : " — visível") + " — aprox. " + Math.round(r.width) + "x" + Math.round(r.height) + "px",',
    '    "color:" + (invisivel ? "#e65100" : "#006947") + ";font-weight:bold",',
    '    el',
    '  );',
    '  var outlineAntes = el.style.outline, offsetAntes = el.style.outlineOffset;',
    '  el.style.outline = "3px solid #6b38d4";',
    '  el.style.outlineOffset = "2px";',
    '  el.scrollIntoView({ block: "center", behavior: "smooth" });',
    '  setTimeout(function(){ el.style.outline = outlineAntes; el.style.outlineOffset = offsetAntes; }, 2500);',
    '})();',
  ].join('\n')
}

// Baixa um objeto como arquivo .json — mesmo padrão de download client-side
// (Blob + link temporário) usado para exportar CSV em CampanhaDashboard.tsx.
export function downloadJson(filename: string, data: unknown): void {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  document.body.removeChild(a)
  URL.revokeObjectURL(url)
}
