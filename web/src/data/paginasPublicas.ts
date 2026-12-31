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
  secoes: { titulo: string; texto: string; itens?: string[] }[]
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
    titulo: 'Tours guiados dentro do seu produto | UserPulse',
    descricao: 'Grave um fluxo na sua própria aplicação, revise os passos, teste no sistema real e mostre o caminho na tela em que a tarefa acontece.',
    h1: 'Tours guiados que ensinam a tarefa na própria tela',
    intro: 'Um tour apresenta orientações em sequência, destacando partes da sua aplicação. Funciona melhor para uma tarefa curta, com começo e fim claros, como filtrar um relatório ou concluir um cadastro.',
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
    ],
  }),
  produto('onboarding-de-usuarios', {
    nome: 'Onboarding de usuários',
    titulo: 'Onboarding de usuários dentro do SaaS | UserPulse',
    descricao: 'Planeje o primeiro acesso do seu SaaS combinando aviso de boas-vindas, tour curto, jornada com progresso e uma pergunta de retorno.',
    h1: 'Onboarding de usuários no lugar em que eles já estão',
    intro: 'Onboarding é o caminho entre o primeiro acesso e a primeira tarefa que mostra valor. No UserPulse, você monta esse caminho com campanhas, tours e jornadas que aparecem dentro do seu produto.',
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
    titulo: 'Central de ajuda dentro da aplicação | UserPulse',
    descricao: 'Reúna jornadas, links de documentação e novidades em um painel aberto de dentro do seu produto. Recurso configurável, sujeito a habilitação.',
    h1: 'Central de ajuda a um clique, sem sair do produto',
    intro: 'A Central de Ajuda reúne jornadas, documentações e novidades em um só painel do widget. É um recurso configurável por sistema, disponível quando habilitado para a conta.',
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
    nome: 'Feedback',
    titulo: 'Coletar feedback no produto com NPS in-app | UserPulse',
    descricao: 'Colete feedback dentro do software com pesquisa NPS in-app de 0 a 10 e comentário, no momento e para o público escolhidos, e leia as respostas no painel.',
    h1: 'Colete feedback dentro do produto, com a experiência ainda fresca',
    intro: 'Em vez de enviar a pessoa para outro lugar, a pesquisa aparece na própria aplicação, para o público e no momento que você definir.',
    secoes: [
      {
        titulo: 'A pergunta no momento do uso',
        texto: 'A pesquisa pode surgir ao abrir uma tela ou depois de uma ação enviada pelo seu sistema, como o fim de uma tarefa. Assim a resposta se refere a algo que a pessoa acabou de fazer.',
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
        titulo: 'Confirmação de leitura',
        texto: 'Quando o que importa é saber que um comunicado foi visto, a campanha pode pedir confirmação em vez de nota.',
      },
      {
        titulo: 'Leia o número junto com o volume',
        texto: 'O NPS é a porcentagem de promotores menos a de detratores, e não a média das notas. Poucas respostas pedem cautela antes de concluir o que o público inteiro pensa.',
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
    nome: 'Como reduzir chamados de suporte',
    titulo: 'Como reduzir chamados de suporte no SaaS | UserPulse',
    descricao: 'Classifique os chamados repetidos, trate a causa, leve ajuda ao contexto de uso e compare períodos para saber se funcionou.',
    h1: 'Como reduzir chamados repetidos de suporte',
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
        titulo: 'Leve a ajuda para perto da dúvida',
        texto: 'Um link para o artigo certo dentro da aplicação poupa a pessoa de procurar. Mantenha visível o caminho para falar com o suporte quando o conteúdo não resolver.',
      },
      {
        titulo: 'Compare com cuidado',
        texto: 'Anote o volume do tema antes da mudança e compare períodos equivalentes, considerando a variação de usuários ativos. Observe também se a dúvida apenas mudou de canal.',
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
