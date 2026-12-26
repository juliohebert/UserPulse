/**
 * MCP-REMOTO-01C — telas do consentimento remoto, renderizadas no servidor (sem JavaScript). Ficam em /interaction/:uid
 * porque o cookie da interação do provider só é enviado nesse caminho. Todo valor dinâmico passa por `escapar`.
 */
import type { Response } from 'express'

const DESCRICAO_ESCOPO: Record<string, string> = {
  'userpulse:connection:read': 'Confirmar o estado da conexão com o seu workspace',
  'userpulse:campaigns:read': 'Listar as campanhas do workspace, incluindo o nome interno',
  'userpulse:campaigns:metrics:read': 'Consultar as métricas das campanhas',
}

const escapar = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)

const UID = /^[A-Za-z0-9_-]{1,64}$/

/** Único destino de retorno emitido pelo servidor: o caminho interno `/interaction/<uid>`; uid fora do formato → null. */
export function caminhoLoginComRetorno(uid: string): string | null {
  return UID.test(uid) ? `/login?retorno=${encodeURIComponent(`/interaction/${uid}`)}` : null
}

const pagina = (titulo: string, corpo: string) => `<!doctype html>
<html lang="pt-BR"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapar(titulo)} · UserPulse</title><style>
body{margin:0;background:#f5f7fb;color:#0a1317;font-family:system-ui,-apple-system,"Segoe UI",Roboto,sans-serif;line-height:1.5}
main{box-sizing:border-box;max-width:34rem;margin:2rem auto;padding:1.5rem;background:#fff;border:1px solid #dee3e9;border-radius:24px;overflow-wrap:anywhere}
@media(max-width:36rem){main{margin:0;min-height:100vh;border:0;border-radius:0}}
h1{font-size:1.4rem;margin:0 0 .75rem}
.aviso{background:#fff4e5;border:1px solid #f2a918;border-radius:12px;padding:.75rem 1rem}
.acoes{display:flex;flex-wrap:wrap;gap:.75rem;margin-top:1.5rem}
button{flex:1 1 10rem;min-height:2.75rem;border-radius:999px;border:2px solid #0064e0;background:#0064e0;color:#fff;font:inherit;font-weight:700;cursor:pointer}
button.secundario{background:#fff;color:#0a1317;border-color:#ced0d4}
a{color:#0064e0}small{color:#4b4c4f}
</style></head><body><main>${corpo}</main></body></html>`

export function paginaConsentimento(d: {
  uid: string; csrf: string; clientId: string; nomeCliente: string; escopos: string[]; nome: string; email: string
}): string {
  return pagina('Autorizar acesso', `<h1>Autorizar ${escapar(d.nomeCliente)} a ler dados do UserPulse?</h1>
<p>Conta: <strong>${escapar(d.nome)}</strong> (${escapar(d.email)})<br><small>Cliente: ${escapar(d.clientId)}</small></p>
<p>O acesso é <strong>somente leitura</strong> e permite:</p>
<ul>${d.escopos.map((e) => `<li>${escapar(DESCRICAO_ESCOPO[e] ?? e)}</li>`).join('')}</ul>
<p class="aviso"><strong>Atenção:</strong> o nome interno da campanha é texto livre escrito pelo time e pode conter dados pessoais. Ao autorizar, esses dados são transferidos ao cliente conectado e ao modelo de IA que ele utiliza.</p>
<p><small>Cada token de acesso vale por 1 hora e não é renovado automaticamente: depois disso, é preciso conectar novamente. A autorização dura no máximo 24 horas e pode ser revogada antes em Configurações → Integrações → MCP ou em Minha conta.</small></p>
<form method="post" action="/interaction/${escapar(d.uid)}/confirm">
<input type="hidden" name="csrf" value="${escapar(d.csrf)}">
<div class="acoes"><button type="submit" name="consentimento" value="nao" class="secundario">Negar</button>
<button type="submit" name="consentimento" value="sim">Autorizar</button></div></form>`)
}

export function paginaErroInteracao(status: number, codigo: unknown): string {
  const mensagem = codigo === 'sessao_divergente' || codigo === 'csrf_invalido' || codigo === 'origem_invalida'
    ? 'A sessão mudou ou o pedido não é válido. Inicie a conexão novamente no cliente.'
    : status === 401 ? 'Entre no UserPulse e inicie a conexão novamente no cliente.'
      : status === 403 ? 'Sua conta não pode autorizar o MCP agora. É preciso ser administrador ativo, com acesso a Campanhas, senha definitiva (não temporária) e assinatura em dia.'
        : status === 409 ? 'Esta solicitação já foi decidida.'
          : status >= 500 ? 'Serviço indisponível no momento. Tente novamente em instantes.'
            : 'Esta solicitação é inválida ou expirou. Inicie a conexão novamente no cliente.'
  return pagina('Não foi possível autorizar', `<h1>Não foi possível autorizar</h1><p>${escapar(mensagem)}</p><p><a href="/">Voltar ao UserPulse</a></p>`)
}

/**
 * `origemRetorno` é a origem do callback registrado (da configuração, nunca da requisição): o navegador aplica
 * form-action também aos redirecionamentos que seguem o envio do formulário. Referrer-Policy `same-origin` mantém o
 * cabeçalho Origin no POST (com `no-referrer` ele viria `null`).
 */
export function enviarPagina(res: Response, status: number, html: string, origemRetorno: string): Response {
  res.setHeader('cache-control', 'no-store')
  res.setHeader('content-security-policy', `default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; frame-ancestors 'none'; form-action 'self' ${origemRetorno}`)
  res.setHeader('x-frame-options', 'DENY')
  res.setHeader('x-content-type-options', 'nosniff')
  res.setHeader('referrer-policy', 'same-origin')
  return res.status(status).type('html').send(html)
}
