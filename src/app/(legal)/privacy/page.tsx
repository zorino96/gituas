import type { Metadata } from "next";
import { legalEnglishMetadata, legalGraph } from "@/lib/site/legal-i18n";
import { studioEnabled } from "@/lib/studio/ready";
import { Updated, Lead, H2, P, UL, LI, Strong, InLink, ExtLink, Translations } from "../prose";

export const metadata: Metadata = legalEnglishMetadata("privacy");

export default function PrivacyPage() {
  return (
    <article lang="en">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: legalGraph("en", "privacy") }} />
      <h1 className="font-display text-4xl md:text-5xl leading-tight">Privacy Policy</h1>
      <Translations page="privacy" />
      <Updated date="December 26, 2026" />

      <Lead>
        This policy covers Gituas (gituas.com), a tool for shops and creators to publish to their own
        social accounts and answer their buyers, run by us (&ldquo;Gituas,&rdquo; &ldquo;we,&rdquo;
        &ldquo;us&rdquo;). It explains what data we collect, why, who processes it, and how you can
        delete it.
      </Lead>

      <H2>1. Who we are</H2>
      <P>
        Gituas lets a business connect its Facebook Pages, Instagram, TikTok and YouTube accounts and
        its WhatsApp Business number and its Telegram bot, publish posts and videos to them, and answer comments and
        messages from buyers, by hand or automatically. We are the data
        controller for the information described below. For any privacy question, contact us at{" "}
        <ExtLink href="mailto:hello@gituas.com">hello@gituas.com</ExtLink>.
      </P>

      <H2>2. Information we collect</H2>
      <UL>
        <LI>
          <Strong>Account data.</Strong> Your name, email address and profile picture. You can sign in
          with an email and password (we store only a one-way scrypt hash of the password), with Google,
          or with GitHub, in which case we receive the name, email, picture and account ID that provider
          shares. Sign-in codes are sent to your email.
        </LI>
        <LI>
          <Strong>Connected-account credentials.</Strong> When you connect an account (Facebook Page,
          Instagram, TikTok, YouTube, WhatsApp Business, and on older plans X, LinkedIn or Reddit), we
          receive and store the access and refresh tokens that platform issues. They are encrypted at
          rest (see &sect;6). For Telegram it is the bot token you paste in yourself, stored the same way.
        </LI>
        <LI>
          <Strong>Connected-account profile data.</Strong> The account&rsquo;s name, ID and picture, used
          to show you which account is connected and to publish to the right one.
        </LI>
        <LI>
          <Strong>Shop data.</Strong> The products, prices, photos and settings you enter, and the orders
          your buyers place, including the name, phone number and delivery address a buyer gives.
        </LI>
        <LI>
          <Strong>Buyer comments and messages.</Strong> When you turn on comments, messages or shop
          automation, we receive the comments on your posts and the direct messages, WhatsApp
          messages and Telegram bot messages people send to your accounts: the text, any media they attach, and the sender&rsquo;s
          name, handle or phone number and ID. We use them to show you the conversation and to send the
          replies you or your automations authorize.
        </LI>
        <LI>
          <Strong>Content you create.</Strong> Drafts, captions, images, videos, schedules,
          Studio pictures and your brand kit (logo, colours, tagline), and the photo and video libraries
          you upload.
        </LI>
        <LI>
          <Strong>Insights.</Strong> Performance figures for your own accounts and posts (such as reach,
          views, likes and follower counts), read from the platform to show you your results.
        </LI>
        <LI>
          <Strong>Billing data.</Strong> Your plan and invoices. Payments are made through Wayl; we never
          see or store card details.
        </LI>
        <LI>
          <Strong>Usage and device data.</Strong> Log data such as IP address, browser type and actions
          taken, used for security and reliability.
        </LI>
        <LI>
          <Strong>Rough region and time zone.</Strong> When you visit or sign up, we work out from your
          address whether you are in Iraq, outside Iraq or unknown, and we note your time zone. We keep
          only that rough region and the time zone for this, not the address. They help us pick a first
          language and show times in your own time zone, and the rough region decides whether a
          shop&rsquo;s automatic replies must tell buyers that an AI is answering.
        </LI>
        <LI>
          <Strong>Where a sign-up came from.</Strong> If you arrive through a campaign link or from
          another website, a first-party cookie (it lasts at most 30 days) keeps the campaign tag in the
          link, the website that sent you and the first page you landed on. When you sign up, we save
          these three with your account, so that we can see which campaigns bring people to Gituas. We
          do not send them to advertising networks.
        </LI>
      </UL>

      <H2>3. How we use your information</H2>
      <UL>
        <LI>To provide the service: draft, schedule and publish the content you choose.</LI>
        <LI>To publish to your connected accounts strictly within the permissions you grant.</LI>
        <LI>
          To answer your buyers when you turn on shop automation: we read each new comment or message,
          work out what the buyer is asking (for example a price or an order), and send the reply your
          settings call for.
        </LI>
        <LI>To operate, secure, debug and improve the service.</LI>
        <LI>To communicate with you about your account and changes to the service.</LI>
      </UL>
      <P>
        <Strong>What Gituas learns from past chats.</Strong> For a shop with smart replies switched on,
        Gituas looks from time to time at the chats and orders of at most the last 30 days and keeps a
        short summary: the questions buyers ask most, reply habits that work, the busiest hours, a few
        tips and counts. The summary is made of fixed labels and numbers, never of anyone&rsquo;s words.
        To make it, samples of the messages are sent to the AI providers in &sect;5, with links, e-mail
        addresses, @names and long numbers removed first. It is used as a hint when automatic replies are
        written. A workspace owner or administrator can erase it on the Auto replies page or in the chat:
        chats from before that moment are not read for it again, and the chats themselves are kept.
        Disconnecting a Facebook, Instagram, WhatsApp or
        Telegram account erases it too.
      </P>
      <P>
        We do <Strong>not</Strong> sell personal information, and we never use platform data or buyer
        messages for advertising, profiling, or any purpose other than operating the features you
        turn on.
      </P>
      <P>
        <Strong>Boost advice.</Strong> The Boost page suggests whom to show your own ad to. For that
        Gituas reads the public comments on your posts, with phone numbers, links, e-mail addresses and
        @names removed, together with your orders and your page&rsquo;s own figures, and sends them to the
        AI providers in &sect;5 to write the advice. It describes your buyers only as a group, never one
        person. The words of private messages are not read for it: only
        how many there are, at what hours they come and in which language.
      </P>
      <P>
        <Strong>Severe-content filter.</Strong> Before a message in the in-app chat is sent to an AI
        provider, a filter that runs on our own servers checks it for severe content. It makes no
        call to any other service, and it keeps no copy of the message text: nothing is stored
        because of the check, and only the fact that a request was blocked may be counted. AI output
        can be inaccurate; see our <InLink href="/terms">Terms of Service</InLink>.
      </P>

      <H2>4. TikTok</H2>
      <P>
        When you connect TikTok, we access your data through the TikTok API only to (a) show which
        account is connected and (b) upload and publish the videos and photo posts you start yourself.
        TikTok is never posted to automatically. We request only the scopes these features need (
        <code className="text-fg">user.info.basic</code> and{" "}
        <code className="text-fg">video.publish</code>). Our use and transfer of information received
        from TikTok adheres to the{" "}
        <ExtLink href="https://developers.tiktok.com/doc/tiktok-api-platform-terms">
          TikTok Developer Terms of Service
        </ExtLink>{" "}
        and applicable platform policies.
      </P>
      <P>
        <Strong>TikTok Ads.</Strong> A shop may also connect its TikTok advertiser account (through the
        TikTok Marketing API, a separate sign-in). We store the advertiser account&rsquo;s id and name and an
        encrypted access token. Today Gituas uses it for nothing beyond showing which account is connected:
        the boost plans it writes are only suggestions you enter in TikTok Ads Manager yourself, and Gituas
        creates no ad and spends no ad money. You can disconnect it in Settings at any time, which deletes
        the stored token.
      </P>

      <H2>4a. Facebook, Instagram and Meta</H2>
      <P>
        When you connect a Facebook Page through Facebook Login, or an Instagram professional account
        through Instagram Login, we access your data through the Meta Platform only to (a) confirm the
        connected account, (b) publish the posts, Reels and stories you or your automations authorize,
        (c) read and reply to comments and direct messages, and (d) read Page, account and media
        insights. We request only the permissions these features need: for Pages,{" "}
        <code className="text-fg">pages_show_list</code>,{" "}
        <code className="text-fg">pages_read_engagement</code>,{" "}
        <code className="text-fg">pages_manage_posts</code>,{" "}
        <code className="text-fg">pages_manage_engagement</code>,{" "}
        <code className="text-fg">pages_manage_metadata</code>,{" "}
        <code className="text-fg">pages_messaging</code>, and{" "}
        <code className="text-fg">read_insights</code> only when Page statistics are enabled for your
        workspace (it is then requested on the Facebook consent screen, and used only to show you your
        own Page&rsquo;s statistics, such as post engagements and page views, inside Gituas); for Instagram,{" "}
        <code className="text-fg">instagram_business_basic</code>,{" "}
        <code className="text-fg">instagram_business_content_publish</code>,{" "}
        <code className="text-fg">instagram_business_manage_comments</code>,{" "}
        <code className="text-fg">instagram_business_manage_messages</code> and{" "}
        <code className="text-fg">instagram_business_manage_insights</code>. Only where the business
        portfolio connection is enabled for your workspace, we also request{" "}
        <code className="text-fg">business_management</code>: we read the IDs and names of your business
        portfolios, and the IDs, names and access tokens of the Pages in them, only so that you can choose a
        Page to connect. We create, edit and delete nothing in a portfolio; a portfolio&rsquo;s name is kept
        only with the temporary Page list, and only the token of a Page you connect is saved. Direct messages are used{" "}
        <Strong>only</Strong> to respond to people who message you first or comment on your posts,
        within the platform&rsquo;s permitted messaging window; we never send unsolicited messages. Our
        use of information received from the Meta Platforms adheres to the{" "}
        <ExtLink href="https://developers.facebook.com/terms/">Meta Platform Terms</ExtLink> and{" "}
        <ExtLink href="https://developers.facebook.com/devpolicy/">Developer Policies</ExtLink>.
      </P>

      <H2>4b. Google and YouTube</H2>
      <P>
        When you connect a YouTube channel, Gituas uses YouTube API Services. We request only{" "}
        <code className="text-fg">youtube.upload</code> (to publish the videos you authorize, each with
        the title, description, privacy and audience you choose) and{" "}
        <code className="text-fg">youtube.readonly</code> (to confirm which channel is connected and to
        read public statistics such as view, like, and comment counts for your own videos). We do not
        read your subscriptions, watch history, or private playlists, and we never post to a channel
        without an action you authorized.
      </P>
      <P>
        By connecting a channel you also agree to the{" "}
        <ExtLink href="https://www.youtube.com/t/terms">YouTube Terms of Service</ExtLink>. Information
        Gituas receives from Google APIs is handled in accordance with the{" "}
        <ExtLink href="https://policies.google.com/privacy">Google Privacy Policy</ExtLink>.
      </P>
      <P>
        <Strong>Limited Use.</Strong> Gituas&rsquo; use and transfer of information received from Google
        APIs adheres to the{" "}
        <ExtLink href="https://developers.google.com/terms/api-services-user-data-policy">
          Google API Services User Data Policy
        </ExtLink>
        , including its Limited Use requirements. Specifically, we use this data only to provide and
        improve the features you enabled; we do not transfer it to third parties except as necessary
        to provide those features, to comply with applicable law, or as part of a merger or
        acquisition; we do not use it for advertising or to build advertising profiles; and we do not
        allow humans to read it, except with your explicit consent, to resolve a support issue you
        raised, for security purposes, or where required by law.
      </P>
      <P>
        You can revoke Gituas&rsquo; access to your Google account at any time from{" "}
        <ExtLink href="https://myaccount.google.com/permissions">
          your Google account permissions page
        </ExtLink>{" "}
        (also reachable through the{" "}
        <ExtLink href="https://security.google.com/settings/security/permissions">Google security settings page</ExtLink>
        ), or by disconnecting the channel in Settings, which deletes the stored tokens.
        Information obtained through YouTube API Services is handled as follows: statistics of your own
        videos are read live and never stored; your channel id, title and picture are kept only while the
        channel is connected, and are checked and refreshed with YouTube every day; links to and ids of
        videos Gituas uploaded for you are kept for at most 30 days. Every day we also confirm that you
        still authorize Gituas, and if you removed its access in your Google Account the connection and
        its data are deleted. When you disconnect a channel in Gituas or ask us to delete your data
        (see <InLink href="/data-deletion">Data Deletion</InLink>), that channel&rsquo;s data is deleted
        within 7 days.
      </P>

      <H2>4c. WhatsApp</H2>
      <P>
        When you connect a WhatsApp Business number, Gituas receives the messages people send to that
        number, their WhatsApp phone number and profile name, and the delivery status of replies. We use
        them <Strong>only</Strong> to show the conversation to you and to send the replies you or your
        automations authorize, within WhatsApp&rsquo;s customer-service window. Message templates can only
        be sent to a person who has messaged your number first, and never while their latest message
        asks you to stop (for example &ldquo;STOP&rdquo;). We never send bulk or unsolicited messages,
        never sell or share message content, and never use it for advertising or profiling. Messages are
        kept while the number stays connected and are deleted when you disconnect it, or within 30 days
        of a deletion request. Use of WhatsApp is also subject to the{" "}
        <ExtLink href="https://www.whatsapp.com/legal/business-terms">WhatsApp Business Terms of Service</ExtLink>{" "}
        and the{" "}
        <ExtLink href="https://business.whatsapp.com/policy">WhatsApp Business Messaging Policy</ExtLink>.
      </P>
      <P>
        <Strong>A number that stays on the WhatsApp Business app.</Strong> When you connect such a number,
        Gituas asks Meta to bring over, once, the contacts saved in that app and its chats of up to the
        last 180 days: for a contact the name, phone number or WhatsApp ID and username; for a chat the
        messages, the buyer&rsquo;s and yours, with their times. If you decline to share your chat history,
        no chats are brought over. From then on Gituas also receives changes to those contacts and the
        messages you type on your phone. The contacts are used only to show you names and a list; a
        contact who has not written to you gets nothing from Gituas. Disconnecting the number deletes the
        contacts and the messages.
      </P>
      <P>
        <Strong>Files.</Strong> Gituas keeps a copy of pictures, videos and documents that buyers send to
        the number. Disconnecting does not remove these copies; ask us to delete them (see{" "}
        <InLink href="/data-deletion">Data Deletion</InLink>).
      </P>

      <H2>4d. AI apps you connect (Claude, ChatGPT and others)</H2>
      <P>
        If you choose to connect an AI app such as Claude or ChatGPT to Gituas through our MCP server
        (gituas.com/mcp), you decide which workspace it can reach and which of four permissions it gets:
        read your data, create posts, reply to comments, and send messages. Anyone in your shop&rsquo;s workspace (owner,
        administrator or staff) can allow it for that workspace, and the app can then do no more than
        that person&rsquo;s role allows. We store the app&rsquo;s name, the permissions you granted and when it
        was last used, and an access token and a refresh token, kept only as one-way hashes. Access
        tokens last one hour and refresh tokens 30 days. When the app asks, we send it the data that
        permission allows: your connected account names, scheduled posts, comments, direct-message
        conversations and numbers from your own accounts, never passwords or account tokens. Depending on what it asks for, this also
        includes: the pictures, videos, voice messages and documents that buyers sent you on WhatsApp,
        Instagram and Messenger; your Telegram chats, channels and posts; the names of the contacts in
        your WhatsApp Business app, with only the last four digits of their numbers; and what Gituas
        learned from your past chats (see &sect;3). Files you hand over from the AI app (from its
        conversation, or through a link you give it) are copied into your workspace&rsquo;s file storage. From that moment that data is handled by the AI app under its own terms and privacy
        policy, not ours. When the app publishes a post, replies or sends a message for you, we keep a
        record of the action (the app, the tool, the time and the result) in your workspace&rsquo;s activity
        log, without the account tokens. Each app is limited only by the plan allowance of the workspace it is connected to (the Free plan has a monthly allowance of posts, comment replies and messages; a paid plan has no count limit).
        A workspace owner or administrator can disconnect any app, or revoke an API key, at any time in
        Settings, Connected AI apps; its tokens stop working at once. Removing a person from the workspace
        ends the apps and keys they connected.
      </P>

      <H2>4e. Telegram</H2>
      <P>
        You can connect your own Telegram bot by pasting the token that Telegram&rsquo;s BotFather gave
        you. We store the token encrypted (see &sect;6), with the bot&rsquo;s ID and username. While the
        bot is connected, Gituas receives and keeps:
      </P>
      <UL>
        <LI>
          the messages people write to the bot in private, with their pictures, videos, documents and
          voice messages, and the person&rsquo;s name, username, Telegram ID and app language, the product
          or campaign link they came from, and whether they blocked the bot. We may keep a copy of the
          pictures, videos and documents in our file storage; a voice message may be turned into text
          (see &sect;5), and we do not copy its audio;
        </LI>
        <LI>
          the channels and groups you add the bot to: their ID, name, username and member count (at most
          one figure a day), and for each post Gituas publishes there, its ID, kind and first 200
          characters;
        </LI>
        <LI>
          if you turn on alerts, the ID of your own Telegram chat, to send you alerts there (they can
          quote a buyer&rsquo;s name and words);
        </LI>
        <LI>the welcome text and the settings you choose.</LI>
      </UL>
      <P>
        We use this to show you the conversations, to answer them (by you or automatically), to publish
        to your channels, and to send the order notices and alerts you switched on. It goes to Telegram
        itself (what you send through the bot), to the AI providers named in &sect;5, and to an AI app
        you connect (&sect;4d).
      </P>
      <P>
        Disconnecting the bot (on the Telegram page of the app, or by asking the chat) deletes at once
        the stored token, the conversations with your buyers, the records of the people who wrote to the
        bot, the list of your channels and groups and their member figures, the records of the posts, the
        welcome text and your alert chat, and stops Telegram from sending us new messages. Nothing is
        deleted in Telegram itself. To have the copies of your buyers&rsquo; files deleted, ask us (see{" "}
        <InLink href="/data-deletion">Data Deletion</InLink>).
      </P>

      <H2>5. Who processes your information</H2>
      <P>We share data only with the service providers that run Gituas for us:</P>
      <UL>
        <LI>
          <Strong>AI text processing.</Strong> The Claude model Haiku, made by Anthropic: asked through
          kurd.gg (Pawan.Krd), an AI gateway that passes requests to it, and, when the gateway cannot
          answer, directly through Anthropic&rsquo;s own API. We send them: the text of buyer
          comments, direct messages (those to your Telegram bot included) and WhatsApp messages, with your
          product names and prices, so
          they can tell what the buyer is asking and help word the reply; the content you are
          drafting; the pictures of your own products when an ad or a post is being planned; the
          questions you ask the in-app assistant, with a summary of your own settings (plan, which
          Pages are connected, what is switched on, counts) so it can answer about your shop. Sender phone numbers and account
          tokens are never sent to them; we send only what each task needs. When both
          cannot give a usable answer to a request (an outage, a slow reply or an unusable one), the
          same text is sent instead to DeepSeek, an AI provider based in China, as a stand-by. AI video
          scripts are written by DeepSeek first and by Anthropic when DeepSeek cannot. If both fail, the
          text can go to free models of other providers (DeepSeek, GLM, Qwen, LongCat) that the same
          gateway offers, which may be hosted outside the European Union and the United States.
          Pictures are never sent to DeepSeek or to those models. Public Kurdish texts that Gituas
          writes (video scripts and shop captions) are also checked for spelling by a
          correction service run by us on Cloudflare, which passes the text to Pawan.Krd; buyers&rsquo;
          messages never go through it.
        </LI>
        <LI>
          <Strong>The chat.</Strong> When you ask the chat about your orders, comments or messages, it
          looks them up for that question and sends what it found (buyers&rsquo; names, their comments
          and messages, order items and notes; never phone numbers, addresses, account tokens or
          passwords) to the AI providers above, so it can answer you. While a conversation contains
          buyers&rsquo; words it is not sent to the free models of other providers. The chat keeps your
          conversations (your questions, its answers, and the tables and cards shown with them) so you
          can come back to them. They are private to the person who wrote them. What a lookup found
          about buyers is blanked after one day, the tables shown with answers are removed after 30
          days, and a conversation nobody touched for 180 days is deleted. You can delete one
          conversation or all of them in the chat, and disconnecting an account removes what the chat
          kept from its messages. Every change the chat makes for you is recorded with the person
          who asked for it, the time, whether it ran at once or after a tap to confirm, and whether
          it worked. The chat does what you ask at once and tells you what it did. It asks you to
          confirm first before it deletes a post, a comment, a message template or a rule, removes a
          product, disconnects an account or blocks a person on WhatsApp or Telegram. Right after it
          has read buyers&rsquo; words or a web page, it also asks before some private messages to
          people you did not name and some contact details you did not write. Everything else you ask
          for, small removals included, is done at once.
        </LI>
        <LI>
          <Strong>The model picker in the chat.</Strong> The standard model of the chat stays Claude
          Haiku. When you pick another model in the chat, the text of that conversation, including
          what a lookup found (see the item above for what is and is not included), is sent through
          OpenRouter (openrouter.ai), an AI gateway that passes it to the maker of the model you
          picked: OpenAI, Google, Meta, Alibaba (Qwen), DeepSeek or Anthropic. Those makers handle it
          under their own terms, and may be hosted outside the European Union and the United States.
          Nothing is sent that way unless you pick a model; a conversation that contains
          buyers&rsquo; words is never sent to a free model.
        </LI>
        <LI>
          <Strong>Voice messages and the chat microphone.</Strong> When a buyer sends a voice message
          on WhatsApp, Messenger, Instagram or to your Telegram bot, or when you speak into the
          microphone of the chat, the
          audio is sent to Google (the Gemini model), through OpenRouter (openrouter.ai), to turn it
          into text, so the shop, its assistant and the chat can read it. If that service cannot
          answer, or if we switch back to the earlier service, the audio is sent to Pawan.Krd (speech recognition)
          instead. Gituas keeps only the text, not the audio; the text of a buyer&rsquo;s voice
          message is stored with that conversation, and the text from your microphone goes into the
          chat box for you to read and send. Those services handle the audio under their own terms,
          and may be hosted outside the European Union and the United States. The same is done when a
          connected AI app opens a voice message or a video a buyer sent, to hear what is said in it.
        </LI>
        <LI>
          <Strong>Pictures and shared posts.</Strong> When a shop has automatic AI replies on, a picture a
          buyer sends on WhatsApp, Messenger, Instagram or to your Telegram bot may be shown to the AI
          provider of Claude Haiku named above (never to DeepSeek or to the free models) to answer the
          buyer. Of what it shows, only a short description of the item is kept with the conversation; for
          a payment slip, a document or a private picture no description is kept and the picture is left
          for the shop to answer. This adds no copy of the picture (for the copies of WhatsApp and
          Telegram files, see &sect;4c and &sect;4e). When a buyer shares a post of your shop, it is looked
          up with your own connected account to know which product is meant; its caption and date are kept
          with the message and may be given to the AI with it. The caption of a post that is not yours is
          not kept.
        </LI>
        <LI>
          <Strong>AI pictures.</Strong> When you ask the post composer to make a picture, OpenAI&rsquo;s
          image service receives the idea you wrote, and the product photo and reference pictures
          you choose; never buyer messages, names or phone numbers. The picture it returns is kept
          in your workspace&rsquo;s own storage.
        </LI>
        {studioEnabled() && (
          <LI>
            <Strong>Studio pictures.</Strong> Higgsfield makes the Studio&rsquo;s product pictures. It
            receives the product photo you choose and a description of the scene; never buyer messages,
            names or phone numbers. Your logo, text and price are added by our own servers afterwards.
          </LI>
        )}
        <LI>
          <Strong>Voice-over.</Strong> Text-to-speech reads aloud the script of a shop&rsquo;s AI ad
          video, and a voice message that a shop asks the assistant to send: Sorani Kurdish is read by
          ElevenLabs, while Arabic and English are read by Google&rsquo;s Gemini 2.5 Flash text-to-speech,
          which we call directly through the Google AI API (not through OpenRouter). When one of the two does
          not answer, the other one reads the text. A voice message is the exception: only ElevenLabs reads
          it, in every language. They receive only the text that is read aloud.
        </LI>
        <LI>
          <Strong>Hosting and storage.</Strong> Railway runs the application, on servers in the United
          States (US East). Supabase holds the database, in the United States (region us-east-1).
          Cloudflare R2 holds the files you upload and the pictures and videos we make for you, in a
          location that Cloudflare chooses automatically. Nightly encrypted backups of the database
          are kept in Cloudflare R2 and on a server we rent from Hetzner. Neon held the database until
          October 2026; its data was moved to Supabase and the Neon project was deleted in
          December 2026.
        </LI>
        <LI>
          <Strong>Forwarding.</Strong> A small forwarder on Vercel passes some web addresses on to our
          servers: the return from TikTok&rsquo;s sign-in, Meta&rsquo;s webhook calls and some media
          links. The application itself no longer runs on Vercel.
        </LI>
        <LI>
          <Strong>Video rendering.</Strong> GitHub Actions builds a shop&rsquo;s AI video ads from the
          script, voice and the pictures and clips the shop provided.
        </LI>
        <LI>
          <Strong>Scheduling and domains.</Strong> Cloudflare runs our domain names and a timer that
          starts background jobs; no personal data passes through the timer.
        </LI>
        <LI><Strong>Email.</Strong> Resend sends sign-in codes and account emails.</LI>
        <LI><Strong>Payments.</Strong> Wayl processes plan payments.</LI>
        <LI>
          <Strong>Connected platforms.</Strong> Meta (Facebook, Instagram, WhatsApp), TikTok, YouTube,
          Telegram, and where connected X, LinkedIn and Reddit, to which we send the content and requests you
          authorize.
        </LI>
      </UL>
      <P>
        <Strong>Automatic rules.</Strong> The rules you set up in the chat are your own fixed texts. They
        are matched against buyers&rsquo; messages by plain rules on our own servers, using the words you
        listed and the labels Gituas already works out for automatic replies (see the AI text
        processing above); a rule adds no AI reading of its own, and no AI model writes a
        rule&rsquo;s reply. A rule&rsquo;s log keeps
        the rule, the word of yours that matched, what was done and the sender&rsquo;s platform ID (to
        keep the daily limits), never the buyer&rsquo;s words. It is deleted after 90 days, or with the
        message it belongs to.
      </P>
      <P>
        We may also disclose information if required by law or to protect the rights, safety, and
        security of our users and the service. We never sell personal data.
      </P>

      <H2>6. Where data is stored, and security</H2>
      <P>
        Our application runs on Railway in the United States (US East), our database is on Supabase in
        the United States (us-east-1), and our files are in Cloudflare R2, in a location Cloudflare
        chooses. If you live outside the United States, including in Iraq and the Kurdistan Region,
        your data is therefore sent to and processed in the United States. AI providers may process the text and pictures we send them in other
        countries, including the United States and, for the stand-by models, China. All third-party access tokens are encrypted at rest using AES-256-GCM before
        being written to the database, and are decrypted only in memory at the moment an action you
        authorized is performed. Access to production systems is restricted and logged.
      </P>

      <H2>7. Data retention</H2>
      <P>
        We keep your data for as long as your account is active. When you disconnect an account, we
        delete its access tokens at once, together with the comments and messages we stored from it,
        and YouTube data as described in &sect;4b. When you ask us to delete your account, we delete
        your personal data and connected-account data within 30 days (7 days for YouTube data), except
        limited records we must keep by law, such as invoices.
      </P>
      <P>
        Disconnecting does not remove the copies of pictures, videos and documents that buyers sent on
        WhatsApp or Telegram, and files handed over from an AI app are not removed automatically. To have
        any of these deleted, ask us (see{" "}
        <InLink href="/data-deletion">Data Deletion</InLink>).
      </P>
      <P>
        A daily clean-up deletes the one-time codes and links of AI apps after they expire, the record of
        an AI app connection 30 days after its refresh token ran out, and team invitations 30 days after
        they were used, revoked or expired.
      </P>

      <H2>8. Your rights and choices</H2>
      <UL>
        <LI>Access, correct, or export your personal data.</LI>
        <LI>Disconnect any account at any time in Settings, which deletes our stored tokens.</LI>
        <LI>Delete your account and all associated data &mdash; see <InLink href="/data-deletion">Data Deletion</InLink>.</LI>
      </UL>
      <P>
        Wherever you live, including Iraq and the Kurdistan Region, you can exercise these rights by
        emailing <ExtLink href="mailto:hello@gituas.com">hello@gituas.com</ExtLink>. You may have
        additional rights under laws such as the GDPR or CCPA.
      </P>

      <H2>9. Cookies</H2>
      <P>
        We use essential cookies, to keep you signed in and to secure your session. We do not use
        advertising or tracking cookies from other companies. A few exceptions. First, our own
        first-party cookie that keeps where a sign-up came from (see &sect;2); it lasts at most 30 days
        and is read only by Gituas. Second, our partner program: when you open a partner&rsquo;s link
        (gituas.com/r/&hellip;) we set two first-party cookies, <Strong>gituas_ref</Strong> (60 days), which
        remembers only which partner&rsquo;s link you used, and <Strong>gituas_ref_d</Strong> (one day), a marker that
        this click was already counted today. A partner who signs in to their own dashboard also gets a
        session cookie, <Strong>gituas_partner</Strong> (30 days); no one else receives it. Third, the page where you connect a WhatsApp number
        loads Meta&rsquo;s Facebook SDK to run Meta&rsquo;s sign-up window, and Meta may set its own
        cookies there under the{" "}
        <ExtLink href="https://www.facebook.com/privacy/policies/cookies/">Meta Cookies Policy</ExtLink>.
      </P>

      <H2>10. Children</H2>
      <P>
        Gituas is not directed to anyone under 16, and we do not knowingly collect data
        from children. If you believe a child has provided us data, contact us and we will delete it.
      </P>

      <H2>11. Changes to this policy</H2>
      <P>
        We may update this policy as the service evolves. We will revise the &ldquo;Last
        updated&rdquo; date above and, for material changes, notify you in-app or by email.
      </P>

      <H2>12. Contact</H2>
      <P>
        Questions or requests: <ExtLink href="mailto:hello@gituas.com">hello@gituas.com</ExtLink>.
        See also our <InLink href="/terms">Terms of Service</InLink> and{" "}
        <InLink href="/data-deletion">Data Deletion</InLink> instructions.
      </P>
    </article>
  );
}
