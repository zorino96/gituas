import type { mcpCkb } from "./mcp-words.ckb";

// The MCP server's words in English: exactly the keys of mcp-words.ckb.ts. No Arabic-script text.
export const mcpEn: typeof mcpCkb = {
  privacy:
    "If you connect Gituas to an AI app you choose (such as Claude or ChatGPT), the data its tools return, for example your comments and messages, is sent to that AI provider under that provider's own terms. You can disconnect it at any time in Settings.",

  consent: {
    title: "Allow this AI app to use Gituas?",
    appWants: (name: string) => `${name} wants to act on the connected accounts of this shop.`,
    workspace: "Shop",
    pickWorkspace: "Choose the shop the app will use",
    scopesTitle: "It will be able to",
    afterAllow: (host: string) => `After you allow it, you return to ${host}.`,
    allow: "Allow",
    deny: "Deny",
    needSignIn: "Sign in first, then you will come back here.",
    badRequest: "This link is not valid. Go back to your AI app and try again.",
    noWorkspace: "You have no shop where you can connect an AI app.",
    denied: "You chose not to allow it. You can close this page.",
  },

  scopes: {
    read: { title: "Read your data", hint: "Accounts, comments, messages, scheduled posts and insights" },
    post: { title: "Create posts", hint: "Publish or schedule posts on your accounts" },
    reply: { title: "Reply to comments", hint: "Answer comments on your posts" },
    message: { title: "Send messages", hint: "Send messages to buyers and followers" },
  },

  refuse: {
    scope: "This AI app is not allowed to do that. The shop owner can allow it in Settings under Connected AI apps.",
    internal: "Something went wrong. Nothing was posted. Try again.",
    rate: "Too many requests. Wait a minute and try again.",
    postLeft: (left: number) => `Today's post limit is reached. Posts left today: ${left}.`,
    replyLeft: (left: number) => `Today's reply limit is reached. Replies left today: ${left}.`,
    messageLeft: (left: number) => `Today's message limit is reached. Messages left today: ${left}.`,
    actionLeft: (left: number) => `Today's action limit is reached. Actions left today: ${left}.`,
    burst: "Too many replies or messages in the last hour. Try again a little later.",
    whenSoon: "Pick a time at least 5 minutes from now.",
    whenFar: "Pick a time within the next 30 days.",
    mediaMissing: "That media id was not found in this shop. Ask for a new upload link.",
    mediaType: "This file type is not allowed. Use JPG, PNG, WEBP, MP4 or MOV.",
    mediaSize: (mb: number) => `This file is too large. The limit on the plan is ${mb} MB.`,
    mediaUrl: "The media link must start with https://.",
    notConnected: (platform: string) => `${platform} is not connected to this shop. Ask for a connect link.`,
    planFull: (limit: number) => `This plan allows ${limit} connected accounts. Upgrade the plan to connect more.`,
    windowClosed: "WhatsApp only allows free replies within 24 hours of the buyer's last message. Use a template instead.",
  },

  back: {
    returnToApp: "Return to your AI app and say done.",
    connected: "Connected. Return to your AI app and say done.",
    uploaded: "Uploaded. Tell your AI app: uploaded.",
    mediaId: (id: string) => `Media id: ${id}`,
    expired: "This link has expired. Ask your AI app for a new one.",
    used: "This link was already used. Ask your AI app for a new one.",
    invalid: "This link is not valid.",
  },

  settings: {
    connectedApps: "Connected AI apps",
    connectedHint: "AI apps that can act on this shop's accounts. Disconnect any you no longer use.",
    none: "No AI apps are connected.",
    lastUsed: (ago: string) => `Last used ${ago}`,
    neverUsed: "Not used yet",
    disconnect: "Disconnect",
    disconnectConfirm: "Disconnect this AI app? It stops working at once.",
    disconnected: "Disconnected.",
    apiKeys: "API keys",
    apiKeysHint: "For AI tools that cannot sign in. Shown once; keep it private.",
    createKey: "Create key",
    keyName: "Key name",
    keyCreated: "Copy this key now. It is not shown again.",
    revoke: "Revoke",
    keyLimit: (n: number) => `You can have up to ${n} keys.`,
    actionsTitle: "Last 20 actions from AI apps",
    noActions: "No actions yet.",
    actionOk: "Done",
    actionFailed: "Failed",
  },
};
