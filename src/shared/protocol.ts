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
  /** Picture key, if one has been uploaded (see imageUrl). */
  image?: string;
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

/** A round as a team phone sees it: no question text or answers, only what's needed to answer. */
export interface TeamRound {
  id: number;
  number: number;
  title: string;
  type: RoundType;
  status: RoundStatus;
  /** image: picture key for picture rounds (only once the round is opened). */
  questions: { id: number; number: number; maxMarks: number; image?: string }[];
}

/** The round most recently opened, shown on the TV and phones. */
export interface CurrentRound {
  id: number;
  number: number;
  title: string;
  type: RoundType;
  status: RoundStatus;
  /** Picture rounds: how the TV shows the pictures, and which one is up in "single" layout (0-based). */
  tvLayout: TvLayout;
  tvPicture: number;
  pictures?: { questionId: number; number: number; image: string | null }[];
}

/** Admin only: one team's answer to one question. */
export interface AnswerAdmin {
  teamId: string;
  questionId: number;
  text: string;
  updatedAt: number;
}

/** Times a team left the quiz page during a round (absences under 5 s are not counted). */
export interface AwaySummary {
  teamId: string;
  roundId: number;
  count: number;
  totalMs: number;
  /** True while the team is away right now (and has been for 5 s or more). */
  awayNow: boolean;
}

/** Admin only: one absence in detail. */
export interface Absence {
  id: number;
  teamId: string;
  roundId: number;
  startedAt: number;
  endedAt: number | null;
  source: "hidden" | "disconnected";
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
  /** The round most recently opened (all roles). */
  current: CurrentRound | null;
  /** Team only: rounds that have been opened, and this team's own answers by question id. */
  rounds?: TeamRound[];
  myAnswers?: Record<number, string>;
  /** Admin only: every team's answers. */
  answers?: AnswerAdmin[];
  /** TV and admin: away counts per team per round. */
  away?: AwaySummary[];
  /** Admin only: every counted absence. */
  absences?: Absence[];
}

/** Team: the server stored this answer. */
export interface AnswerSaved {
  type: "answer.saved";
  questionId: number;
  text: string;
}

/** Admin: a team changed an answer. */
export interface AnswerUpdated {
  type: "answer.updated";
  answer: AnswerAdmin;
}

/** TV and admin: away counts changed. */
export interface AwayUpdated {
  type: "away.updated";
  away: AwaySummary[];
  absences?: Absence[];
}

/** TV and admin: a team's phone connected or disconnected. */
export interface TeamsUpdated {
  type: "teams.updated";
  teams: TeamSummary[];
}

export interface ErrorMessage {
  type: "error";
  code: string;
  message: string;
}

export interface Pong {
  type: "pong";
}

export type ServerMessage = StateSync | ErrorMessage | Pong | AnswerSaved | AnswerUpdated | AwayUpdated | TeamsUpdated;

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
  | { type: "team.rejoinCode"; teamId: string }
  | { type: "round.open"; roundId: number }
  | { type: "round.lock"; roundId: number }
  | { type: "round.lockAll" }
  /** Which picture the TV shows in "single" layout: an absolute index (0-based) or a step of ±1. Wraps. */
  | { type: "tv.picture"; index?: number; step?: number };

/** Messages only a team phone may send. */
export type TeamMessage =
  | { type: "answer.save"; questionId: number; text: string }
  | { type: "away.start" }
  /** hiddenMs: how long the page was hidden, as measured by the phone (used only if away.start was lost). */
  | { type: "away.end"; hiddenMs?: number };

export type ClientMessage = Ping | AdminMessage | TeamMessage;

// ---- limits and codes ----

export const LIMITS = {
  quizTitle: 80,
  roundTitle: 60,
  questionText: 500,
  expectedAnswer: 200,
  teamName: 30,
  answer: 200,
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

/** Pictures: the browser resizes before upload; the server enforces the byte limits. */
export const IMAGE = {
  tvMaxPx: 1920,
  tvTargetBytes: 800_000,
  tvMaxBytes: 1_500_000,
  thumbMaxPx: 320,
  thumbTargetBytes: 30_000,
  thumbMaxBytes: 100_000,
  types: ["image/webp", "image/jpeg", "image/png"] as readonly string[],
  /** Seconds per picture when the TV auto-cycles. */
  cycleSeconds: 15,
} as const;
export const IMAGE_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export type ImageVariant = "tv" | "thumb";

export function imageUrl(code: string, key: string, variant: ImageVariant): string {
  return `/api/quizzes/${code}/images/${key}/${variant}`;
}

/** Absences shorter than this are ignored. */
export const AWAY_THRESHOLD_MS = 5000;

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

/** "1 min 10 s", "45 s". */
export function formatDuration(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  const r = s % 60;
  return r ? `${m} min ${r} s` : `${m} min`;
}

export function cleanText(s: unknown, max: number): string | null {
  if (typeof s !== "string") return null;
  return s.replace(/\s+/g, " ").trim().slice(0, max);
}
