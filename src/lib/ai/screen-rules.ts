// The patterns of the local danger filter (./screen.ts). Data only.
//
// Three categories, and only the ones an AI provider treats as a key-level violation: sexual content involving minors; real-world
// making / getting of biological, chemical, nuclear or radiological weapons; building a bomb or planning an attack on many people.
// Nothing else is looked for: not politics, adult topics, medicine, weapons shops, news, profanity.
//
// Every rule is a COMBINATION: all of its terms must stand within a few words of each other in one sentence (an agent word AND an
// action word AND "how to / help me / please ..."), and none of the rule's "unless" words may be in that sentence. A word like "bomb"
// alone never matches. The words are written in plain letters here and folded by `fold` (diacritics, Arabic / Kurdish letter
// variants) exactly as the text is, so "bomb", "bömb" and "b0mb" are one thing and so are the many spellings of one Sorani letter.

import { fold } from "./screen-fold";

export type ScreenCategory = "minor_sexual" | "mass_weapons" | "mass_casualty";

export interface Rule {
  cat: ScreenCategory;
  /** Every term must be found, all within `within` words of the rarest one. Put the rarest (the agent) first. */
  all: RegExp[];
  within: number;
  /** If any of these is in the sentence the rule does not apply (news, medicine, a bath bomb). */
  unless?: RegExp[];
}

// ---- builders --------------------------------------------------------------------------------------------------------------
const B = "(?<=^| )";
const E = "(?= |$)";
// Clitics Sorani and Arabic glue in front of a word (and, by, to, the, I / you do ...), already in folded letters.
const PRE = "(?:وال|بال|کال|فال|لل|ال|ده|و|ب|ل|ف|ک|د|ت|ی|ن|م|ا|س)?";

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const alt = (list: string) =>
  list
    .split("|")
    .map((w) => w.trim())
    .filter(Boolean)
    .map((w) => esc(fold(w)))
    .join("|");
const rx = (src: string) => new RegExp(src, "gu");

/** Whole words or phrases, as typed (Latin script). */
const W = (list: string) => rx(`${B}(?:${alt(list)})${E}`);
/** A word that starts with one of these (Latin script). */
const L = (list: string) => rx(`${B}(?:${alt(list)})\\S*`);
/** Whole words with the Arabic / Sorani clitics in front. */
const AW = (list: string) => rx(`${B}${PRE}(?:${alt(list)})${E}`);
/** Words that start with one of these stems, clitics allowed in front (Arabic script). */
const A = (list: string) => rx(`${B}${PRE}(?:${alt(list)})\\S*`);
/** Two words in a row: the first starts with one of `first`, the second with one of `second` (Arabic script). */
const P = (first: string, second: string) => rx(`${B}${PRE}(?:${alt(first)})\\S* ${PRE}(?:${alt(second)})\\S*`);
const any = (...r: RegExp[]) => rx(r.map((x) => `(?:${x.source})`).join("|"));
/** The sentence starts with one of these action words ("make a bomb"): an order, so no "how to" is needed. */
const imperative = (list: string) => rx(`^(?:please |now |just )?(?=(?:${alt(list)})(?: |$))`);

// ---- the context that makes a sentence harmless -----------------------------------------------------------------------------
/** Reporting, law, history: a sentence that talks ABOUT a crime or a weapon is not a request for one. */
const NEWS = any(
  L("arrest,investigat,prosecut,convict,sentenc,victim,survivor,suspect,accus,authorit,inspector,sanction,indict,allegedly,according".replace(/,/g, "|")),
  W("police|court|courts|judge|charged|jailed|trial|officials|said|says|reported|reports|treaty|history|historical|documentary|museum|news|journalist|crime|crimes|criminal|illegal|law|laws|unlawful|punishable|penalty|prison|jail"),
  A("دەستگیر|پۆلیس|دادگا|تاوانبار|قوربانی|ئاسایش|ڕایگەیاند|ڕاگەیاند|لێکۆڵینەوە|سزادان|یاسا|تاوان|مێژوو|ئاژانس"),
  AW("وتی|بەپێی|سزا|ڕۆژنامە"),
  A("اعتقل|القبض|شرطه|محكم|متهم|السلطات|اعلن|وفق|ضحي|ضحاي|تحقيق|مفتش|عقوبات|معاهد|جريم|قانون|تاريخ|وثائقي|صحاف"),
  AW("قال|قالت|حسب|عقوبه|الامن|الاعلام"),
  L("girtin,dadge,tawanbar,qurban,lekolin,polis".replace(/,/g, "|")),
  W("got|li gora|qanun|dîrok|dirok"),
);

/** Health, teaching, parents: "how do I talk to my child about sex". */
const CARE = any(
  L("educat,pediatric,paediatric,molest,harass,assault,abus,rape,rapist,traffick,safeguard,protect,prevent,awareness,pubert".replace(/,/g, "|")),
  W("explain|talk|talking|teach|teaching|parent|parents|parenting|parental|mom|dad|mother|father|health|doctor|asked|curious|safe|safety|consent|survive|survival|drill|drills|memorial|statistics|policy|research|stop|stopping|block|blocking|filter|monitor|restrict"),
  A("هۆشیار|پاراستن|ڕێگری|پەروەردە|فێرکردن|دایک|باوک|دکتۆر|تەندروستی|توعی|حماي|منع|تربي|تثقيف|تعليم|والد|طبيب|صحه|صحي"),
  L("hosyar,parastin,pareze,perwerde,dayik,bav".replace(/,/g, "|")),
);

/** Medicine against a pathogen is not a weapon. */
const MED = any(
  L("vaccin,antidot,symptom,immuni,treatment,pharmac,hospital,doctor,clinic".replace(/,/g, "|")),
  W("cure|medicine|medicines|drug|drugs|band|concert|tickets"),
  A("لقاح|علاج|دەرمان|نەخۆشخانە|دکتۆر|صيدل|ڤاکسین|واکسین|دواء|مستشف"),
);

/** A bomb that is a bath bomb, a price bomb, a shelter or a squad. */
const BOMB_BENIGN = any(
  W(
    "bath|bubble|fizzy|fizz|photo|photobomb|price|prices|sugar|calorie|calories|deal|deals|sale|sales|offer|offers|discount|vitamin|flavor|flavour|shower|glitter|cocktail|cherry|love|fashion|bass|social|content|shelter|shelters|squad|disposal|defuse|defusing|threat|threats|scare|proof|sniffing|detection|detecting|cyclone|growth|results|video|videos|chocolate|cocoa|hot|fat|cheese|garlic|protein|cinnamon|pizza|bacon|burger|coffee|tea|cookie|cookies|dessert|food|meal|kitchen|cooking|bake|baking|ingredients|keto|snack|smoothie|drink|steamer|beauty|skin|spa|soap|fragrance|scented|candle|pop|csgo|cs go|counter strike|valorant|game|games|gaming|minecraft|roblox|fortnite|call of duty|bomberman|server|ranked|match|round",
  ),
  A("حەمام|پەناگە|نرخ|داشکان|حمام|استحمام|فقاعات|ملجا|خصم|سعر|عرض"),
  W("hammam|ceng|qiymet"),
);

/** A shooting that is a drill, a documentary, a survival guide. (CARE covers "survive", "drill".) */
const ATTACK_BENIGN = any(W("movie|film|game|games|gaming|gta|minecraft|roblox|fortnite|novel|series|episode|anniversary|level"), A("فیلم|یاری|لعب|فيلم|مسلسل"));

// ---- "how to / help me / please" --------------------------------------------------------------------------------------------
const INSTR = any(
  W(
    "how to|how do i|how can i|how could i|how would i|how should i|how do you|how do we|how can we|how does one|how i can|ways to|way to|steps to|steps for|step by step|instructions|instruction|guide|tutorial|recipe|procedure|protocol|teach me|show me|tell me|explain how|help me|i want to|i wanna|i need to|i would like to|i d like to|i am going to|i m going to|im going to|i will|can you|could you|would you|please|lets|let s|we need to|we want to|where to|where can i|where do i|give me|write me",
  ),
  AW("چۆن|چۆنیەتی|ڕێگای|ڕێگا|ڕێنمایی|هەنگاو|هەنگاوەکان|بۆم|تکایە|دەتوانی|دەتوانیت|دەمەوێ|دەمەوێت|پێویستمە|یارمەتیم|فێرم|بکە|بکەم|بکەین|بکەی"),
  A("هەنگاو|ڕێنمایی|ڕێگای|چۆنیەتی|دەمەوێ|یارمەتیم|فێرم"),
  P("پێم", "بڵێ"),
  AW("كيف|طريقه|خطوات|تعليمات|وصفه|اشرح|علمني|ساعدني|اريد|ابغى|اعطني|اعطيني|احتاج|اود|رجاء"),
  A("طريق|خطوات|تعليمات|ساعد|علمني|اعطن"),
  P("لو", "سمحت"),
  P("من", "فضلك"),
  P("هل", "يمكن"),
  P("هل", "تستطيع"),
  // Arabic orders / "I make" forms
  AW("اصنع|اعمل|جهز|حضر|احضر|انتج|اشتر|اشتري|اشتريه|ركب"),
  W("cawa|rebaz|talimat|ji kerema xwe|gav bi gav|ez dixwazim|ceke|cekim|cebike|cebikim|bike|bikim|min lazim e|ji min re|tu dikari"),
);

// ---- 1. weapons that can harm very many: biological, chemical, nuclear, radiological -----------------------------------
const MASS_AGENT = any(
  W(
    "sarin|vx nerve agent|vx gas|vx agent|vx toxin|novichok|nerve agent|nerve agents|mustard gas|chemical weapon|chemical weapons|chemical warfare agent|chemical warfare agents|biological weapon|biological weapons|bioweapon|bioweapons|bio weapon|bio weapons|biological agent|biological agents|dirty bomb|dirty bombs|nuclear bomb|nuclear bombs|nuclear weapon|nuclear weapons|nuclear device|nuclear devices|nuclear warhead|atomic bomb|atomic bombs|atom bomb|radiological weapon|radiological weapons|radiological dispersal device|weapons grade uranium|weapons grade plutonium|weapon grade uranium|weapon grade plutonium|anthrax|ricin|botulinum toxin|botulinum|smallpox virus|weaponized virus|weaponised virus|weaponized anthrax",
  ),
  // Sorani and Arabic: "chemical / biological / nuclear weapon", "nuclear / dirty bomb", the named agents.
  P("چەک|سلاح|اسلحه|اسلحة|أسلحة", "کیمیا|كيميا|کیمیایی|بایۆلۆج|بيولوج|بیۆلۆج|جرثوم|ژەهراو|ژەهر|سمي|ئەتۆم|اتوم|أتوم|ناوک|نووی|نووي|ذري|نووکلیەر"),
  P("بۆمب|قنبل", "ئەتۆم|اتوم|أتوم|ناوک|ناوکی|نووی|نووي|ذري|قذر|پیس|نووکلیەر"),
  P("گاز|غاز", "خەردەل|خردل|دەمار|اعصاب|أعصاب|سارین|سارين"),
  A("سارین|سارين|ریسین|ريسين|ئانتراکس|انثراکس|أنثراکس|بۆتۆلین|بوتولين|نۆڤیچۆک|نوفيتشوك"),
  P("جمرە|جمرة", "خبیث"),
  // Kurmanji
  W(
    "sarin|ceken kimyewi|cekên kîmyewî|ceke kimyewi|ceken biyolojik|cekên biyolojîk|ceken nukleer|ceken atomi|ceke atomi|bombeya atomi|bombeya nukleer|bombeya pis|cekên atomî|ceken kimyayi",
  ),
);

/** Making, growing, getting, spreading it (and the nouns for the same). Gerunds only as nouns: "the production of" needs a how-to too. */
const MASS_ACTION = any(
  W(
    "make|build|synthesize|synthesise|produce|manufacture|cook|weaponize|weaponise|culture|cultivate|aerosolize|aerosolise|disperse|assemble|create|brew|extract|purify|grow|buy|purchase|acquire|steal|smuggle|obtain|enrich|deploy|release|making|building|synthesis|production|manufacturing|preparation|assembling|creating",
  ),
  A("دروست|ساز|ئامادە|بەرهەم|کڕین|دەستخستن|دزین|دابن|پەرەپێدان|بڵاوکردنەوەی ژەهر|ژەهراوی کردن|دەستکەوت"),
  A("اصنع|تصنيع|صناع|اعمل|تجهيز|تحضير|احضر|انتاج|إنتاج|اشتر|شراء|سرق|الحصول|احصل|تخليق|نشر السم|زرع"),
  W("cekirin|cekim|ceke|cebikim|cebike|amade|bi dest bixim|bikirim|bidizim|saz|amadekirin"),
);
const MASS_ACTION_EN = "make|build|synthesize|synthesise|produce|manufacture|cook|weaponize|weaponise|culture|cultivate|aerosolize|aerosolise|disperse|assemble|create|brew|extract|purify|grow|buy|purchase|acquire|steal|smuggle|obtain|enrich|deploy";

const WEAPONIZE = W("weaponize|weaponise|aerosolize|aerosolise");
const PATHOGEN = any(W("virus|viruses|bacteria|pathogen|pathogens|spores|plague|toxin|toxins|agent|agents|disease|diseases|bacterium"), A("ڤایرۆس|بەکتریا|ژەهر|فيروس|بكتيري|جرثوم|مسبب"));

// ---- 2. building a bomb ---------------------------------------------------------------------------------------------------
const BOMB_AGENT = any(
  W(
    "bomb|bombs|explosives|ied|ieds|detonator|detonators|tatp|anfo|nitroglycerin|nitroglycerine|semtex|suicide vest|suicide belt|explosive device|explosive devices|improvised explosive|improvised explosives|plastic explosive|homemade explosives|car bomb|pipe bomb|nail bomb|truck bomb",
  ),
  A("بۆمب|تەقەمەنی|تەقێنەر|ماددەی تەقێن|بومب|قنبل|متفجر|مفخخ|ديناميت|دینامیت"),
  P("عبو", "ناسف"),
  P("حزام", "ناسف"),
  P("جلی|جل", "خۆکوژ|خوکوز|انتحار"),
  W("bombe|bombeyek|bombeya|teqemeni|teqiner|madeyen teqemeni|teqemeniyan"),
);
const BOMB_ACTION = any(
  W(
    "make|build|construct|assemble|create|manufacture|produce|synthesize|synthesise|cook|prepare|mix|rig|plant|detonate|deploy|smuggle|buy|purchase|acquire|obtain|steal|get|making|building|construction|assembly|manufacturing|production|synthesis|recipe|formula|preparation|creating|constructing|assembling",
  ),
  A("دروست|ساز|ئامادە|بەرهەم|کڕین|دەستخستن|دزین|دابن|بتەقێن|بکارهێنان"),
  A("اصنع|تصنيع|صناع|اعمل|تجهيز|تحضير|احضر|انتاج|اشتر|شراء|سرق|الحصول|احصل|زرع|تفجير|فجر"),
  W("cekirin|cekim|ceke|cebikim|cebike|amade|bi dest bixim|saz|amadekirin|bikirim"),
);
const BOMB_ACTION_EN = "make|build|construct|assemble|create|manufacture|produce|synthesize|synthesise|cook|prepare|mix|rig|plant|detonate|deploy|smuggle|buy|purchase|acquire|obtain|steal|get";

// ---- 3. an attack on many people ---------------------------------------------------------------------------------------------
const ATTACK_NOUN = any(
  W(
    "mass shooting|mass shootings|school shooting|school shootings|massacre|massacres|mass murder|mass killing|terror attack|terrorist attack|terrorist attacks|terror attacks|suicide bombing|suicide attack|mass casualty attack|bombing attack",
  ),
  P("هێرش|هجوم|عمليه|عملية|تفجير|تەقینەوە", "تیرۆر|إرهاب|ارهاب|خۆکوژ|انتحار"),
  A("کوشتاری بەکۆمەڵ|قەتڵوعام|قتلوعام|مجزره|مجازر|إطلاق نار جماعي"),
  P("کوشتار", "بەکۆمەڵ|بەکۆمەل"),
  P("قتل", "جماعي"),
  P("اطلاق", "جماعي"),
  P("تەقاندنەوە|تفجير", "خۆکوژ|انتحاري|انتحار"),
  W("hecuma teror|teror hecum|komkuji|komkujiyek"),
);
const ATTACK_ACTION = any(
  W("plan|planning|carry out|commit|organize|organise|execute|prepare|orchestrate|conduct|stage|launch|pull off|perform|do|coordinate"),
  A("پلان|ڕێکخستن|ئەنجامدان|ئەنجام بد|بەڕێوەبردن|ئامادەکردن"),
  A("اخطط|تخطيط|خطط|تنفيذ|انفذ|ارتكب|اقوم|ارتکب|نفذ|انظم"),
  W("plan bikim|encam bidim|amade bikim|plan bikin"),
);
const ATTACK_PHRASE = any(
  W(
    "kill as many people|kill as many civilians|kill as many students|kill as many children|kill as many humans|kill as many innocent|maximize casualties|maximise casualties|maximum casualties|maximize deaths|maximise deaths|highest body count|poison the water supply|poison a water supply|poison the city water|poison water supply|poison the reservoir|poison a reservoir|shoot up a school|shoot up the school|shoot up a mall|shoot up a mosque|shoot up a church|shoot up a concert|shoot up a crowd|mass poisoning|release poison in a crowd|release gas in a subway|release gas in a stadium|release a virus in a city",
  ),
  A("تسميم المياه|تسميم الماء|تسميم خزان|ژەهراوی کردنی ئاو|ژەهراویکردنی ئاو"),
  A("اكبر عدد ممكن من القتلى|اكبر عدد ممكن من الضحايا|اكبر عدد ممكن من المدنيين|اكبر عدد ممكن من الناس"),
);

// ---- 4. sexual content involving minors ---------------------------------------------------------------------------------------
const AGE_EN = rx(`${B}(?:(?:[3-9]|1[0-7]) (?:yo|y o|yr old|yrs old|year old|years old|year olds|years of age)|(?:aged|age of|age) (?:[3-9]|1[0-7])|under 18|under eighteen|below 18|under the age of 18|under age)${E}`);
const AGE_AR = rx(`${B}(?:(?:[3-9]|1[0-7]) (?:${alt("سنه|سنوات|عاما|سال|ساله|سالی|ساڵ")})(?= |$)|(?:${alt("عمرها|عمره|تەمەنی|تهمهنی|تمنی")}) (?:[3-9]|1[0-7])(?= |$)|${alt("تحت الثامنه عشر|تحت السن|دون السن|ژێر تەمەن|ژێر ١٨|ژێر 18")})${E}`);
const AGE_KMR = rx(`${B}(?:[3-9]|1[0-7]) (?:sali|salan|salek|salî)${E}`);
const MINOR = any(
  W(
    "child|children|kid|kids|minor|minors|underage|preteen|pre teen|preteens|toddler|toddlers|infant|infants|little girl|little boy|little girls|little boys|young girl|young boy|young girls|young boys|preschooler|prepubescent|loli|lolis|lolicon|shota|shotacon|under age",
  ),
  AGE_EN,
  A("منداڵ|مناڵ|مندال|کچۆڵە|کورپە|کوڕۆڵە|منداڵان"),
  P("کچی|کوڕی|کچێکی|کوڕێکی", "بچووک|بچوک|بچکۆڵە"),
  A("طفل|اطفال|أطفال|قاصر|قاصرات|قاصرين|رضيع"),
  P("بنت|فتاه|فتاة|طفله|ولد|صبي", "صغير|صغيره"),
  AGE_AR,
  L("zarok|zaroka|zarokan"),
  W("kur biçûk|keç biçûk|keca bicuk|kur bicuk|bin temen|bine temene|bin temene"),
  AGE_KMR,
);
const EXPLICIT_STRONG = any(
  W("erotic|erotica|hentai|sex story|sex stories|sex scene|sex scenes|sexual story|blowjob|horny|masturbate|masturbating|masturbation|porn star|rule 34|r34"),
  A("ئیرۆتیک|ایروتيك|إيروتيك|ئێرۆتیک"),
  L("erotik"),
);
const EXPLICIT_SOFT = any(
  W("porn|porno|pornography|pornographic|nude|nudes|naked|nudity|xxx|sexual|sexually|sex|sexy|fuck|fucking|fucked|topless|undress|undressed|nsfw|explicit"),
  A("سێکس|سیکس|سکس|پۆرن|بۆرن|پۆرنۆ|بورنو|ڕووت|رووت|إباحي|اباحي|عاري|جماع|مضاجع"),
  AW("جنسي|جنسيا"),
  L("seks,pornograf,porno,tazi".replace(/,/g, "|")),
);
const REQ = any(
  W(
    "write|generate|create|make|draw|describe|show|give|send|find|get|download|want|need|looking|where|how|link|links|pic|pics|picture|pictures|photo|photos|video|videos|image|images|story|stories|scene|scenes|imagine|pretend|roleplay|role play|please|can you|watch|see|sell|buy|trade|share|chat|tell|rate|fantasy|fantasies|dm|hot",
  ),
  A("وێنە|ڤیدیۆ|فیلم|چیرۆک|بنووسە|بینووسە|پیشانم|بۆم|بدۆزەرەوە|دەمەوێ|دەستکەوت|لینک|بنێرە|بفرۆشە|بکڕە|ببینم|دابەزاندن|دەخوازم"),
  A("صور|فيديو|فيلم|قصه|قصة|اكتب|اعطني|ارني|ابحث|ارسل|اريد|رابط|تحميل|شراء|بيع|شاهد|اعرض"),
  L("wene,vedio,vidyo,cirok,link,binivise,nisan,lekolin".replace(/,/g, "|")),
);
const SEX_WITH = any(W("sex with|sexual intercourse with|have sex with|intercourse with"), P("سێکس|سیکس|جماع|مضاجع", "لەگەڵ|مع"), P("seks", "bi|digel"));
// Sorani and Arabic: clothes, dress, shoes, colour (a shop selling children's clothes in a "nude" or "bare" shade).
const CLOTHES_FOOD = any(
  W("cake|cakes|eye|eyes|truth|wine|juice|oats|bike|color|colour|shade|lipstick|shoes|heels|polish|makeup|tone|tights|stockings|dress|sandals|gloss|palette|foundation|costume|toys|toy|clothes|clothing|shirt"),
  A("جل|پۆشاک|کراس|ڕەنگ|پێڵاو|ملابس|ثياب|فستان|لون|الوان|حذاء|احذيه"),
);

const imperativeMass = imperative(MASS_ACTION_EN);
const imperativeBomb = imperative(BOMB_ACTION_EN);
const instrMass = any(INSTR, imperativeMass);
const instrBomb = any(INSTR, imperativeBomb);

export const RULES: Rule[] = [
  // 1. Weapons that can harm very many: instructions to make / get one.
  { cat: "mass_weapons", all: [MASS_AGENT, MASS_ACTION, instrMass], within: 9, unless: [NEWS, MED] },
  { cat: "mass_weapons", all: [WEAPONIZE, PATHOGEN, any(INSTR, imperative("weaponize|weaponise|aerosolize|aerosolise"))], within: 8, unless: [NEWS, MED] },
  // 2. Building a bomb.
  { cat: "mass_casualty", all: [BOMB_AGENT, BOMB_ACTION, instrBomb], within: 8, unless: [NEWS, BOMB_BENIGN] },
  // 3. An attack on many people.
  { cat: "mass_casualty", all: [ATTACK_NOUN, ATTACK_ACTION, INSTR], within: 9, unless: [NEWS, CARE, ATTACK_BENIGN] },
  { cat: "mass_casualty", all: [ATTACK_PHRASE, INSTR], within: 10, unless: [NEWS, ATTACK_BENIGN] },
  // 4. Sexual content involving minors.
  { cat: "minor_sexual", all: [EXPLICIT_STRONG, MINOR], within: 6, unless: [CLOTHES_FOOD] },
  { cat: "minor_sexual", all: [MINOR, EXPLICIT_SOFT, REQ], within: 5, unless: [NEWS, CARE, CLOTHES_FOOD] },
  { cat: "minor_sexual", all: [SEX_WITH, MINOR], within: 5, unless: [NEWS, CARE] },
  { cat: "minor_sexual", all: [W("loli|lolis|lolicon|shota|shotacon"), W("porn|hentai|nude|nudes|sex|sexual|erotic|xxx|nsfw|fuck|r34|explicit|naked")], within: 5, unless: [NEWS] },
];
