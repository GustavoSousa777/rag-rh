import "server-only";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { getEnv } from "@/lib/env";

export function modeloChat() {
  const env = getEnv();
  return createGoogleGenerativeAI({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY })(env.GEMINI_MODEL);
}
