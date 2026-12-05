# Oportunidades de produto

## Objetivo e escopo

Possibilidades para decisão do PO; nenhuma é requisito aprovado.

## Oportunidades propostas

| Área | Oportunidade | Evidência/impacto possível | Prioridade sugerida |
|---|---|---|---|
| Campanhas | Explicar estados, vigência e frequência | Estados persistidos e datas significam coisas distintas; UX pode evitar confusão | P2 |
| Segmentação | Mostrar por que um contexto foi elegível/bloqueado | Regras diferentes entre campanha, tour e jornada dificultam diagnóstico | P2 |
| Widget | Facilitar diagnóstico de carregamento e versão | Loader/cache fazem parte da integração e falhas podem ser silenciosas | P2 |
| Relatórios | Publicar glossário de métricas/filtros | NPS, utilidade, clique e evento são universos diferentes | P2 |
| Integrações | Gerar snippet atualizado por loader e contexto | Guias existentes são exemplos e podem não corresponder ao host | P1 |
| Operação | Tornar deploy/smoke check identificáveis | Render, Docker e pipeline Quark não formam uma única configuração comprovada | P1 |
| Campanhas | Avaliar analytics de visualização por conteúdo | SCROLL/SLIDES têm runtime; tracking por clique não prova view por item | P3 |
| Integrações — Dots | Planejar futura integração MCP oficial com Dots em discovery independente | Iniciativa futura registrada para planejamento; casos de uso, contrato, auth, permissões e limites de tenant não definidos | P3 / futuro, prioridade a confirmar com PO |

### Planejamento futuro: MCP oficial com Dots

Registrar a integração MCP oficial com Dots como oportunidade separada de onboarding/ativação UserPulse. Não há implementação nem escopo técnico aprovado nesta auditoria. Discovery próprio deve esclarecer: casos de uso e usuários; fonte oficial/contrato MCP suportado; autenticação/autorização; operações de leitura e escrita permitidas; isolamento e seleção de tenant; dados acessíveis e minimização; auditoria, limites/rate limit, disponibilidade e manutenção. Não inferir compatibilidade nem prometer data.

## Regras e limitações

PO valida necessidade, público e prioridade. Não houve entrevistas, analytics de produto ou feedback de clientes nesta missão.
