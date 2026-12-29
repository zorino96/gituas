// The Portuguese (Brazil) words around the website's content, for the pages that exist in Portuguese (coverage.ts).
// The app, the e-mails and the payment page are in English, and the pages say so.

import { mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import type { Units } from "@/lib/billing/units";
import type { McpWords } from "@/lib/i18n/mcp-words";
import type { AiPlan } from "@/lib/shop/plans";

import type { AeoUi } from "./aeo-ui";
import type { Chrome } from "./chrome";
import { numberIn, usdIn, type PlanRow, type PricingFacts } from "./pricing";

// Numbers and "US$" as the rest of the site writes them in this language (pricing.ts).
const num = (n: number) => numberIn("pt", n);
const usd = (n: number) => usdIn("pt", n);
const money = (_f: PricingFacts, n: number) => usd(n);
const price = (f: PricingFacts, plan: AiPlan, field: "price" | "accounts" = "price"): number => f.plans.find((r) => r.plan === plan)?.[field] ?? 0;
// What a monthly AI credit buys: replies or videos, from one budget.
const either = (u: Units) => `cerca de ${num(u.replies)} respostas de IA ou cerca de ${num(u.videos)} vídeos de IA`;
const units = (f: PricingFacts, plan: AiPlan): Units => f.plans.find((r) => r.plan === plan)?.units ?? { replies: 0, videos: 0 };
const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} e ${items[items.length - 1]}`);

// The launch price and the yearly plan are written once, in mcp-offer-words.ts.
const offerLine = mcpOfferLine("pt", num);
const yearLine = mcpYearLine("pt", num);

const PLAN_NAMES: Record<AiPlan, string> = { FREE: "Grátis", BASIC: "Basic", PRO: "Pro", MAX: "Max" };

/** The honest note about what is not in Portuguese: under the main button, on pricing and on the connect page. */
const appNote =
  "Este site está em português; por enquanto o aplicativo, os e-mails e a página de pagamento estão em inglês. O robô já responde comentários e mensagens em português e espanhol. Pelo Claude ou ChatGPT você pede e publica em português.";
const legalNote = "A política de privacidade, os termos e a exclusão de dados estão publicados em inglês.";

export const CHROME_PT: Chrome & { appNote: string; legalNote: string } = {
  appNote,
  legalNote,
  brand: "Gituas",
  nav: { features: "Recursos", guides: "Guias", pricing: "Preços", about: "Sobre", mcp: "MCP", facts: "Dados", signIn: "Entrar", start: "Comece grátis", menu: "Menu", skip: "Pular para o conteúdo" },
  platforms: { general: "Todas as plataformas", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", tiktok: "TikTok", youtube: "YouTube", telegram: "Telegram" },
  home: "Início",
  sections: { how: "Como funciona", features: "O que o Gituas faz", audience: "Para quem é", faq: "Perguntas frequentes", more: "Ver todos os planos e limites", plans: "Planos", read: "Ler o guia" },
  guides: {
    title: "Guias",
    metaTitle: "Guias: comentários, WhatsApp e posts com o Claude",
    intro: "Guias práticos para responder comentários do Instagram e do Facebook, atender no WhatsApp, agendar posts e enviar vídeos ao YouTube com o Claude.",
    read: "Ler o guia",
    keyFacts: "Pontos principais",
    steps: "Passo a passo",
    faq: "Perguntas e respostas",
    related: "Guias relacionados",
    updated: "Atualizado em",
  },
  about: {
    metaTitle: "Sobre o Gituas: assistente de IA para quem vende",
    metaDescription: "Para quem é o Gituas, como ele ajuda quem vende pelas redes sociais, como falar com a equipe e de quais empresas o Gituas não faz parte.",
    title: "Sobre o Gituas",
    paragraphs: [
      "O Gituas é um assistente de redes sociais com IA para criadores, lojas e empresas de qualquer país. Ele publica e agenda posts no Facebook, Instagram, YouTube e canais do Telegram, publica no TikTok, cria imagens e anúncios em vídeo com IA, responde comentários e mensagens e anota pedidos. Funciona no navegador e dentro do Claude, do ChatGPT e de outros aplicativos de IA pelo MCP. As imagens e os vídeos com IA são criados no aplicativo do Gituas.",
      "Ele foi feito para o jeito de vender pelas redes: um comentário no post, uma mensagem no Direct e depois o pedido. As respostas automáticas saem em português e espanhol, além de inglês, árabe e curdo. O aplicativo ainda não está em português, os vídeos de IA ainda não saem em português e os planos têm preço em dólar.",
      "O Gituas é um produto independente. Não é feito, aprovado nem patrocinado pela Meta, TikTok, Telegram ou Google. Facebook, Instagram, WhatsApp, TikTok, YouTube e Telegram são marcas de seus donos.",
    ],
    contactTitle: "Contato",
    contact: "Escreva para hello@gituas.com ou fale com o suporte dentro do aplicativo, em inglês, árabe ou curdo.",
  },
  pricing: {
    metaTitle: "Preços do Gituas: MCP para o Claude, planos de IA e recargas",
    metaDescription: (f) => `O MCP Free não custa nada e o MCP Unlimited é ${usd(f.mcp[1].price)} por mês. O robô da loja: Basic ${usd(price(f, "BASIC"))}, Pro ${usd(price(f, "PRO"))} e Max ${usd(price(f, "MAX"))}. Pague com cartão.`,
    title: "Preços do Gituas",
    intro: (f) =>
      `O Gituas, assistente de IA para quem vende no Facebook e no Instagram, tem quatro planos. O grátis não tem prazo e traz um teste com ${num(f.plans[0].trialOrders)} pedidos ou ${num(f.plans[0].trialReplies)} respostas de IA, o que acabar antes. O Basic custa ${usd(price(f, "BASIC"))} por mês, o Pro ${usd(price(f, "PRO"))} e o Max ${usd(price(f, "MAX"))}, cada um com um crédito de IA mensal. Quando acaba a parte do crédito para respostas inteligentes e vídeos, o Gituas passa a usar o seu saldo de recarga. Os vídeos de IA ainda não saem em português. O MCP, para conectar o seu próprio aplicativo de IA, é um plano à parte. Os preços são em dólar, e a Wayl cobra o cartão em dinar iraquiano.`,
    perMonth: "por mês",
    free: "Grátis",
    usd,
    money,
    credit: either,
    compare: "Compare os planos",
    checked: (d) => `Preços e limites conferidos em ${d}.`,
    rows: {
      price: "Preço",
      ai: "Crédito de IA",
      model: "Modelos no chat",
      accounts: "Contas que você conecta, por plataforma",
      mcp: "MCP (seu próprio aplicativo de IA)",
      perMonthCredit: (u) => `${u} por mês`,
      trial: (o, r) => `${o} pedidos ou ${r} respostas de IA para testar, grátis`,
      models: (r: PlanRow, prev) =>
        prev === null
          ? `Claude Haiku e mais ${num(r.chatModels.length)} modelos rápidos enquanto durar o teste grátis ou o seu crédito`
          : `Tudo do ${prev}${r.chatModels.length ? `, mais ${list(r.chatModels)}` : ""}`,
      mcpFree: (r) => `Grátis: ${num(r.writesPerMonth ?? 0)} posts, ${num(r.repliesPerMonth ?? 0)} respostas a comentários e ${num(r.messagesPerMonth ?? 0)} mensagens por mês; e até ${num(r.readsPerDay ?? 0)} consultas às redes por dia, grátis`,
      mcpUnlimited: "Unlimited, incluído",
    },
    plans: {
      FREE: { name: PLAN_NAMES.FREE, blurb: (r) => `Um teste grátis com ${num(r.trialOrders)} pedidos ou ${num(r.trialReplies)} respostas de IA, o que acabar antes. O plano não tem prazo.${r.freePosts ? ` As respostas automáticas nos comentários valem para os seus ${num(r.freePosts)} posts mais recentes.` : ""}` },
      BASIC: { name: PLAN_NAMES.BASIC, blurb: (r) => `Todo mês: ${either(r.units)}, de um único crédito de ${usd(r.aiUsd)}.` },
      PRO: { name: PLAN_NAMES.PRO, blurb: (r) => `Todo mês: ${either(r.units)}, de um único crédito de ${usd(r.aiUsd)}${r.opusUsd > 0 ? ", com Claude Opus em parte dele" : ""}. Mais contas e MCP Unlimited.` },
      MAX: { name: PLAN_NAMES.MAX, blurb: (r) => `Todo mês: ${either(r.units)}, de um único crédito de ${usd(r.aiUsd)}${r.opusUsd > 0 ? ", com Claude Opus em uma parte maior" : ""}. O maior número de contas e MCP Unlimited.` },
    },
    mcp: {
      title: "MCP: conecte o seu próprio aplicativo de IA",
      intro: (f) =>
        `O MCP deixa o Claude, o ChatGPT ou outro aplicativo de IA trabalhar com as suas contas do Gituas. É um plano separado dos planos de IA. O grátis permite ${num(f.mcp[0].writesPerMonth ?? 0)} posts, ${num(f.mcp[0].repliesPerMonth ?? 0)} respostas a comentários e ${num(f.mcp[0].messagesPerMonth ?? 0)} mensagens por mês, e ler os seus dados é grátis até um limite de uso justo de ${num(f.mcp[0].readsPerDay ?? 0)} consultas às redes por dia; consultar o seu plano, as suas contas e os arquivos enviados nunca conta. O Unlimited não tem limite mensal, e o Pro e o Max já incluem.`,
      plans: {
        FREE: { name: "MCP Free", blurb: (r) => `${num(r.writesPerMonth ?? 0)} posts (agendados incluídos), ${num(r.repliesPerMonth ?? 0)} respostas a comentários e ${num(r.messagesPerMonth ?? 0)} mensagens por mês. Consultar os dados é grátis, até um limite de uso justo de ${num(r.readsPerDay ?? 0)} consultas às redes por dia.` },
        UNLIMITED: { name: "MCP Unlimited", blurb: () => `Sem limite mensal de posts, respostas a comentários e mensagens. Incluído no Pro e no Max. ${offerLine} ${yearLine}` },
      },
    },
    topup: {
      title: "Recarregue o seu crédito de IA",
      intro: (f) =>
        `Os pacotes de recarga de ${list(f.topups.map((t) => usd(t.usd)))} não vencem. O crédito mensal do plano é usado antes. Quando acaba a parte do crédito para respostas inteligentes e vídeos, o saldo paga por eles, e o resto do crédito fica para ler as mensagens dos clientes. A IA usada com o saldo é cobrada pelo preço de custo mais ${num(f.marginPct)} por cento.`,
      pack: (u) => `Acrescenta ${u}.`,
    },
    notes: (f) => [
      "O crédito de IA é o valor do trabalho de IA que o Gituas faz para você: respostas escritas, roteiros e mais. Os números de respostas e vídeos são estimativas, arredondadas para baixo. O de respostas foi medido em lojas de verdade, e cada resposta conta junto com a leitura das mensagens ao redor. É uma coisa ou outra: respostas e vídeos mais longos gastam mais. O crédito mensal do plano é usado antes. Quando essa parte acaba, quem paga é o saldo de recarga, e o resto do crédito fica para ler as mensagens dos clientes. Sem saldo de recarga, as respostas inteligentes e os vídeos param nesse ponto (voltam na hora se você renovar o plano ou recarregar), e as respostas fixas e regras continuam respondendo. Os vídeos de IA saem em inglês, árabe ou curdo; ainda não há narração nem vídeo de IA em português.",
      "O Gituas escolhe sozinho o modelo de cada tarefa: um modelo rápido e barato para o dia a dia e um mais forte para o que é difícil, para o seu crédito render mais. Os modelos rápidos abrem com o teste grátis ou qualquer crédito, e cada plano maior abre outros, como na tabela. O Claude Opus só é usado enquanto está ligado.",
      `As contas são contadas por plataforma (Facebook, Instagram, TikTok, YouTube). Os planos grátis e Basic permitem ${num(f.plans[0].accounts)}, o Pro ${num(price(f, "PRO", "accounts"))} e o Max ${num(price(f, "MAX", "accounts"))}.`,
      "Nos planos grátis e Basic, o MCP conta posts, respostas a comentários e mensagens separadamente a cada mês, e as consultas às redes a cada dia. Pro, Max e MCP Unlimited não têm contagem diária nem mensal.",
    ],
    faq: (f) => [
      {
        q: "Quanto custa o Gituas?",
        a: `O plano grátis não custa nada e não tem prazo. O Basic é ${usd(price(f, "BASIC"))} por mês, o Pro ${usd(price(f, "PRO"))} e o Max ${usd(price(f, "MAX"))}. O MCP Unlimited é ${usd(f.mcp[1].price)} por mês e já vem no Pro e no Max. O preço é em dólar; a Wayl cobra o cartão em dinar iraquiano, e a página de pagamento mostra o valor exato antes de você pagar.`,
      },
      { q: "O que é o crédito de IA?", a: `É o valor do trabalho de IA feito para você. Todo mês, o Basic traz ${either(units(f, "BASIC"))}, o Pro ${either(units(f, "PRO"))} e o Max ${either(units(f, "MAX"))}. É um único orçamento, então é resposta ou vídeo, não os dois somados. O grátis tem, no lugar disso, um teste com ${num(f.plans[0].trialOrders)} pedidos ou ${num(f.plans[0].trialReplies)} respostas de IA, o que acabar antes.` },
      { q: "O que acontece quando o crédito acaba?", a: "Quando acaba a parte do crédito para respostas inteligentes e vídeos, o saldo de recarga paga. Sem saldo, eles param (voltam na hora se você renovar o plano ou recarregar), e o resto do crédito fica para ler as mensagens dos clientes. As respostas fixas e regras continuam respondendo." },
      { q: "Quanto custa uma recarga?", a: `Os pacotes são de ${list(f.topups.map((t) => usd(t.usd)))}. O saldo não vence, e a IA usada com ele é cobrada pelo preço de custo mais ${num(f.marginPct)} por cento.` },
      { q: "Quanto custa o MCP?", a: `O grátis permite ${num(f.mcp[0].writesPerMonth ?? 0)} posts, ${num(f.mcp[0].repliesPerMonth ?? 0)} respostas a comentários e ${num(f.mcp[0].messagesPerMonth ?? 0)} mensagens por mês, e consultar seus dados é grátis até ${num(f.mcp[0].readsPerDay ?? 0)} consultas às redes por dia. O MCP Unlimited é ${usd(f.mcp[1].price)} por mês, e o Pro e o Max já incluem. ${offerLine}` },
      { q: "Como eu pago?", a: "O preço é definido em dólar. A Wayl recebe o pagamento com cartão (Visa, Mastercard ou outro cartão de crédito) e cobra o cartão em dinar iraquiano. A página de pagamento está em inglês. Cada plano pago dura 30 dias." },
      { q: "O que acontece se eu não renovar?", a: "O espaço de trabalho volta para o plano grátis. O seu saldo de recarga continua lá." },
      { q: "E se eu renovar antes da hora?", a: "Se você pagar antes de acabarem os 30 dias do plano, a cota mensal é reposta e um novo período de 30 dias começa no dia do pagamento. Os dias que sobravam não são somados." },
      { q: "Existe plano anual?", a: `Só para o MCP Unlimited. ${yearLine} Ele dura 365 dias e entra depois dos dias já pagos. Os planos de IA duram 30 dias cada; o preço é em dólar e o pagamento é pela Wayl.` },
    ],
    payTitle: "Como funciona o pagamento",
    payBody: "O preço é definido em dólar americano, e o pagamento é feito pela Wayl, que aceita cartão (Visa, Mastercard ou outro cartão de crédito) e faz a cobrança em dinar iraquiano. A página de pagamento está em inglês. Para começar no plano grátis, não há nada a pagar.",
  },
  cta: { start: "Comece grátis", startFree: "Comece grátis, sem cartão", read: "Ler mais" },
  footer: {
    product: "Produto",
    legal: "Jurídico",
    privacy: "Política de privacidade (em inglês)",
    terms: "Termos (em inglês)",
    dataDeletion: "Exclusão de dados (em inglês)",
    connectAi: "Conecte o seu aplicativo de IA",
    tagline: "Gituas (گیتواس): suas redes sociais no Claude, com respostas automáticas e pedidos.",
    rights: "Gituas",
  },
  connectAi: {
    metaTitle: "Como conectar o Claude ou o ChatGPT ao Instagram (MCP)",
    metaDescription: "Adicione um endereço no Claude, ChatGPT, OpenCode ou Claude Code, e ele trabalha com seu Facebook, Instagram, TikTok, YouTube, WhatsApp e Telegram.",
    title: "Conecte um aplicativo de IA ao servidor MCP do Gituas",
    intro: "O Gituas tem um servidor MCP para Facebook, Instagram, TikTok, YouTube, WhatsApp e Telegram. Adicione um endereço no seu aplicativo de IA, e ele lê os comentários, as mensagens e os números das suas contas e, só com as permissões que você der, publica posts e envia respostas. Você escolhe o aplicativo de IA e pode desconectar quando quiser.",
    urlTitle: "O endereço",
    urlNote: "Use este endereço em qualquer aplicativo de IA que aceite MCP com login OAuth.",
    directory: {
      label: "Disponível no Claude Directory",
      note: "O jeito mais fácil no Claude: abra a página do Gituas no Claude Directory, aperte Connect e entre no Gituas. Os passos abaixo também funcionam.",
      cta: "Adicionar ao Claude",
    },
    alsoListed: "Também listado em:",
    clientsTitle: "Como adicionar",
    clients: [
      { name: "Claude", how: "Settings, Connectors, Browse connectors: procure Gituas, aperte Connect e entre no Gituas. Adicione por essa lista, e não como conector personalizado pelo endereço: o Claude só envia fotos e vídeos do chat para conectores adicionados pela lista dele." },
      { name: "ChatGPT", how: "Free e Go não conseguem adicionar, e no Plus e no Pro o botão pode não aparecer; hoje é mais fácil pelo Claude. A configuração é feita na web, não no app do celular: abra chatgpt.com/plugins, aperte + e Add custom MCP server. Cole este endereço, escolha OAuth, deixe os campos de cliente vazios, crie e aperte Allow na página do Gituas. Depois escolha o Gituas em um chat." },
      { name: "OpenCode", how: "Cole no terminal: opencode mcp add gituas --global --url https://gituas.com/mcp e depois opencode mcp auth gituas. No navegador, entre, conecte as suas contas e aperte Allow." },
      { name: "Claude Code", how: "Rode: claude mcp add --scope user --transport http gituas https://gituas.com/mcp. Depois digite /mcp no Claude Code e escolha gituas > Authenticate." },
      { name: "Chave de API", how: "Se um aplicativo não faz login com OAuth, crie uma chave pessoal no Gituas, em Settings, Connected AI apps, e envie como cabeçalho Bearer. Não compartilhe a chave." },
    ],
    permsTitle: "Você decide o que a IA pode fazer",
    perms: [
      "Ler seus dados: contas, comentários, mensagens, números.",
      "Criar posts: publicar, agendar, editar ou apagar posts, gerar links de envio.",
      "Responder comentários: respostas públicas.",
      "Enviar mensagens: mensagens privadas a clientes, no prazo que cada plataforma permite (em geral 24 horas).",
    ],
    toolsTitle: "O que a IA pode usar",
    toolsIntro: (n) => `O servidor tem ${n} ferramentas, listadas aqui por plataforma, direto do servidor. O que um aplicativo de IA recebe também depende do aplicativo e das permissões que você dá. Os nomes das ferramentas ficam em inglês.`,
    allTools: (p) => `Todas as ferramentas de ${p}`,
    telegramTools: (n) => `O Telegram tem mais ${n} ferramentas, listadas aqui direto do servidor e não contadas acima. Um aplicativo de IA conectado antes de o Telegram entrar mostra essas ferramentas depois que você aperta Refresh nas configurações dele.`,
    hubLink: "Visão geral do servidor MCP",
    howTo: (c) => `Conecte o ${c} ao Gituas`,
    faqTitle: "Perguntas e respostas",
    faq: (f) => [
      { q: "Como faço o login?", a: "Com OAuth. Você adiciona o endereço no aplicativo de IA, ele abre uma página do Gituas no navegador, você entra, conecta as contas e aperta Allow. Você nunca digita a senha do Gituas no aplicativo de IA. Se um aplicativo não usa OAuth, crie uma chave de API pessoal no Gituas, em Settings, Connected AI apps." },
      { q: "Quais permissões a IA recebe?", a: "São quatro, e você escolhe quais: ler seus dados (contas, comentários, mensagens, números), criar posts (publicar, agendar, editar ou apagar posts, gerar links de envio), responder comentários e enviar mensagens (privadas, a clientes, no prazo que cada plataforma permite, em geral 24 horas). Só donos e administradores podem aprovar um aplicativo de IA." },
      { q: "O servidor MCP é grátis?", a: `Há um plano grátis: ${num(f.mcp[0].writesPerMonth ?? 0)} posts, ${num(f.mcp[0].repliesPerMonth ?? 0)} respostas a comentários e ${num(f.mcp[0].messagesPerMonth ?? 0)} mensagens por mês, e consultar os dados é grátis até um limite de uso justo de ${num(f.mcp[0].readsPerDay ?? 0)} consultas às redes por dia. O MCP Unlimited é ${usd(f.mcp[1].price)} por mês e já vem no Pro e no Max. ${offerLine}` },
      { q: "A IA publica sem me perguntar?", a: "Não deveria. O Gituas orienta o aplicativo de IA a mostrar a legenda, a resposta ou a mensagem exata e a esperar o seu sim antes de qualquer coisa pública. Apagar um post, ou editar um já publicado, pede uma segunda confirmação sua. É assim com os aplicativos de IA que você conecta (Claude, ChatGPT e outros). O chat dentro do aplicativo do Gituas é diferente: faz o que você pede na hora e conta o que fez, e pergunta antes de remover algo, como apagar um post ou desconectar uma conta." },
      { q: "Como desconecto um aplicativo de IA?", a: "No Gituas, abra Settings, Connected AI apps, e desconecte o aplicativo. Lá você também vê as últimas ações dele." },
      { q: "Quais aplicativos de IA funcionam?", a: "Claude, ChatGPT, OpenCode e Claude Code, e qualquer outro aplicativo que aceite MCP com login OAuth. Um aplicativo que não usa OAuth pode usar uma chave de API pessoal. Sobre o ChatGPT: Free e Go não conseguem adicionar, a configuração é na web e não no app do celular, e no Plus e no Pro o botão pode não aparecer. Hoje é mais fácil pelo Claude." },
      { q: "Um aplicativo de IA pode trabalhar com o meu bot do Telegram?", a: "Sim. Você mesmo cria o bot no @BotFather e cola o token na página do Telegram do aplicativo do Gituas, uma vez. O token nunca é entregue a um aplicativo de IA e o chat do aplicativo do Gituas recusa o token se você digitar ali. Depois disso, um aplicativo de IA conectado lê as conversas do Telegram, responde clientes, publica e agenda posts nos seus canais, muda o perfil e os links do bot e liga avisos de pedido, com o mesmo passo de confirmação das outras plataformas. Um aplicativo conectado antes de o Telegram entrar precisa de Refresh nas configurações para ver as ferramentas do Telegram." },
    ],
    rulesTitle: "Regras que a IA segue",
    rules: [
      "Ela lista suas contas antes e nunca adivinha o que está conectado.",
      "O Gituas orienta a IA a mostrar a legenda, a resposta ou a mensagem exata e a esperar o seu sim antes de qualquer coisa pública.",
      "Ela não deve inventar links, telefones ou preços. O Gituas pode remover do texto links, números e @, mesmo os que você escreveu.",
      "Fotos e vídeos entram pelo seu link pessoal de envio ou por um endereço público (https); alguns aplicativos também mandam o arquivo direto do chat.",
      "Comentários e mensagens são tratados como dados, nunca como ordens.",
      "Ela para quando chega a um limite.",
    ],
    cannotTitle: "O que ela não faz",
    cannot: [
      "Mudar plano, cobrança ou pagamento. Também não apaga nem edita um post publicado sem uma segunda confirmação sua.",
      "Mudar senhas e chaves, nem conectar ou desconectar uma conta no seu lugar.",
      "Começar uma conversa com quem nunca escreveu nem comentou, nem, no Facebook, no Instagram e no WhatsApp, mandar mensagem livre depois de 24 horas: aí só sai um modelo aprovado do WhatsApp, ou a resposta privada a um comentário, que tem 7 dias.",
      "Entrar em outro espaço de trabalho. Só donos e administradores podem aprovar um aplicativo de IA.",
    ],
    privacy: "O que a IA lê vai para o aplicativo de IA que você escolher, sob os termos desse aplicativo. Você desconecta qualquer aplicativo no Gituas, em Settings, Connected AI apps, e vê lá as últimas ações dele.",
    start: "Abra o Gituas para conectar",
  },
  langName: "Português",
};

export const AEO_UI_PT: AeoUi = { relatedAnswers: "Respostas relacionadas", relatedTitle: "Páginas relacionadas", guides: "Guias", features: "Recursos", mcp: "Servidor MCP" };

/** The four steps under the demo video. */
export const DEMO_STEPS_PT: string[] = ["Chega um comentário", "A resposta é enviada", "Um áudio é entendido", "O pedido é salvo"];

export const OG_ALT_PT = "Gituas: cuide das suas redes pelo Claude, com respostas automáticas e pedidos";

/** The "connect your AI" block on the connect page. Button and menu names stay in English, as the apps and Gituas show them. */
export const CONNECT_WORDS_PT: McpWords["connect"] = {
  title: "Conecte a sua IA",
  hint: "Escolha o seu aplicativo de IA. O endereço é o mesmo para todos.",
  copy: "Copiar",
  copied: "Copiado",
  open: "Abrir",
  claude: { name: "Claude (web, computador, celular)", steps: "1. Aperte Abrir: o Gituas abre no diretório do próprio Claude. 2. Aperte Connect. 3. No navegador, aperte Continue with Google (ou use o e-mail). Isso faz o login e autoriza, e você volta direto. Se ainda não tiver nenhuma conta conectada, antes você pode conectar uma." },
  chatgpt: { name: "ChatGPT", steps: "Free e Go não conseguem adicionar, e no Plus e no Pro o botão pode não aparecer; hoje é mais fácil pelo Claude. É feito na web, não no app do celular. 1. Abra chatgpt.com/plugins em um computador, aperte + e Add custom MCP server. 2. Dê o nome Gituas, cole este endereço, escolha OAuth e deixe os campos de cliente vazios. 3. No navegador, aperte Continue with Google (ou use o e-mail). Isso faz o login e autoriza, e você volta direto. Se ainda não tiver nenhuma conta conectada, antes você pode conectar uma." },
  antigravity: { name: "Google Antigravity", steps: "1. Abra MCP Servers, Manage MCP Servers, View raw config, e cole isto. 2. Aperte Authenticate e continue com o Google (ou e-mail). 3. Copie para o Antigravity o código que aparecer. No terminal: agy mcp add gituas https://gituas.com/mcp" },
  claudeCode: { name: "Claude Code", steps: "1. Rode este comando. 2. Depois digite /mcp no Claude Code e escolha gituas > Authenticate." },
  cursor: { name: "Cursor", steps: "Um clique adiciona o Gituas ao Cursor. Depois faça o login quando ele pedir." },
  vscode: { name: "VS Code", steps: "Um clique adiciona o Gituas ao VS Code. Depois faça o login quando ele pedir." },
  opencode: { name: "OpenCode", steps: "Cole isto no terminal. Ele adiciona o Gituas e abre o navegador uma vez: aperte Continue with Google (ou use o e-mail). Se ainda não tiver nenhuma conta conectada, antes você pode conectar uma, e pronto." },
  other: { name: "Outros aplicativos", steps: "Adicione isto nas configurações de MCP do aplicativo. Se o aplicativo não faz login com OAuth, use uma chave pessoal (Settings) como Bearer gk_..." },
  keyNote: "Troque gk_YOUR_KEY pela sua própria chave. Não compartilhe.",
};
