# Contratos do widget

## Objetivo e base

Contrato técnico no `origin/main` SHA `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb` (PR #203). Esta worktree está baseada nesse SHA. A revisão da PR não comprova deploy em Render, QuarkClinic ou outro host.

## API JavaScript e carregamento

Loader `/widget-loader.js` mantém fila anterior ao IIFE. API pública inclui `init`, `track`, `updateContext`, `iniciarTour`, `abrirJornadas` e `debug` (`web/public/widget.js`). Usar loader versionado em vez de `/widget.js` sem `?v=`.

Rotas públicas em `server/src/routes/widget.ts`:

| Método | Rota | Função |
|---|---|---|
| GET | `/api/widget/campanha` | Busca campanha específica/elegível |
| GET | `/api/widget/candidatas` | Candidatas para runtime |
| POST | `/api/widget/evento` | Eventos de campanha |
| POST | `/api/widget/feedback` | Feedback geral |
| PATCH | `/api/widget/feedback/:id/telefone` | Telefone de contato |
| POST | `/api/widget/feedback/utilidade-destaque` | Utilidade de destaque |
| POST | `/api/widget/confirmacao` | Confirmação de leitura |
| POST | `/api/widget/conclusao-evento` | Conclusão vinculada a evento |
| POST | `/api/widget/eventos` | Histórico global do usuário |
| GET | `/api/widget/tour`, `/tour/candidatas` | Busca tours |
| POST | `/api/widget/tour/evento` | Eventos de tour |
| GET | `/api/widget/aparencia` | Aparência por tenant/sistema |
| GET | `/api/widget/jornadas` | Jornadas elegíveis |
| POST | `/api/widget/jornada/evento` | Progresso de jornada |

## Campos e segmentação

- `init({public_key|publicKey, slug|sistema+tela, usuario_id, ...})`: `slug` prevalece sobre sistema/tela. `public_key` identifica o tenant, não autentica o usuário final.
- Chaves contextuais planas conhecidas incluem IDs de cliente/unidade/usuário, `usuario_tipo`, organização/clínica, `Perfil`/`perfil`, `Estado`/`estado` e nomes; ver `CONTEXT_KEYS`/`canonizarContexto` em `web/public/widget.js`.
- Desde PR #203 (`7aa650d`), `perfil`/`Perfil` e `estado`/`Estado` são trimados e canonizados para `Perfil`/`Estado`; se as duas formas forem informadas, maiúsculas vencem. Valores vão para query keys `perfil`/`estado`.
- Campanhas/jornadas filtram cliente, unidade, perfil, tipo de usuário, estado e domínio. Tours têm regras JSON próprias (incluem campos como `organizacao_id`, `clinica_id`, usuário, tela/sistema e operadores).
- `init({contexto: objeto})` não copia genericamente o objeto aninhado. `contextProvider` e `updateContext` fazem merge raso; isso não é deep merge.
- `POST /api/widget/eventos` possui leitura própria de campos diretos e do objeto JSON `contexto`; não generalizar a normalização para qualquer endpoint/campo.
- `ocultarTenantId` percorre respostas e remove `tenant_id`, `codigo`, `nome_interno`; não é sanitização geral.

## Fechamento e reexibição

Fechamento manual suprime reabertura de rotina na mesma URL/config; navegação real limpa essa supressão transitória. Elegibilidade futura segue política de frequência: histórico servidor para identificado e `localStorage` nos fluxos anônimos aplicáveis. `reexibir_a_cada_24h` está implementada. Detalhes em [`../funcionalidades/reexibicao.md`](../funcionalidades/reexibicao.md).

## Cache e versionamento

`/widget-loader.js` usa `no-cache, must-revalidate`; `/widget.js` usa `max-age=31536000, immutable`; loader injeta `?v=` (`server/src/index.ts`, `web/public/widget-loader.js`). `widgetVersion.ts` prioriza `WIDGET_VERSION`, `.widget-version`, `npm_package_version`, timestamp. Determinismo depende do artefato/pipeline utilizado; arquivos versionados não provam o deployment efetivo.

## Integração QuarkClinic

Formato `Object.assign({ sistema: "QuarkClinic", contexto: contextoUserPulse }, contextoUserPulse)` informado pelo PO e análise plana/aninhada estão em [`quarkclinic.md`](quarkclinic.md). Não é confirmação do código implantado no host.

## Limitações

Não há contrato OpenAPI identificado. Rate limiting, CSP, limites de payload, navegadores suportados e domínio ativo requerem validação operacional.
