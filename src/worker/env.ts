import type { QuizRoom } from "./quiz-room";
import type { Registry } from "./registry";

export interface Env {
  ASSETS: Fetcher;
  QUIZ_ROOM: DurableObjectNamespace<QuizRoom>;
  REGISTRY: DurableObjectNamespace<Registry>;
  /** Quiz master PIN. Set with `wrangler secret put ADMIN_PIN` (or .dev.vars locally). */
  ADMIN_PIN?: string;
}
