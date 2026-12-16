import { atenderChat } from "@/lib/ai/atender-chat";

export const maxDuration = 60;

export function POST(req: Request) {
  return atenderChat(req);
}
