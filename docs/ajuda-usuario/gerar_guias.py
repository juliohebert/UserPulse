#!/usr/bin/env python3
"""Gera somente web/public/guias; --check confere sem escrever. Python 3.9+ / stdlib."""

import argparse
from html import escape
from html.parser import HTMLParser
import json
from pathlib import Path
import re
import sys
import unicodedata


SOURCE = Path(__file__).resolve().parent
OUTPUT = SOURCE.parent.parent / "web" / "public" / "guias"
MARKER = "Gerado por docs/ajuda-usuario/gerar_guias.py; edite a fonte."
INLINE = re.compile(r"`([^`\n]+)`|\*\*([^*\n]+)\*\*|\[([^\[\]\n]+)\]\(([^()\s]+)\)")
SLUG = re.compile(r"[a-z0-9]+(?:-[a-z0-9]+)*")
SECRET = re.compile(
    r"-----BEGIN [A-Z ]*PRIVATE KEY-----|postgres(?:ql)?://|"
    r"\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b|"
    r"\b(?:sk_live_|sk_test_|sk-proj-|AKIA)[A-Za-z0-9_-]{12,}|"
    r"\b[\w.+-]+@[\w.-]+\.[A-Za-z]{2,}\b|"
    r"\b[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\b",
    re.IGNORECASE,
)


def require(condition, message):
    if not condition:
        raise ValueError(message)


def identifier(text):
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode()
    return re.sub(r"[^a-z0-9]+", "-", text.lower()).strip("-") or "secao"


def inline(text, links):
    """Subconjunto literal: negrito, código e links SOMENTE a artigos conhecidos."""
    result, start = [], 0
    for match in INLINE.finditer(text):
        result.append(escape(text[start:match.start()]))
        code, bold, label, target = match.groups()
        if code is not None:
            result.append(f"<code>{escape(code)}</code>")
        elif bold is not None:
            result.append(f"<strong>{escape(bold)}</strong>")
        else:
            require(target in links, "Link Markdown fora do catálogo; use arquivo .md conhecido.")
            result.append(f'<a href="{escape(links[target], quote=True)}">{escape(label)}</a>')
        start = match.end()
    result.append(escape(text[start:]))
    return "".join(result)


def render_body(lines, links):
    """Sem HTML bruto, extensões, avaliação, imagens, includes ou comandos."""
    blocks, headings, used = [], [], set()
    i = 0
    while i < len(lines):
        line = lines[i].strip()
        if not line:
            i += 1
            continue
        require(not line.startswith(("```", "~~~", "![", "# ")), "Bloco Markdown não suportado.")
        if line.startswith("## "):
            title = line[3:]
            base = identifier(title)
            anchor, n = base, 2
            while anchor in used:
                anchor, n = f"{base}-{n}", n + 1
            used.add(anchor)
            headings.append((anchor, title))
            blocks.append(f'<h2 id="{anchor}">{inline(title, links)}</h2>')
            i += 1
        elif line.startswith("|"):
            rows = []
            while i < len(lines) and lines[i].strip().startswith("|"):
                rows.append([cell.strip() for cell in lines[i].strip().strip("|").split("|")])
                i += 1
            require(len(rows) >= 3 and all(re.fullmatch(r":?-{3,}:?", c) for c in rows[1]), "Tabela inválida.")
            require(all(len(r) == len(rows[0]) for r in rows), "Tabela com colunas inconsistentes.")
            caption = headings[-1][1] if headings else "Informações do guia"
            head = "".join(f'<th scope="col">{inline(c, links)}</th>' for c in rows[0])
            body = "\n".join("<tr>" + "".join(f"<td>{inline(c, links)}</td>" for c in r) + "</tr>" for r in rows[2:])
            blocks.append(f'<table>\n<caption class="sr-only">{escape(caption)}</caption>\n<thead><tr>{head}</tr></thead>\n<tbody>\n{body}\n</tbody>\n</table>')
        elif line.startswith("- ") or re.match(r"\d+\. ", line):
            ordered = not line.startswith("- ")
            pattern = re.compile(r"\d+\. (.*)" if ordered else r"- (.*)")
            items = []
            while i < len(lines) and (match := pattern.fullmatch(lines[i].strip())):
                items.append(f"<li>{inline(match.group(1), links)}</li>")
                i += 1
            tag = "ol" if ordered else "ul"
            blocks.append(f"<{tag}>\n" + "\n".join(items) + f"\n</{tag}>")
        else:
            paragraph = []
            while i < len(lines) and lines[i].strip():
                value = lines[i]
                require(not value.lstrip().startswith(("#", "|", "- ", "```", "~~~", "![")), "Separe blocos Markdown com linha vazia.")
                paragraph.append(inline(value.rstrip(), links) + ("<br>" if value.endswith("  ") else " "))
                i += 1
            blocks.append("<p>" + "".join(paragraph).rstrip() + "</p>")
    require(headings, "Artigo sem seções.")
    return "\n".join(blocks), headings


def page(title, description, content, crumbs, version):
    return f'''<!doctype html>
<!-- {MARKER} -->
<html lang="pt-BR">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="description" content="{escape(description, quote=True)}">
  <title>{escape(title)} · UserPulse</title>
  <link rel="stylesheet" href="guias.css">
</head>
<body id="topo">
  <a class="skip-link" href="#conteudo">Pular para o conteúdo</a>
  <header class="site-header">
    <div class="header-inner">
      <a class="brand" href="index.html" aria-label="UserPulse — índice dos guias">User<span>Pulse</span></a>
      <span class="header-label">Guia de uso</span>
      <span class="edition">Versão {escape(version)}</span>
    </div>
  </header>
  <div class="page-shell">
    <nav class="breadcrumbs" aria-label="Caminho de navegação"><ol>{crumbs}</ol></nav>
    <main id="conteudo" tabindex="-1">
      {content}
    </main>
    <footer class="site-footer">
      <p>UserPulse · Guia de uso · Versão {escape(version)} · 27/12/2026</p>
      <p>Para imprimir, use a opção de impressão do navegador.</p>
      <a href="#topo">Voltar ao topo</a>
    </footer>
  </div>
</body>
</html>
'''


def build():
    catalog = json.loads((SOURCE / "catalogo.json").read_text(encoding="utf-8"))
    articles, version = catalog["artigos"], catalog["versao"]
    require(articles and catalog["url"] is None, "Catálogo sem artigos ou com URL publicada não confirmada.")
    links, names = {}, set()
    for order, article in enumerate(articles, 1):
        slug = article["slug"]
        require(SLUG.fullmatch(slug) and slug not in {"index", "guias"}, "Slug inválido ou reservado.")
        require(slug not in names and article["ordem"] == order, "Slug duplicado ou ordem inválida.")
        names.add(slug)
        require(article["arquivo"] == f"{slug}.md", "Arquivo diferente do slug.")
        require(article["caminho_estatico"] == f"/guias/{slug}.html", "Caminho estático divergente.")
        require(article["tipo"] == "DOCUMENTACAO" and article["url"] is None, "Tipo/URL fora do recorte.")
        for field, limit in (("titulo", 150), ("resumo", 500), ("categoria", 60)):
            require(isinstance(article[field], str) and 0 < len(article[field]) <= limit, f"Campo {field} fora do limite.")
        links[article["arquivo"]] = f"{slug}.html"

    pages, categories = {}, {}
    for article in articles:
        categories.setdefault(article["categoria"], []).append(article)
    category_ids = {category: "categoria-" + identifier(category) for category in categories}
    require(len(set(category_ids.values())) == len(categories), "Categorias com âncora repetida.")

    for index, article in enumerate(articles):
        path = SOURCE / article["arquivo"]
        require(not path.is_symlink(), "Fonte não pode ser link simbólico.")
        text = path.read_text(encoding="utf-8")
        require(not SECRET.search(text), "Revisar possível dado privado na fonte, sem expor o valor.")
        lines = text.splitlines()
        require(len(lines) > 6 and lines[0] == "# " + article["titulo"], "Título Markdown diferente do catálogo.")
        require(lines[2].rstrip() == "**Categoria:** " + article["categoria"], "Categoria diferente do catálogo.")
        require(lines[3].startswith("**Para quem:** ") and lines[4] == f"**Versão:** {version} · 27/12/2026", "Metadados do artigo divergentes.")
        audience = lines[3].removeprefix("**Para quem:** ").strip()
        body, headings = render_body(lines[6:], links)
        toc = "\n".join(f'<li><a href="#{anchor}">{escape(title)}</a></li>' for anchor, title in headings)
        neighbours = []
        for offset, label in ((-1, "Anterior"), (1, "Próximo")):
            position = index + offset
            if 0 <= position < len(articles):
                other = articles[position]
                neighbours.append(f'<a class="neighbour" href="{links[other["arquivo"]]}"><span>{label}</span><strong>{escape(other["titulo"])}</strong></a>')
        category = escape(article["categoria"])
        title = escape(article["titulo"])
        content = f'''<article aria-labelledby="titulo-artigo">
        <header class="article-header">
          <p class="eyebrow">{category}</p>
          <h1 id="titulo-artigo">{title}</h1>
          <p class="lead">{escape(article["resumo"])}</p>
          <p class="audience"><strong>Para quem:</strong> {escape(audience)}</p>
        </header>
        <details class="toc" open>
          <summary>Neste artigo</summary>
          <nav aria-label="Seções deste artigo"><ul>{toc}</ul></nav>
        </details>
        <div class="prose">{body}</div>
      </article>
      <nav class="article-navigation" aria-label="Navegação entre artigos">{"".join(neighbours)}</nav>
      <p class="back-index"><a href="index.html">Ver todos os guias</a></p>'''
        crumbs = f'<li><a href="index.html">Guias de uso</a></li><li><a href="index.html#{category_ids[article["categoria"]]}">{category}</a></li><li aria-current="page">{title}</li>'
        pages[links[article["arquivo"]]] = page(article["titulo"], article["resumo"], content, crumbs, version)

    sections = []
    for category, items in categories.items():
        cards = "\n".join(f'<li><a href="{links[a["arquivo"]]}"><span class="guide-number">Guia {a["ordem"]:02d}</span><h3>{escape(a["titulo"])}</h3><p>{escape(a["resumo"])}</p><span class="read-label">Ler guia <span aria-hidden="true">→</span></span></a></li>' for a in items)
        sections.append(f'<section class="guide-category" aria-labelledby="{category_ids[category]}"><h2 id="{category_ids[category]}">{escape(category)}</h2><ul class="guide-grid">{cards}</ul></section>')
    content = f'''<header class="article-header">
        <p class="eyebrow">Documentação de uso · {len(articles)} guias</p>
        <h1>Guias de uso do UserPulse</h1>
        <p class="lead">Orientações práticas para preparar conteúdos, acompanhar resultados e organizar o trabalho no painel.</p>
        <p>Escolha um assunto para começar. Os exemplos são fictícios.</p>
      </header>
      {chr(10).join(sections)}'''
    pages["index.html"] = page("Guias de uso do UserPulse", "Índice de guias de uso do UserPulse por assunto.", content, '<li aria-current="page">Guias de uso</li>', version)
    css = (SOURCE / "estilos.css").read_text(encoding="utf-8")
    require(not re.search(r"@import|url\s*\(", css, re.IGNORECASE), "CSS não deve carregar recursos adicionais.")
    pages["guias.css"] = css
    return pages


class Document(HTMLParser):
    """Conferência estrutural e de destinos, sem navegador nem rede."""
    TAGS = set("html head meta title link body a header div span nav ol li main aside article section p h1 h2 h3 strong details summary footer ul code br table caption thead tbody tr th td".split())
    VOID = {"meta", "link", "br"}
    ATTRS = set("id class href lang charset name content rel tabindex scope".split())

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.stack, self.ids, self.refs = [], set(), []
        self.h1, self.main, self.language, self.viewport = 0, 0, False, False

    def handle_starttag(self, tag, attrs):
        require(tag in self.TAGS, "Tag não permitida no HTML gerado.")
        require(len({key for key, _ in attrs}) == len(attrs), "Atributo duplicado.")
        for key, value in attrs:
            require(key in self.ATTRS or key in {"aria-label", "aria-labelledby", "aria-current", "aria-hidden", "open"}, "Atributo não permitido.")
            if key == "id":
                require(value not in self.ids, "ID repetido no HTML.")
                self.ids.add(value)
            if key == "href":
                self.refs.append(value)
        values = dict(attrs)
        if tag == "html":
            self.language = values.get("lang") == "pt-BR"
        if tag == "meta" and values.get("name") == "viewport":
            self.viewport = values.get("content") == "width=device-width, initial-scale=1"
        if tag == "link":
            require(values == {"rel": "stylesheet", "href": "guias.css"}, "Recurso de página inesperado.")
        if tag == "th":
            require(values.get("scope") == "col", "Cabeçalho de tabela sem escopo.")
        self.h1 += tag == "h1"
        self.main += tag == "main"
        if tag not in self.VOID:
            self.stack.append(tag)

    def handle_endtag(self, tag):
        require(self.stack and self.stack.pop() == tag, "HTML com fechamento inconsistente.")


def validate(pages):
    documents, refs = {}, 0
    for name, text in pages.items():
        require(not SECRET.search(text), "Revisar possível dado privado na saída, sem expor o valor.")
        if not name.endswith(".html"):
            continue
        require(not re.search(r"\bP0\b|em desenvolvimento|preview est[áa] em revis[ãa]o", text, re.IGNORECASE), "Marca editorial interna no HTML público.")
        document = Document()
        document.feed(text)
        document.close()
        require(not document.stack and document.h1 == document.main == 1 and document.language and document.viewport, "Estrutura básica da página inválida.")
        require({"topo", "conteudo"} <= document.ids, "Destino do atalho de navegação ausente.")
        documents[name] = document
    for name, document in documents.items():
        for target in document.refs:
            require(isinstance(target, str), "Link sem destino.")
            file, separator, anchor = target.partition("#")
            require(not file or file in pages, "Link fora dos arquivos gerados; rede/rotas não permitidas.")
            require(not separator or anchor in documents[file or name].ids, "Âncora de link ausente.")
            refs += 1
    return len(documents), refs


def self_check(links):
    require(inline('<script>alert("x")</script>', links) == '&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;', "Escape HTML falhou.")
    require(inline('[ler](primeiros-passos.md)', links) == '<a href="primeiros-passos.html">ler</a>', "Conversão de link falhou.")
    for target in ("javascript:alert", "https://example.invalid", "../indice.md", "//example.invalid", "data:text/html,x"):
        try:
            inline(f"[link]({target})", links)
        except ValueError:
            continue
        raise ValueError("Link fora do catálogo foi aceito.")
    require("<code>&lt;b&gt;</code>" == inline("`<b>`", links), "Escape de código falhou.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Somente valida; falha se faltar saída ou houver diferença.")
    args = parser.parse_args()
    pages = build()
    self_check({name.replace(".html", ".md"): name for name in pages if name.endswith(".html")})
    count, refs = validate(pages)
    require(pages == build(), "Geração não determinística.")
    require(not OUTPUT.is_symlink() and OUTPUT.parent.resolve() == OUTPUT.parent, "Destino fora da worktree ou simbólico.")
    existing = set(path.name for path in OUTPUT.iterdir()) if OUTPUT.exists() else set()
    require(not existing - pages.keys(), "Há arquivos não gerados em guias; revise manualmente, nada será apagado.")
    for name in pages:
        path = OUTPUT / name
        require(not path.is_symlink(), "Saída não pode ser link simbólico.")
        if path.exists():
            require(path.is_file() and MARKER in path.read_text(encoding="utf-8"), "Arquivo não gerado no destino; preservado.")
    if args.check:
        for name, text in pages.items():
            path = OUTPUT / name
            require(path.is_file() and path.read_bytes() == text.encode("utf-8"), f"Saída ausente/desatualizada: {name}")
    else:
        OUTPUT.mkdir(exist_ok=True)
        for name, text in pages.items():
            (OUTPUT / name).write_bytes(text.encode("utf-8"))
    total = sum(len(text.encode("utf-8")) for text in pages.values())
    print(f"OK: {count} HTML + 1 CSS; {refs} referências locais válidas; {total} bytes UTF-8.")
    print("Catálogo, escape HTML, links permitidos, estrutura, âncoras, padrões de dados privados e determinismo conferidos.")
    print("Saída idêntica às fontes; nenhum arquivo escrito." if args.check else "Gravação restrita a web/public/guias; sem aplicação, banco ou rede.")


if __name__ == "__main__":
    try:
        main()
    except (ValueError, OSError, KeyError, TypeError, json.JSONDecodeError) as error:
        print(f"Falha: {error}", file=sys.stderr)
        sys.exit(1)
