// Novidades da Unxet mostradas no sino do topo.
//
// Cada PR para a develop adiciona o que mudou em NEXT_RELEASE (a próxima
// versão, ainda em teste). No lançamento, `npm run release` move tudo para
// uma entrada nova NO TOPO de RELEASE_ENTRIES, com a data do dia.
// O número da versão é calculado sozinho:
// - só correções ("fixed"): sobe o último número (2.10.0 -> 2.10.1)
// - tem novidade ou melhoria: sobe o do meio (2.10.1 -> 2.11.0)
// - major: true (muda o jeito de usar o sistema): sobe o primeiro (-> 3.0.0)
// Escreva para quem usa o sistema (sem termos técnicos) e marque com
// adminOnly o que só administradores enxergam.

export type ChangeKind = "new" | "improved" | "fixed";

export interface ReleaseChange {
  kind: ChangeKind;
  text: string;
  adminOnly?: boolean;
}

export interface ReleaseEntry {
  /** AAAA-MM-DD */
  date: string;
  /** Versão grande, que muda o jeito de usar o sistema */
  major?: boolean;
  changes: ReleaseChange[];
}

export interface Release extends ReleaseEntry {
  version: string;
}

/**
 * Versão estimada da Unxet antes de existir esta lista (02/11/2026):
 * 1.0 em fev/2026 (atendentes, setores e painel), 2.0 na reformulação de
 * 06/10/2026 e uma versão nova a cada dia com entrega até 24/10.
 */
export const BASE_VERSION = "2.9.0";

/** Calcula a versão de cada entrada (mais nova primeiro) a partir da base. */
export function computeReleases(
  entries: ReleaseEntry[],
  baseVersion: string,
): Release[] {
  let [major, minor, patch] = baseVersion.split(".").map(Number);
  const oldestFirst = [...entries].reverse().map((entry) => {
    if (entry.major) {
      major += 1;
      minor = 0;
      patch = 0;
    } else if (entry.changes.some((c) => c.kind !== "fixed")) {
      minor += 1;
      patch = 0;
    } else {
      patch += 1;
    }
    return { ...entry, version: `${major}.${minor}.${patch}` };
  });
  return oldestFirst.reverse();
}

export const CHANGE_KIND_LABELS: Record<ChangeKind, string> = {
  new: "Novidades",
  improved: "Melhorias",
  fixed: "Correções",
};

export const CHANGE_KIND_ORDER: ChangeKind[] = ["new", "improved", "fixed"];

/**
 * Próxima versão, em teste na develop. Só aparece no sino fora da produção
 * e precisa estar vazia na main (o CI confere nos PRs para a main).
 * Para versão grande, rode `npm run release -- --major` no lançamento.
 */
// prettier-ignore
export const NEXT_RELEASE: ReleaseChange[] = [
  {
    kind: "new",
    text: "Imóveis na OLX: imobiliárias conectam a conta da OLX em Configurações > Integrações e anunciam, atualizam e retiram cada imóvel do Catálogo pelo botão OLX, vendo se o anúncio está no ar.",
  },
  {
    kind: "new",
    text: "Chat da OLX na caixa de entrada: as mensagens de quem se interessa por um anúncio chegam no canal OLX, com o imóvel no topo da conversa, e a resposta sai pelo Unxet (só texto). Quem já conectou a OLX precisa conectar de novo em Configurações > Integrações.",
  },
  {
    kind: "improved",
    text: "OLX: o card em Configurações > Integrações mostra o saldo do plano (anúncios usados, destaques disponíveis e a renovação), e o anúncio de cada imóvel mostra o último e o próximo destaque e quantos interessados vieram pelo chat.",
  },
  {
    kind: "fixed",
    text: "Catálogo: foto em pé como capa não deixa mais o card do item mais alto que os outros.",
  },
  {
    kind: "fixed",
    text: "Iniciar conversa: com um só WhatsApp conectado, o sistema não pergunta mais por qual número falar. Ele só mostra por onde a conversa vai sair.",
  },
];

const RELEASE_ENTRIES: ReleaseEntry[] = [
  {
    date: "2026-12-16",
    changes: [
      {
        kind: "improved",
        text: "Admin e cargos que veem todas as conversas: na conversa de um atendente, a bolinha azul mostra quantas mensagens ele ainda não leu. Ela some quando o atendente abre a conversa.",
      },
      {
        kind: "improved",
        text: "Admin e cargos que veem todas as conversas respondem em qualquer conversa, a qualquer momento, sem precisar se adicionar nela. A conversa continua com o atendente responsável.",
      },
      {
        kind: "fixed",
        text: "Lista de conversas: a bolinha azul com o número de mensagens não lidas ficava escondida atrás da aba do Chat da equipe, na borda direita da tela. Agora a aba tem o seu espaço e a bolinha aparece sempre.",
      },
    ],
  },
  {
    date: "2026-12-14",
    changes: [
      {
        kind: "fixed",
        text: "Iniciar conversa: com um só WhatsApp conectado, o sistema não pergunta mais por qual número falar. Ele só mostra por onde a conversa vai sair.",
      },
    ],
  },
  {
    date: "2026-12-11",
    changes: [
      {
        kind: "improved",
        text: "A aba do Chat da equipe na lateral da tela tem um X para fechar. Fechada, fica só uma setinha na borda para trazê-la de volta, e a setinha fica azul quando chega mensagem nova.",
      },
    ],
  },
  {
    date: "2026-12-09",
    changes: [
      {
        kind: "improved",
        text: "Contato compartilhado na conversa aparece como cartão, com nome e telefone. Embaixo, Conversar inicia uma conversa com ele e Adicionar à carteira salva o cliente na Carteira de clientes. Se ele já estiver lá, o botão vira Ver na carteira.",
      },
      {
        kind: "improved",
        text: "Localização compartilhada aparece como cartão, com o nome do lugar, o endereço e o botão Abrir no Google Maps. Na localização em tempo real, a conversa avisa para acompanhar pelo WhatsApp do celular.",
      },
    ],
  },
  {
    date: "2026-12-09",
    changes: [
      {
        kind: "new",
        text: "Importar contatos: na Carteira de clientes, o botão Importar contatos traz sua base por planilha (.xlsx ou .csv) ou pela agenda do celular (.vcf). Quem usa WhatsApp por QR Code também pode buscar os contatos do próprio aparelho. Antes de gravar, você confere a lista; quem já está na Carteira não é duplicado. Nos cargos personalizados, a permissão nova é Importar contatos.",
      },
      {
        kind: "fixed",
        text: "A Carteira de clientes voltou a abrir quando há cliente sem nome: no lugar do nome aparece o telefone.",
      },
      {
        kind: "new",
        text: "Origem dos anúncios: quando o cliente chega por um anúncio do Facebook ou do Instagram que abre o WhatsApp, o Instagram ou o Messenger, a conversa mostra \"Veio do anúncio\" com o nome dele, e a negociação criada no funil guarda o anúncio. Em Relatórios, a aba Anúncios mostra leads, negociações, vendas, conversão e valor ganho de cada anúncio.",
      },
      {
        kind: "new",
        text: "Logo da empresa: em Configurações > Dados da empresa, o administrador envia a logo, que aparece ao lado do nome da empresa no topo do app para toda a equipe.",
      },
      {
        kind: "new",
        text: "Segmento da empresa: em Dados da empresa, escolha Imobiliária, Veículos, Moda e roupas ou Outro. Na imobiliária, o Catálogo vira Imóveis, com venda ou aluguel, tipo, quartos, vagas, área, condomínio, IPTU e localização; em veículos, marca, modelo, ano, quilometragem e câmbio; em moda, tamanhos e cores.",
      },
      {
        kind: "improved",
        text: "Assistente de IA procura no Catálogo com filtros, como \"apartamento de 2 quartos até R$ 500 mil no Centro\", e as fotos enviadas pelo bot, pela IA ou pelo anexo da conversa levam os dados do imóvel, do veículo ou do produto.",
      },
      {
        kind: "new",
        text: "Dados da empresa: em Configurações, o administrador cadastra e edita nome, razão social, CNPJ ou CPF, telefone, e-mail, site e endereço da empresa. O nome da empresa agora aparece no topo do app para toda a equipe.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Catálogo: cadastre seus produtos com nome, preço, descrição e até 10 fotos, e encontre qualquer um pela busca. Fica no menu, em Vendas e marketing.",
      },
      {
        kind: "new",
        text: "Bots: a nova etapa \"Catálogo\" mostra a lista de produtos ao cliente e envia as fotos, o preço e a descrição do que ele escolher.",
      },
      {
        kind: "new",
        text: "Assistente de IA: com a opção \"Pode mostrar o Catálogo\" na etapa de IA do bot, a IA procura os produtos, informa o preço e manda as fotos na conversa.",
      },
      {
        kind: "new",
        text: "Conversas: \"Produto\" no botão de anexos envia ao cliente as fotos de um produto do Catálogo, com nome, preço e descrição. No cadastro, o preço é digitado só com números e já aparece em reais.",
      },
      {
        kind: "improved",
        text: "Assistente de IA lembra o nome do cliente: quando ele diz como se chama, nos próximos atendimentos a IA chama o cliente pelo nome sem perguntar de novo. O nome no cadastro continua sendo o que a equipe escolheu, e o nome editado pela equipe na Carteira de clientes também vale para a IA.",
      },
      {
        kind: "improved",
        text: "Assistente de IA recebe um resumo dos atendimentos anteriores do cliente, para dar continuidade sem perguntar de novo o que ele já contou.",
      },
      {
        kind: "improved",
        text: "Assistente de IA lembra do atendimento inteiro, até o limite de respostas por atendimento configurado, em vez de só das últimas mensagens.",
      },
    ],
  },
  {
    date: "2026-12-08",
    changes: [
      {
        kind: "new",
        text: "Botão \"Fale conosco\" no topo: abre uma conversa no WhatsApp com a equipe da Unxet, com a mensagem já pronta.",
      },
    ],
  },
  {
    date: "2026-12-04",
    changes: [
      {
        kind: "new",
        text: "Bots: na etapa sem botões (como um bot só com a mensagem de boas-vindas), escolha o que acontece depois da mensagem: \"Passar para o atendente\", que leva a conversa na hora para Pendentes (ou direto para o atendente da vez, se o setor usa rodízio), ou \"Encerrar o bot\". Dá para escolher o setor que recebe.",
      },
    ],
  },
  {
    date: "2026-12-03",
    changes: [
      {
        kind: "new",
        text: "Pix no anexo da conversa: cadastre as chaves Pix da empresa uma vez e envie para o cliente com dois cliques. Ele recebe a chave e o nome de quem recebe, com o botão Copiar chave Pix.",
      },
      {
        kind: "new",
        text: "Cargos: nova permissão \"Gerenciar chaves Pix\". Só quem tem essa permissão (e o administrador) cadastra e apaga as chaves Pix da empresa; os outros só enviam.",
        adminOnly: true,
      },
      {
        kind: "fixed",
        text: "Bots: dá para ativar um bot que só manda a mensagem de boas-vindas, sem botões na etapa inicial.",
      },
    ],
  },
  {
    date: "2026-12-01",
    changes: [
      {
        kind: "fixed",
        text: "Assistente de IA entende os áudios do cliente: ela espera a transcrição antes de responder, em vez de pedir para o cliente escrever.",
      },
      {
        kind: "fixed",
        text: "Agendamento pela IA: quem pede um horário de manhã, à tarde ou à noite recebe opções desse período, e a IA procura em outros dias antes de passar a conversa para a equipe.",
      },
      {
        kind: "fixed",
        text: "Agendamento pela IA: remarcar funciona mesmo quando o cliente já tem o máximo de horários marcados, e o horário escolhido entre as opções oferecidas é marcado mais rápido.",
      },
      {
        kind: "new",
        text: "Assistente de IA no funil de vendas: com a nova opção \"Pode colocar o cliente no funil de vendas\" na etapa de IA do bot, a IA cria a negociação quando o cliente mostra interesse em um serviço ou marca um horário.",
      },
      {
        kind: "new",
        text: "Agenda e funil juntos: ao marcar um agendamento como Atendido, a negociação do cliente vai para Ganho no funil (ou é criada já como ganha, com o valor do serviço).",
      },
      {
        kind: "new",
        text: "Conversas: \"Adicionar ao funil\" no menu de três pontinhos cria a negociação do cliente sem sair do chat.",
      },
    ],
  },
  {
    date: "2026-11-30",
    changes: [
      {
        kind: "fixed",
        text: "Bot com assistente de IA: o cliente recebe só as boas-vindas cadastradas no bot. A IA não manda outra apresentação e espera o cliente responder, mesmo quando ele manda duas mensagens seguidas no começo.",
      },
      {
        kind: "fixed",
        text: "Assistente de IA responde mais rápido e mostra \"digitando...\" para o cliente enquanto prepara a resposta (conexões por QR Code).",
      },
    ],
  },
  {
    date: "2026-11-29",
    changes: [
      {
        kind: "fixed",
        text: "Setor com rodízio: o cliente novo não aparece mais por um instante em Pendentes antes de ir para as conversas abertas do atendente da vez, e o som de conversa nova só toca para quem recebeu.",
      },
      {
        kind: "new",
        text: "Chat da equipe sempre à mão: no computador, ele fica numa aba na borda direita da tela, com o número de mensagens não lidas. Clique para abrir a conversa no canto da tela, sem sair de onde você está, com o canal Geral e as pessoas da equipe na lateral. Mensagem nova da equipe toca um som próprio, que dá para silenciar no botão de som da janela.",
      },
      {
        kind: "new",
        text: "Chat da equipe com arquivos, fotos, áudios e figurinhas: envie pelo clipe, arraste o arquivo para a conversa ou cole uma imagem copiada. Para mandar áudio, clique no microfone com o campo de mensagem vazio. As figurinhas são as mesmas favoritas que você usa com os clientes.",
      },
      {
        kind: "new",
        text: "Painel: novo número \"Mensagens no chat da equipe\" em Hoje, com quantas mensagens a equipe trocou no chat interno desde a meia-noite, comparado com ontem até o mesmo horário.",
      },
      {
        kind: "new",
        text: "Painel: para quem usa o Assistente com IA, uma seção nova mostra quantas respostas a IA deu hoje, quantas já foram usadas no mês e quantas ainda restam do limite.",
      },
    ],
  },
  {
    date: "2026-11-26",
    changes: [
      {
        kind: "new",
        text: "Agenda: um calendário da empresa, por dia, semana ou mês, com a cor de cada profissional. Marque, remarque, confirme presença, registre falta e cancele horários. Cada profissional tem os próprios horários de trabalho, folgas e serviços, e cada serviço tem a sua duração.",
      },
      {
        kind: "new",
        text: "Lembrete de horário: o cliente recebe uma mensagem no WhatsApp antes do horário marcado (por exemplo, 1 dia antes). No WhatsApp oficial, use um modelo aprovado pela Meta com a data, a hora, o profissional e o serviço.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Assistente com IA marcando horários: na etapa de IA do bot, ligue \"Pode marcar horários na Agenda\" e a IA consulta os horários livres, marca, remarca, confirma e desmarca pelo WhatsApp. Cada ação aparece na conversa para a equipe.",
        adminOnly: true,
      },
    ],
  },
  {
    date: "2026-11-25",
    changes: [
      {
        kind: "improved",
        text: "Fotos na conversa: dá para dar zoom sem baixar. Use a roda do mouse, os botões + e −, clique duas vezes na foto ou, no celular, abra com dois dedos. Com a foto ampliada, arraste para ver outra parte.",
      },
      {
        kind: "improved",
        text: "Campanhas agora saem só pelo WhatsApp oficial (API da Meta), com modelo aprovado. Disparar para muitos clientes pelo WhatsApp por QR Code é o que mais leva o número a ser bloqueado, então essa opção foi desligada para proteger o seu número. As conversas pelo QR Code continuam normalmente.",
      },
      {
        kind: "improved",
        text: "Plano Essencial: agora com até 4 atendentes, até 3 departamentos (com transferências), Instagram e Messenger, além do Painel e dos Relatórios.",
        adminOnly: true,
      },
    ],
  },
  {
    date: "2026-11-24",
    changes: [
      {
        kind: "fixed",
        text: "Pesquisa de satisfação: o cliente que volta a escrever depois de 2 horas com um \"Bom dia\" ou \"Boa tarde\" reabre a conversa, em vez de a mensagem ficar escondida no atendimento finalizado. Ao desligar a pesquisa, quem ainda não tinha respondido deixa de ser esperado, e a resposta ao menu do bot não é mais confundida com nota.",
      },
    ],
  },
  {
    date: "2026-11-22",
    changes: [
      {
        kind: "improved",
        text: "Conversas do WhatsApp por QR Code: quando o cliente manda várias fotos de uma vez, elas aparecem juntas como álbum, igual no WhatsApp. Clique nas fotos para ver todas, passando com as setas.",
      },
      {
        kind: "improved",
        text: "Enquetes do WhatsApp por QR Code agora aparecem como no celular, com as opções e quantos votaram em cada uma. Em \"Ver votos\" você vê quem escolheu cada opção. Para votar, use o WhatsApp no celular da empresa.",
      },
      {
        kind: "improved",
        text: "Fotos, vídeos e áudios de visualização única não entram mais na conversa: o WhatsApp só deixa abrir no celular (o WhatsApp Web também não mostra).",
      },
      {
        kind: "new",
        text: "Departamentos podem dividir as conversas entre os atendentes: em \"Editar departamento\", escolha \"Dividir entre os atendentes\" e cada conversa nova vai direto para um atendente online do setor, um de cada vez, já aberta. Administradores ficam fora do rodízio, e se ninguém estiver online a conversa fica em Pendentes. As automações do chat continuam valendo. O modo padrão continua sendo a fila de espera.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Quando alguém transfere uma conversa para você, toca um som e aparece um aviso no canto da tela com quem transferiu e o cliente, e o botão \"Abrir conversa\" leva direto até ela. O aviso também continua no sino.",
      },
      {
        kind: "new",
        text: "Agora toca um som quando um cliente manda mensagem. Ele não toca na conversa que você está vendo, nas conversas de outros atendentes nem enquanto o bot está atendendo. Para desligar os sons, abra \"Meu perfil\".",
      },
      {
        kind: "improved",
        text: "Automações do chat: os tempos do SLA da primeira resposta, da volta para a fila de espera e do fechamento automático agora são escolhidos em botões (como \"30 minutos\" ou \"24 horas\"). Para outro tempo, use a opção \"Customizado\" e informe os minutos.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Ao abrir em tela cheia uma conversa que estava na janela flutuante (ou o contrário), as mensagens aparecem na hora, sem esperar carregar de novo.",
      },
      {
        kind: "improved",
        text: "Mensagem que o WhatsApp não conseguiu entregar ao cliente agora aparece com o aviso \"Não entregue\" em vermelho, em vez de ficar com um tique só. Clique em \"Reenviar\" para mandar de novo. Se várias mensagens não forem entregues, confira a conexão do número em Integrações.",
      },
      {
        kind: "improved",
        text: "Conversas do WhatsApp por QR Code: fotos enviadas em álbum, figurinhas, vídeos redondos, mensagens temporárias e de visualização única agora aparecem na conversa. Listas de opções, botões e modelos que chegam de outras empresas mostram o texto e as opções, e enquetes mostram as alternativas. Antes, vários desses formatos apareciam como \"Mensagem em um formato que o Unxet ainda não exibe\".",
      },
      {
        kind: "improved",
        text: "Mensagem que o cliente editou no WhatsApp agora aparece com \"Editada\" ao lado da hora. Clique em \"Editada\" para ver o texto de antes. Edição de legenda de foto, vídeo e documento também passa a aparecer.",
      },
      {
        kind: "new",
        text: "WhatsApp por QR Code: agora dá para editar uma mensagem de texto enviada por engano. Na setinha da mensagem, clique em \"Editar\" (vale por até 15 minutos depois do envio, como no WhatsApp). O cliente vê o texto novo com a marca \"Editada\".",
      },
      {
        kind: "new",
        text: "WhatsApp por QR Code: o clipe ganhou \"Localização\". Cole o link do Google Maps (ou use a localização do aparelho) e o cliente recebe o mapa, que abre no aplicativo de mapas dele.",
      },
      {
        kind: "improved",
        text: "WhatsApp por QR Code: vídeos MP4 (até 64 MB) podem ser enviados em \"Fotos e vídeos\" e chegam ao cliente como vídeo, não como arquivo. Na conversa, os vídeos enviados e recebidos tocam direto na mensagem.",
      },
      {
        kind: "new",
        text: "WhatsApp por QR Code: agora dá para enviar figurinhas. Como no WhatsApp, cada atendente tem as suas favoritas: na setinha de uma figurinha da conversa, escolha \"Adicionar às favoritas\". No clipe, clique em \"Figurinha\" para enviar uma das favoritas, tirar alguma da lista no X ou criar uma a partir de uma imagem (ela já entra nas favoritas). Na conversa, as figurinhas aparecem soltas, sem balão, como no WhatsApp.",
      },
      {
        kind: "improved",
        text: "Departamentos: ao escolher \"Dividir entre os atendentes\", a tela mostra quem participa do rodízio e avisa quando o setor só tem administradores (nesse caso todas as conversas ficariam em Pendentes).",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Links nas mensagens agora são clicáveis e abrem em outra aba: o mapa de uma localização, convites de grupo e qualquer site que o cliente mandar.",
      },
      {
        kind: "improved",
        text: "Enviar localização: o link do botão \"Compartilhar\" do Google Maps (maps.app.goo.gl) agora funciona, e as coordenadas podem ser escritas com vírgula, como -1,4558, -48,4902.",
      },
      {
        kind: "fixed",
        text: "Vídeos apareciam como \"Documento\" na lista de conversas, na mensagem respondida e na notificação do celular. Agora aparecem como \"Vídeo\".",
      },
      {
        kind: "fixed",
        text: "\"Reenviar\" de uma localização ou de um contato que não foi entregue mandava só o texto. Agora reenvia o mapa ou o cartão de contato.",
      },
      {
        kind: "improved",
        text: "Conversa: a tecla Esc cancela a resposta citada, e \"Editar mensagem\" abre com o cursor no fim do texto. A opção \"Editar\" some do menu sozinha quando passam os 15 minutos.",
      },
      {
        kind: "new",
        text: "Conversa: Pix recebido pelo WhatsApp ganhou o botão \"Copiar código Pix\" (ou \"Copiar chave Pix\"), que copia o código certinho para colar no banco. Localizações enviadas ou recebidas têm o botão \"Abrir no Google Maps\": no celular abre o app do Maps e no computador abre o mapa numa nova aba.",
      },
      {
        kind: "new",
        text: "Depois de ler o QR Code de novo, uma faixa abaixo da barra superior mostra a sincronização do WhatsApp: primeiro a busca pelas mensagens que chegaram enquanto o número esteve desconectado e depois quantas já entraram nas conversas, até concluir.",
      },
    ],
  },
  {
    date: "2026-11-17",
    changes: [
      {
        kind: "fixed",
        text: "Mensagem que o WhatsApp entrega com horas de atraso não aciona mais o bot: ela aparece na conversa no horário em que o cliente escreveu e só reabre a conversa finalizada se for a última mensagem do cliente, com o aviso \"chegou atrasada\". O bot também não manda mais as boas-vindas repetidas quando várias mensagens chegam ao mesmo tempo.",
      },
    ],
  },
  {
    date: "2026-11-16",
    changes: [
      {
        kind: "fixed",
        text: "Clientes de outros países: no cadastro de cliente e no cadastro manual das Campanhas, escolha o país ao lado do número (o Brasil já vem selecionado) e digite só o número. Antes, um número estrangeiro podia ser confundido com DDD e não era salvo. O \"Editar cliente\" também ganhou o país, para corrigir números que ficaram errados.",
      },
    ],
  },
  {
    date: "2026-11-15",
    changes: [
      {
        kind: "improved",
        text: "Mais segurança nos arquivos: documentos recebidos que poderiam conter código (como HTML ou SVG) abrem só como texto ou são baixados, e o envio de certificado PFX mostra um aviso sobre a chave privada.",
      },
      {
        kind: "new",
        text: "Tutoriais novos: Instalar a Unxet no celular (Android e iPhone, com notificações), Usar o Banco de arquivos, Pesquisa de satisfação e Grupos e mensagens enviadas pelo celular. Veja em Tutoriais, no menu lateral.",
      },
      {
        kind: "new",
        text: "Grupos do WhatsApp: cada número de QR Code pode receber as mensagens dos grupos (Configurações > Integrações > \"Receber mensagens de grupos\", desligado por padrão). Cada grupo vira uma conversa, com o nome de quem escreveu em cada mensagem, e você responde direto no grupo. Bot, IA e pesquisa de satisfação não atuam em grupos.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Mensagens enviadas pelo celular: cada número de QR Code pode mostrar na conversa as mensagens que a empresa mandou direto pelo celular ou pelo WhatsApp Web (Configurações > Integrações > \"Mostrar mensagens enviadas pelo celular\", desligado por padrão). Elas aparecem como enviadas, com o nome \"Pelo celular\".",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Pesquisa de satisfação: a nota agora é sempre de 0 a 10 e não tem mais prazo para resposta. Se o cliente responder dias depois, a nota é registrada sem reabrir a conversa; notas com vírgula (como 9,5) são arredondadas. Avaliações antigas continuam nos relatórios, convertidas para 0 a 10.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Menu da mensagem: passe o mouse no balão (ou segure no celular) e clique na setinha para Responder citando a mensagem, Reagir com emoji, Copiar o texto ou Baixar o arquivo. As respostas citadas e as reações dos clientes também aparecem na conversa. Responder e Reagir valem para o WhatsApp.",
      },
      {
        kind: "improved",
        text: "Apagar mensagem agora é uma permissão dos cargos (\"Apagar mensagens\"). O administrador continua podendo apagar; para os demais, marque a permissão no cargo.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Conversas: o texto formatado do WhatsApp agora aparece formatado no chat. *Negrito*, _itálico_, ~tachado~ e ```monoespaçado``` deixam de mostrar os símbolos.",
      },
      {
        kind: "new",
        text: "Ver contato: nos três pontinhos da conversa, a opção \"Ver contato\" abre a Carteira de Clientes já no cliente, com dados e notas.",
      },
      {
        kind: "new",
        text: "WhatsApp por QR Code: o sistema agora percebe quando um número conectado para de receber mensagens num horário em que costuma receber. Ele reinicia a conexão sozinho e avisa no sino; se as mensagens não voltarem, avisa de novo para ler o QR Code em Integrações.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "WhatsApp por QR Code: as mensagens que os clientes mandaram enquanto o número esteve desconectado agora são recuperadas. Alguns minutos depois de ler o QR Code de novo, elas aparecem nas conversas com o horário em que foram enviadas, sem acionar o bot.",
      },
    ],
  },
  {
    date: "2026-11-13",
    changes: [
      {
        kind: "improved",
        text: "Reabrir conversa automaticamente não pode mais ser desligado: quando o cliente responde depois de um atendimento finalizado, a mensagem volta para a mesma conversa, com todo o histórico. Quem está com a opção desligada pode ligar em Automações do chat.",
        adminOnly: true,
      },
    ],
  },
  {
    date: "2026-11-13",
    changes: [
      {
        kind: "new",
        text: "Arquivos CSV e PFX: planilhas em CSV e certificados digitais em PFX agora podem ser enviados na conversa, no banco de arquivos e nas mensagens agendadas.",
      },
    ],
  },
  {
    date: "2026-11-12",
    changes: [
      {
        kind: "new",
        text: "Arquivos XML: agora dá para enviar XML (como o da nota fiscal) na conversa, no banco de arquivos e nas mensagens agendadas. O XML que o cliente manda também chega como documento, pronto para abrir ou baixar.",
      },
      {
        kind: "new",
        text: "Arquivos OFX: o extrato bancário em OFX também pode ser enviado na conversa, no banco de arquivos e nas mensagens agendadas.",
      },
      {
        kind: "fixed",
        text: "Planilhas do Excel (e arquivos do Word e do PowerPoint) eram recusadas no envio em computadores sem o Office instalado. Agora são aceitas normalmente.",
      },
    ],
  },
  {
    date: "2026-11-12",
    changes: [
      {
        kind: "new",
        text: "Cancelar gravação de áudio: enquanto grava, aparece uma lixeira ao lado do botão de enviar (ou aperte Esc) para descartar o áudio sem mandar para o cliente. Sair da conversa no meio da gravação também descarta o áudio, em vez de enviar pela metade.",
      },
      {
        kind: "new",
        text: "Painel: nova lista Atendimentos de hoje, com todas as conversas que tiveram movimento no dia. Cada card mostra o departamento, a situação (em atendimento, na fila, no bot ou finalizada) e o responsável, e clicar abre a conversa. Dá para filtrar por situação.",
      },
      {
        kind: "improved",
        text: "Lista de conversas: o card agora mostra também o departamento, ao lado do responsável (ex.: Você - Fiscal), quando a empresa tem mais de um departamento.",
      },
      {
        kind: "new",
        text: "Bloquear contato: na conversa, em Mais ações > Bloquear contato, ou pelo menu Contatos bloqueados (que também bloqueia um número que ainda nem escreveu). As mensagens de quem está bloqueado são descartadas assim que chegam (não abrem conversa, não acionam bot nem IA) e a empresa também não envia para ele: conversas, campanhas e agendamentos. A lista mostra quem bloqueou, o motivo e quantas mensagens foram barradas, e dá para desbloquear a qualquer momento.",
      },
      {
        kind: "new",
        text: "Nova permissão nos cargos: Bloquear contatos. Administradores já podem; para os demais, marque a permissão no cargo.",
        adminOnly: true,
      },
    ],
  },
  {
    date: "2026-11-11",
    changes: [
      {
        kind: "new",
        text: "Banco de arquivos (menu Atendimento): guarde tabelas de preço, contratos, catálogos e outros arquivos da empresa, organizados em pastas, e envie numa conversa pelo + > Banco de arquivos, sem procurar no computador. Ali também ficam as imagens e documentos que a equipe já enviou, para mandar de novo sem salvar antes. Na aba Das conversas ficam todos os arquivos enviados e recebidos, com busca por cliente e atalho para abrir a conversa ou salvar o arquivo na biblioteca.",
      },
      {
        kind: "new",
        text: "Nova permissão nos cargos: Gerenciar banco de arquivos (adicionar, editar e apagar arquivos da biblioteca). Sem ela, a pessoa só envia os arquivos nas conversas.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Agendar mensagem (na Carteira de clientes e no Funil de vendas) agora aceita um arquivo: foto, vídeo, áudio ou documento, do computador ou do Banco de arquivos. O texto vai como legenda e pode ficar vazio.",
      },
      {
        kind: "new",
        text: "Arquivos da conversa: o botão de clipe no topo da conversa mostra todas as fotos, documentos, áudios e vídeos trocados com o cliente, com filtro por tipo e atalho para salvar no Banco de arquivos.",
      },
      {
        kind: "new",
        text: "Carteira de clientes: botão Editar para corrigir o nome, o telefone e o e-mail do cliente.",
      },
    ],
  },
  {
    date: "2026-11-11",
    changes: [
      {
        kind: "new",
        text: "Carteira de clientes: botão Novo cliente. Informe nome e WhatsApp, escolha o número da empresa e a conversa já abre em atendimento com você, pronta para enviar mensagem. Nos detalhes de um cliente, Iniciar conversa faz o mesmo.",
      },
      {
        kind: "new",
        text: "Transferir conversa para uma pessoa: escolha o atendente e ele vira o responsável, já podendo responder o cliente, e recebe um aviso no sino. A transferência para um setor continua disponível.",
      },
      {
        kind: "improved",
        text: "Conversa finalizada agora mostra o botão Iniciar conversa: você fica como responsável e pode escrever para o cliente na hora.",
      },
      {
        kind: "fixed",
        text: "Pesquisa de satisfação: a nota do cliente não reabre mais a conversa encerrada quando o WhatsApp entrega a mesma mensagem duas vezes. Uma nota fora da escala também não reabre a conversa e, se a mensagem pedir uma escala diferente da escolhida em Automações (por exemplo, de 1 a 10), vale a da mensagem.",
      },
      {
        kind: "fixed",
        text: "Conversa transferida para uma pessoa de outro setor (ou sem setor) agora aparece na lista dela e abre normalmente. Antes, ela não via a conversa e, ao abrir pela Carteira de clientes ou pelo aviso, aparecia \"Conversa não encontrada\".",
      },
    ],
  },
  {
    date: "2026-11-10",
    changes: [
      {
        kind: "improved",
        text: "Administradores podem alterar o nome de cada atendente em Atendentes > Editar. É esse nome que aparece no chat e nas mensagens enviadas ao cliente.",
        adminOnly: true,
      },
      {
        kind: "fixed",
        text: "Pesquisa de satisfação: respostas como \"5, obrigado!\", \"Nota: 4\" ou \"5️⃣\" contam como nota, e um \"Obrigado!\" antes da nota não reabre mais a conversa encerrada.",
      },
    ],
  },
  {
    date: "2026-11-09",
    changes: [
      {
        kind: "new",
        text: "Mais de um atendente na mesma conversa: além de transferir, o responsável pode adicionar colegas (botão Atendentes na conversa). Quem for adicionado vê a conversa na aba Em atendimento, mesmo sendo de outro setor, recebe os avisos e responde junto. O responsável continua sendo quem transfere e finaliza.",
      },
      {
        kind: "new",
        text: "Nome do atendente nas mensagens: o cliente recebe o nome de quem respondeu na primeira linha (ex.: \"Maria:\" e, embaixo, a mensagem). No chat, o nome aparece acima de cada mensagem enviada. Dá para desligar em Automações de conversa.",
      },
      {
        kind: "improved",
        text: "Cliente que fala com mais de um número da empresa: o contato é um só e cada número tem a própria conversa. Agora cada conversa mostra por qual número chegou, o chat avisa quando o cliente também está falando pelo outro número (com atalho para abrir) e a ficha do cliente em Contatos lista as conversas de cada número.",
      },
      {
        kind: "improved",
        text: "Conversa de um número removido da empresa: agora aparece \"(removido)\" ao lado do número, o chat avisa que não é possível responder por ali e o campo de mensagem fica bloqueado. Quando uma mensagem não sai, o aviso diz o motivo (ex.: conversa com outro atendente, muitas mensagens seguidas) em vez de só \"Não foi possível enviar\".",
      },
      {
        kind: "fixed",
        text: "Empresas com mais de um número do WhatsApp oficial: a resposta e o bot sempre saem pelo número em que o cliente falou.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Pesquisa de satisfação com a escala que você quiser: escolha a nota mínima e a máxima (por exemplo, de 1 a 5, de 1 a 10 ou de 0 a 10) em Automações de conversa. Os relatórios passam a usar a nova escala e convertem as avaliações antigas, então a média continua comparável.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "No chat, o nome de quem enviou cada mensagem agora aparece com uma cor própria para cada atendente e as iniciais ao lado do balão, facilitando ver quem respondeu quando há mais de um atendente na conversa.",
      },
    ],
  },
  {
    date: "2026-11-08",
    changes: [
      {
        kind: "fixed",
        text: "WhatsApp via QR Code: ao reconectar, o QR Code às vezes aparecia como imagem quebrada. Agora ele aparece certo e, se não carregar, um botão Tentar novamente gera outro.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Sino de notificações: o sino do topo agora mostra os avisos do sistema, como o limite do Assistente com IA, e cada aviso leva para a tela do assunto. Quando a Unxet é atualizada, chega um aviso que abre a tela Novidades, com o histórico do que mudou. O sino balança quando chega algo novo.",
      },
      {
        kind: "improved",
        text: "Assistente com IA: quando a empresa usa 80% das respostas do mês e quando elas acabam, quem cuida da IA recebe uma notificação e vê um aviso no topo do app. A tela do Assistente com IA mostra o consumo com uma barra e explica o que acontece quando acaba.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Cargos personalizados: em Atendentes, o botão Cargos e permissões cria cargos como \"Supervisor\" ou \"Marketing\", marcando o que cada um pode fazer (Painel, Relatórios, todas as conversas, campanhas e funil de toda a equipe, bots, etiquetas e outros). Depois é só escolher o cargo ao convidar ou editar a pessoa. Administrador e Atendente continuam como antes.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Assistente com IA: novo campo Respostas por atendimento, para escolher quantas mensagens a IA pode enviar para o mesmo cliente. Ao chegar no limite, ela avisa o cliente com educação e passa a conversa para um atendente.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Modelos da Meta: os erros do formulário agora aparecem embaixo de cada campo, e não mais num aviso que some.",
      },
      {
        kind: "fixed",
        text: "Assistente com IA: fechar ou recarregar a página com alterações não salvas agora pede confirmação. A IA também deixa de considerar mensagens apagadas pela equipe e fica mais protegida contra clientes que tentam mudar as regras dela pela conversa.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Assistente com IA (adicional): no editor do bot, uma etapa pode ser Atendimento com IA. A IA conversa com o cliente, tira dúvidas e passa para a equipe quando precisa, com um resumo da conversa. Em Assistente com IA, no menu lateral, você ensina sobre a empresa, as perguntas frequentes e as regras. Para contratar, fale com a Unxet.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Campanhas pelo WhatsApp oficial: em Campanhas, o botão Modelos da Meta cria a mensagem, envia para a Meta aprovar e mostra se ela está em análise, aprovada ou recusada (com o motivo). Ao criar uma campanha, escolha enviar pelo WhatsApp oficial e um modelo aprovado. O nome do cliente entra sozinho na mensagem, e os botões de resposta tocados pelo cliente chegam na conversa.",
      },
      {
        kind: "new",
        text: "Tutoriais: vídeos curtos que mostram, passo a passo, como usar a Unxet. Fica no rodapé do menu lateral. São 18 vídeos, organizados em trilhas: primeiros passos (conectar o WhatsApp, criar departamentos e atendentes, automações), atendimento no dia a dia (a tela de atendimentos, transferir, mensagens rápidas, etiquetas, arquivos e chat interno), clientes e vendas, automação (campanhas e bot) e gestão (Painel e Relatórios). Eles também abrem pelo botão Ver tutorial nas telas de cada assunto.",
      },
      {
        kind: "new",
        text: "Modo escuro: no menu do seu perfil (canto superior direito), escolha entre tema Claro, Escuro ou Automático, que acompanha o modo do celular ou do computador.",
      },
      {
        kind: "improved",
        text: "Conversas mais confortáveis de ler: os balões de mensagem ficaram mais largos no computador, a janela flutuante de conversa ficou maior e o cabeçalho dela foi reorganizado.",
      },
      {
        kind: "improved",
        text: "O campo de mensagem cresce conforme você digita, sem mostrar a barra de rolagem logo na segunda linha. As barras de rolagem do sistema também ficaram mais finas e discretas.",
      },
      {
        kind: "improved",
        text: "As janelas do sistema agora fecham pelo X no canto superior, no lugar do botão Fechar.",
      },
      {
        kind: "improved",
        text: "Funil de vendas: clique e arraste o fundo do quadro para ver as outras etapas para os lados.",
      },
      {
        kind: "fixed",
        text: "Na tela Departamentos, a coluna que indica o departamento padrão aparecia como Default; agora se chama Padrão.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Os botões de salvar nas janelas de Atendentes e Departamentos e na tela de criar senha agora seguem o azul da Unxet, e o de excluir departamento ficou vermelho.",
      },
      {
        kind: "fixed",
        text: "Avisos dentro da conversa feitos por outra pessoa (como aceitar ou transferir) e mensagens rápidas novas agora aparecem na hora, sem precisar recarregar a página.",
      },
      {
        kind: "fixed",
        text: "O andamento das Campanhas Meta agora atualiza sozinho durante o envio.",
        adminOnly: true,
      },
      {
        kind: "fixed",
        text: "Ao transferir uma conversa para outro setor, ela agora sai na hora da sua lista de atendimentos. Antes, continuava lá até recarregar a página.",
      },
      {
        kind: "new",
        text: "Novos tutoriais em vídeo: modelos da Meta nas campanhas, cargos e permissões e assistente com IA. Os vídeos de campanha e de criar atendente foram atualizados para as telas novas.",
        adminOnly: true,
      },
    ],
  },
  {
    date: "2026-11-04",
    changes: [
      {
        kind: "new",
        text: "Página de status: em status.unxet.com.br você confere se a Unxet está funcionando normalmente, parte por parte. O link fica na tela de login e no rodapé do seu perfil, e a página abre mesmo quando o sistema está fora do ar.",
      },
    ],
  },
  {
    date: "2026-11-03",
    changes: [
      {
        kind: "fixed",
        text: "As anotações na Carteira de clientes voltaram a funcionar: dá para escrever, ver e apagar notas sobre cada cliente.",
        adminOnly: true,
      },
    ],
  },
  {
    date: "2026-11-02",
    changes: [
      {
        kind: "new",
        text: "Campanhas: envio em massa e programado no mesmo lugar, em etapas (mensagem, destinatários, envio e revisão), com o resultado de cada envio e reenvio para quem não recebeu.",
      },
      {
        kind: "new",
        text: "Funil de vendas: acompanhe as negociações em colunas, com tarefas, lembretes e mensagem agendada para o cliente.",
      },
      {
        kind: "new",
        text: "Mensagens agendadas na Carteira de clientes: envie uma vez ou repita todo dia, toda semana ou todo mês.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Mensagens rápidas pelo atalho: digite / no campo de mensagem para buscar e inserir uma resposta pronta.",
      },
      {
        kind: "new",
        text: "Instagram e Facebook Messenger: conecte as contas em Integrações e atenda tudo pela tela de Atendimentos.",
        adminOnly: true,
      },
      {
        kind: "new",
        text: "Editor de fluxos do bot novo: mapa do fluxo, edição por etapa e prévia de como a conversa aparece no celular.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Menu lateral organizado em Atendimento, Vendas e marketing e Gestão.",
      },
      {
        kind: "improved",
        text: "Nome da empresa em destaque no topo da tela.",
      },
      {
        kind: "improved",
        text: "Mais segurança: ao entrar em outro aparelho, a sessão anterior é encerrada.",
      },
      {
        kind: "improved",
        text: "Integrações mostram o nome, a foto e o @ das contas do Instagram e do Facebook, com botão para desconectar.",
        adminOnly: true,
      },
      {
        kind: "improved",
        text: "Links para os Termos de Uso e a Política de Privacidade.",
      },
      {
        kind: "fixed",
        text: "Mensagens enviadas pelo Instagram e pelo Messenger não aparecem mais duplicadas.",
      },
      {
        kind: "fixed",
        text: "Conversas do Instagram e do Messenger em atendimento não voltam mais para \"Na fila\" a cada mensagem do cliente.",
      },
      {
        kind: "fixed",
        text: "Foto do cliente no WhatsApp atualizada: quando o cliente troca ou tira a foto, o Unxet acompanha a partir da próxima mensagem dele.",
      },
      {
        kind: "fixed",
        text: "Foto do cliente que não carregava agora é atualizada, e as iniciais aparecem no lugar enquanto isso.",
      },
      {
        kind: "fixed",
        text: "A Carteira de clientes não fica mais vazia em empresas com muitos contatos.",
        adminOnly: true,
      },
      {
        kind: "fixed",
        text: "A janela \"Meu perfil\" abre por cima do menu lateral.",
      },
    ],
  },
];

export const RELEASES = computeReleases(RELEASE_ENTRIES, BASE_VERSION);

export const CURRENT_RELEASE = RELEASES[0];

/** Como a próxima versão vai ficar (número calculado, sem data) */
export function previewNextRelease(
  next: ReleaseChange[],
  entries: ReleaseEntry[] = RELEASE_ENTRIES,
  baseVersion: string = BASE_VERSION,
): Omit<Release, "date"> | null {
  if (next.length === 0) return null;
  const [upcoming] = computeReleases(
    [{ date: "", changes: next }, ...entries],
    baseVersion,
  );
  return { version: upcoming.version, changes: upcoming.changes };
}

export const UPCOMING_RELEASE = previewNextRelease(NEXT_RELEASE);

/** "2026-11-02" -> "02/11/2026" sem passar pelo fuso horário */
export function formatReleaseDate(date: string) {
  const [y, m, d] = date.split("-");
  return `${d}/${m}/${y}`;
}

export type ReleaseNotice = {
  /** Muda a cada versão nova (e a cada novidade em teste fora da produção) */
  key: string;
  title: string;
  body: string;
  /** AAAA-MM-DD da versão, ou null para a versão em teste */
  date: string | null;
};

/**
 * Aviso "sistema atualizado" do sino. Na produção, uma vez por versão; fora
 * dela, também quando entra novidade na versão em teste.
 */
export function releaseNotice(
  current: Release = CURRENT_RELEASE,
  upcoming: Omit<Release, "date"> | null = UPCOMING_RELEASE,
  isProduction = false,
): ReleaseNotice {
  if (!isProduction && upcoming && upcoming.changes.length > 0) {
    const n = upcoming.changes.length;
    return {
      key: `${upcoming.version}-teste-${n}`,
      title: `Novidades em teste na versão ${upcoming.version}`,
      body: `${n} ${n === 1 ? "mudança" : "mudanças"} para testar antes do lançamento. Toque para ver.`,
      date: null,
    };
  }
  return {
    key: current.version,
    title: `A Unxet foi atualizada para a versão ${current.version}`,
    body: "Veja o que mudou: novidades, melhorias e correções.",
    date: current.date,
  };
}
