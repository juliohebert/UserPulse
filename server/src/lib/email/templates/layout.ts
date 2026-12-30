// Layout HTML único dos e-mails transacionais. Tabelas role="presentation" e
// estilos inline por causa de Gmail/Outlook; o <style> do <head> é só reforço
// (mobile e modo escuro) e o e-mail precisa continuar legível sem ele. Sem
// imagens (exceção opt-in: logo estática em `logoPlataforma`), fontes, links ou
// rastreio além do CTA informado pelo template.
//
// Todos os campos são TEXTO PURO: o escape acontece aqui, o template nunca
// passa HTML pronto.
export interface ConteudoEmail {
  titulo: string
  marca?: string // e-mail em nome de outro sistema: vai no cabeçalho e o UserPulse fica como plataforma
  // Logo do UserPulse no cabeçalho: 'via' = linha "via UserPulse" abaixo da marca; 'marca' = ao lado da própria marca.
  logoPlataforma?: 'via' | 'marca'
  saudacao: string
  paragrafos: string[]
  cta: { rotulo: string; url: string }
  destaque?: { titulo: string; texto?: string; itens?: string[] }
  aviso?: string
  linkSecundario?: { rotulo: string; url: string } // link discreto após o aviso (ex.: descadastro); só http/https
}

export function escaparHtml(valor: string): string {
  return valor
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

const FONTE = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif;"

const ESTILOS = `
  :root { color-scheme: light dark; supported-color-schemes: light dark; }
  @media only screen and (max-width:480px) {
    .up-fora { padding:16px 10px !important; }
    .up-bloco { padding-left:22px !important; padding-right:22px !important; }
    .up-botao, .up-botao a { display:block !important; width:100% !important; box-sizing:border-box; }
  }
  @media (prefers-color-scheme: dark) {
    .up-fundo { background-color:#101214 !important; }
    .up-cartao { background-color:#1b1e22 !important; border-color:#33383f !important; }
    .up-linha { border-color:#33383f !important; }
    .up-marca { color:#5ea8ff !important; }
    .up-titulo { color:#ffffff !important; }
    .up-texto { color:#e4e6eb !important; }
    .up-suave { color:#b0b6be !important; }
    .up-destaque { background-color:#22304a !important; }
  }
`

function paragrafo(texto: string): string {
  return `<p class="up-texto" style="${FONTE}font-size:15px;line-height:23px;color:#1c2b33;margin:0 0 14px;">${escaparHtml(texto)}</p>`
}

// URL fixa, sem query: a imagem não identifica destinatário nem entrega. alt vazio porque o nome UserPulse vem ao lado.
const LOGO = '<img src="https://userpulse.com.br/favicon.png" alt="" width="20" height="20" style="display:inline-block;width:20px;height:20px;border:0;vertical-align:middle;margin-right:6px;">'

function cabecalho({ marca, logoPlataforma }: ConteudoEmail): string {
  const nome = `<span class="up-marca" style="${FONTE}font-size:20px;line-height:24px;font-weight:800;letter-spacing:-0.3px;color:#0064e0;${logoPlataforma === 'marca' ? 'vertical-align:middle;' : ''}">${escaparHtml(marca ?? 'UserPulse')}</span>`
  if (logoPlataforma === 'marca') return LOGO + nome
  if (logoPlataforma !== 'via') return nome
  return `${nome}
<div class="up-suave" style="${FONTE}font-size:13px;line-height:20px;color:#5d6c7b;margin-top:6px;">${LOGO}<span style="vertical-align:middle;">via UserPulse</span></div>`
}

// Só http/https vira link. A URL legítima não é reescrita, apenas escapada
// para o atributo (o cliente de e-mail decodifica &amp; de volta para &).
function botao(cta: ConteudoEmail['cta']): string {
  if (!/^https?:\/\//i.test(cta.url)) return ''
  return `<table role="presentation" class="up-botao" align="center" cellpadding="0" cellspacing="0" border="0" style="margin:0 auto;">
<tr><td align="center" bgcolor="#0064e0" style="background-color:#0064e0;border-radius:10px;mso-padding-alt:15px 32px;">
<a href="${escaparHtml(cta.url)}" target="_blank" style="${FONTE}display:inline-block;padding:15px 32px;font-size:16px;line-height:20px;font-weight:bold;color:#ffffff;text-decoration:none;border-radius:10px;">${escaparHtml(cta.rotulo)}</a>
</td></tr>
</table>`
}

function blocoDestaque(destaque: NonNullable<ConteudoEmail['destaque']>): string {
  const texto = destaque.texto
    ? `<p class="up-suave" style="${FONTE}font-size:14px;line-height:21px;color:#444950;margin:6px 0 0;">${escaparHtml(destaque.texto)}</p>`
    : ''
  const itens = destaque.itens?.length
    ? `<ul class="up-texto" style="${FONTE}font-size:14px;line-height:22px;color:#1c2b33;margin:10px 0 0;padding-left:20px;">${destaque.itens.map(i => `<li style="margin:0 0 4px;">${escaparHtml(i)}</li>`).join('')}</ul>`
    : ''
  return `<tr><td class="up-bloco" style="padding:24px 36px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="up-destaque" bgcolor="#eef5ff" style="background-color:#eef5ff;border-left:4px solid #0064e0;border-radius:8px;padding:14px 16px;">
<p class="up-titulo" style="${FONTE}font-size:14px;line-height:21px;font-weight:bold;color:#0a1317;margin:0;">${escaparHtml(destaque.titulo)}</p>
${texto}${itens}
</td></tr>
</table>
</td></tr>`
}

export function montarLayoutEmail(conteudo: ConteudoEmail): string {
  const link = conteudo.linkSecundario && /^https?:\/\//i.test(conteudo.linkSecundario.url)
    ? `\n<tr><td class="up-bloco" style="padding:12px 36px 0;"><a class="up-suave" href="${escaparHtml(conteudo.linkSecundario.url)}" style="${FONTE}font-size:13px;line-height:20px;color:#5d6c7b;">${escaparHtml(conteudo.linkSecundario.rotulo)}</a></td></tr>`
    : ''
  const aviso = conteudo.aviso
    ? `<tr><td class="up-bloco" style="padding:24px 36px 0;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td class="up-linha" style="border-top:1px solid #dee3e9;padding-top:18px;">
<p class="up-suave" style="${FONTE}font-size:13px;line-height:20px;color:#5d6c7b;margin:0;">${escaparHtml(conteudo.aviso)}</p>
</td></tr>
</table>
</td></tr>`
    : ''

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light dark">
<meta name="supported-color-schemes" content="light dark">
<title>${escaparHtml(conteudo.titulo)}</title>
<style>${ESTILOS}</style>
</head>
<body class="up-fundo" style="margin:0;padding:0;background-color:#f1f4f7;">
<table role="presentation" class="up-fundo" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#f1f4f7" style="background-color:#f1f4f7;">
<tr><td class="up-fora" align="center" style="padding:32px 16px;">
<!--[if mso]><table role="presentation" width="560" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->
<table role="presentation" class="up-cartao" width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff" style="max-width:560px;background-color:#ffffff;border:1px solid #dee3e9;border-radius:16px;">
<tr><td class="up-bloco up-linha" style="padding:20px 36px;border-bottom:1px solid #dee3e9;">
${cabecalho(conteudo)}
</td></tr>
<tr><td class="up-bloco" style="padding:32px 36px 0;">
<h1 class="up-titulo" style="${FONTE}font-size:24px;line-height:31px;color:#0a1317;margin:0 0 18px;">${escaparHtml(conteudo.titulo)}</h1>
${[conteudo.saudacao, ...conteudo.paragrafos].map(paragrafo).join('\n')}
</td></tr>
<tr><td class="up-bloco" align="center" style="padding:12px 36px 0;">
${botao(conteudo.cta)}
</td></tr>
${conteudo.destaque ? blocoDestaque(conteudo.destaque) : ''}
${aviso}${link}
<tr><td style="height:32px;font-size:0;line-height:0;">&nbsp;</td></tr>
</table>
<!--[if mso]></td></tr></table><![endif]-->
<p class="up-suave" style="${FONTE}font-size:12px;line-height:18px;color:#5d6c7b;text-align:center;margin:18px 0 0;">${conteudo.marca ? 'Enviado pela plataforma UserPulse' : 'UserPulse &middot; Mensagens in-app para o seu produto'}<br>Este é um e-mail automático.</p>
</td></tr>
</table>
</body>
</html>`
}
