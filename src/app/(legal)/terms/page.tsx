import type { Metadata } from "next";
import { legalEnglishMetadata, legalGraph } from "@/lib/site/legal-i18n";
import { studioEnabled } from "@/lib/studio/ready";
import { Updated, Lead, H2, P, UL, LI, Strong, InLink, ExtLink, Translations } from "../prose";

export const metadata: Metadata = legalEnglishMetadata("terms");

export default function TermsPage() {
  return (
    <article>
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: legalGraph("en", "terms") }} />
      <h1 className="font-display text-4xl md:text-5xl leading-tight">Terms of Service</h1>
      <Translations page="terms" />
      <Updated date="December 7, 2026" />

      <Lead>
        These Terms govern your access to and use of Gituas (gituas.com) and Hawalnoos
        (hawalnoos.com). By creating an account or using either service, you agree to these Terms.
      </Lead>

      <H2>1. The service</H2>
      <P>
        Gituas connects to the social accounts you authorize (Facebook Pages, Instagram, TikTok,
        YouTube and WhatsApp Business), publishes the posts and videos you choose, and answers
        comments and messages from your buyers, by hand or automatically under the settings you
        configure. Hawalnoos helps news outlets turn news stories into drafts, image cards and short
        videos and publish them to their own pages. Both use AI to help write content and replies.
      </P>

      <H2>2. Eligibility and accounts</H2>
      <UL>
        <LI>You must be at least 16 years old and able to form a binding contract.</LI>
        <LI>You are responsible for safeguarding your account and for all activity under it.</LI>
        <LI>You must provide accurate information and keep it current.</LI>
      </UL>

      <H2>3. Connected third-party accounts</H2>
      <P>
        When you connect a platform such as Facebook, Instagram, WhatsApp, TikTok or YouTube, you
        authorize Gituas to act on your behalf within the scopes you grant. You remain bound by each
        platform&rsquo;s own terms — including the{" "}
        <ExtLink href="https://www.tiktok.com/legal/page/global/terms-of-service/en">
          TikTok Terms of Service
        </ExtLink>
        {" "}— and you are responsible for ensuring your use of Gituas complies with them. You can
        revoke access at any time by disconnecting the account in Settings. TikTok posts are always
        started by you: Gituas never posts to TikTok automatically.
      </P>
      <P>
        <strong>Accounts you connect.</strong> You may connect only accounts you own, or accounts
        whose owner has authorized you to manage them (for example a client&rsquo;s Page, with the
        client&rsquo;s permission). You confirm this when you connect an account (a confirmation box sits next to every Connect button). If you manage
        accounts for clients, you are responsible for having their permission and for keeping each
        client&rsquo;s accounts and data separate. You may connect several accounts of one platform
        up to the limit of your plan; do not use several accounts to post the same content in order
        to inflate reach, or to get around a platform&rsquo;s limits.
      </P>
      <P>
        <strong>YouTube.</strong> Gituas uses YouTube API Services to publish videos to, and read
        statistics of, a YouTube channel you connect. By using Gituas&rsquo; YouTube features you agree to
        be bound by the{" "}
        <ExtLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</ExtLink>. How Gituas
        handles information from YouTube is described in our{" "}
        <a href="/privacy" className="underline">Privacy Policy</a>, and Google&rsquo;s handling in the{" "}
        <ExtLink href="https://policies.google.com/privacy">Google Privacy Policy</ExtLink>.
      </P>
      <P>
        <strong>WhatsApp.</strong> When you connect a WhatsApp Business number, you remain bound by the{" "}
        <ExtLink href="https://www.whatsapp.com/legal/business-terms">WhatsApp Business Terms of Service</ExtLink>{" "}
        and the{" "}
        <ExtLink href="https://business.whatsapp.com/policy">WhatsApp Business Messaging Policy</ExtLink>. Gituas
        only replies to people who message your business first, within WhatsApp&rsquo;s customer-service
        window, and sends message templates only to people who have messaged your number and have not
        asked you to stop. You may not use Gituas to send unsolicited or bulk messages.
      </P>

      <P>
        <strong>Selling.</strong> If you sell through Gituas, on Facebook, Instagram or WhatsApp, you
        must follow the{" "}
        <ExtLink href="https://www.facebook.com/policies_center/commerce">Meta Commerce Policies</ExtLink>{" "}
        and the{" "}
        <ExtLink href="https://business.whatsapp.com/policy">WhatsApp Commerce Policy</ExtLink>. You may
        not offer items or services they prohibit, such as weapons, ammunition or explosives, drugs and
        drug paraphernalia, tobacco and e-cigarettes, alcohol, adult products, live animals,
        prescription medicines, counterfeit goods, or real money gambling. We may remove products or
        switch off shop features for an account that breaks these policies.
      </P>

      <H2>4. Your content</H2>
      <P>
        You retain ownership of the content you provide and of the marketing content generated for
        you. You grant Gituas the limited rights needed to store, process, and publish that content
        to the destinations you authorize. You are responsible for the content that is published
        through your account and for ensuring it is lawful and accurate.
      </P>

      <H2>5. Acceptable use</H2>
      <P>You agree not to use Gituas to:</P>
      <UL>
        <LI>Violate any law or any connected platform&rsquo;s rules, including spam and platform-manipulation policies.</LI>
        <LI>Publish content that is unlawful, deceptive, infringing, or harmful.</LI>
        <LI>Attempt to access other users&rsquo; data, or to disrupt or reverse-engineer the service.</LI>
      </UL>

      <H2>6. AI-generated output</H2>
      <P>
        Content and replies are produced with the help of automated systems and may contain errors.
        You are responsible for what is published and sent from your accounts, including automatic
        replies you switch on, and Gituas provides review and approval controls to help you check it. We make no warranty regarding the accuracy or performance of
        generated content.
      </P>
      <P>
        <Strong>Accuracy and your responsibility.</Strong> Output generated by artificial intelligence
        may be inaccurate, incomplete or out of date, and may differ from one request to the next.
        You are responsible for the prompts and instructions you give, including those you give in
        the in-app chat or through a connected AI app, and for reviewing any output before you rely on
        it, publish it or send it. Gituas is not liable for decisions you take, or actions you
        approve, on the basis of AI output, to the extent permitted by law.
      </P>
      <P>
        <Strong>Severe-content filter.</Strong> Before a message in the in-app chat is passed to an AI
        model, an automated filter checks it for severe content, such as content that would be unlawful
        or that the AI providers prohibit absolutely. A request that is caught may be blocked. We do
        this to keep the service available to every user, because a provider can suspend an access key
        that is used to send such content. Apart from this filter and the limits described in these
        Terms, Gituas does not restrict the topics you may raise with the assistant, and the
        confirmation step before a public or irreversible action remains.
      </P>
      <P>
        <Strong>Replies to your customers.</Strong> Automatic replies to your customers&rsquo; comments
        and messages, on Facebook, Instagram and WhatsApp, are limited to the business of your shop.
        Platform rules (Meta&rsquo;s and, for WhatsApp, the WhatsApp Business Solution Terms) require
        this, and it also protects your shop from instructions inserted into a customer&rsquo;s
        message. They do not form part of the open conversation you hold with the assistant.
      </P>
      <P>
        <Strong>News pages.</Strong> For news pages, Gituas reads headlines and short summaries from
        news sources and drafts an original summary in Kurdish. Gituas never publishes a
        source&rsquo;s article text, photos, or video. Whether to credit a source is your page&rsquo;s
        own decision. You are responsible for everything your page publishes, for any feed you add
        yourself and your right to use it, for any media licence your page needs, and for reviewing
        every draft before approving it. If you turn on autopilot publishing, drafts are published
        automatically to the pages you choose, under the settings you set, without a review of each
        one; you remain responsible for them and can switch it off at any time. Otherwise nothing is
        published without your approval. Some headlines
        are provided by the <ExtLink href="https://www.gdeltproject.org/">GDELT Project</ExtLink>.
      </P>

      {studioEnabled() && (
        <P>
          <Strong>Studio pictures.</Strong> The Studio uses AI (Higgsfield) to place your product photo in
          a new scene. You must only use photos of products you sell and have the right to use, and you
          are responsible for checking that every picture shows the product truthfully before you post
          it. Studio pictures are paid in advance from a Studio balance you top up through Wayl; the price
          is shown before each picture, a picture that fails or is blocked by content moderation is
          refunded to the balance, the balance does not expire, and it can only be used for Studio
          pictures (it is not paid back in cash). Prices may change; a new price applies only to pictures
          made after the change.
        </P>
      )}

      <H2>7. Fees</H2>
      <P>
        If a paid plan applies, the fees, billing cycle, and refund terms will be presented to you
        before purchase. Payments are processed by Wayl. Failure to pay may result in suspension of the service.
      </P>

      <H2>8. Disclaimers</H2>
      <P>
        The service is provided &ldquo;as is&rdquo; without warranties of any kind, to the maximum
        extent permitted by law. We do not warrant that the service will be uninterrupted,
        error-free, or that it will achieve any particular marketing result.
      </P>

      <H2>9. Limitation of liability</H2>
      <P>
        To the maximum extent permitted by law, Gituas will not be liable for any indirect,
        incidental, special, or consequential damages, or for lost profits, revenues, or data,
        arising from your use of the service.
      </P>

      <H2>10. Termination</H2>
      <P>
        You may stop using Gituas and ask us to delete your account at any time (see{" "}
        <InLink href="/data-deletion">Data Deletion</InLink>). We may suspend or terminate
        access if you breach these Terms or use the service in a way that risks harm to Gituas, its
        users, or any connected platform.
      </P>

      <H2>11. Changes</H2>
      <P>
        We may update these Terms as the service evolves. We will revise the &ldquo;Last
        updated&rdquo; date and, for material changes, provide notice in-app or by email. Continued
        use after changes take effect constitutes acceptance.
      </P>

      <H2>12. Contact</H2>
      <P>
        Questions about these Terms: <ExtLink href="mailto:hello@gituas.com">hello@gituas.com</ExtLink>.
        See also our <InLink href="/privacy">Privacy Policy</InLink>.
      </P>
    </article>
  );
}
