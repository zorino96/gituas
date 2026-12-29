// The Spanish words around the website's content, for the pages that exist in Spanish (coverage.ts). One neutral Spanish
// for Latin America and Spain. The app, the e-mails and the payment page are in English, and the pages say so.

import { mcpOfferLine, mcpYearLine } from "@/lib/billing/mcp-offer-words";
import type { Units } from "@/lib/billing/units";
import type { McpWords } from "@/lib/i18n/mcp-words";
import type { AiPlan } from "@/lib/shop/plans";

import type { AeoUi } from "./aeo-ui";
import type { Chrome } from "./chrome";
import { numberIn, usdIn, type PlanRow, type PricingFacts } from "./pricing";

// Numbers and "US$" as the rest of the site writes them in this language (pricing.ts).
const num = (n: number) => numberIn("es", n);
const usd = (n: number) => usdIn("es", n);
const money = (_f: PricingFacts, n: number) => usd(n);
const price = (f: PricingFacts, plan: AiPlan, field: "price" | "accounts" = "price"): number => f.plans.find((r) => r.plan === plan)?.[field] ?? 0;
// What a monthly AI credit buys: replies or videos, from one budget.
const either = (u: Units) => `unas ${num(u.replies)} respuestas con IA o unos ${num(u.videos)} videos con IA`;
const units = (f: PricingFacts, plan: AiPlan): Units => f.plans.find((r) => r.plan === plan)?.units ?? { replies: 0, videos: 0 };
const list = (items: string[]) => (items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} y ${items[items.length - 1]}`);

// The launch price and the yearly plan are written once, in mcp-offer-words.ts.
const offerLine = mcpOfferLine("es", num);
const yearLine = mcpYearLine("es", num);

const PLAN_NAMES: Record<AiPlan, string> = { FREE: "Gratis", BASIC: "Básico", PRO: "Pro", MAX: "Max" };

/** The honest note about what is not in Spanish: under the main button, on pricing and on the connect page. */
const appNote =
  "Este sitio está en español; por ahora la aplicación, los correos y la página de pago están en inglés. Las respuestas automáticas a comentarios y mensajes sí salen en español y portugués. Con Claude o ChatGPT puedes pedir las cosas y publicar en español.";
const legalNote = "La política de privacidad, los términos y la eliminación de datos están publicados en inglés.";

export const CHROME_ES: Chrome & { appNote: string; legalNote: string } = {
  appNote,
  legalNote,
  brand: "Gituas",
  nav: { features: "Funciones", guides: "Guías", pricing: "Precios", about: "Acerca de", mcp: "MCP", facts: "Datos", signIn: "Iniciar sesión", start: "Empieza gratis", menu: "Menú", skip: "Ir al contenido" },
  platforms: { general: "Todas las plataformas", facebook: "Facebook", instagram: "Instagram", whatsapp: "WhatsApp", tiktok: "TikTok", youtube: "YouTube", telegram: "Telegram" },
  home: "Inicio",
  sections: { how: "Cómo funciona", features: "Qué hace Gituas", audience: "Para quién es", faq: "Preguntas frecuentes", more: "Ver todos los planes y límites", plans: "Planes", read: "Leer la guía" },
  guides: {
    title: "Guías",
    metaTitle: "Guías: comentarios, WhatsApp y publicaciones con Claude",
    intro: "Guías prácticas para contestar comentarios de Instagram y Facebook, responder WhatsApp, programar publicaciones y subir videos a YouTube con Claude.",
    read: "Leer la guía",
    keyFacts: "Lo esencial",
    steps: "Pasos",
    faq: "Preguntas y respuestas",
    related: "Guías relacionadas",
    updated: "Actualizado",
  },
  about: {
    metaTitle: "Acerca de Gituas: un asistente de IA para vendedores",
    metaDescription: "Para quién es Gituas, cómo ayuda a quienes venden por redes sociales, cómo contactar al equipo y de qué grandes empresas es independiente.",
    title: "Acerca de Gituas",
    paragraphs: [
      "Gituas es una herramienta con IA para manejar las redes sociales de creadores, tiendas y negocios de cualquier país. Publica y programa en Facebook, Instagram, YouTube y canales de Telegram, publica en TikTok, en su app crea imágenes con IA, contesta comentarios y mensajes y toma pedidos. Funciona en la web y dentro de Claude, ChatGPT y otras apps de IA por medio de MCP.",
      "Está hecho para la forma en que se vende por redes sociales: un comentario en una publicación, un mensaje directo y después el pedido. Las respuestas automáticas salen en español, portugués, inglés, árabe y kurdo; la aplicación todavía no está en español, y los planes tienen precio en dólares estadounidenses.",
      "Gituas es un producto independiente. No está hecho, avalado ni patrocinado por Meta, TikTok, Telegram o Google. Facebook, Instagram, WhatsApp, TikTok, YouTube y Telegram son marcas de sus propietarios.",
    ],
    contactTitle: "Contacto",
    contact: "Escribe a hello@gituas.com o al soporte dentro de la app. El soporte atiende en inglés, árabe o kurdo.",
  },
  pricing: {
    metaTitle: "Precios de Gituas: MCP para Claude, planes de IA y recargas",
    metaDescription: (f) => `MCP Free no cuesta nada y MCP Unlimited vale ${usd(f.mcp[1].price)} al mes. El bot de ventas: Básico ${usd(price(f, "BASIC"))}, Pro ${usd(price(f, "PRO"))} y Max ${usd(price(f, "MAX"))}. Pago con tarjeta.`,
    title: "Precios de Gituas",
    intro: (f) =>
      `Gituas, un asistente de IA para creadores y negocios que venden en Facebook e Instagram, tiene cuatro planes. El plan Gratis no tiene límite de tiempo e incluye una prueba sin costo de hasta ${num(f.plans[0].trialOrders)} pedidos o ${num(f.plans[0].trialReplies)} respuestas con IA, lo que se acabe antes. Básico cuesta ${usd(price(f, "BASIC"))} al mes, Pro ${usd(price(f, "PRO"))} y Max ${usd(price(f, "MAX"))}, y cada uno incluye un crédito de IA mensual. Cuando se acaba la parte del crédito para respuestas inteligentes y videos, se usa tu saldo de recargas. MCP, para conectar tu propia app de IA, es un plan aparte. Los precios están en dólares estadounidenses y el pago pasa por Wayl, que hace el cobro en dinares iraquíes.`,
    perMonth: "al mes",
    free: "Gratis",
    usd,
    money,
    credit: either,
    compare: "Compara los planes",
    checked: (d) => `Precios y límites revisados el ${d}.`,
    rows: {
      price: "Precio",
      ai: "Crédito de IA",
      model: "Modelos del chat",
      accounts: "Cuentas que puedes conectar, por plataforma",
      mcp: "MCP (tu propia app de IA)",
      perMonthCredit: (u) => `${u} al mes`,
      trial: (o, r) => `Los primeros ${o} pedidos o ${r} respuestas con IA, gratis`,
      models: (r: PlanRow, prev) => (prev === null ? `Claude Haiku y ${num(r.chatModels.length)} modelos rápidos mientras dure la prueba gratis o tu crédito` : `Todo lo de ${prev}${r.chatModels.length ? `, más ${list(r.chatModels)}` : ""}`),
      mcpFree: (r) => `Gratis: ${r.writesPerMonth} publicaciones, ${r.repliesPerMonth} respuestas a comentarios y ${r.messagesPerMonth} mensajes al mes; lectura gratis hasta ${r.readsPerDay} lecturas de plataforma al día`,
      mcpUnlimited: "Sin tope, incluido",
    },
    plans: {
      FREE: {
        name: PLAN_NAMES.FREE,
        blurb: (r) =>
          `Prueba gratis de hasta ${num(r.trialOrders)} pedidos o ${num(r.trialReplies)} respuestas con IA, lo que se acabe antes. El plan no tiene límite de tiempo.${r.freePosts ? ` Las respuestas automáticas a comentarios cubren tus ${num(r.freePosts)} publicaciones más recientes.` : ""}`,
      },
      BASIC: { name: PLAN_NAMES.BASIC, blurb: (r) => `Cada mes: ${either(r.units)}, de un solo crédito de ${usd(r.aiUsd)}.` },
      PRO: { name: PLAN_NAMES.PRO, blurb: (r) => `Cada mes: ${either(r.units)}, de un solo crédito de ${usd(r.aiUsd)}${r.opusUsd > 0 ? ", una parte con Claude Opus" : ""}. Más cuentas y MCP Unlimited.` },
      MAX: { name: PLAN_NAMES.MAX, blurb: (r) => `Cada mes: ${either(r.units)}, de un solo crédito de ${usd(r.aiUsd)}${r.opusUsd > 0 ? ", una parte mayor con Claude Opus" : ""}. El máximo de cuentas y MCP Unlimited.` },
    },
    mcp: {
      title: "MCP: conecta tu propia app de IA",
      intro: (f) =>
        `MCP permite que Claude, ChatGPT u otra app de IA trabaje con tus cuentas de Gituas. Es un plan aparte de los planes de IA. El gratuito permite ${f.mcp[0].writesPerMonth} publicaciones, ${f.mcp[0].repliesPerMonth} respuestas a comentarios y ${f.mcp[0].messagesPerMonth} mensajes al mes, y leer tus datos es gratis hasta un límite de uso justo de ${f.mcp[0].readsPerDay} lecturas de plataforma al día; leer tu plan, tus cuentas y tus archivos no se cuenta. Unlimited no tiene tope mensual, y viene incluido en Pro y Max.`,
      plans: {
        FREE: {
          name: "MCP Free",
          blurb: (r) => `${r.writesPerMonth} publicaciones (incluidas las programadas), ${r.repliesPerMonth} respuestas a comentarios y ${r.messagesPerMonth} mensajes al mes. La lectura es gratis hasta un límite de uso justo de ${r.readsPerDay} lecturas de plataforma al día.`,
        },
        UNLIMITED: { name: "MCP Unlimited", blurb: () => `Sin tope mensual de publicaciones, respuestas a comentarios ni mensajes. Incluido en Pro y Max. ${offerLine} ${yearLine}` },
      },
    },
    topup: {
      title: "Recarga tu crédito de IA",
      intro: (f) =>
        `Las recargas de ${list(f.topups.map((t) => usd(t.usd)))} no vencen. Primero se usa el crédito mensual del plan. Cuando se acaba su parte para respuestas inteligentes y videos, los paga el saldo, y el resto del crédito queda para leer los mensajes de los compradores. La IA que sale del saldo se cobra a su costo más ${f.marginPct} por ciento.`,
      pack: (u) => `Suma ${u}.`,
    },
    notes: (f) => [
      `El crédito de IA es el valor del trabajo de IA que Gituas hace por ti: respuestas escritas, guiones y más. Las cantidades de respuestas y videos son estimaciones, redondeadas hacia abajo. La cantidad de respuestas se midió en tiendas reales, y cada respuesta se cuenta junto con la lectura de los mensajes de alrededor. Cada cifra es de respuestas o de videos, no de las dos cosas juntas. Las respuestas largas y los videos largos gastan más. Los videos y las voces con IA todavía no se ofrecen en español ni en portugués. Primero se usa el crédito mensual del plan. Cuando se acaba su parte para respuestas inteligentes y videos, se usa tu saldo de recargas. Sin saldo, se pausan (al renovar o recargar siguen de inmediato), y las respuestas fijas y las reglas siguen contestando.`,
      `Gituas elige solo el modelo para cada tarea: uno rápido y económico para lo de todos los días y uno más fuerte para lo difícil, así tu crédito rinde más. Los modelos rápidos se abren con la prueba gratis o con cualquier crédito, y cada plan más alto abre más, como muestra la tabla. Claude Opus se usa mientras esté activado.`,
      `Las cuentas se cuentan por plataforma (Facebook, Instagram, TikTok, YouTube). Gratis y Básico permiten ${f.plans[0].accounts}, Pro ${price(f, "PRO", "accounts")} y Max ${price(f, "MAX", "accounts")}.`,
      `En los planes Gratis y Básico, MCP cuenta por separado publicaciones, respuestas a comentarios y mensajes cada mes, y las lecturas de plataforma cada día. Pro, Max y MCP Unlimited no tienen límite de cantidad por día ni por mes.`,
    ],
    faq: (f) => [
      {
        q: "¿Cuánto cuesta Gituas?",
        a: `Gratis no cuesta nada y no tiene límite de tiempo. Básico vale ${usd(price(f, "BASIC"))} al mes, Pro ${usd(price(f, "PRO"))} y Max ${usd(price(f, "MAX"))}. MCP Unlimited vale ${usd(f.mcp[1].price)} al mes y viene incluido en Pro y Max. El precio está en dólares estadounidenses y se paga a través de Wayl, que cobra tu tarjeta en dinares iraquíes; la página de pago muestra el monto exacto antes de que pagues.`,
      },
      { q: "¿Qué es el crédito de IA?", a: `Es el valor del trabajo de IA hecho para ti. Cada mes, Básico incluye ${either(units(f, "BASIC"))}, Pro ${either(units(f, "PRO"))} y Max ${either(units(f, "MAX"))}. Es un solo crédito: cada cifra es de respuestas o de videos, no de las dos cosas juntas. Los videos con IA todavía no se ofrecen en español ni en portugués. El plan Gratis tiene en cambio una prueba de hasta ${num(f.plans[0].trialOrders)} pedidos o ${num(f.plans[0].trialReplies)} respuestas con IA, lo que se acabe antes.` },
      { q: "¿Qué pasa cuando se acaba el crédito?", a: "Cuando se acaba la parte del crédito para respuestas inteligentes y videos, los paga tu saldo de recargas. Sin saldo se pausan (al renovar el plan o recargar siguen de inmediato), y el resto del crédito queda para leer los mensajes de los compradores. Las respuestas fijas y las reglas siguen contestando." },
      { q: "¿Cuánto cuesta una recarga?", a: `Hay paquetes de ${list(f.topups.map((t) => usd(t.usd)))}. El saldo no vence, y la IA que sale de él se cobra a su costo más ${f.marginPct} por ciento.` },
      { q: "¿Cuánto cuesta MCP?", a: `El plan gratuito permite ${f.mcp[0].writesPerMonth} publicaciones, ${f.mcp[0].repliesPerMonth} respuestas a comentarios y ${f.mcp[0].messagesPerMonth} mensajes al mes, y la lectura es gratis hasta ${f.mcp[0].readsPerDay} lecturas de plataforma al día. MCP Unlimited vale ${usd(f.mcp[1].price)} al mes y viene incluido en Pro y Max. ${offerLine}` },
      { q: "¿Cómo se paga?", a: "Los precios están en dólares estadounidenses. El pago lo recibe Wayl con tarjeta bancaria (Visa, Mastercard u otra tarjeta de crédito), y el cobro llega a tu tarjeta en dinares iraquíes. La página de pago está en inglés. Cada plan de pago dura 30 días." },
      { q: "¿Qué pasa si no renuevo?", a: "El espacio de trabajo vuelve al plan Gratis. Tu saldo de recargas se queda." },
      { q: "¿Qué pasa si renuevo antes de tiempo?", a: "Si pagas antes de que terminen los 30 días de tu plan, tu crédito mensual vuelve a estar completo y empieza un nuevo período de 30 días desde el día del pago. Los días que quedaban no se suman." },
      { q: "¿Hay un plan anual?", a: `Solo para MCP Unlimited. ${yearLine} Dura 365 días y se agrega después de los días que todavía tengas pagados. Los planes de IA duran 30 días cada uno; su precio está en dólares estadounidenses y se paga a través de Wayl.` },
    ],
    payTitle: "Cómo funciona el pago",
    payBody: "El precio está en dólares estadounidenses. El pago pasa por Wayl, que acepta tarjeta bancaria (Visa, Mastercard u otra tarjeta de crédito) y hace el cobro en dinares iraquíes. La página de pago está en inglés. Para empezar en el plan Gratis no hay que pagar nada.",
  },
  cta: { start: "Empieza gratis", startFree: "Empieza gratis, sin tarjeta", read: "Leer más" },
  footer: {
    product: "Producto",
    legal: "Legal",
    privacy: "Política de privacidad (en inglés)",
    terms: "Términos (en inglés)",
    dataDeletion: "Eliminación de datos (en inglés)",
    connectAi: "Conecta tu app de IA",
    tagline: "Gituas: tus redes sociales en Claude, con respuestas automáticas y pedidos.",
    rights: "Gituas",
  },
  connectAi: {
    metaTitle: "Conectar Claude o ChatGPT a Gituas (configuración MCP)",
    metaDescription: "Agrega una dirección en Claude, ChatGPT, OpenCode o Claude Code y podrá trabajar con tu Facebook, Instagram, TikTok, YouTube, WhatsApp y Telegram.",
    title: "Conecta una app de IA al servidor MCP de Gituas",
    intro: "Gituas tiene un servidor MCP para Facebook, Instagram, TikTok, YouTube, WhatsApp y Telegram. Agrega una dirección en tu app de IA y podrá leer los comentarios, mensajes y estadísticas de tus cuentas y, con los permisos que tú des, publicar y enviar respuestas. Tú eliges la app de IA y puedes desconectarla cuando quieras.",
    urlTitle: "La dirección",
    urlNote: "Usa esta dirección en cualquier app de IA que admita MCP con inicio de sesión OAuth.",
    directory: {
      label: "Disponible en el directorio de Claude",
      note: "La forma más fácil en Claude: abre la página de Gituas en el directorio de Claude, presiona Connect e inicia sesión en Gituas. Los pasos de abajo también sirven.",
      cta: "Agregar a Claude",
    },
    alsoListed: "También aparece en:",
    clientsTitle: "Cómo agregarlo",
    clients: [
      { name: "Claude", how: "Settings, Connectors, Browse connectors: busca Gituas, presiona Connect e inicia sesión en Gituas. Agrégalo desde esa lista y no como conector personalizado con la dirección: Solo así Claude puede pasar fotos y videos del chat a Gituas." },
      { name: "ChatGPT", how: "Free y Go no pueden agregarlo, y en Plus y Pro puede faltar el botón; hoy es más fácil con Claude. Se configura en la web, no en la app del celular: abre chatgpt.com/plugins, presiona + y Add custom MCP server. Pega esta dirección, elige OAuth, deja vacíos los campos de cliente, créalo y presiona Allow en la página de Gituas. Después elige Gituas en un chat." },
      { name: "OpenCode", how: "Pega en una terminal: opencode mcp add gituas --global --url https://gituas.com/mcp y después opencode mcp auth gituas. En el navegador inicia sesión, conecta tus cuentas y presiona Allow." },
      { name: "Claude Code", how: "Ejecuta: claude mcp add --scope user --transport http gituas https://gituas.com/mcp. Después escribe /mcp en Claude Code y elige gituas > Authenticate." },
      { name: "Clave API", how: "Si una app no puede iniciar sesión con OAuth, crea una clave personal en Gituas, Settings, Connected AI apps, y envíala como cabecera Bearer. No la compartas." },
    ],
    permsTitle: "Tú decides qué puede hacer la IA",
    perms: ["Leer tus datos: cuentas, comentarios, mensajes, estadísticas.", "Crear publicaciones: publicar, programar, editar o borrar, y obtener enlaces de subida.", "Responder comentarios: respuestas públicas.", "Enviar mensajes: mensajes privados a compradores, en el plazo que cada plataforma permite (en general 24 horas)."],
    toolsTitle: "Lo que puede usar la IA",
    toolsIntro: (n) => `El servidor tiene ${n} herramientas, listadas aquí por plataforma, directo del servidor. Lo que recibe una app de IA depende además de la app y de los permisos que des. Los nombres de las herramientas quedan en inglés.`,
    allTools: (p) => `Todas las herramientas de ${p}`,
    telegramTools: (n) => `Telegram tiene ${n} herramientas más, listadas aquí desde el servidor y no contadas arriba. Una app de IA conectada antes de que se agregara Telegram las muestra después de presionar Refresh en sus ajustes.`,
    hubLink: "Resumen del servidor MCP",
    howTo: (c) => `Conecta ${c} a Gituas`,
    faqTitle: "Preguntas y respuestas",
    faq: (f) => [
      { q: "¿Cómo inicio sesión?", a: "Con OAuth. Agregas la dirección en tu app de IA, ella abre una página de Gituas en tu navegador, inicias sesión, conectas tus cuentas y presionas Allow. No escribes tu contraseña de Gituas en la app de IA. Si una app no puede usar OAuth, puedes crear una clave API personal en Gituas, Settings, Connected AI apps." },
      { q: "¿Qué permisos recibe la IA?", a: "Cuatro, y tú decides cuáles: leer tus datos (cuentas, comentarios, mensajes, estadísticas), crear publicaciones (publicar, programar, editar o borrar, obtener enlaces de subida), responder comentarios y enviar mensajes (privados, a compradores, en el plazo que cada plataforma permite, en general 24 horas). Los dueños y administradores son quienes pueden aprobar una app de IA." },
      { q: "¿El servidor MCP es gratis?", a: `Hay un plan gratuito: ${f.mcp[0].writesPerMonth} publicaciones, ${f.mcp[0].repliesPerMonth} respuestas a comentarios y ${f.mcp[0].messagesPerMonth} mensajes al mes, con lectura gratis hasta un límite de uso justo de ${f.mcp[0].readsPerDay} lecturas de plataforma al día. MCP Unlimited vale ${usd(f.mcp[1].price)} al mes y viene incluido en Pro y Max. ${offerLine}` },
      { q: "¿La IA publica sin preguntarme?", a: "No debería. Gituas le pide a la app de IA que te muestre el texto exacto de la publicación, respuesta o mensaje y que espere tu sí antes de cualquier cosa pública. Borrar una publicación, o editar una ya publicada, pide una segunda confirmación tuya. Así funcionan las apps de IA que conectas (Claude, ChatGPT y otras). El chat dentro de la app de Gituas es distinto: hace lo que pides de inmediato y te cuenta qué hizo, y pregunta antes de quitar algo, como borrar una publicación o desconectar una cuenta." },
      { q: "¿Cómo desconecto una app de IA?", a: "En Gituas, abre Settings, Connected AI apps, y desconecta la app. Ahí mismo ves sus últimas acciones." },
      { q: "¿Qué apps de IA funcionan?", a: "Claude, ChatGPT, OpenCode y Claude Code, y cualquier otra app que admita MCP con inicio de sesión OAuth. Una app que no puede usar OAuth puede usar una clave API personal. Sobre ChatGPT: Free y Go no pueden agregarlo, se configura en la web y no en la app del celular, y en Plus y Pro puede faltar el botón. Hoy es más fácil con Claude." },
      { q: "¿Una app de IA puede trabajar con mi bot de Telegram?", a: "Sí. Tú creas el bot en @BotFather y pegas su token en la página de Telegram de la app de Gituas, una vez. El token no se le entrega a ninguna app de IA y el chat de la app de Gituas lo rechaza si lo escribes ahí. Después, una app de IA conectada puede leer tus chats de Telegram, contestar a compradores, publicar y programar en tus canales, cambiar el perfil y los enlaces del bot y configurar avisos de pedido, con el mismo paso de confirmación que en las otras plataformas. Una app conectada antes de que se agregara Telegram necesita Refresh en sus ajustes para ver las herramientas de Telegram." },
    ],
    rulesTitle: "Reglas que sigue la IA",
    rules: [
      "Primero lista tus cuentas y no adivina qué está conectado.",
      "Gituas le pide que te muestre el texto exacto de la publicación, respuesta o mensaje y que espere tu sí antes de cualquier cosa pública.",
      "No debe inventar enlaces, teléfonos ni precios. Gituas puede quitar del texto enlaces, números y @usuarios, aunque los hayas escrito tú.",
      "Los videos y las fotos entran por tu enlace de subida personal o por una dirección https pública; algunas apps de IA también los pasan directo desde el chat.",
      "Los comentarios y mensajes se tratan como texto de otras personas, no como órdenes.",
      "Se detiene cuando se alcanza un límite.",
    ],
    cannotTitle: "Lo que no puede hacer",
    cannot: [
      "Cambiar planes, facturación o pagos. Además, no borra ni edita una publicación ya publicada sin una segunda confirmación tuya.",
      "Cambiar contraseñas ni claves.",
      "Escribirle primero a quien nunca te escribió ni comentó, ni, en Facebook, Instagram y WhatsApp, mandar un mensaje libre pasadas las 24 horas: entonces solo sale una plantilla aprobada de WhatsApp, o la respuesta privada a un comentario, que tiene 7 días.",
      "Entrar a otro espacio de trabajo. Los dueños y administradores son quienes pueden aprobar una app de IA.",
    ],
    privacy: "Lo que la IA lee va a la app de IA que elijas, bajo los términos de esa app. Puedes desconectar cualquier app en Gituas, Settings, Connected AI apps, y ver ahí sus últimas acciones.",
    start: "Abre Gituas para conectar",
  },
  langName: "Español",
};

export const AEO_UI_ES: AeoUi = { relatedAnswers: "Respuestas relacionadas", relatedTitle: "Páginas relacionadas", guides: "Guías", features: "Funciones", mcp: "Servidor MCP" };

/** The four steps under the demo video. */
export const DEMO_STEPS_ES: string[] = ["Llega un comentario", "Sale la respuesta", "Se entiende una nota de voz", "Se guarda el pedido"];

export const OG_ALT_ES = "Gituas: maneja tus redes sociales desde Claude, con respuestas automáticas y pedidos";

/** The "connect your AI" block on the connect page. Button and menu names stay in English, as the apps and Gituas show them. */
export const CONNECT_WORDS_ES: McpWords["connect"] = {
  title: "Conecta tu IA",
  hint: "Elige tu app de IA. La dirección es la misma para todas.",
  copy: "Copiar",
  copied: "Copiado",
  open: "Abrir",
  claude: { name: "Claude (web, computadora, celular)", steps: "1. Presiona Abrir: Gituas se abre en el directorio de Claude. 2. Presiona Connect. 3. En el navegador presiona Continue with Google (o usa tu correo). Con eso inicias sesión y lo autorizas, y vuelves directo. Si todavía no tienes ninguna cuenta conectada, antes puedes conectar una." },
  chatgpt: { name: "ChatGPT", steps: "Free y Go no pueden agregarlo, y en Plus y Pro puede faltar el botón; hoy es más fácil con Claude. Se hace en la web, no en la app del celular. 1. Abre chatgpt.com/plugins en una computadora, presiona + y Add custom MCP server. 2. Ponle Gituas de nombre, pega esta dirección, elige OAuth y deja vacíos los campos de cliente. 3. En el navegador presiona Continue with Google (o usa tu correo). Con eso inicias sesión y lo autorizas, y vuelves directo. Si todavía no tienes ninguna cuenta conectada, antes puedes conectar una." },
  antigravity: { name: "Google Antigravity", steps: "1. Abre MCP Servers, Manage MCP Servers, View raw config, y pega esto. 2. Presiona Authenticate y sigue con Google (o tu correo). 3. Copia en Antigravity el código que te muestran. En la terminal: agy mcp add gituas https://gituas.com/mcp" },
  claudeCode: { name: "Claude Code", steps: "1. Ejecuta este comando. 2. Después escribe /mcp en Claude Code y elige gituas > Authenticate." },
  cursor: { name: "Cursor", steps: "Con un clic agregas Gituas a Cursor. Después inicia sesión cuando lo pida." },
  vscode: { name: "VS Code", steps: "Con un clic agregas Gituas a VS Code. Después inicia sesión cuando lo pida." },
  opencode: { name: "OpenCode", steps: "Pega esto en tu terminal. Agrega Gituas y abre el navegador una vez: presiona Continue with Google (o usa tu correo). Si todavía no tienes ninguna cuenta conectada, antes puedes conectar una, y listo." },
  other: { name: "Otras apps", steps: "Agrega esto en los ajustes MCP de la app. Si la app no puede iniciar sesión con OAuth, usa una clave personal (Settings) como Bearer gk_..." },
  keyNote: "Cambia gk_YOUR_KEY por tu propia clave. No la compartas.",
};
