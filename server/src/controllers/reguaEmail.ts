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
function mostrarContexto(c) {
  var linha = function (id, texto) { if (texto) { $(id).textContent = texto; $(id).hidden = false } };
  var a = c.avaliacao;
  linha('ctx-sistema', c.sistema);
  linha('ctx-titulo', c.titulo);
  linha('ctx-pergunta', c.pergunta);
  linha('ctx-nota', a ? 'Sua nota: ' + a.nota + ' (escala de ' + a.min + ' a ' + a.max + ')' : 'Nota não disponível.');
  if (c.titulo || c.pergunta) $('ctx-ressalva').hidden = false;
  $('contexto').hidden = false;
}
// O link de saída não carrega contexto.
if (p.get('sair')) $('responder').hidden = true;
else if (t) fetch('/api/regua-email/contexto', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: t }) })
  .then(function (r) { if (!r.ok) throw 0; return r.json() })
  .then(mostrarContexto)
  .catch(function () { $('ctx-falha').textContent = 'Não foi possível mostrar os detalhes desta avaliação.' });
$('enviar').onclick = function () { $('aviso').textContent = ''; enviar('resposta', { token: t, resposta: $('texto').value }, this, 'Resposta enviada. Obrigado.') };
$('sair').onclick = function () { $('aviso').textContent = ''; enviar('sair', { token: t }, this, 'Pronto. Você não receberá mais estes e-mails.') };
`

// Cores e marca do layout dos e-mails/painel. A CSP não permite imagens nem fontes remotas: só CSS inline.
const ESTILOS = `
*{box-sizing:border-box}
body{margin:0;padding:32px 16px;background:#f1f4f7;color:#0a1317;font:16px/1.5 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Arial,sans-serif}
main{max-width:560px;margin:0 auto;background:#fff;border:1px solid #dee3e9;border-radius:16px;overflow-wrap:break-word}
header{padding:20px 36px;border-bottom:1px solid #dee3e9;color:#0064e0;font-size:20px;font-weight:800;letter-spacing:-.3px}
.conteudo{padding:32px 36px}
h1{margin:0 0 20px;font-size:24px;line-height:1.25}
label{font-weight:700}
.dica{margin:2px 0 8px;color:#5d6c7b;font-size:14px}
textarea{display:block;width:100%;padding:12px;border:1px solid #8595a4;border-radius:8px;font:inherit;color:inherit;resize:vertical}
textarea:focus{border-color:#0064e0}
textarea:focus-visible,button:focus-visible,.ok:focus-visible{outline:3px solid #0064e0;outline-offset:2px}
button{min-height:44px;font:inherit;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
#enviar{margin-top:16px;padding:12px 32px;border:0;border-radius:10px;background:#0064e0;color:#fff;font-weight:700}
#aviso:not(:empty){margin:16px 0 0;padding:12px 16px;border-radius:8px;background:#ffe8ed;color:#9b1029}
#contexto{margin:0 0 20px;padding:14px 16px;border:1px solid #dee3e9;border-radius:12px;background:#f7f9fb}
#contexto h2,#contexto p{margin:0 0 4px}
#contexto h2,#ctx-sistema,#ctx-ressalva,#ctx-falha{color:#5d6c7b;font-size:14px}
#ctx-titulo,#ctx-nota{font-weight:700}
#contexto p:last-child{margin-bottom:0}
#ctx-falha{margin:0}
#ctx-falha:not(:empty){margin-bottom:16px}
.secundario{margin-top:28px;padding-top:16px;border-top:1px solid #dee3e9;color:#5d6c7b;font-size:14px}
.secundario p{margin:0}
#sair{padding:0;border:0;background:none;color:inherit;text-decoration:underline}
.ok{margin-top:16px;padding:16px;border-radius:8px;background:#e8f7ed;color:#0f3d1f;font-size:16px;font-weight:700}
h1+div+.ok{margin-top:0}
@media (max-width:480px){body{padding:16px 10px}header,.conteudo{padding-left:22px;padding-right:22px}#enviar{width:100%}}
`

const HTML = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sobre o seu feedback</title>
<style>${ESTILOS}</style></head>
<body><main><header>UserPulse</header><div class="conteudo"><h1>Sobre o seu feedback</h1>
<div aria-live="polite"><section id="contexto" aria-labelledby="ctx-h" hidden><h2 id="ctx-h">A avaliação que você enviou</h2><p id="ctx-sistema" hidden></p><p id="ctx-titulo" hidden></p><p id="ctx-pergunta" hidden></p><p id="ctx-nota" hidden></p><p id="ctx-ressalva" hidden>Textos atuais da pesquisa; podem ter mudado desde o seu envio.</p></section><p id="ctx-falha"></p></div>
<section id="responder"><label for="texto">Sua resposta</label><p class="dica" id="dica">Escreva do seu jeito, em até 2000 caracteres.</p><textarea id="texto" rows="6" maxlength="2000" aria-describedby="dica"></textarea><button type="button" id="enviar">Enviar resposta</button></section>
<p id="aviso" role="alert"></p>
<section class="secundario"><p>Prefere não receber mais e-mails como este?</p><button type="button" id="sair">Não quero mais receber</button></section>
</div></main>
<script>${SCRIPT}</script></body></html>`

const CSP = `default-src 'none'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'; script-src 'sha256-${crypto.createHash('sha256').update(SCRIPT).digest('base64')}'`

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
