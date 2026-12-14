# Pedido de permissões do Instagram à Meta

Permissões novas para o Unxet publicar, ler e responder comentários e mostrar
métricas do Instagram das empresas:

| Permissão | Para quê no Unxet | Onde aparece |
| --- | --- | --- |
| `instagram_content_publish` | Publicar post e carrossel de um item do Catálogo | Catálogo > botão do Instagram > "Publicar no Instagram" |
| `instagram_manage_comments` | Ler comentários dos posts e responder no post | Menu Instagram > post > Comentários |
| `instagram_manage_insights` | Alcance, visualizações, salvamentos e compartilhamentos de cada post | Menu Instagram > cards dos posts |

Já aprovadas e usadas junto: `instagram_basic`, `pages_show_list`,
`pages_read_engagement`, `instagram_manage_messages` (o "Mandar no Direct" de
um comentário usa a resposta privada da Meta, que exige esta também).

Enquanto a Meta não aprova, tudo fica escondido na produção
(`src/lib/instagramFlag.ts`) e funciona no develop só com contas que têm papel
no app (administrador, desenvolvedor ou testador).

## Antes de gravar

1. **Painel da Meta (developers.facebook.com > app do Unxet):**
   - Casos de uso > Instagram (API com login do Facebook) > Personalizar: adicione
     `instagram_content_publish`, `instagram_manage_comments` e
     `instagram_manage_insights`.
   - Login do Facebook para Empresas > Configurações: na configuração usada pelo
     Unxet (`VITE_META_FB_CONFIG_ID`), marque as três permissões novas e salve.
     Sem isso o login não pede as permissões, mesmo com o código pronto.
   - Login do Facebook para Empresas > Configurações > "URIs de redirecionamento
     do OAuth válidos": tenha também
     `https://develop.unxet.com.br/inbox/settings/integrations/meta/callback`
     (sem tirar o da produção). Sem ele a Meta devolve o login do develop para
     a produção, que não conhece a empresa.
   - Cloudflare, projeto `unxet-app-develop`: `VITE_META_REDIRECT_URI` com o
     mesmo endereço do develop (Production e Preview) e publicar de novo.
   - Supabase develop: segredo `META_REDIRECT_URI` com o mesmo endereço (feito
     em 13/12). Os webhooks da Meta continuam indo para a produção; os
     comentários são buscados na hora, então o vídeo não depende deles.
2. **Conta de teste:** um Instagram profissional (Empresa ou Criador) ligado a
   uma página do Facebook, as duas de alguém com papel no app.
3. **No develop** (develop.unxet.com.br), na empresa "teste cezar develop":
   - Integrações > Meta: conectar de novo e aceitar todas as permissões.
   - Catálogo: um imóvel com 2 ou 3 fotos (já existe "Casa no Umarizal (teste)").
4. **Gravação:** tela inteira, sem cortes no meio de cada fluxo, mostrando o
   navegador com o endereço. A Meta pede o app em inglês ou legendas
   explicando: coloque legendas em inglês (ou narre em inglês) em cada passo.
   Um vídeo por permissão, ou um só com as três partes bem separadas.

## Roteiro do vídeo

### Parte 1: login e permissões (abre todos os vídeos)

1. Entrar no Unxet (develop) com a conta da empresa.
2. Configurações > Integrações > Meta > "Conectar Instagram e Facebook".
3. Na janela da Meta, mostrar a lista de permissões pedidas e aceitar.
4. Voltar ao Unxet com a conta conectada (@usuário aparecendo).

### Parte 2: `instagram_content_publish`

1. Menu Imóveis (Catálogo) > card do imóvel > botão do Instagram.
2. Mostrar as fotos escolhidas, "Ajustar ao Instagram" e a legenda pronta.
3. "Publicar no Instagram" > "Confirmar: publicar N fotos".
4. Mensagem "Publicado no Instagram" > "Ver no Instagram": abrir o post no
   Instagram e mostrar fotos e legenda iguais às do Unxet.

### Parte 3: `instagram_manage_comments`

1. Com outra conta (celular), comentar no post: "Qual o valor?".
2. No Unxet, menu Instagram > Atualizar > clicar no post.
3. Mostrar o comentário em "Comentários" (com o imóvel ligado pelo "Cód.").
4. "Responder" > ajustar o texto > "Responder no post".
5. Mostrar a resposta embaixo do comentário no Unxet e no Instagram.
6. (Opcional, mostra também `instagram_manage_messages`) "Mandar no Direct" e
   mostrar a mensagem chegando no Direct de quem comentou.

### Parte 4: `instagram_manage_insights`

1. Menu Instagram: mostrar nos cards o alcance, visualizações, curtidas,
   comentários, salvamentos e compartilhamentos.
2. Passar o mouse nos ícones (nome de cada métrica) e abrir o post no
   Instagram > "Ver insights" para comparar.
   Observação: a Meta pode levar até 48 h para preencher as métricas de um
   post novo; grave a parte 4 com um post que já tenha alguns dias.

## Textos para o formulário (em inglês)

**instagram_content_publish**

> Unxet is a customer-service and sales platform for small businesses (real
> estate agencies, car dealers and stores). Businesses register their products
> (e.g. properties) with photos, price and description in the Unxet catalog.
> With instagram_content_publish, the business owner can publish a product as
> an Instagram feed post or carousel directly from Unxet: Unxet prepares the
> photos in the 4:5 feed format and writes the caption from the product data;
> the user reviews everything and confirms before anything is published. Posts
> are only published to the Instagram professional account the business
> connected, and only after the user clicks "Publish" and confirms.

**instagram_manage_comments**

> After a business publishes a product post, its followers ask questions in the
> comments ("What is the price?"). With instagram_manage_comments, Unxet lists
> the comments of the business's own posts on the Instagram screen, shows which
> product the post is about, and lets the business reply publicly to each
> comment from Unxet. Replies are written and sent by the business user; Unxet
> does not post anything without the user clicking "Reply". We only read
> comments on media owned by the connected account.

**instagram_manage_insights**

> Unxet shows the business how each product post performed (reach, views,
> likes, comments, saves and shares) next to the post on the Instagram screen,
> so the business can see which products and captions get more interest. We
> only read insights of media owned by the connected Instagram professional
> account and do not share this data with third parties.

## Depois da aprovação

1. Trocar `INSTAGRAM_POSTS_ENABLED` por `true` em `src/lib/instagramFlag.ts`.
2. Pôr o item do Post do Instagram em `NEXT_RELEASE`.
3. Lançar: migrations `20261230000000` e `20261231000000`, functions
   `instagram-caption`, `instagram-publish` e `instagram-content`, e o front.
4. Próximo passo: receber comentários pelo webhook (`comments`) para a
   resposta automática, em vez de buscar na hora.
