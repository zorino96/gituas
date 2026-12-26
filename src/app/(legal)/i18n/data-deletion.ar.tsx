import { Updated, Lead, H2, P, UL, LI, Strong, InLink, ExtLink } from "../prose";

const REQUEST = "mailto:hello@gituas.com?subject=Data%20Deletion%20Request";

/**
 * Arabic (Modern Standard Arabic) translation of the Data Deletion page.
 * The route passes `code` (the confirmation code from Meta's status link) and
 * `doneAt` (when that request was completed, or null if we hold nothing) so the
 * status box mirrors the English page exactly. Both are optional.
 */
export default function Body({
  code = null,
  doneAt = null,
}: {
  code?: string | null;
  doneAt?: Date | null;
} = {}) {
  return (
    <article>
      <h1 className="font-display text-4xl md:text-5xl leading-tight">حذف البيانات</h1>
      <Updated label="آخر تحديث" date="26 كانون الأول 2026" />

      <P>
        هذه الصفحة ترجمة مقدَّمة للتيسير فقط. النسخة الإنجليزية هي النسخة الملزمة قانونًا، وتسود على
        هذه الترجمة عند أي اختلاف بينهما. النسخة الإنجليزية:{" "}
        <InLink href="/data-deletion">Data Deletion</InLink>.
      </P>

      {code && (
        <div className="mt-8 rounded-lg border border-line p-5">
          <P>
            <Strong>الطلب {code}:</Strong>{" "}
            {doneAt
              ? `اكتمل بتاريخ ${doneAt.toISOString().slice(0, 10)}. وقد حُذفت الحسابات المرتبطة والتعليقات والرسائل التي خزّنّاها منها.`
              : "لا نحتفظ بأي بيانات مخزَّنة مرتبطة بهذا الطلب. وإذا كنت تعتقد أننا ما زلنا نحتفظ ببياناتك، فراسلنا عبر البريد الإلكتروني وسنتحقق من ذلك يدويًا."}
          </P>
        </div>
      )}

      <Lead>
        يمكنك حذف بيانات Gituas الخاصة بك في أي وقت. توضح هذه الصفحة كيفية ذلك، وما الذي
        يُحذف بالضبط.
      </Lead>

      <H2>افصل حسابًا واحدًا بنفسك</H2>
      <P>
        افتح الإعدادات، وابحث عن الحساب ضمن الحسابات المرتبطة، ثم اختر{" "}
        <Strong>فصل الحساب (Disconnect)</Strong>:
      </P>
      <UL>
        <LI>
          Gituas: <ExtLink href="https://gituas.com/app/settings">gituas.com/app/settings</ExtLink> لصفحات
          Facebook وInstagram وTikTok وYouTube، و{" "}
          <ExtLink href="https://gituas.com/app/whatsapp">gituas.com/app/whatsapp</ExtLink> لرقم WhatsApp
          الخاص بك، و{" "}
          <ExtLink href="https://gituas.com/app/telegram">gituas.com/app/telegram</ExtLink> لبوت Telegram
          الخاص بك.
        </LI>

      </UL>
      <P>
        يؤدي فصل الحساب إلى حذف رموز الوصول (access tokens) التي نحتفظ بها لذلك الحساب فورًا، مع
        التعليقات والرسائل التي خزّنّاها منه. وفي حالة قناة YouTube، تُحذف روابط ومعرّفات مقاطع الفيديو
        التي رفعناها خلال 7 أيام. ويمكنك أيضًا إزالة وصولنا من المنصة نفسها (على سبيل المثال من
        «Business Integrations» في Facebook، أو «Apps and Websites» في Instagram، أو «Manage app
        permissions» في TikTok، أو{" "}
        <ExtLink href="https://myaccount.google.com/permissions">أذونات حساب Google</ExtLink>
        ). عندئذٍ يتوقف الاتصال عن العمل فورًا؛ وللحذف الفعلي للبيانات التي خزّنّاها منه، افصله من
        الإعدادات أو اطلب ذلك منا.
      </P>
      <P>
        <Strong>WhatsApp.</Strong> يؤدي فصل رقمك أيضًا إلى حذف جهات اتصال الهاتف والمحادثات المنقولة من
        تطبيق WhatsApp Business. ولا يزيل نسخ الصور ومقاطع الفيديو والمستندات التي أرسلها المشترون؛
        اطلب منا حذفها.
      </P>
      <P>
        <Strong>Telegram.</Strong> يؤدي فصل البوت إلى حذف ما يلي فورًا: رمز البوت المخزَّن، والمحادثات مع
        مشتريك، وسجلات الأشخاص الذين راسلوا البوت، وقائمة قنواتك ومجموعاتك وأعداد أعضائها، وسجلات
        المنشورات التي نشرتها Gituas فيها، ورسالة الترحيب، ومحادثة التنبيهات الخاصة بك. ولا يزيل نسخ
        الملفات التي أرسلها المشترون؛ اطلب منا حذفها. ولا يُحذف أي شيء من Telegram نفسه.
      </P>

      <H2>احذف حسابك بالكامل</H2>
      <P>
        أرسل رسالة إلكترونية إلى <ExtLink href={REQUEST}>hello@gituas.com</ExtLink> من عنوان البريد
        الإلكتروني المسجَّل في حسابك، بعنوان «Data Deletion Request» مع ذكر اسم متجرك أو نشاطك
        التجاري. سنتحقق من أن الطلب صادر عنك، ثم نحذف حسابك وجميع بياناته خلال 30 يومًا، وخلال 7 أيام
        فيما يخص بيانات YouTube. وإذا تعذّر عليك تسجيل الدخول أو لم يعد بإمكانك الوصول إلى ذلك البريد
        الإلكتروني، فراسلنا على أي حال وسنساعدك على إثبات أن الحساب يعود إليك.
      </P>

      <H2>ما الذي نحذفه</H2>
      <UL>
        <LI>الملف الشخصي لحسابك (الاسم والبريد الإلكتروني والصورة ومعرّفات تسجيل الدخول من Google أو GitHub).</LI>
        <LI>
          جميع رموز الحسابات المرتبطة وبيانات ملفاتها الشخصية: صفحات Facebook وInstagram وTikTok
          وYouTube وWhatsApp وTelegram، وفي الخطط الأقدم X وLinkedIn وReddit.
        </LI>
        <LI>
          التعليقات والرسائل المباشرة ورسائل WhatsApp وTelegram التي خزّنّاها من حساباتك، والملفات التي
          أرسلها المشترون معها، وجهات اتصال هاتفك في WhatsApp.
        </LI>
        <LI>المنتجات والطلبات وبيانات المشترين في متجرك.</LI>
        <LI>
          المسوّدات والتعليقات المصاحبة للمنشورات (captions) والجداول الزمنية للنشر
          ومقاطع الفيديو، والصور والمقاطع التي رفعتها.
        </LI>
        <LI>السجلات التي تتضمن بياناتك الشخصية، مع مراعاة الاستثناءات المحدودة الواردة أدناه.</LI>
      </UL>

      <H2>ما قد يُحتفظ به</H2>
      <P>
        قد نحتفظ بحدٍّ أدنى من السجلات حيثما يقتضي القانون ذلك، مثل الفواتير لأغراض الضرائب والمحاسبة.
        ولا يُحتفظ بها إلا للمدة المطلوبة فقط، ولا تُستخدم لأي غرض آخر.
      </P>

      <H2>إزالة المحتوى المنشور مسبقًا</H2>
      <P>
        المنشورات ومقاطع الفيديو التي نُشرت فعلًا على إحدى المنصات (مثل مقطع فيديو نُشر على TikTok أو
        YouTube) تبقى على تلك المنصة. ولإزالتها، احذفها هناك. إن حذف حسابك يوقف أي نشر لاحق، ولكنه لا
        يزيل المنشورات التي تستضيفها المنصة بالفعل.
      </P>

      <H2>التأكيد</H2>
      <P>
        عند اكتمال الحذف، نؤكد ذلك عبر البريد الإلكتروني. وإذا كانت لديك أي أسئلة، فتواصل معنا على{" "}
        <ExtLink href="mailto:hello@gituas.com">hello@gituas.com</ExtLink>. راجع أيضًا{" "}
        <InLink href="/privacy">سياسة الخصوصية</InLink> الخاصة بنا.
      </P>
    </article>
  );
}
