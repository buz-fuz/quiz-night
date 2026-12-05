// Messages exchanged over the quiz-room WebSocket. Shared by the Worker and the browser.

export type Role = "tv" | "admin" | "team";

export type QuizPhase = "setup" | "lobby" | "asking" | "answers" | "finished";
export type RoundType = "standard" | "picture";
export type RoundStatus = "pending" | "open" | "locked" | "revealing" | "done";
export type TvLayout = "grid" | "single" | "cycle";

export interface TeamSummary {
  id: string;
  name: string;
  connected: boolean;
  /** Admin only: an unused rejoin code and when it expires (ms since epoch). */
  rejoin?: { code: string; expiresAt: number };
}

/** Admin only: full question detail, including the correct answer. */
export interface QuestionAdmin {
  id: number;
  number: number;
  text: string;
  expectedAnswer: string;
  maxMarks: number;
}

export interface RoundAdmin {
  id: number;
  number: number;
  title: string;
  type: RoundType;
  status: RoundStatus;
  tvLayout: TvLayout;
  questions: QuestionAdmin[];
}

/** State sent to a client when it connects and whenever it changes. Filtered by role. */
export interface StateSync {
  type: "state.sync";
  role: Role;
  quiz: { code: string; title: string; phase: QuizPhase };
  teams: TeamSummary[];
  /** Present only for the team role: who this connection is. */
  you?: { teamId: string; name: string };
  /** Present only for the admin role. Never sent to TV or teams. */
  setup?: { rounds: RoundAdmin[] };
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

// ---- client → server ----

export interface Ping {
  type: "ping";
}

/** Messages only the admin may send. */
export type AdminMessage =
  | { type: "quiz.update"; title: string }
  | { type: "round.add"; roundType: RoundType; title?: string }
  | { type: "round.update"; roundId: number; title?: string; roundType?: RoundType; tvLayout?: TvLayout }
  | { type: "round.move"; roundId: number; direction: "up" | "down" }
  | { type: "round.delete"; roundId: number }
  | { type: "question.add"; roundId: number }
  | { type: "question.update"; questionId: number; text?: string; expectedAnswer?: string; maxMarks?: number }
  | { type: "question.delete"; questionId: number }
  | { type: "team.rename"; teamId: string; name: string }
  | { type: "team.remove"; teamId: string }
  | { type: "team.rejoinCode"; teamId: string };

export type ClientMessage = Ping | AdminMessage;

// ---- limits and codes ----

export const LIMITS = {
  quizTitle: 80,
  roundTitle: 60,
  questionText: 500,
  expectedAnswer: 200,
  teamName: 30,
  maxMarks: 20,
  maxRounds: 20,
  maxQuestionsPerRound: 50,
} as const;

/** WebSocket close code: the team token is not (or no longer) valid for this quiz. */
export const CLOSE_UNKNOWN_TEAM = 4003;

/** Quiz codes: 4 letters, no I or O to avoid confusion with 1 and 0. */
export const QUIZ_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ";
export const QUIZ_CODE_PATTERN = /^[A-HJ-NP-Z]{4}$/;

export function normaliseQuizCode(input: string): string {
  return input.trim().toUpperCase();
}

/** Rejoin codes: 6 digits, single use, valid for 15 minutes. */
export const REJOIN_CODE_PATTERN = /^\d{6}$/;
export const REJOIN_CODE_TTL_MS = 15 * 60 * 1000;

/** True for 0.5, 1, 1.5 … up to LIMITS.maxMarks. */
export function isValidMaxMarks(n: unknown): n is number {
  return typeof n === "number" && Number.isFinite(n) && n > 0 && n <= LIMITS.maxMarks && Number.isInteger(n * 2);
}

/** Display ½ marks nicely: 1.5 → "1½", 0.5 → "½". */
export function formatMarks(n: number): string {
  const whole = Math.trunc(n);
  const half = Math.abs(n - whole) === 0.5;
  if (!half) return String(n);
  return `${whole === 0 ? (n < 0 ? "−" : "") : whole}½`;
}

export function cleanText(s: unknown, max: number): string | null {
  if (typeof s !== "string") return null;
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}
