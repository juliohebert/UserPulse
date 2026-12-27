-- UX-AJUDA-04: posição do botão da Central externa e modo das abas, por sistema. Estritamente aditiva: colunas novas,
-- sem backfill e sem alterar dados existentes. NULL = padrão do widget (direita, 88px, 24px).
ALTER TABLE "sistemas"
  ADD COLUMN "central_botao_posicao" TEXT,
  ADD COLUMN "central_botao_inferior" INTEGER,
  ADD COLUMN "central_botao_lateral" INTEGER,
  ADD COLUMN "central_abas_com_conteudo" BOOLEAN NOT NULL DEFAULT false;
