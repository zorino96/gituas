import { Updated, Lead, H2, P, UL, LI, Strong, InLink, ExtLink } from "../prose";

const REQUEST = "mailto:hello@gituas.com?subject=Data%20Deletion%20Request";

/**
 * Central Kurdish (Sorani) translation of the data-deletion page body.
 * The English page (/data-deletion) is the legally binding version.
 * `code` and `doneAt` mirror the English page's status box for a Meta deletion request;
 * both are optional, so `<Body />` alone renders the plain article.
 */
export default function Body({ code = null, doneAt = null }: { code?: string | null; doneAt?: Date | null } = {}) {
  return (
    <article>
      <h1 className="font-display text-4xl md:text-5xl leading-tight">سڕینەوەی داتا</h1>
      <Updated label="دوایین نوێکردنەوە" date="26ی کانوونی یەکەمی 2026" />

      <P>
        ئەمە وەرگێڕانێکە تەنها بۆ ئاسانکاری. وەشانی ئینگلیزی (
        <InLink href="/data-deletion">English</InLink>) ئەو وەشانەیە کە لە ڕووی یاساییەوە
        پابەندکەرە، و ئەگەر جیاوازییەک لە نێوانیاندا هەبێت، وەشانە ئینگلیزییەکە زاڵ دەبێت.
      </P>

      {code && (
        <div className="mt-8 rounded-lg border border-line p-5">
          <P>
            <Strong>داواکاری {code}:</Strong>{" "}
            {doneAt
              ? `لە ${doneAt.toISOString().slice(0, 10)} تەواو بوو. ئەکاونتە بەستراوەکان و ئەو کۆمێنت و نامانەی لێیانەوە هەڵمانگرتبوون سڕدرانەوە.`
              : "هیچ داتایەکی هەڵگیراومان نییە کە بەم داواکارییەوە بەسترابێتەوە. ئەگەر پێت وایە هێشتا داتاکانت لای ئێمەن، ئیمەیڵمان بۆ بنێرە و بە دەستی دەیپشکنین."}
          </P>
        </div>
      )}

      <Lead>
        دەتوانیت لە هەر کاتێکدا داتاکانی Gituas ی خۆت بسڕیتەوە. ئەم لاپەڕەیە
        ڕوونی دەکاتەوە چۆن، و بە وردی چی دەسڕێتەوە.
      </Lead>

      <H2>ئەکاونتێک بە خۆت بپچڕێنە</H2>
      <P>
        ڕێکخستنەکان (Settings) بکەرەوە، ئەکاونتەکە لە بەشی ئەکاونتە بەستراوەکان بدۆزەرەوە، و
        <Strong> پچڕاندن (Disconnect)</Strong> هەڵبژێرە:
      </P>
      <UL>
        <LI>
          Gituas: <ExtLink href="https://gituas.com/app/settings">gituas.com/app/settings</ExtLink> بۆ
          پەیجەکانی Facebook، Instagram، TikTok و YouTube، و{" "}
          <ExtLink href="https://gituas.com/app/whatsapp">gituas.com/app/whatsapp</ExtLink> بۆ
          ژمارەی WhatsApp ی خۆت، و{" "}
          <ExtLink href="https://gituas.com/app/telegram">gituas.com/app/telegram</ExtLink> بۆ بۆتی
          Telegram ـت.
        </LI>

      </UL>
      <P>
        پچڕاندن دەستبەجێ تۆکنەکانی دەستپێگەیشتن (access tokens) کە بۆ ئەو ئەکاونتە هەمانە
        دەسڕێتەوە، لەگەڵ ئەو کۆمێنت و نامانەی لێیەوە هەڵمانگرتوون. بۆ کەناڵێکی YouTube،
        بەستەر و ناسنامەی ئەو ڤیدیۆیانەی ئێمە بارمانکردوون لە ماوەی 7 ڕۆژدا لادەبرێن. هەروەها
        دەتوانیت دەستپێگەیشتنی ئێمە لە خودی پلاتفۆرمەکەوە لابەریت (بۆ نموونە لە Business
        Integrations ی Facebook، Apps and Websites ی Instagram، Manage app permissions ی TikTok،
        یان لە{" "}
        <ExtLink href="https://myaccount.google.com/permissions">ڕێپێدانەکانی ئەکاونتی Google</ExtLink>
        ی خۆت). پاشان پەیوەندییەکە دەستبەجێ کار ناکات؛ بۆ ئەوەی ئەو داتایانەی لێیەوە هەڵمانگرتوون
        بسڕدرێنەوە، لە ڕێکخستنەکاندا بیپچڕێنە، یان داوامان لێ بکە.
      </P>
      <P>
        <Strong>WhatsApp.</Strong> پچڕاندنی ژمارەکەت ئەو کۆنتاکتی تەلەفۆن و چاتانەش دەسڕێتەوە کە لە ئەپی
        WhatsApp Business ـەوە هێنراون. کۆپیی ئەو وێنە، ڤیدیۆ و بەڵگەنامانە ناسڕێتەوە کە کڕیاران
        ناردوویانن؛ داوامان لێ بکە بیانسڕینەوە.
      </P>
      <P>
        <Strong>Telegram.</Strong> پچڕاندنی بۆتەکەت دەستبەجێ ئەمانە دەسڕێتەوە: تۆکنە هەڵگیراوەکەی بۆتەکە،
        گفتوگۆکان لەگەڵ کڕیارەکانت، تۆماری ئەو کەسانەی نامەیان بۆ بۆتەکە نووسیوە، لیستی کەناڵ و گرووپەکانت
        و ژمارەی ئەندامەکانیان، تۆماری ئەو پۆستانەی Gituas لەوێ بڵاویکردوونەتەوە، نامەی بەخێرهاتن و چاتی
        ئاگادارکردنەوەکەت. کۆپیی ئەو فایلانە ناسڕێتەوە کە کڕیاران ناردوویانن؛ داوامان لێ بکە بیانسڕینەوە.
        هیچ شتێک لە خودی Telegram ـدا ناسڕێتەوە.
      </P>

      <H2>هەموو ئەکاونتەکەت بسڕەوە</H2>
      <P>
        ئیمەیڵێک بنێرە بۆ <ExtLink href={REQUEST}>hello@gituas.com</ExtLink> لەو ئیمەیڵەوە
        کە لەسەر ئەکاونتەکەتە، بە بابەتی (subject) «Data Deletion Request» و ناوی
        دوکان یان کارەکەت. ئێمە دڵنیا دەبینەوە کە داواکارییەکە لە تۆوەیە، پاشان
        ئەکاونتەکەت و هەموو داتاکانی لە ماوەی 30 ڕۆژدا دەسڕینەوە، و لە ماوەی 7 ڕۆژدا بۆ داتای
        YouTube. ئەگەر ناتوانیت بچیتە ژوورەوە یان چیتر دەستت بەو ئیمەیڵە ناگات، هەر بۆمان
        بنووسە و یارمەتیت دەدەین بسەلمێنیت ئەکاونتەکە هی تۆیە.
      </P>

      <H2>چی دەسڕینەوە</H2>
      <UL>
        <LI>پڕۆفایلی ئەکاونتەکەت (ناو، ئیمەیڵ، وێنە، و ناسنامەکانی چوونەژوورەوە لە Google یان GitHub).</LI>
        <LI>
          هەموو تۆکن و داتای پڕۆفایلی ئەکاونتە بەستراوەکان: پەیجەکانی Facebook، Instagram،
          TikTok، YouTube، WhatsApp، Telegram، و لە پلانە کۆنەکاندا X، LinkedIn و Reddit.
        </LI>
        <LI>
          کۆمێنت، نامە ڕاستەوخۆکان و نامەکانی WhatsApp و Telegram کە لە ئەکاونتەکانتەوە هەڵمانگرتوون،
          ئەو فایلانەی کڕیاران لەگەڵیان ناردوویانن، و کۆنتاکتەکانی تەلەفۆنی WhatsApp ـت.
        </LI>
        <LI>بەرهەم، داواکاری (order) و زانیاری کڕیارەکان لە دوکانەکەتدا.</LI>
        <LI>
          ڕەشنووس، کەپشن، خشتەی بڵاوکردنەوە، ڤیدیۆ، و ئەو وێنە و کلیپانەی
          بارتکردوون.
        </LI>
        <LI>لۆگەکانی کە داتای کەسیی تۆیان تێدایە، بە پێی ئەو ئیستیسنا سنووردارانەی لە خوارەوە باس کراون.</LI>
      </UL>

      <H2>چی لەوانەیە بمێنێتەوە</H2>
      <P>
        لەوانەیە کەمترین تۆماری پێویست هەڵبگرین لەو شوێنانەی یاسا داوای دەکات، وەک پسوولەکان بۆ
        باج و ژمێریاری. ئەوانە تەنها بەو ماوەیە دەهێڵرێنەوە کە پێویستە و بۆ هیچ مەبەستێکی
        دیکە بەکارناهێنرێن.
      </P>

      <H2>لابردنی ئەو داتایانەی پێشتر بڵاوکراونەتەوە</H2>
      <P>
        ئەو پۆست و ڤیدیۆیانەی پێشتر لەسەر پلاتفۆرمێک بڵاوکراونەتەوە (وەک ڤیدیۆیەک لەسەر
        TikTok یان YouTube) لەسەر ئەو پلاتفۆرمە دەمێننەوە. بۆ لابردنیان، لەوێ بیانسڕەوە.
        سڕینەوەی ئەکاونتەکەت بڵاوکردنەوەی زیاتر دەوەستێنێت بەڵام ئەو پۆستانە لانابات کە
        پلاتفۆرمەکە پێشتر لەسەر خۆی هەڵیگرتوون.
      </P>

      <H2>پشتڕاستکردنەوە</H2>
      <P>
        کاتێک سڕینەوەکە تەواو بوو، بە ئیمەیڵ پشتڕاستی دەکەینەوە. ئەگەر هەر پرسیارێکت هەبوو،
        پەیوەندی بکە بە <ExtLink href="mailto:hello@gituas.com">hello@gituas.com</ExtLink>. هەروەها
        سەیری <InLink href="/privacy">سیاسەتی تایبەتمەندی (Privacy Policy)</InLink>ی ئێمە بکە.
      </P>
    </article>
  );
}
