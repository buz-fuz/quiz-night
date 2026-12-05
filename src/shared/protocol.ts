// Messages exchanged over the quiz-room WebSocket. Shared by the Worker and the browser.

export type Role = "tv" | "admin" | "team";

export type QuizPhase = "setup" | "lobby" | "asking" | "answers" | "finished";

export interface TeamSummary {
  id: string;
  name: string;
  connected: boolean;
}

/** State sent to a client when it connects or reconnects. Filtered by role. */
export interface StateSync {
  type: "state.sync";
  role: Role;
  quiz: { code: string; title: string; phase: QuizPhase };
  teams: TeamSummary[];
  /** Present only for the team role: who this connection is. */
  you?: { teamId: string; name: string };
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export interface Pong {
  type: "pong";
}

export type ServerMessage = StateSync | ErrorMessage | Pong;

export interface Ping {
  type: "ping";
}

export type ClientMessage = Ping;

/** WebSocket close code: the team token is not (or no longer) valid for this quiz. */
export const CLOSE_UNKNOWN_TEAM = 4003;

/** Quiz codes: 4 letters, no I or O to avoid confusion with 1 and 0. */
export const QUIZ_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const QUIZ_CODE_PATTERN = /^[A-HJ-NP-Z]{4}$/;

export function normaliseQuizCode(input: string): string {
  return input.trim().toUpperCase();
}
