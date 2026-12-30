import { withAccounts } from "@/lib/oauth/account-scope";
import { AccountSwitcher } from "../account-switcher";
import { accountChoiceFrom, currentWorkspace, loadConnections, loadConversations, requireWorkspace } from "../data";
import { chatMarks } from "./marks";
import { MessagesClient } from "./messages-client";

export default async function MessagesPage({ searchParams }: { searchParams: Promise<{ fb?: string; ig?: string }> }) {
  const ws = await requireWorkspace();
  const { choice, lists } = await accountChoiceFrom(ws.id, await searchParams);
  const { conns, conversations, unreadable, errors, next, rateLimited } = await withAccounts(choice, async () => {
    const conns = await loadConnections(ws.id);
    return { conns, ...(await loadConversations(ws.id, conns)) };
  });
  const { orderBuyers, flags, silent, smartOff } = await chatMarks(ws.id, conversations);
  return (
    <>
    <AccountSwitcher lists={{ FB: lists.META_FACEBOOK, IG: lists.META_INSTAGRAM }} selected={{ FB: conns.META_FACEBOOK.accountId, IG: conns.META_INSTAGRAM.accountId }} />
    <MessagesClient
      // Another account is another list: what was loaded further back belongs to the one it was read from.
      key={`${ws.id}:${conns.META_FACEBOOK.accountId}:${conns.META_INSTAGRAM.accountId}`}
      initialNext={next}
      initialSlow={rateLimited}
      workspaceId={ws.id}
      accounts={{ FB: conns.META_FACEBOOK.accountId, IG: conns.META_INSTAGRAM.accountId }}
      initial={conversations}
      orderBuyers={orderBuyers}
      flags={flags}
      silent={silent}
      smartOff={smartOff}
      unreadable={unreadable}
      errors={errors}
      whatsappPath={ws.whatsappNumber ? `/w/${ws.slug}` : null}
      connected={{ FB: conns.META_FACEBOOK.connected, IG: conns.META_INSTAGRAM.connected }}
    />
    </>
  );
}
