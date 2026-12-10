import { recoverChatCompletion } from "@/sse/handlers/chatRecovery.js";

export { OPTIONS } from "../route.js";

export async function GET(request) {
  return recoverChatCompletion(request);
}
