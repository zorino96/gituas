// The MCP server's words (Area E) in Sorani, the default: the consent page, the Connected AI apps and API keys card in Settings,
// the personal links' pages, and the plain sentences an AI app reads when a tool refuses. mcp-words.ar.ts and mcp-words.en.ts carry
// exactly these keys (tests/i18n/mcp-words.test.ts checks it). Brand names stay as written.

export const mcpCkb = {
  // The paragraph the owner pastes into the privacy and data-deletion pages, and the consent page shows as a short line.
  privacy:
    "ئەگەر Gituas بە ئەپێکی AI ببەستیتەوە کە خۆت هەڵتبژاردووە (وەک Claude یان ChatGPT)، ئەو داتایەی ئامرازەکانی دەیهێنن، بۆ نموونە کۆمێنت و نامەکانت، بۆ ئەو دابینکەرەی AI دەنێردرێت و بە مەرجەکانی خۆی. لە ڕێکخستنەکان لە هەر کاتێک دەتوانیت بەستنەوەکە ببڕیتەوە.",

  consent: {
    title: "ڕێگە بدەیت ئەم ئەپە بە Gituas کار بکات؟",
    appWants: (name: string) => `${name} دەیەوێت لەم دوکانەدا کار لەسەر ئەو هەژمارانە بکات کە بەستراونەتەوە.`,
    workspace: "دوکان",
    pickWorkspace: "ئەو دوکانە هەڵبژێرە کە ئەپەکە بەکاری دەهێنێت",
    scopesTitle: "ئەتوانێت",
    afterAllow: (host: string) => `دوای ڕێگەپێدان، دەگەڕێیتەوە بۆ ${host}.`,
    allow: "ڕێگەپێدان",
    deny: "ڕەتکردنەوە",
    needSignIn: "سەرەتا بچۆ ژوورەوە، پاشان دەگەڕێیتەوە بۆ ئێرە.",
    badRequest: "ئەم بەستەرە دروست نییە. بگەڕێوە بۆ ئەپی AI و دووبارە هەوڵ بدەوە.",
    noWorkspace: "هیچ دوکانێکت نییە کە بتوانیت ئەپێکی AI تێیدا ببەستیتەوە.",
    denied: "ڕەتت کردەوە. دەتوانیت ئەم پەڕەیە دابخەیت.",
  },

  scopes: {
    read: { title: "داتاکەت ببینێت", hint: "هەژمارەکان، کۆمێنت، نامە، پۆستی تەمەنبەندکراو و ئامار" },
    post: { title: "پۆست دروست بکات", hint: "پۆست بڵاو بکاتەوە یان تەمەنبەندی بکات لەسەر هەژمارەکانت" },
    reply: { title: "وەڵامی کۆمێنت بداتەوە", hint: "وەڵامی کۆمێنتەکانی سەر پۆستەکانت بداتەوە" },
    message: { title: "نامە بنێرێت", hint: "نامە بۆ کڕیاران و شوێنکەوتووان بنێرێت" },
  },

  // Sentences an AI app reads when a tool refuses. Plain words, no internal names, no provider error text.
  refuse: {
    scope: "ئەم ئەپە ئەم ڕێگەپێدانەی نییە. خاوەنی دوکان لە ڕێکخستنەکان ڕێگەی پێ بدات.",
    internal: "هەڵەیەک ڕوویدا. هیچ شتێک بڵاو نەکرایەوە. دووبارە هەوڵ بدەوە.",
    rate: "زۆر داوا نێردراوە. چەند خولەکێک چاوەڕێ بکە و دووبارە هەوڵ بدەوە.",
    postLeft: (left: number) => `سنووری پۆستی ئەمڕۆ تەواو بووە. ئەمڕۆ ${left} پۆستت ماوە.`,
    replyLeft: (left: number) => `سنووری وەڵامی ئەمڕۆ تەواو بووە. ئەمڕۆ ${left} وەڵامت ماوە.`,
    messageLeft: (left: number) => `سنووری نامەی ئەمڕۆ تەواو بووە. ئەمڕۆ ${left} نامەت ماوە.`,
    actionLeft: (left: number) => `سنووری کردارەکانی ئەمڕۆ تەواو بووە. ئەمڕۆ ${left} کردارت ماوە.`,
    burst: "لە کاتژمێرێکی ڕابردوودا زۆر وەڵام یان نامە نێردراوە. کەمێک دواتر هەوڵ بدەوە.",
    whenSoon: "کاتێک هەڵبژێرە کە لانی کەم ٥ خولەک لە ئێستا دوور بێت.",
    whenFar: "کاتێک هەڵبژێرە کە لە ٣٠ ڕۆژ تێنەپەڕێت.",
    mediaMissing: "ئەم ناسنامەی میدیایە لەم دوکانەدا نەدۆزرایەوە. بەستەرێکی بارکردنی نوێ بخوازە.",
    mediaType: "ئەم جۆرە فایلە ڕێگەپێدراو نییە. JPG، PNG، WEBP، MP4 یان MOV بەکاربهێنە.",
    mediaSize: (mb: number) => `فایلەکە زۆر گەورەیە. سنووری پلانەکەت ${mb} MB یە.`,
    mediaUrl: "بەستەری میدیا دەبێت بە https:// دەست پێ بکات.",
    notConnected: (platform: string) => `${platform} لەم دوکانەدا نەبەستراوەتەوە. بەستەرێکی بەستنەوە بخوازە.`,
    planFull: (limit: number) => `ئەم پلانە تەنها ${limit} هەژماری بەستراو ڕێگە دەدات. بۆ زیاتر، پلانەکەت بەرز بکەرەوە.`,
    windowClosed: "واتسئەپ تەنها ڕێگە دەدات بە وەڵامی بێبەرامبەر تا ٢٤ کاتژمێر دوای کۆتا نامەی کڕیار. تێمپلەیت بەکاربهێنە.",
  },

  // Pages a personal link opens and the lines an AI app shows after the person finishes.
  back: {
    returnToApp: "دەگەڕێیتەوە بۆ ئەپی AI و بنووسە «تەواو بوو».",
    connected: "بەستراوەتەوە. دەگەڕێیتەوە بۆ ئەپی AI و بنووسە «تەواو بوو».",
    uploaded: "بارکرا. بە ئەپی AI بڵێ: بارکرا.",
    mediaId: (id: string) => `ناسنامەی میدیا: ${id}`,
    expired: "ئەم بەستەرە بەسەرچووە. لە ئەپی AI بەستەرێکی نوێ بخوازە.",
    used: "ئەم بەستەرە پێشتر بەکارهێنراوە. لە ئەپی AI بەستەرێکی نوێ بخوازە.",
    invalid: "ئەم بەستەرە دروست نییە.",
  },

  link: {
    connectTitle: (platform: string) => `${platform} بەستەوە بە ئەم فرۆشگایە`,
    connectHint: "دەچیتە ناو پلاتفۆرمەکە و ڕێگە دەدەیت. پاشان دەگەڕێیتەوە بۆ ئەپی AI.",
    continue: "بەردەوام بە",
    uploadImage: "وێنەیەک بار بکە",
    uploadVideo: "ڤیدیۆیەک بار بکە",
    pickImage: "وێنە هەڵبژێرە یان بیگرە",
    pickVideo: "ڤیدیۆ هەڵبژێرە یان تۆماری بکە",
    uploading: (pct: number) => `بارکردن ${pct}%`,
    uploadFailed: "بارکردن سەرنەکەوت. دووبارە هەوڵ بدەرەوە.",
    again: "دووبارە هەوڵ بدەرەوە",
    copy: "لەبەرگرتنەوە",
    connectFailed: "بەستنەوە سەرنەکەوت. لە ئەپی AI بەستەرێکی نوێ بخوازە.",
    copied: "لەبەرگیرایەوە",
  },

  settings: {
    connectedApps: "ئەپە AI بەستراوەکان",
    connectedHint: "ئەپە AIیەکان کە دەتوانن لە هەژمارەکانی ئەم دوکانەوە کار بکەن. ئەوانەی بەکارناهێنیت ببڕەوە.",
    none: "هیچ ئەپێکی AI نەبەستراوەتەوە.",
    lastUsed: (ago: string) => `دوایین بەکارهێنان: ${ago}`,
    neverUsed: "هێشتا بەکار نەهێنراوە",
    disconnect: "ببڕەوە",
    disconnectConfirm: "ئەم ئەپە ببڕیتەوە؟ لە هەمان کاتدا کار ناکات.",
    disconnected: "بڕدرایەوە.",
    apiKeys: "کلیلی API",
    apiKeysHint: "بۆ ئامرازە AIیەکان کە ناتوانن بچنە ژوورەوە. تەنها یەک جار پیشان دەدرێت؛ نهێنییەکەی بپارێزە.",
    createKey: "کلیل دروست بکە",
    keyName: "ناوی کلیل",
    keyCreated: "ئێستا کۆپی بکە. جارێکی تر پیشان نادرێتەوە.",
    revoke: "هەڵبوەشێنەوە",
    keyLimit: (n: number) => `دەتوانیت تا ${n} کلیل هەبێت.`,
    actionsTitle: "دوایین ٢٠ کردار لە ئەپە AIیەکانەوە",
    noActions: "هێشتا هیچ کردارێک نییە.",
    actionOk: "سەرکەوتوو",
    actionFailed: "شکستی هێنا",
  },
};
