// The words of the home page's picture (a chat, then what a buyer gets) and of the "More" switch under the examples.
// The picture shows only what the product does: the owner's own fixed text, saved after a yes, sent to whoever asks
// the price on one post, with the usual short public comment (the product's real default line). Names are invented.

import { DEFAULT_SAMPLES } from "@/lib/shop/compose";

import type { PublicLang } from "./langs";
import { usdIn } from "./pricing";

export interface HeroExample {
  /** The label that says the picture is made up. */
  example: string;
  app: string;
  post: string;
  ask: string;
  check: string;
  /** The owner's fixed text; {price} is the price in US dollars. */
  text: string;
  yes: string;
  later: string;
  buyer: string;
  comment: string;
  shop: string;
  direct: string;
  /** What the picture says, for someone who does not see it. */
  alt: string;
  more: string;
  less: string;
}

const PRICE = 35;

const WORDS: Record<PublicLang, HeroExample> = {
  en: {
    example: "Example",
    app: "Your AI app",
    post: "Post: linen summer dress",
    ask: "From now on, whoever asks the price on this post, send them this text.",
    check: "This goes as a private message. Save the rule?",
    text: "Hi! The linen dress is {price}, sizes S to L. Which size would you like?",
    yes: "Yes, save it",
    later: "Later, by itself",
    buyer: "Emma R.",
    comment: "price?",
    shop: "Willow Lane",
    direct: "Private message to Emma R.",
    alt: "Example: a shop owner tells their AI app to send a fixed text to whoever asks the price on one post. The app shows the text and the owner says yes. Later a buyer comments “price?”, gets a short public reply and receives that text as a private message.",
    more: "More examples",
    less: "Fewer examples",
  },
  ku: {
    example: "نموونە",
    app: "ئەپی AI‌ـەکەت",
    post: "پۆست: کراسی هاوینەی کەتان",
    ask: "لە ئێستاوە هەر کەسێک لەژێر ئەم پۆستە نرخی پرسی، ئەم دەقەی بۆ بنێرە.",
    check: "ئەمە بە نامەی تایبەت دەچێت. یاساکە پاشەکەوت بکرێت؟",
    text: "سڵاو! کراسی کەتان بە {price}ە، قیاسی S تا L. چ قیاسێکت دەوێت؟",
    yes: "بەڵێ، پاشەکەوتی بکە",
    later: "دواتر، خۆی بە خۆی",
    buyer: "ڕۆژان",
    comment: "نرخی چەندە؟",
    shop: "بووتیکی نێرگز",
    direct: "نامەی تایبەت بۆ ڕۆژان",
    alt: "نموونە: خاوەن دوکانێک بە ئەپی AI‌ـەکەی دەڵێت هەر کەسێک لەژێر پۆستێک نرخی پرسی، دەقێکی دیاریکراوی بۆ بنێرە. ئەپەکە دەقەکە پیشان دەدات و خاوەنەکە دەڵێت بەڵێ. دواتر کڕیارێک دەنووسێت «نرخی چەندە؟»، وەڵامێکی گشتیی کورت وەردەگرێت و دەقەکە بە نامەی تایبەت دەگاتە دەستی.",
    more: "نموونەی زیاتر",
    less: "نموونەی کەمتر",
  },
  ar: {
    example: "مثال",
    app: "تطبيقك الذكي",
    post: "المنشور: فستان كتان صيفي",
    ask: "من هسه، أي واحد يسأل عن السعر على هذا المنشور، دزّ له هذا النص.",
    check: "يُرسل هذا برسالة خاصة. هل أحفظ القاعدة؟",
    text: "هلا! فستان الكتان بسعر {price}، والقياسات من S إلى L. أي قياس تريدين؟",
    yes: "نعم، احفظها",
    later: "بعدها، تلقائياً",
    buyer: "سارة",
    comment: "شكد السعر؟",
    shop: "بوتيك الياسمين",
    direct: "رسالة خاصة إلى سارة",
    alt: "مثال: صاحب متجر يطلب من تطبيق الذكاء الاصطناعي أن يرسل نصاً ثابتاً لكل من يسأل عن السعر على منشور معيّن. يعرض التطبيق النص فيوافق صاحب المتجر. بعدها تكتب مشترية «شكد السعر؟» فتحصل على رد علني قصير ويصلها النص في رسالة خاصة.",
    more: "أمثلة أكثر",
    less: "أمثلة أقل",
  },
  es: {
    example: "Ejemplo",
    app: "Tu app de IA",
    post: "Publicación: vestido de lino",
    ask: "Desde ahora, a quien pregunte el precio en esta publicación, mándale este texto.",
    check: "Se envía por mensaje privado. ¿Guardo la regla?",
    text: "¡Hola! El vestido de lino cuesta {price}, tallas S a L. ¿Qué talla quieres?",
    yes: "Sí, guárdala",
    later: "Después, automáticamente",
    buyer: "Camila R.",
    comment: "¿Precio?",
    shop: "Tienda Jacaranda",
    direct: "Mensaje privado para Camila R.",
    alt: "Ejemplo: la dueña de una tienda le pide a su app de IA que envíe un texto fijo a quien pregunte el precio en una publicación. La app muestra el texto y ella dice que sí. Después, una compradora comenta «¿Precio?», recibe una respuesta pública corta y le llega ese texto por mensaje privado.",
    more: "Más ejemplos",
    less: "Menos ejemplos",
  },
  pt: {
    example: "Exemplo",
    app: "Seu app de IA",
    post: "Post: vestido de linho",
    ask: "A partir de agora, quem perguntar o preço neste post recebe este texto.",
    check: "Vai por mensagem privada. Salvo a regra?",
    text: "Oi! O vestido de linho custa {price}, do P ao G. Qual tamanho você quer?",
    yes: "Sim, pode salvar",
    later: "Depois, automaticamente",
    buyer: "Bruna S.",
    comment: "Qual o valor?",
    shop: "Loja Ipê",
    direct: "Mensagem privada para Bruna S.",
    alt: "Exemplo: a dona de uma loja pede ao app de IA que envie um texto fixo a quem perguntar o preço em um post. O app mostra o texto e ela diz que sim. Depois, uma compradora comenta «Qual o valor?», recebe uma resposta pública curta e o texto chega por mensagem privada.",
    more: "Mais exemplos",
    less: "Menos exemplos",
  },
};

const SHOP_LANG = { en: "en", ku: "ckb", ar: "ar", es: "es", pt: "pt" } as const;

/** One language's words, with the price written as that language's pages write it, and the public comment the product posts. */
export function heroExample(lang: PublicLang): HeroExample & { publicReply: string } {
  const w = WORDS[lang];
  // The line ends in an emoji: keep it with the last word, never alone on a line.
  const publicReply = DEFAULT_SAMPLES.answer[SHOP_LANG[lang]][0].replace(/ (?=\S+$)/, String.fromCharCode(160));
  return { ...w, text: w.text.replace("{price}", usdIn(lang, PRICE)), publicReply };
}
