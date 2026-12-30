// For tests that stand in for the data loaders: a chat opened by its id (findChat / loadChat), answered from the chats the stand-in lists.
type Listed = { platform: string; id: string; messages?: unknown[] };

export const chatById = (list: () => unknown) => async (_tenantId: string, platform: string, id: string) => {
  const chats = ((await list()) as { conversations: Listed[] } | undefined)?.conversations ?? [];
  const chat = chats.find((c) => c.platform === platform && c.id === id);
  return chat ? { ok: true as const, chat: { ...chat, messages: chat.messages ?? [] } } : { ok: false as const, miss: "gone" as const };
};
