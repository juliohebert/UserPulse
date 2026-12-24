-- REG-02: modelo mínimo da régua pós-feedback (aditivo; nada lê/escreve ainda). Escrita à mão: CHECKs não são
-- representáveis no schema Prisma. NÃO altera nem indexa tabelas existentes (só FKs apontando para suas PKs).

-- CreateTable
CREATE TABLE "regua_feedback_regras" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "campanha_id" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'RASCUNHO',
    "canal" TEXT NOT NULL DEFAULT 'IN_APP',
    "nota_min" INTEGER NOT NULL,
    "nota_max" INTEGER NOT NULL,
    "publico" TEXT NOT NULL DEFAULT 'SEM_OBSERVACAO',
    "mensagem" TEXT NOT NULL,
    "atraso_minutos" INTEGER NOT NULL DEFAULT 60,
    "validade_horas" INTEGER NOT NULL DEFAULT 168,
    "max_tentativas" INTEGER NOT NULL DEFAULT 1,
    "prioridade" INTEGER NOT NULL DEFAULT 100,
    "versao" INTEGER NOT NULL DEFAULT 1,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "atualizado_em" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "regua_feedback_regras_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "regua_regras_status_check" CHECK ("status" IN ('RASCUNHO', 'ATIVA', 'PAUSADA')),
    CONSTRAINT "regua_regras_canal_check" CHECK ("canal" IN ('IN_APP', 'EMAIL', 'WHATSAPP')),
    -- Capacidade do canal (ativável ou não) é regra de SERVIÇO, fail-closed (default só IN_APP): fixá-la aqui exigiria DDL a cada canal.
    CONSTRAINT "regua_regras_publico_check" CHECK ("publico" IN ('SEM_OBSERVACAO', 'TODOS_DA_FAIXA')),
    CONSTRAINT "regua_regras_faixa_check" CHECK ("nota_min" BETWEEN 0 AND 10 AND "nota_max" BETWEEN 0 AND 10 AND "nota_min" <= "nota_max"),
    CONSTRAINT "regua_regras_mensagem_check" CHECK (char_length("mensagem") BETWEEN 1 AND 500),
    CONSTRAINT "regua_regras_atraso_check" CHECK ("atraso_minutos" BETWEEN 0 AND 10080),
    CONSTRAINT "regua_regras_validade_check" CHECK ("validade_horas" BETWEEN 1 AND 720),
    CONSTRAINT "regua_regras_tentativas_check" CHECK ("max_tentativas" BETWEEN 1 AND 3),
    CONSTRAINT "regua_regras_prioridade_check" CHECK ("prioridade" BETWEEN 0 AND 1000),
    CONSTRAINT "regua_regras_versao_check" CHECK ("versao" >= 1)
);

-- CreateTable
CREATE TABLE "regua_feedback_entregas" (
    "id" TEXT NOT NULL,
    "regra_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "feedback_id" TEXT NOT NULL,
    "usuario_id" TEXT NOT NULL,
    "sistema" TEXT NOT NULL,
    "regra_versao" INTEGER NOT NULL,
    "canal" TEXT NOT NULL,
    "publico" TEXT NOT NULL,
    "mensagem" TEXT NOT NULL,
    "max_tentativas" INTEGER NOT NULL,
    "estado" TEXT NOT NULL DEFAULT 'PENDENTE',
    "tentativas" INTEGER NOT NULL DEFAULT 0,
    "disponivel_em" TIMESTAMP(3) NOT NULL,
    "expira_em" TIMESTAMP(3) NOT NULL,
    "primeira_entrega_em" TIMESTAMP(3),
    "ultima_tentativa_em" TIMESTAMP(3),
    "respondido_em" TIMESTAMP(3),
    "resposta_texto" TEXT,
    "criado_em" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "regua_feedback_entregas_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "regua_entregas_canal_check" CHECK ("canal" IN ('IN_APP', 'EMAIL', 'WHATSAPP')),
    CONSTRAINT "regua_entregas_estado_check" CHECK ("estado" IN ('PENDENTE', 'ENTREGUE', 'RESPONDIDO', 'EXPIRADO', 'CANCELADO')),
    CONSTRAINT "regua_entregas_publico_check" CHECK ("publico" IN ('SEM_OBSERVACAO', 'TODOS_DA_FAIXA')),
    CONSTRAINT "regua_entregas_usuario_check" CHECK (char_length(btrim("usuario_id")) > 0 AND char_length(btrim("sistema")) > 0),
    CONSTRAINT "regua_entregas_mensagem_check" CHECK (char_length("mensagem") BETWEEN 1 AND 500),
    CONSTRAINT "regua_entregas_tentativas_check" CHECK ("max_tentativas" BETWEEN 1 AND 3 AND "tentativas" BETWEEN 0 AND "max_tentativas"),
    CONSTRAINT "regua_entregas_janela_check" CHECK ("expira_em" > "disponivel_em"),
    -- RESPONDIDO exige horário e texto não vazio (trim, ≤2000); em qualquer outro estado nem texto nem horário.
    CONSTRAINT "regua_entregas_resposta_check" CHECK (
        ("estado" = 'RESPONDIDO' AND "respondido_em" IS NOT NULL AND "resposta_texto" IS NOT NULL
            AND char_length(btrim("resposta_texto")) > 0 AND char_length("resposta_texto") <= 2000)
        OR ("estado" <> 'RESPONDIDO' AND "respondido_em" IS NULL AND "resposta_texto" IS NULL)
    )
);

-- CreateIndex
CREATE UNIQUE INDEX "regua_regras_id_tenant_key" ON "regua_feedback_regras"("id", "tenant_id");
CREATE INDEX "regua_feedback_regras_campanha_id_status_idx" ON "regua_feedback_regras"("campanha_id", "status");
CREATE INDEX "regua_feedback_regras_tenant_id_campanha_id_idx" ON "regua_feedback_regras"("tenant_id", "campanha_id");
CREATE UNIQUE INDEX "regua_feedback_entregas_feedback_id_key" ON "regua_feedback_entregas"("feedback_id");
CREATE INDEX "regua_feedback_entregas_canal_estado_disponivel_em_idx" ON "regua_feedback_entregas"("canal", "estado", "disponivel_em");
CREATE INDEX "regua_entregas_identidade_idx" ON "regua_feedback_entregas"("tenant_id", "sistema", "usuario_id", "estado", "disponivel_em");
CREATE INDEX "regua_feedback_entregas_regra_id_idx" ON "regua_feedback_entregas"("regra_id");

-- AddForeignKey
ALTER TABLE "regua_feedback_regras" ADD CONSTRAINT "regua_feedback_regras_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "regua_feedback_regras" ADD CONSTRAINT "regua_feedback_regras_campanha_id_fkey" FOREIGN KEY ("campanha_id") REFERENCES "campanhas"("id") ON DELETE CASCADE ON UPDATE CASCADE;
-- Chave composta: a entrega só pode usar o tenant da própria regra.
ALTER TABLE "regua_feedback_entregas" ADD CONSTRAINT "regua_feedback_entregas_regra_id_tenant_id_fkey" FOREIGN KEY ("regra_id", "tenant_id") REFERENCES "regua_feedback_regras"("id", "tenant_id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "regua_feedback_entregas" ADD CONSTRAINT "regua_feedback_entregas_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "regua_feedback_entregas" ADD CONSTRAINT "regua_feedback_entregas_feedback_id_fkey" FOREIGN KEY ("feedback_id") REFERENCES "feedbacks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
