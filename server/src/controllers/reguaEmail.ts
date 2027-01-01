import crypto from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import { contextoPorToken, responderPorToken, sairPorToken } from '../lib/reguaEmail'

// REG-06B — página e ações do destinatário. O token viaja no fragmento (fora de logs de acesso) e o GET não grava nada:
// scanners de e-mail que abrem links não respondem nem descadastram.
const SCRIPT = `
var p = new URLSearchParams(location.hash.slice(1)), t = p.get('t');
var $ = function (id) { return document.getElementById(id) };
function enviar(rota, corpo, botao, ok) {
  botao.disabled = true;
  fetch('/api/regua-email/' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })
    .then(function (r) {
      if (r.ok) { var s = botao.closest('section'); s.textContent = ok; s.className = 'ok'; s.tabIndex = -1; s.focus(); return }
      botao.disabled = false;
      $('aviso').textContent = r.status === 400 ? 'Escreva um texto simples de até 2000 caracteres.' : 'Este link não está mais disponível.';
    })
    .catch(function () { botao.disabled = false; $('aviso').textContent = 'Sem conexão. Tente novamente.' });
}
// Formulário, marca e frase aparecem junto com o contexto, com o espaço já reservado; a saída nunca é escondida.
function revelar() {
  $('carregando').textContent = '';
  $('responder').className = '';
  if ($('marca').className === 'oculto') $('marca').className = '';
  if ($('frase').className === 'oculto') { $('frase').className = ''; $('frase').hidden = true }
}
function mostrarContexto(c) {
  var linha = function (id, texto) { if (texto) { $(id).textContent = texto; $(id).hidden = false } };
  var a = c.avaliacao;
  if (c.sistema) {
    $('marca').textContent = c.sistema;
    $('marca').className = 'sistema';
    $('plataforma').hidden = false;
    $('frase').className = '';
    linha('frase', 'Ajude a melhorar sua experiência com ' + c.sistema + '.');
  }
  if (c.sistema && c.aparencia) aplicarAparencia(c.aparencia);
  linha('ctx-titulo', c.titulo);
  linha('ctx-pergunta', c.pergunta);
  if (a) {
    $('ctx-valor').textContent = a.nota + '/' + a.max;
    $('ctx-escala').textContent = 'Sua nota: ' + a.nota + ', em uma escala de ' + a.min + ' a ' + a.max + '.';
    $('ctx-nota').hidden = false;
  } else $('ctx-semnota').hidden = false;
  $('contexto').hidden = false;
}
// White label: só o que o servidor liberou; cores entram como variáveis CSS e a logo é um caminho local.
function aplicarAparencia(ap) {
  var estilo = document.documentElement.style;
  if (ap.cor) {
    estilo.setProperty('--cor', ap.cor);
    estilo.setProperty('--texto', ap.texto);
    estilo.setProperty('--texto-card', ap.texto);
    estilo.setProperty('--destaque', ap.destaque);
  }
  if (ap.logo) {
    $('logo').onerror = function () { $('logo').hidden = true };
    $('logo').src = ap.logo;
    $('logo').hidden = false;
    $('icone').href = ap.logo;
  }
  $('plataforma').hidden = true;
}
// O link de saída não carrega contexto.
if (p.get('sair')) $('responder').hidden = true;
else if (t) {
  $('carregando').textContent = 'Carregando sua avaliação…';
  $('marca').className = 'oculto';
  $('frase').className = 'oculto';
  $('frase').textContent = '.';
  $('frase').hidden = false;
  var ctrl = new AbortController();
  var limite = setTimeout(function () { ctrl.abort() }, 10000);
  fetch('/api/regua-email/contexto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t }), signal: ctrl.signal })
    .then(function (r) { if (!r.ok) throw 0; return r.json() })
    .then(mostrarContexto)
    .catch(function () { $('ctx-falha').textContent = 'Não foi possível mostrar os detalhes desta avaliação.' })
    .then(function () { clearTimeout(limite); revelar() });
} else revelar();
$('enviar').onclick = function () { $('aviso').textContent = ''; enviar('resposta', { token: t, resposta: $('texto').value }, this, 'Resposta enviada. Obrigado.') };
$('sair').onclick = function () { $('aviso').textContent = ''; enviar('sair', { token: t }, this, 'Pronto. Você não receberá mais estes e-mails.') };
`

// Cores e marca do layout dos e-mails/painel. Só CSS inline, sem fontes remotas; imagens só da própria origem.
const ESTILOS = `
*{box-sizing:border-box}
body{margin:0;padding:32px 16px;background:#f1f4f7;color:#0a1317;font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif}
main{max-width:560px;margin:0 auto;background:#fff;border:1px solid #dee3e9;border-radius:16px;overflow-wrap:break-word}
[hidden]{display:none!important}
.oculto{visibility:hidden}
#carregando{margin:0}
#carregando:not(:empty){display:flex;align-items:center;justify-content:center;min-height:104px;margin:0 0 20px;border:1px solid #dee3e9;border-radius:10px;color:#5d6c7b;font-size:14px}
header{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:4px 16px;padding:14px 36px;border-bottom:1px solid #dee3e9}
#identidade{display:flex;align-items:center;gap:10px;min-width:0}
#logo{flex:none;max-width:120px;max-height:32px}
#marca{min-width:0;color:var(--destaque,#0064e0);font-size:18px;font-weight:800;letter-spacing:-.3px;overflow-wrap:anywhere}
#plataforma{margin-left:auto;color:#0064e0;font-size:12px}
#plataforma a{color:inherit;font-weight:700;text-decoration:none}
#plataforma img{margin-right:4px;vertical-align:-3px}
.conteudo{padding:28px 36px}
h1{margin:0 0 20px;font-size:24px;line-height:1.25}
#frase{margin:-12px 0 20px;color:#5d6c7b}
label{font-weight:700}
.dica{margin:2px 0 8px;color:#5d6c7b;font-size:14px}
textarea{display:block;width:100%;padding:12px;border:1px solid #8595a4;border-radius:8px;font:inherit;color:inherit;resize:vertical}
textarea:focus{border-color:var(--destaque,#0064e0)}
a:focus-visible,textarea:focus-visible,button:focus-visible,.ok:focus-visible{outline:3px solid var(--destaque,#0064e0);outline-offset:2px}
button{min-height:44px;font:inherit;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
#enviar{width:100%;margin-top:16px;padding:12px 32px;border:1px solid var(--destaque,#0064e0);border-radius:10px;background:var(--cor,#0064e0);color:var(--texto,#fff);font-weight:700}
#aviso:not(:empty){margin:16px 0 0;padding:12px 16px;border-radius:8px;background:#ffe8ed;color:#9b1029}
#contexto{display:flex;align-items:center;gap:14px;margin:0 0 20px;padding:14px;border-radius:10px;background:var(--cor,#0064e0);color:var(--texto,#fff)}
#contexto h2,#contexto p{margin:0 0 4px}
.pesquisa{flex:1;min-width:0}
.pesquisa p:last-child{margin-bottom:0}
#contexto h2,#ctx-semnota,#ctx-falha,.rotulo{font-size:14px}
#ctx-falha{color:#5d6c7b}
#contexto h2,.rotulo{color:var(--texto-card,#eaf3ff)}
#contexto h2{text-transform:uppercase;letter-spacing:.6px;font-size:12px}
#ctx-titulo{font-weight:700}
#ctx-nota,#contexto #ctx-semnota{flex:none;align-self:stretch;display:flex;flex-direction:column;justify-content:center;margin:0;padding-left:16px;border-left:1px solid rgba(255,255,255,.35);text-align:center}
.rotulo{display:block}
#ctx-valor{display:block;font-size:40px;font-weight:800;line-height:1.1}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#ctx-falha{margin:0}
#ctx-falha:not(:empty){margin-bottom:16px}
.secundario{margin-top:20px;color:#5d6c7b;font-size:14px;text-align:center}
#sair{padding:0;border:0;background:none;color:inherit;text-decoration:underline}
.ok{margin-top:16px;padding:16px;border-radius:8px;background:#e8f7ed;color:#0f3d1f;font-size:16px;font-weight:700}
@media (max-width:480px){body{padding:8px}header{padding:12px 24px}.conteudo{padding:24px}h1{font-size:18px}}
@media (max-width:340px){#contexto{flex-direction:column;align-items:stretch;gap:12px}#ctx-nota,#contexto #ctx-semnota{order:-1;padding:0 0 12px;border-left:0;border-bottom:1px solid rgba(255,255,255,.35)}}
`

const HTML = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Queremos ouvir você</title>
<link id="icone" rel="icon" href="/favicon.png" type="image/png">
<style>${ESTILOS}</style></head>
<body><main><header><span id="identidade"><img id="logo" alt="" hidden><span id="marca">UserPulse</span></span><span id="plataforma" hidden>via <a href="https://userpulse.com.br/apresentacao" target="_blank" rel="noopener noreferrer"><img src="/favicon.png" alt="" width="16" height="16">UserPulse</a></span></header><div class="conteudo"><h1>Queremos ouvir você</h1><p id="frase" hidden></p>
<p id="carregando" role="status"></p>
<div aria-live="polite"><section id="contexto" aria-labelledby="ctx-h" hidden><div class="pesquisa"><h2 id="ctx-h">Pesquisa</h2><p id="ctx-titulo" hidden></p><p id="ctx-pergunta" hidden></p></div><div id="ctx-nota" hidden><span class="rotulo" aria-hidden="true">Sua nota</span><span id="ctx-valor" aria-hidden="true"></span><span class="sr" id="ctx-escala"></span><span class="rotulo">Registrada</span></div><p id="ctx-semnota" hidden>Nota não disponível.</p></section><p id="ctx-falha"></p></div>
<section id="responder" class="oculto"><label for="texto">O que podemos melhorar?</label><p class="dica" id="dica">Conte um pouco mais sobre sua experiência.</p><textarea id="texto" rows="6" maxlength="2000" aria-describedby="dica" placeholder="Escreva seu comentário aqui…"></textarea><button type="button" id="enviar">Enviar feedback</button></section>
<p id="aviso" role="alert"></p>
<section class="secundario"><button type="button" id="sair">Não quero mais receber estes e-mails</button></section>
</div></main>
<script>${SCRIPT}</script></body></html>`

const CSP = `default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-${crypto.createHash('sha256').update(SCRIPT).digest('base64')}'`

export function paginaRegua(_req: Request, res: Response) {
  res.set({ 'Content-Security-Policy': CSP, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex' })
  res.type('html').send(HTML)
}

const falha = (res: Response, err: unknown) => {
  console.error('[regua-email] página:', err instanceof Error ? err.name : 'erro')
  res.status(500).json({ erro: 'Erro ao registrar.' })
}

/** A resposta leva nota e avaliação: nada em cache. Montado antes do express.json() para cobrir os erros do parser. */
export function semCacheContexto(_req: Request, res: Response, next: NextFunction) {
  res.setHeader('Cache-Control', 'no-store')
  next()
}

/** POST só de leitura: não consome o token nem grava. */
export async function contextoPorEmail(req: Request, res: Response) {
  try {
    const contexto = await contextoPorToken(req.body?.token)
    if (contexto) return res.json(contexto)
    res.status(404).json({ erro: 'Link indisponível.' })
  } catch (err) {
    console.error('[regua-email] contexto:', err instanceof Error ? err.name : 'erro')
    res.status(500).json({ erro: 'Link indisponível.' })
  }
}

export async function responderPorEmail(req: Request, res: Response) {
  try {
    const r = await responderPorToken(req.body?.token, req.body?.resposta)
    if (r === 'ok') return res.status(204).end()
    res.status(r === 'invalido' ? 400 : 404).json({ erro: r === 'invalido' ? 'Resposta inválida.' : 'Link indisponível.' })
  } catch (err) {
    falha(res, err)
  }
}

export async function sairPorEmail(req: Request, res: Response) {
  try {
    if (await sairPorToken(req.body?.token)) return res.status(204).end()
    res.status(404).json({ erro: 'Link indisponível.' })
  } catch (err) {
    falha(res, err)
  }
}
