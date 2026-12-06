// send_message with a picture, a video or one of the account's own Instagram posts (G-6, G-7). The tool is defined once, in the chat's tool layer
// (src/lib/chat/tools/writes-media.ts); /mcp runs the derived `mediaSendTool` through the shared `perform` of writes.ts.
export { mediaSendTool, wantsMedia } from "@/lib/chat/tools/writes-media";
