import crypto from 'node:crypto'
import type { Request, Response } from 'express'
import { responderPorToken, sairPorToken } from '../lib/reguaEmail'

// REG-06B — página e ações do destinatário. O token viaja no fragmento (fora de logs de acesso) e o GET não grava nada:
// scanners de e-mail que abrem links não respondem nem descadastram.
const SCRIPT = `
var p = new URLSearchParams(location.hash.slice(1)), t = p.get('t');
var $ = function (id) { return document.getElementById(id) };
function enviar(rota, corpo, botao, ok) {
  botao.disabled = true;
  fetch('/api/regua-email/' + rota, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })
    .then(function (r) {
      if (r.ok) { botao.closest('section').textContent = ok; return }
      botao.disabled = false;
      $('aviso').textContent = r.status === 400 ? 'Escreva um texto simples de até 2000 caracteres.' : 'Este link não está mais disponível.';
    })
    .catch(function () { botao.disabled = false; $('aviso').textContent = 'Sem conexão. Tente novamente.' });
}
if (p.get('sair')) $('responder').hidden = true;
$('enviar').onclick = function () { $('aviso').textContent = ''; enviar('resposta', { token: t, resposta: $('texto').value }, this, 'Resposta enviada. Obrigado.') };
$('sair').onclick = function () { $('aviso').textContent = ''; enviar('sair', { token: t }, this, 'Pronto. Você não receberá mais estes e-mails.') };
`

const HTML = `<!DOCTYPE html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex"><title>Sobre o seu feedback</title>
<style>body{font-family:system-ui,sans-serif;max-width:32rem;margin:0 auto;padding:24px 16px;line-height:1.5}textarea{width:100%;box-sizing:border-box;font:inherit;padding:8px}button{font:inherit;min-height:44px;padding:8px 20px;margin-top:8px}</style></head>
<body><h1>Sobre o seu feedback</h1>
<section id="responder"><label for="texto">Sua resposta</label><textarea id="texto" rows="6" maxlength="2000"></textarea><button type="button" id="enviar">Enviar resposta</button></section>
<section><p>Prefere não receber mais e-mails como este?</p><button type="button" id="sair">Não quero mais receber</button></section>
<p id="aviso" role="alert"></p>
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
