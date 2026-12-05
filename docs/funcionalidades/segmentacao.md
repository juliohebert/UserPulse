# Segmentação e elegibilidade

## Objetivo e escopo

Descrever filtros distintos de campanhas, tours e jornadas.

## Comportamento implementado

Campanhas/jornadas têm arrays de cliente, unidade, perfil, tipo de usuário, estado e domínio. Tours usam `segmentacao_regras` JSON por campo/operador/valor. Runtime decide candidatas com contexto do host. No `origin/main` pós-PR #203, `perfil`/`Perfil` e `estado`/`Estado` são canonizados com trim; a forma maiúscula vence quando ambas coexistem.

## Regras relevantes

- Regras de destino múltiplas são OR; a segmentação contextual restringe elegibilidade.
- Domínios são normalizados no cadastro e comparados em lowercase.
- Tours usam regras JSON próprias; não assumir identidade com arrays de campanhas.
- Campanhas com arrays vazios não restringem aquele atributo. Perfil/estado/tipo têm normalização case-insensitive na revisão atual; cliente/unidade mantêm comparação exata.

## Referências

`server/src/controllers/widget.ts` (`passaSegmentacao`), `campanhas.ts`, `jornadas.ts`, `server/src/lib/dominio.ts`, schema `Campanha`/`TourGuiado`/`Jornada`, `web/public/widget.js`, PR #203.

## Dependências e contratos

Host envia sistema, tela, identidade, atributos e domínio. Catálogo `Sistema.dominios` alimenta escolhas admin; segmentação salva é avaliada no runtime.

## Pontos de atenção

Não confundir domínios cadastrados no Sistema com domínios selecionados em campanha/tour/jornada. A integração QuarkClinic não é a única consumidora SaaS.

## Limitações / não confirmado

Payload real em QuarkClinic não foi inspecionado. Novos campos/operadores exigem validar parser, backend e widget.
