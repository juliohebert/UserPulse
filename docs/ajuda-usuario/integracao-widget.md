# Preparar a integração com o widget

**Categoria:** Configuração e integração  
**Para quem:** administração e responsável técnico pelo sistema integrado.  
**Versão:** 1.2 · 27/12/2026

O widget é a parte do UserPulse que apresenta conteúdos dentro do seu sistema. A equipe de conteúdo configura as mensagens no painel; a instalação é feita pelo responsável técnico no produto que vai recebê-las.

## O que a administração precisa organizar

1. Confira o cadastro em **Configurações → Sistemas**. Use [Cadastrar e organizar sistemas](sistemas.md) se precisar de orientação.
2. Combine qual sistema receberá as mensagens e quais telas serão usadas.
3. Abra **Configurações → Integração** e apresente essa página ao responsável técnico.
4. Se o conteúdo usar telas cadastradas, confira também **Configurações → Catálogo de Telas**.
5. Para ajustar a identidade visual, consulte **Configurações → Aparência**.

Essas telas exigem acesso a Configurações. O cadastramento de uma campanha, sozinho, não instala o widget no produto.

## O que o responsável técnico encontra na tela

A página **Integração** contém as seções **Instalação do script**, **Inicialização**, **Atualização de contexto em SPA** e **Eventos globais**, com exemplos e botão **Copiar**.

Use os exemplos da própria conta e ajuste-os ao produto com o responsável técnico. Não copie valores de outro cliente nem inclua senhas ou informações desnecessárias.

Em linguagem simples, a integração precisa informar:

- **Qual conta e sistema estão sendo usados.** O identificador do sistema deve corresponder ao cadastrado no painel.
- **Qual pessoa está usando o produto.** Uma identificação consistente é necessária para acompanhar progresso, respostas e confirmações.
- **Qual é a situação atual de uso.** Se a pessoa trocar de empresa, unidade ou perfil, a integração precisa atualizar esse contexto.
- **Quais ações relevantes aconteceram.** Uma campanha configurada para aparecer depois de uma ação depende do registro dessa ação pela integração.

“SPA” é um sistema que pode trocar de tela sem recarregar toda a página. Essa particularidade é tratada pelo responsável técnico; quem prepara o conteúdo não precisa programar.

## Como conferir em conjunto

Antes de liberar uma campanha, peça à equipe que confira, em um cenário de teste autorizado, se o sistema, a tela, o público e a identificação da pessoa correspondem à configuração. Use conteúdo e pessoas fictícios nesse cenário.

**Exemplo fictício:** um aviso do “Portal Horizonte” deve aparecer após abrir uma tela de relatórios. O nome usado pela integração e o destino configurado no painel precisam corresponder; apenas escrever “Relatórios” no texto não define o destino.

## Ajuda do próprio painel

A ajuda dentro do Painel UserPulse já tem integração própria. Para consultar ou administrar seus artigos, use a Central existente; não é necessário instalar o widget novamente no painel. A disponibilidade da Central em outro produto depende da liberação daquele sistema.

Se algo não aparecer, consulte [Dúvidas e problemas frequentes](troubleshooting-faq.md).
