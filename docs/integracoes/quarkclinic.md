# Integração QuarkClinic — referência UserPulse

## Objetivo e escopo

Registrar formato de integração informado pelo PO e confrontá-lo com o contrato no `origin/main` SHA `9dcc9f8cbd1c77c0728a4a0423ae65ded14d27cb`. Não comprova código QuarkClinic ou snippet atualmente implantado.

## Formato fornecido pelo PO

```js
Object.assign({ sistema: "QuarkClinic", contexto: contextoUserPulse }, contextoUserPulse)
```

O PO informou que `contextoUserPulse` contém `public_key`; `Object.assign` a copia para o topo. Isto é evidência fornecida pelo PO, não inspeção do repositório/host externo.

`Object.assign` é raso e copia propriedades próprias enumeráveis:

- propriedades planas como `usuario_id`, `usuario_tipo`, `cliente_id`, `unidade_id`, `perfil`, `estado` e `public_key` ficam também no nível superior;
- o target cria `contexto` apontando inicialmente para o objeto de origem;
- uma chave `sistema` no objeto de origem sobrescreve `"QuarkClinic"`; uma chave `contexto` sobrescreve o objeto aninhado inicial;
- não realiza clone profundo, coerção nem normalização por si só.

## Compatibilidade com o UserPulse

O `init` lê chaves conhecidas no nível superior e não copia genericamente `config.contexto` aninhado. Portanto, o formato flatten importa. `usuario_id`, `usuario_tipo`, `cliente_id`, `unidade_id` e `public_key` são lidos no topo. Desde PR #203, `perfil`/`Perfil` e `estado`/`Estado` aceitam ambas grafias, trimam valores e canonizam para maiúsculas internamente; se ambas coexistirem, maiúsculas vencem. Query string enviada ao backend usa `perfil` e `estado`.

O commit `7aa650d` foi integrado ao `origin/main` atualizado pelo merge PR #203 (`9dcc9f8`), após ter sido publicado em `origin/fix/segmentacao-perfil-multiplos-valores` segundo o PO. Isso comprova estado GitHub main, não release/deploy/homologação do QuarkClinic.

## Snippet esquemático

Este exemplo mostra os campos compatíveis com o contrato; domínio e public key são placeholders:

```html
<script src="https://<dominio-userpulse>/widget-loader.js"></script>
<script>
  window.UserPulse.init(Object.assign({
    public_key: "<public_key-do-tenant>",
    sistema: "QuarkClinic",
    contexto: contextoUserPulse
  }, contextoUserPulse));
</script>
```

## Regras e integração SPA

- Host fornece `usuario_id` estável, sistema/tela (ou slug) e atributos necessários à segmentação. Nome/e-mail são opcionais e trafegam pelo browser.
- `updateContext()` reavalia contexto sem reload; `contextProvider` é consultado antes de avaliações. Merge é raso.
- `track(evento, metadata?)` exige `init` com `sistema`; com `usuario_id`, registra evento global e consulta campanhas `apos_evento`.
- `public_key` ausente/inválida falha fechado na base; sem fallback para tenant Quark.
- Não transmitir segredo nem dado pessoal desnecessário no contexto.

## Referências

[`contratos-widget.md`](contratos-widget.md), `web/public/widget.js`, `web/public/widget-loader.js`, `server/src/lib/tenantGuards.ts`, `server/src/controllers/widget.ts`, guia legado [`../integracao-quarkclinic.md`](../integracao-quarkclinic.md).

## Pendências / não confirmado

Confirmar com o responsável QuarkClinic se a fórmula, campos, public key, telas/domínios e loader correspondem ao deployment ativo. Não foram acessados código do host, CSP, rede, payload de produção ou telemetria.
