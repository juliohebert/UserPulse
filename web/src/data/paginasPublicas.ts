// Fonte única das páginas públicas indexáveis: rotas, título, descrição, canonical e sitemap.
// Lido pelas páginas, pelo prerender do build e pelos testes. Página nova entra aqui.

export const ORIGEM_PUBLICA = 'https://userpulse.com.br'

export interface PaginaPublica {
  caminho: string
  titulo: string
  descricao: string
}

export interface PaginaProduto extends PaginaPublica {
  slug: string
  nome: string
  h1: string
  intro: string
  secoes: { titulo: string; texto: string; itens?: string[]; link?: { para: string; texto: string }; imagem?: { src: string; alt: string; legenda: string; largura: number; altura: number } }[]
  relacionadas?: string[]
}

export const APRESENTACAO: PaginaPublica = {
  caminho: '/apresentacao',
  titulo: 'UserPulse | Onboarding, tours guiados e feedback in-app',
  descricao: 'UserPulse é uma plataforma brasileira de onboarding e comunicação in-app para SaaS, com jornadas, tours guiados, NPS e feedback dentro do produto.',
}

export const atributoHtml = (texto: string) => texto.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;')

// Entidades JSON-LD ligadas por @id. Só o que o conteúdo público sustenta: sem preço, avaliação, endereço ou redes.
function gerarDadosEstruturados(nome: string) {
  const raiz = `${ORIGEM_PUBLICA}/`
  const organizacao = { '@id': `${raiz}#organization` }
  const software = { '@id': `${raiz}#software` }
  return {
    '@context': 'https://schema.org',
    '@graph': [
      { '@type': 'WebSite', '@id': `${raiz}#website`, name: nome, url: raiz, inLanguage: 'pt-BR', publisher: organizacao, about: software },
      { '@type': 'Organization', ...organizacao, name: nome, url: raiz, logo: `${raiz}logo-userpulse.png` },
      {
        '@type': 'SoftwareApplication',
        ...software,
        name: nome,
        description: APRESENTACAO.descricao,
        url: urlCanonica(APRESENTACAO),
        applicationCategory: 'BusinessApplication',
        operatingSystem: 'Web',
        inLanguage: 'pt-BR',
        publisher: organizacao,
        featureList: [
          'Avisos e campanhas in-app com segmentação',
          'Confirmação de leitura',
          'Tours guiados',
          'Jornadas com acompanhamento de progresso',
          'NPS e feedback in-app',
          'Central de ajuda, quando habilitada para a conta',
        ],
      },
    ],
  }
}

/**
 * Dados estruturados e Open Graph, só no HTML pré-renderizado da apresentação (servida também na raiz). O atributo
 * data-seo-site permite à SPA removê-los ao sair da página.
 */
export function gerarHeadSite() {
  const nome = 'UserPulse'
  const og = {
    site_name: nome,
    title: APRESENTACAO.titulo,
    description: APRESENTACAO.descricao,
    url: urlCanonica(APRESENTACAO),
    locale: 'pt_BR',
  }
  return [
    ...Object.entries(og).map(([chave, valor]) => `<meta data-seo-site property="og:${chave}" content="${atributoHtml(valor)}" />`),
    // \u003c impede que um texto feche a tag script.
    `<script data-seo-site type="application/ld+json">${JSON.stringify(gerarDadosEstruturados(nome)).replace(/</g, '\\u003c')}</script>`,
  ].join('\n    ')
}

function produto(slug: string, dados: Omit<PaginaProduto, 'slug' | 'caminho'>): PaginaProduto {
  return { slug, caminho: `/produto/${slug}`, ...dados }
}

export const PAGINAS_PRODUTO: PaginaProduto[] = [
  produto('campanhas-in-app', {
    nome: 'Campanhas in-app',
    titulo: 'Campanhas in-app: avisos e novidades no SaaS | UserPulse',
    descricao: 'Ferramenta de comunicação in-app para SaaS: publique avisos e novidades dentro do sistema, escolha público, período e frequência e acompanhe os resultados.',
    h1: 'Campanhas in-app para avisar e ouvir quem usa o seu sistema',
    intro: 'No UserPulse, uma campanha é uma mensagem que aparece dentro da sua aplicação, não um disparo de e-mail. Serve para anunciar uma novidade, avisar sobre uma mudança, confirmar que um comunicado foi lido ou pedir uma nota. Depois de integrar o widget, você a cria e publica pelo painel.',
    relacionadas: ['/produto/feedback', '/produto/jornadas'],
    secoes: [
      {
        titulo: 'Avisos e novidades dentro do sistema',
        texto: 'Escolha o formato conforme a importância da mensagem.',
        itens: [
          'Modal automática: um card com texto, imagem ou vídeo e botão de ação opcional.',
          'Vários conteúdos na mesma modal, em sequência vertical ou em slides.',
          'Destaque em elemento: um selo “Novo” preso a uma parte da tela, que abre a explicação no clique.',
        ],
      },
      {
        titulo: 'Como preparar um aviso',
        texto: 'Um fluxo curto para um aviso que só precisa ser visto.',
        itens: [
          'Em Campanhas, clique em Nova Campanha, dê um nome, confira o sistema e escreva título e texto.',
          'Em Exibição, escolha Modal automática e revise a frequência.',
          'Defina Destino, Agendamento e vigência e Segmentação.',
          'Em Feedback, selecione Apenas visualizar.',
          'Clique em Criar campanha para salvar o rascunho. Depois de revisar, use Publicar e confirme.',
        ],
      },
      {
        titulo: 'Exemplos hipotéticos de avisos e novidades',
        texto: 'Uma boa mensagem diz o que muda, para quem e o que fazer a seguir.',
        itens: [
          'Novidade: “Agora você pode exportar o relatório em planilha. O botão fica no topo da lista.” Público: quem usa relatórios.',
          'Manutenção: “No sábado, das 22h às 23h, o sistema ficará indisponível. Salve o que estiver em andamento.” Com data de fim.',
          'Mudança de regra: “O fechamento do mês passa a exigir a conferência do caixa.” Com confirmação de leitura para quem faz o fechamento.',
          'Pergunta: “De 0 a 10, quanto você recomendaria o sistema a um colega?” Depois de algum tempo de uso.',
        ],
        link: { para: '/produto/feedback', texto: 'Como montar uma campanha de NPS dentro do produto' },
      },
      {
        titulo: 'Onde, quando e por quanto tempo aparece',
        texto: 'A exibição pode começar ao abrir uma tela, em um caminho de URL, ao encontrar um elemento ou depois de uma ação enviada pelo seu sistema. O início é imediato ou agendado, e o fim pode ter data marcada ou ficar em aberto.',
      },
      {
        titulo: 'Segmentação do público',
        texto: 'Filtre por cliente, unidade, perfil, tipo de usuário, estado ou domínio. Os filtros comparam o contexto que a sua aplicação informa ao widget, então um dado que ela não envia não serve para segmentar.',
      },
      {
        titulo: 'Frequência sem repetir à toa',
        texto: 'Defina se a mensagem aparece uma vez, até haver resposta ou confirmação, de novo após um intervalo em dias ou, na modal, 24 horas depois de fechada. Sem a identificação do usuário, o controle depende do navegador em que a pessoa está.',
      },
      {
        titulo: 'Comunicado com “Li e entendi”',
        texto: 'Quando não basta exibir, a campanha pede confirmação de leitura de usuários identificados. O painel mostra o total e a taxa de confirmação.',
      },
      {
        titulo: 'Resultados de cada campanha',
        texto: 'Acompanhe exibições, cliques no botão, respostas e confirmações no período escolhido, e exporte respostas e confirmações em CSV. Exibição registrada não significa que a mensagem foi lida.',
      },
    ],
  }),
  produto('tours-guiados', {
    nome: 'Tours guiados',
    titulo: 'Tours guiados e tutoriais interativos para SaaS | UserPulse',
    descricao: 'Crie tutoriais interativos na sua própria aplicação: grave o fluxo, teste no sistema real e veja no funil em que passo as pessoas param.',
    h1: 'Tours guiados: tutoriais interativos na própria tela',
    intro: 'Um tour apresenta orientações em sequência, destacando partes da sua aplicação. Funciona melhor para uma tarefa curta, com começo e fim claros, como filtrar um relatório ou concluir um cadastro.',
    relacionadas: ['/produto/onboarding-de-usuarios', '/produto/jornadas'],
    secoes: [
      {
        titulo: 'Grave o fluxo em vez de montar passo a passo',
        texto: 'Depois de integrar o widget, você abre o gravador pelo painel e percorre o fluxo no seu sistema.',
        itens: [
          'O gravador não copia textos da tela, nomes nem o que foi digitado: os títulos vêm genéricos para você escrever.',
          'Na revisão, ajuste títulos, ordem e forma de avançar antes de salvar.',
          'Gravar não publica nada. O tour só muda quando você confirma o salvamento.',
        ],
      },
      {
        titulo: 'Quem decide cada clique é o usuário',
        texto: 'O tour não clica na aplicação pela pessoa. Ela pode executar a ação no elemento destacado ou pular o passo, e a sequência também pode avançar pelo botão Próximo.',
      },
      {
        titulo: 'Escolha quando o tour aparece',
        texto: 'Um tour pode ser usado sozinho ou dentro de uma jornada. No uso autônomo, a abertura segue o gatilho que você configurar.',
        itens: [
          'Entrada em uma tela, trecho do endereço ou presença de um elemento.',
          'Evento enviado pelo seu sistema ou comando feito pela integração.',
          'Segmentação para limitar o público que vê o tour.',
        ],
      },
      {
        titulo: 'Teste antes e revise depois',
        texto: 'O modo teste abre o tour salvo na aplicação real sem registrar eventos nem conclusões. Quando a tela do seu produto mudar, revise os elementos destacados, porque um botão removido pode deixar o passo sem alvo.',
      },
      {
        titulo: 'Tutorial interativo, vídeo ou artigo?',
        texto: 'O tour serve quando a pessoa precisa fazer algo agora, na tela dela. Um vídeo ajuda a mostrar a visão geral, e um artigo atende melhor quem quer consultar regras e exceções. Os três podem conviver.',
        link: { para: '/recursos/criar-tours-sem-codigo', texto: 'Passo a passo para criar um tour sem programar cada etapa' },
      },
      {
        titulo: 'Veja em que passo o tutorial trava',
        texto: 'O painel de cada tour mostra um funil por passo. A queda é uma estimativa, baseada em quem viu um passo e não chegou ao seguinte, e não explica sozinha o motivo.',
        itens: [
          'Passos em que o elemento esperado não foi encontrado na tela.',
          'Separação entre aberturas autônomas e feitas dentro de uma jornada.',
          'Avaliação opcional na tela final: não ajudou, ajudou ou muito útil.',
        ],
        link: { para: '/recursos/reduzir-chamados-de-suporte', texto: 'Como usar tours contra dúvidas repetidas no suporte' },
      },
    ],
  }),
  produto('onboarding-de-usuarios', {
    nome: 'Onboarding de usuários',
    titulo: 'Onboarding de usuários em SaaS, dentro do produto | UserPulse',
    descricao: 'Planeje o primeiro acesso do seu SaaS combinando aviso de boas-vindas, tour curto, jornada com progresso e uma pergunta de retorno.',
    h1: 'Onboarding de usuários em SaaS, no lugar em que eles já estão',
    intro: 'Onboarding é o caminho entre o primeiro acesso e a primeira tarefa que mostra valor. No UserPulse, você monta esse caminho com campanhas, tours e jornadas que aparecem dentro do seu produto.',
    relacionadas: ['/produto/tours-guiados', '/produto/jornadas'],
    secoes: [
      {
        titulo: 'Comece pela primeira tarefa importante',
        texto: 'Antes de criar conteúdo, escolha uma única ação que um usuário novo precisa conseguir fazer. Um percurso curto e específico costuma ser mais fácil de seguir do que uma apresentação de todos os menus.',
      },
      {
        titulo: 'Um roteiro possível',
        texto: 'Use apenas as peças que fizerem sentido para o seu produto.',
        itens: [
          'Um aviso de boas-vindas dizendo o que a pessoa vai conseguir fazer.',
          'Um tour curto na tela em que a primeira tarefa acontece.',
          'Uma jornada com as próximas etapas, para retomar depois.',
          'Uma pergunta de retorno quando a pessoa já tiver usado o produto.',
        ],
      },
      {
        titulo: 'Exemplo hipotético: primeiro acesso em um sistema de agendamento',
        texto: 'A tarefa escolhida é marcar o primeiro horário. O restante fica para depois.',
        itens: [
          'No primeiro login, um aviso curto apresenta esse objetivo.',
          'Na tela da agenda, um tour de poucos passos acompanha a marcação.',
          'Uma jornada guarda as etapas seguintes, como convidar a equipe.',
        ],
        link: { para: '/recursos/onboarding-saas', texto: 'Método para escolher a primeira conquista e cortar etapas' },
      },
      {
        titulo: 'Mostre o conteúdo certo para cada perfil',
        texto: 'Seu sistema informa o contexto do usuário, como o perfil, e a segmentação usa essa informação. Assim, quem administra e quem apenas consulta podem receber orientações diferentes.',
      },
      {
        titulo: 'Observe onde as pessoas param',
        texto: 'Acompanhe a conclusão de tours e os resultados das jornadas. Quem ainda não concluiu não necessariamente desistiu: use o número como ponto de partida para investigar.',
      },
    ],
  }),
  produto('jornadas', {
    nome: 'Jornadas',
    titulo: 'Jornadas de aprendizado com progresso | UserPulse',
    descricao: 'Organize tours, campanhas e links em pacotes, acompanhe o progresso de usuários identificados e teste a sequência antes de publicar.',
    h1: 'Jornadas para organizar o aprendizado em etapas',
    intro: 'Uma jornada reúne atividades em pacotes. Cada etapa pode abrir um tour, uma campanha ou um link, formando uma sequência que a pessoa acompanha no próprio ritmo.',
    secoes: [
      {
        titulo: 'Monte a estrutura',
        texto: 'Crie pacotes por assunto e adicione as etapas na ordem desejada.',
        itens: [
          'Marque quais pacotes e etapas são obrigatórios.',
          'Defina se as etapas podem ser refeitas e se os pacotes podem ser abertos fora de ordem.',
          'Restrinja a jornada a um sistema e segmente o público quando precisar.',
        ],
      },
      {
        titulo: 'Prepare como rascunho',
        texto: 'Enquanto a jornada está inativa, os usuários não a veem. A prévia e o teste na aplicação ajudam a conferir textos e ordem, sem contabilizar resultados reais.',
      },
      {
        titulo: 'Acompanhe o andamento',
        texto: 'Os resultados mostram quantas pessoas identificadas abriram, iniciaram e concluíram a jornada, além da taxa de conclusão entre quem iniciou.',
      },
      {
        titulo: 'Pergunte se ajudou',
        texto: 'Você pode pedir uma avaliação opcional ao final, com três respostas: não ajudou, ajudou ou muito útil.',
      },
    ],
  }),
  produto('central-de-ajuda', {
    nome: 'Central de ajuda',
    titulo: 'Central de ajuda dentro do produto SaaS | UserPulse',
    descricao: 'Reúna jornadas, links de documentação e novidades em um painel aberto de dentro do seu produto. Recurso configurável, sujeito a habilitação.',
    h1: 'Central de ajuda dentro do produto, a um clique da dúvida',
    intro: 'A Central de Ajuda reúne jornadas, documentações e novidades em um só painel do widget. É um recurso configurável por sistema, disponível quando habilitado para a conta.',
    relacionadas: ['/produto/jornadas', '/produto/tours-guiados'],
    secoes: [
      {
        titulo: 'Três abas, um só lugar',
        texto: 'A pessoa abre a Central quando tiver uma dúvida e escolhe o que consultar.',
        itens: [
          'Jornadas: percursos com tours, campanhas e links.',
          'Documentações: título, resumo, categoria e o link HTTPS do seu artigo.',
          'Novidades: comunicados sobre o que mudou, com link opcional.',
        ],
      },
      {
        titulo: 'Seus artigos continuam onde estão',
        texto: 'A Central não hospeda a sua documentação: ela organiza os links para o conteúdo que você já publica. Cada item pode ficar em rascunho, ser publicado ou arquivado.',
      },
      {
        titulo: 'Busca em documentações e novidades',
        texto: 'Nessas duas abas, a pessoa pesquisa por título, resumo ou categoria. O texto da página aberta pelo link não entra na busca, então escreva o título e o resumo com as palavras que o seu usuário usaria.',
      },
      {
        titulo: 'Por onde começar o conteúdo',
        texto: 'Publique primeiro as respostas para as dúvidas que o seu suporte mais repete, em vez de tentar documentar o sistema inteiro antes de abrir a Central.',
        link: { para: '/recursos/reduzir-chamados-de-suporte', texto: 'Como levantar as dúvidas que se repetem' },
      },
      {
        titulo: 'Aberta sob demanda',
        texto: 'O acesso pode ser um ícone ao lado de um elemento do seu cabeçalho ou um botão flutuante. A consulta acontece quando a pessoa clica.',
      },
      {
        titulo: 'O que não publicar ali',
        texto: 'O catálogo é consultado com a chave pública do widget, que não autentica o usuário final. Cadastre apenas conteúdo que possa ser público, sem dados pessoais, credenciais ou informações internas.',
      },
    ],
  }),
  produto('feedback', {
    nome: 'Pesquisa NPS e feedback',
    titulo: 'Campanhas de NPS in-app e feedback no SaaS | UserPulse',
    descricao: 'Faça uma campanha de NPS dentro do seu SaaS: nota de 0 a 10 com comentário, público e frequência definidos, cálculo explicado e respostas no painel.',
    h1: 'Campanhas de NPS in-app e feedback para ouvir quem usa o seu produto',
    intro: 'Uma campanha de NPS pergunta, em uma escala de 0 a 10, quanto a pessoa recomendaria o produto. No UserPulse, a pesquisa aparece na própria aplicação, para o público e no momento que você definir, depois que o widget é integrado.',
    relacionadas: ['/recursos/como-coletar-feedback-in-app'],
    secoes: [
      {
        titulo: 'A pergunta no momento do uso',
        texto: 'A pesquisa pode surgir ao abrir uma tela ou depois de uma ação enviada pelo seu sistema, como o fim de uma tarefa. Assim a resposta se refere a algo que a pessoa acabou de fazer.',
      },
      {
        titulo: 'Como criar uma campanha de NPS no UserPulse',
        texto: 'O caminho abaixo é para quem tem permissão para gerenciar Campanhas.',
        itens: [
          'Em Campanhas, clique em Nova Campanha, confira o sistema e use Modal automática em Exibição.',
          'Escreva o título e a pergunta no conteúdo, como “De 0 a 10, quanto você recomendaria o sistema a um colega?”.',
          'Abra a etapa Feedback e escolha Enviar feedback. Decida se a observação junto com a nota será obrigatória e se a pessoa pode fechar sem responder.',
          'Revise a frequência em Exibição, além de Destino, Segmentação e datas.',
          'Clique em Criar campanha. Com o rascunho revisado, use Publicar e confirme.',
          'Não use Destaque em elemento para esse fluxo: ele não oferece a mesma configuração de pesquisa NPS e confirmação.',
        ],
      },
      {
        titulo: 'Dois exemplos de campanha em um SaaS',
        texto: 'Cenários hipotéticos. Use uma campanha para cada momento, para ler os resultados separadamente. Como a repetição é definida em cada campanha, evite que a mesma pessoa receba as duas em sequência.',
        itens: [
          'Depois do onboarding. Público: quem concluiu a configuração inicial. Gatilho: a ação de conclusão enviada pelo seu sistema. Repetição: até haver resposta, mas a pesquisa só pode voltar quando o gatilho elegível ocorrer de novo; se a conclusão acontece uma única vez e você quer novas oportunidades, prefira uma tela que a pessoa revisita depois de concluir. Exemplo de convite ao comentário: “O que mais pesou na sua nota?”. Leitura: as notas refletem o começo do uso, não a relação de longo prazo.',
          'Tarefa recorrente, como o fechamento mensal. Público: o perfil que faz essa tarefa. Gatilho: a ação de fechamento concluído. Repetição: após um intervalo, por exemplo de 90 dias, contado a partir da resposta; se a pessoa ignorar a pesquisa, esse intervalo não é garantido, e ela só volta quando a ação ocorrer de novo. Exemplo de convite ao comentário: “O que poderia melhorar?”. Leitura: compare períodos com público e momento parecidos.',
        ],
      },
      {
        titulo: 'Modelos de pergunta e convite sem indução',
        texto: 'Pergunte de forma neutra, sem sugerir a nota esperada nem oferecer algo em troca de uma avaliação alta.',
        itens: [
          'Pergunta: “De 0 a 10, quanto você recomendaria este sistema a um colega?”.',
          'Convite: “Sua opinião ajuda a decidir o que melhorar. Leva pouco tempo.”',
          'Evite: “Está gostando tanto quanto a gente imagina? Dê um 10!”.',
        ],
      },
      {
        titulo: 'NPS com espaço para o motivo',
        texto: 'A nota vai de 0 a 10 e o comentário pode ser opcional ou obrigatório.',
        itens: [
          'Mensagens diferentes para detratores (0 a 6), neutros (7 e 8) e promotores (9 e 10).',
          'Frequência de reexibição e possibilidade de fechar sem responder.',
          'Segmentação, destino e período de exibição.',
        ],
      },
      {
        titulo: 'Como calcular o NPS',
        texto: 'O NPS é a porcentagem de promotores menos a de detratores, e não a média das notas. O resultado vai de -100 a 100. Os neutros não são subtraídos, mas entram no total de respostas.',
        itens: [
          'Exemplo hipotético: 50 respostas, sendo 25 promotores, 15 neutros e 10 detratores.',
          'Promotores são 50% e detratores, 20%: o NPS é 30.',
        ],
        imagem: {
          src: '/imagens/painel-nps-exemplo.webp',
          alt: 'Painel UserPulse: NPS +30,0; 25 promotores (50%), 15 neutros (30%) e 10 detratores (20%); distribuição das notas de 0 a 10.',
          legenda: 'Captura do painel UserPulse com as 50 respostas fictícias do exemplo acima. Não representa resultados de um cliente.',
          largura: 991,
          altura: 565,
        },
      },
      {
        titulo: 'Segmentação e frequência',
        texto: 'Pergunte a quem já usou o produto o suficiente para opinar. É possível filtrar por dados que a sua aplicação informa ao widget, como cliente, unidade e perfil. Decida também se a pergunta aparece uma vez, até haver resposta ou de novo após um intervalo em dias. Sem a identificação do usuário, esse controle depende do navegador.',
      },
      {
        titulo: 'Quantas respostas são suficientes',
        texto: 'Não existe um mínimo que sirva para todo produto. Com 20 respostas, uma única pessoa que passa de promotora a detratora muda o índice em 10 pontos. Informe sempre a quantidade de respostas junto do NPS e lembre que quem respondeu pode pensar diferente de quem ignorou a pergunta.',
      },
      {
        titulo: 'O que fazer com cada resposta',
        texto: 'O tratamento é um trabalho da sua equipe. Combine antes quem lê os comentários e em que prazo.',
        itens: [
          'Detratores: procure o problema descrito e separe defeito, dificuldade de uso e pedido de melhoria.',
          'Neutros: veja o que faltou para a experiência ser recomendável.',
          'Promotores: registre o que a pessoa valoriza, para não piorar isso em uma mudança.',
        ],
      },
      {
        titulo: 'Erros comuns ao avaliar uma campanha',
        texto: 'Antes de concluir que a satisfação subiu ou caiu, confira como as respostas foram obtidas.',
        itens: [
          'Comparar períodos em que o público, o momento ou o texto da pergunta mudaram.',
          'Olhar só o índice e não ler a distribuição das notas e os comentários.',
          'Perguntar no meio de uma tarefa, quando a pessoa ainda não sabe o resultado.',
          'Pedir opinião e não definir quem vai responder aos problemas relatados.',
        ],
      },
      {
        titulo: 'Limites desta medição',
        texto: 'O NPS indica uma disposição a recomendar, mas não mostra sozinho a causa nem garante renovação. A pesquisa alcança apenas quem abre a aplicação, então quem deixou de usar o produto não é ouvido por ela.',
      },
      {
        titulo: 'Confirmação de leitura',
        texto: 'Quando o que importa é saber que um comunicado foi visto, a campanha pode pedir confirmação em vez de nota.',
        link: { para: '/produto/campanhas-in-app', texto: 'Avisos e novidades em campanhas in-app' },
      },
      {
        titulo: 'Compare períodos e perfis',
        texto: 'Além do índice do período escolhido, o dashboard detalha o resultado para apoiar a leitura.',
        itens: [
          'Evolução do NPS por mês, trimestre ou ano, com comparação opcional entre anos.',
          'NPS por perfil, quando a sua aplicação informa o tipo de usuário ao widget.',
        ],
        link: { para: '/recursos/como-medir-satisfacao-no-software', texto: 'Como escolher o que medir além do NPS' },
      },
      {
        titulo: 'Acompanhe no painel',
        texto: 'O dashboard da campanha reúne resultados e comentários, e os resultados podem ser exportados em CSV.',
      },
    ],
  }),
]

function artigo(slug: string, dados: Omit<PaginaProduto, 'slug' | 'caminho'>): PaginaProduto {
  return { slug, caminho: `/recursos/${slug}`, ...dados }
}

export const PAGINAS_RECURSOS: PaginaProduto[] = [
  artigo('como-coletar-feedback-in-app', {
    nome: 'Como coletar feedback in-app',
    titulo: 'Como coletar feedback in-app: quando perguntar | UserPulse',
    descricao: 'Exemplos e decisões para pedir feedback dentro do software: o momento da pergunta, o público, o comentário aberto e a leitura do resultado.',
    h1: 'Como coletar feedback in-app sem atrapalhar o usuário',
    intro: 'Perguntar dentro do software aproxima a resposta da experiência, mas também interrompe. Antes de publicar uma pesquisa, decida o que você fará com a resposta: se nada puder mudar por causa dela, é melhor não perguntar.',
    relacionadas: ['/produto/feedback', '/produto/campanhas-in-app'],
    secoes: [
      {
        titulo: 'Roteiro prático em cinco passos',
        texto: 'Escreva as respostas antes de publicar a primeira pergunta.',
        itens: [
          '1. Decisão: o que pode mudar com a resposta e quem é responsável.',
          '2. Momento: depois de qual tela ou tarefa a pergunta aparece.',
          '3. Público e repetição: quem viveu a situação e quando pode ser perguntado de novo.',
          '4. Pergunta: uma só, com a escala explicada e espaço para comentário.',
          '5. Retorno: quando ler, como agrupar os assuntos e como avisar sobre o que mudou.',
        ],
        link: { para: '/produto/feedback', texto: 'Calcular e tratar o resultado de uma campanha de NPS' },
      },
      {
        titulo: 'Quando perguntar',
        texto: 'Prefira o fim de uma tarefa ao começo dela e associe o momento ao que você quer saber.',
        itens: [
          'Depois de emitir um relatório: o resultado atendeu ao que a pessoa procurava?',
          'Depois de algumas semanas de uso: ela recomendaria o produto, na escala de 0 a 10?',
          'Logo após uma mudança de tela: o novo caminho ficou claro? Explique na pergunta o que significa cada ponta da escala.',
        ],
      },
      {
        titulo: 'Para quem perguntar',
        texto: 'Segmente por quem viveu a situação. Perguntar sobre uma função financeira a quem nunca a acessa gera notas sem informação. Limite também a repetição: a mesma pergunta a cada visita cansa e reduz a disposição de responder.',
      },
      {
        titulo: 'Comentário opcional ou obrigatório',
        texto: 'O comentário explica a nota. Obrigatório, ele traz mais contexto de quem responde, mas pode afastar quem só daria a nota. Comece opcional e ajuste a mensagem do campo à nota: a quem deu nota baixa, pergunte o que atrapalhou; a quem deu nota alta, o que mais ajudou.',
      },
      {
        titulo: 'Como ler o resultado',
        texto: 'Veja quantas pessoas responderam antes de olhar o índice. No NPS, subtraia a porcentagem de notas de 0 a 6 da porcentagem de notas 9 e 10. Depois, agrupe os comentários por assunto, separe o que é defeito do que é pedido e avise quem respondeu sobre o que mudou.',
      },
      {
        titulo: 'Um exemplo hipotético',
        texto: 'Um SaaS muda a tela de fechamento de caixa. A equipe pergunta apenas ao perfil que faz o fechamento, depois que a ação é concluída, com comentário opcional. Ao fim do período combinado, lê as notas baixas primeiro, corrige o que se repete e só então pergunta de novo.',
      },
    ],
  }),
  artigo('onboarding-saas', {
    nome: 'Como montar o onboarding de um SaaS',
    titulo: 'Onboarding SaaS: como planejar o primeiro acesso | UserPulse',
    descricao: 'Um método para planejar o onboarding do seu SaaS: escolher a primeira conquista, cortar etapas, orientar no momento certo e revisar com dados.',
    h1: 'Como montar o onboarding de um SaaS',
    intro: 'Um bom primeiro acesso não precisa mostrar tudo. Precisa levar a pessoa até um resultado que ela reconheça como útil. Este roteiro ajuda a planejar esse caminho antes de escolher qualquer ferramenta.',
    relacionadas: ['/produto/onboarding-de-usuarios', '/produto/jornadas'],
    secoes: [
      {
        titulo: '1. Defina a primeira conquista',
        texto: 'Escreva em uma frase o que um usuário novo deve conseguir na primeira sessão, com um verbo e um resultado. “Emitir o primeiro relatório” orienta melhor do que “conhecer a plataforma”.',
      },
      {
        titulo: '2. Liste o caminho e corte o que puder',
        texto: 'Faça a tarefa você mesmo, do zero, anotando cada tela e cada decisão. Para cada item, pergunte:',
        itens: [
          'A pessoa precisa disso agora ou pode configurar depois?',
          'Existe um valor padrão que evitaria a escolha?',
          'O texto da própria tela resolveria, se fosse reescrito?',
        ],
      },
      {
        titulo: '3. Separe por perfil',
        texto: 'Quem administra a conta costuma precisar configurar. Quem foi convidado costuma precisar executar. Se os objetivos são diferentes, os roteiros também devem ser.',
      },
      {
        titulo: '4. Oriente onde a dúvida aparece',
        texto: 'Prefira uma instrução curta na tela da tarefa a um manual entregue no primeiro login. Permita fechar e retomar: nem todo mundo quer ser guiado naquele momento.',
      },
      {
        titulo: '5. Meça e revise',
        texto: 'Acompanhe quantas pessoas chegam à primeira conquista e em que etapa param. Converse com algumas delas antes de mudar o roteiro, porque o número mostra onde olhar, não o motivo.',
      },
    ],
  }),
  artigo('criar-tours-sem-codigo', {
    nome: 'Como criar tours sem código',
    titulo: 'Como criar tours guiados sem programar cada passo | UserPulse',
    descricao: 'Da escolha da tarefa à manutenção: como gravar, escrever, testar e revisar um tour guiado sem programar cada passo.',
    h1: 'Como criar um tour guiado sem programar cada passo',
    intro: 'Sem código não significa sem preparação. No UserPulse, o widget precisa antes ser integrado à sua aplicação, uma tarefa de desenvolvimento. Depois disso, os tours são gravados e editados pelo painel.',
    relacionadas: ['/produto/tours-guiados', '/produto/onboarding-de-usuarios'],
    secoes: [
      {
        titulo: 'Escolha uma tarefa só',
        texto: 'Bons candidatos são tarefas frequentes, com começo e fim claros, em que as pessoas costumam hesitar. Se o roteiro ficar longo, divida em dois tours.',
      },
      {
        titulo: 'Grave o percurso',
        texto: 'Abra o gravador pelo painel e execute a tarefa no seu sistema. Use uma conta de teste com dados fictícios e siga o caminho que um usuário comum faria.',
      },
      {
        titulo: 'Escreva passos que orientam',
        texto: 'Os títulos gravados vêm genéricos. Ao reescrever:',
        itens: [
          'Diga o que fazer e por quê, não apenas o nome do botão.',
          'Use as mesmas palavras que aparecem na tela.',
          'Mantenha uma ação por passo.',
          'Remova passos que só descrevem o que já é evidente.',
        ],
      },
      {
        titulo: 'Teste como quem não conhece o sistema',
        texto: 'Use o modo teste na aplicação real, em uma tela menor e com outro perfil de acesso. Confira se cada elemento destacado existe para aquele perfil.',
      },
      {
        titulo: 'Cuide do tour depois de publicado',
        texto: 'Inclua a revisão dos tours no lançamento de mudanças de interface. Um passo que aponta para um elemento removido confunde mais do que ajuda.',
      },
    ],
  }),
  artigo('reduzir-chamados-de-suporte', {
    nome: 'Como reduzir chamados com tours',
    titulo: 'Como reduzir chamados de suporte com tours guiados | UserPulse',
    descricao: 'Classifique os chamados repetidos, veja quando um tour guiado ajuda, quando é melhor corrigir a tela e como comparar períodos.',
    h1: 'Como reduzir chamados de suporte com tours e ajuda no produto',
    intro: 'O objetivo não é dificultar o contato, e sim evitar que a mesma dúvida precise virar chamado. Nem todo chamado é evitável, e o efeito de cada ação varia de produto para produto.',
    relacionadas: ['/produto/central-de-ajuda', '/produto/tours-guiados'],
    secoes: [
      {
        titulo: 'Descubra o que se repete',
        texto: 'Separe os chamados de um período recente por assunto e tela de origem. Comece pelos temas que aparecem muitas vezes e têm resposta estável.',
      },
      {
        titulo: 'Trate a causa antes de explicar',
        texto: 'Para cada tema, identifique de onde vem a dúvida:',
        itens: [
          'Erro ou comportamento inesperado: corrija o produto.',
          'Rótulo ou mensagem confusa: reescreva o texto da tela.',
          'Tarefa com várias etapas: ofereça um passo a passo.',
          'Mudança recente: avise quem é afetado.',
          'Consulta ocasional: mantenha um artigo fácil de achar.',
        ],
      },
      {
        titulo: 'Quando um tour ajuda, e quando não',
        texto: 'O tour atende dúvidas sobre como fazer. Ele não corrige erro, falta de permissão nem uma regra de negócio que precisa ser mudada.',
        itens: [
          'Bom candidato: tarefa curta, repetida nos chamados, com o mesmo caminho para quem pergunta.',
          'Mau candidato: caso que depende de análise individual ou de dados que só o suporte vê.',
        ],
        link: { para: '/produto/tours-guiados', texto: 'Como funcionam os tours guiados do UserPulse' },
      },
      {
        titulo: 'Um exemplo hipotético de recorte',
        texto: 'Muitos chamados perguntam como exportar um relatório. A equipe cria um tour só para isso, restrito à tela de relatórios, e acompanha em que passo as pessoas param. Se muitas param no filtro, o rótulo do filtro é revisto antes de o tour ganhar mais texto.',
      },
      {
        titulo: 'Leve a ajuda para perto da dúvida',
        texto: 'Um link para o artigo certo dentro da aplicação poupa a pessoa de procurar. Mantenha visível o caminho para falar com o suporte quando o conteúdo não resolver.',
      },
      {
        titulo: 'Compare com cuidado',
        texto: 'Anote o volume do tema antes da mudança e compare períodos equivalentes, considerando a variação de usuários ativos. Observe também se a dúvida apenas mudou de canal.',
      },
    ],
  }),
  artigo('como-medir-satisfacao-no-software', {
    nome: 'Como medir satisfação no software',
    titulo: 'Pesquisa de satisfação dentro do software | UserPulse',
    descricao: 'Como fazer pesquisa de satisfação dentro do software: separe produto, tarefa e ajuda, escolha cada pergunta e não conclua demais com poucas respostas.',
    h1: 'Pesquisa de satisfação dentro do software: o que perguntar',
    intro: 'Uma única nota não diz se a pessoa gosta do produto, se conseguiu concluir uma tarefa ou se a explicação serviu. Medir satisfação começa por decidir qual dessas perguntas você quer responder.',
    relacionadas: ['/produto/feedback', '/recursos/como-coletar-feedback-in-app'],
    secoes: [
      {
        titulo: 'Três medidas que não se substituem',
        texto: 'Cada uma tem pergunta, público e frequência próprios. Não some nem faça média entre elas.',
        itens: [
          'Relacionamento: a pessoa recomendaria o produto? O NPS, de 0 a 10, é uma forma usual de perguntar.',
          'Tarefa: ela conseguiu fazer o que veio fazer? Combine uma pergunta curta com o registro de conclusão do seu sistema.',
          'Ajuda: a orientação foi útil? Avalie o conteúdo logo depois do uso.',
        ],
      },
      {
        titulo: 'O que dá para registrar no UserPulse',
        texto: 'A campanha coleta nota de 0 a 10 com comentário. Ao final de um tour, e opcionalmente de uma jornada, a pessoa pode responder se não ajudou, ajudou ou foi muito útil. Essas avaliações de conteúdo não entram no cálculo do NPS.',
        link: { para: '/produto/feedback', texto: 'Conheça a pesquisa NPS in-app' },
      },
      {
        titulo: 'Defina a linha de base antes de mudar',
        texto: 'Anote o resultado atual, a quantidade de respostas, o público e o momento da pergunta. Se algum deles mudar, a comparação seguinte deixa de medir a mesma coisa.',
      },
      {
        titulo: 'Cuidado com quem não respondeu',
        texto: 'Quem responde pode ser diferente de quem ignora. Acompanhe a proporção entre respostas e exibições e procure outros sinais de uso e de suporte antes de decidir.',
      },
      {
        titulo: 'Transforme o resultado em uma decisão',
        texto: 'Escolha um problema recorrente nos comentários, diga quem vai tratar e combine quando perguntar de novo. Uma medição sem responsável vira só um número no painel.',
        link: { para: '/recursos/como-coletar-feedback-in-app', texto: 'Quando perguntar e para quem pedir feedback' },
      },
    ],
  }),
]

export const PAGINAS_CONTEUDO = [...PAGINAS_PRODUTO, ...PAGINAS_RECURSOS]

export const PAGINAS_PUBLICAS: PaginaPublica[] = [APRESENTACAO, ...PAGINAS_CONTEUDO]

export const paginasRelacionadas = (pagina: PaginaProduto) => PAGINAS_CONTEUDO.filter(
  p => pagina.relacionadas?.includes(p.caminho) || p.relacionadas?.includes(pagina.caminho))

export const urlCanonica = (pagina: PaginaPublica) => `${ORIGEM_PUBLICA}${pagina.caminho}`

export const gerarSitemap = () => `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${PAGINAS_PUBLICAS.map(p => `  <url>\n    <loc>${urlCanonica(p)}</loc>\n  </url>`).join('\n')}
</urlset>
`
