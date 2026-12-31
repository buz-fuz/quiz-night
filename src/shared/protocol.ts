// Messages exchanged over the quiz-room WebSocket. Shared by the Worker and the browser.
import type { MotionId, ThemeId } from "./themes";

export type Role = "tv" | "admin" | "team";

export type QuizPhase = "setup" | "lobby" | "asking" | "answers" | "finished";
/** A scenario round is a standard round with a scenario (a short story) that its questions are all about. */
export type RoundType = "standard" | "picture" | "wine" | "scenario";
export type RoundStatus = "pending" | "open" | "locked" | "revealing" | "done";
export type TvLayout = "grid" | "single" | "cycle";

export interface TeamSummary {
  id: string;
  name: string;
  /** The team's emoji, one of TEAM_EMOJI ("" for a team from before emojis existed). */
  emoji: string;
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
  /** Answer picture key (any round): shown on the TV with the correct answer. */
  answerImage?: string;
}

export interface RoundAdmin {
  id: number;
  number: number;
  title: string;
  type: RoundType;
  status: RoundStatus;
  tvLayout: TvLayout;
  /** Picture rounds: stay open and on the TV while the rounds after it are asked. */
  keepOnTv: boolean;
  /** Scenario rounds: the scenario the questions are about ("" until written). */
  scenario?: string;
  /** When the round was first opened (null if never): the answers follow this order. */
  openedAt: number | null;
  questions: QuestionAdmin[];
}

/** A round as a team phone sees it: no question text or answers, only what's needed to answer. */
export interface TeamRound {
  id: number;
  number: number;
  title: string;
  type: RoundType;
  status: RoundStatus;
  /** Scenario rounds: the scenario, shown above the answer boxes from when the round opens. */
  scenario?: string;
  /**
   * image: picture key for picture rounds (only once the round is opened).
   * text: the question, once the quiz master has put it on screen.
   */
  questions: { id: number; number: number; maxMarks: number; image?: string; text?: string }[];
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
  /** TV and admin, scenario rounds: the scenario, on the TV from when the round opens. */
  scenario?: string;
  /** TV and admin, standard and scenario rounds: questions put on screen so far, in order. */
  shown?: { questionId: number; number: number; text: string }[];
}

/** A title slide between rounds: before asking a round, or before going through its answers. */
export interface Divider {
  round: { id: number; number: number; title: string; type: RoundType };
  /** true in the answers phase ("Answers · Round 2"). */
  answers: boolean;
}

/** Admin: what the Next button will do. */
export interface NextStep {
  label: string;
  /** One plain sentence on what pressing Next does to the TV and the phones. */
  detail?: string;
  /** Something the quiz master should know before pressing, e.g. a tie for 1st. */
  warning?: string;
  /** Ask the quiz master to confirm before taking the step. */
  confirm?: boolean;
}

/** Admin only: one team's answer to one question. */
export interface AnswerAdmin {
  teamId: string;
  questionId: number;
  text: string;
  updatedAt: number;
  /** Marks awarded in the answers phase (null = not marked yet). */
  marks: number | null;
  /** Hidden from the TV by the quiz master (e.g. offensive). */
  hidden: boolean;
}

/** Points docked from a team, optionally against a question. */
export interface Deduction {
  id: number;
  teamId: string;
  questionId: number | null;
  points: number;
  reason: string;
}

/** Admin: a manual bonus or correction. */
export interface Adjustment {
  id: number;
  teamId: string;
  points: number;
  reason: string;
}

/** Admin: one team's full score breakdown. */
export interface Standing {
  teamId: string;
  name: string;
  /** Marks on revealed questions. */
  marks: number;
  docked: number;
  adjusted: number;
  total: number;
  /** Marks minus docks per asked round (round id → points). */
  byRound: Record<number, number>;
  position: number;
  joint: boolean;
}

export type ScoreboardMode = "total" | "round" | "final";

/** What the TV shows as a scoreboard (and the admin previews). */
export interface Scoreboard {
  mode: ScoreboardMode;
  /** "round" mode: the round just finished (the board shows totals so far, with this round's score). */
  round?: { id: number; number: number; title: string };
  /** Best first. In "final" mode only the rows revealed so far (from the bottom). "round" mode adds roundPoints; "final" marks tiebreak on teams level on points that the tie-breaker placed apart. */
  rows: { teamId: string; name: string; points: number; position: number; joint: boolean; roundPoints?: number; tiebreak?: boolean }[];
  /** Number of teams in total (so the TV can show places still to come). */
  teams: number;
  /** "final" mode: true once every place has been revealed. */
  complete?: boolean;
}

/** One award on a stats page, e.g. "Fastest correct answer". teams is empty for awards about a question. */
export interface StatAward {
  title: string;
  teams: string[];
  /** The headline figure, e.g. "4.2 s" or "0 edits". */
  value: string;
  detail?: string;
}

export interface StatsPage {
  title: string;
  awards: StatAward[];
}

/** The stats page on the TV after the final scores. */
export interface StatsView {
  index: number;
  total: number;
  page: StatsPage;
}

/** One team's card for the question on screen in the answers phase. */
export interface RevealCard {
  teamId: string;
  teamName: string;
  /** null on the TV when the quiz master has hidden it. */
  text: string | null;
  hidden: boolean;
  marks: number | null;
  deductions: { id: number; points: number; reason: string }[];
  /** Times this team left the quiz page during this question's round. */
  away: number;
}

/** What the TV and admin show in the answers phase. */
export interface AnswersView {
  /** Position of this question among all asked questions (0-based). */
  index: number;
  total: number;
  round: { id: number; number: number; title: string; type: RoundType; scenario?: string };
  question: {
    id: number;
    number: number;
    text: string;
    maxMarks: number;
    image?: string;
    /** The correct answer: always for admin; for the TV only while showCorrect is on. */
    correct?: string;
    /** Answer picture key (e.g. the wine), on the same terms as correct. */
    answerImage?: string;
  };
  revealed: boolean;
  showCorrect: boolean;
  /** TV: only once revealed. Admin: always, so answers can be checked before revealing. */
  cards?: RevealCard[];
}

/** Times a team left the quiz page during a round (absences under 2 s are not counted). */
export interface AwaySummary {
  teamId: string;
  roundId: number;
  count: number;
  totalMs: number;
  /** True while the team is away right now (and has been for 2 s or more). */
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

export type TiebreakStatus = "none" | "open" | "locked" | "revealed" | "done";

/** Admin: the tie-breaker as written in Setup. */
export interface TiebreakAdmin {
  text: string;
  answer: number | null;
  status: TiebreakStatus;
}

/** TV and admin: the tie-breaker while it's being asked (only the teams tied for 1st answer). */
export interface TiebreakView {
  status: "open" | "locked" | "revealed";
  text: string;
  /** TV: once revealed. Admin: always. */
  answer?: number;
  /** guess: admin always, TV once revealed. distance: once revealed. */
  teams: { teamId: string; name: string; answered: boolean; guess?: number; distance?: number }[];
  /** Once revealed: the team(s) nearest the answer. */
  closest?: string[];
}

/** Team: the tie-breaker is happening. Only a team in it gets the question. */
export interface TeamTiebreak {
  status: "open" | "locked" | "revealed";
  inIt: boolean;
  text?: string;
  guess?: number;
  /** Once revealed. */
  answer?: number;
  closest?: boolean;
}

/** State sent to a client when it connects and whenever it changes. Filtered by role. */
export interface StateSync {
  type: "state.sync";
  role: Role;
  /** mascot: whether the 3D quiz host shows in the corner of the TV and the phones (off by default). */
  quiz: { code: string; title: string; phase: QuizPhase; theme: ThemeId; motion: MotionId; mascot: boolean };
  teams: TeamSummary[];
  /** Present only for the team role: who this connection is. */
  you?: { teamId: string; name: string };
  /** Present only for the admin role. Never sent to TV or teams. */
  setup?: { rounds: RoundAdmin[] };
  /** The round most recently opened (all roles). */
  current: CurrentRound | null;
  /**
   * TV and admin: a picture round kept on the TV while other rounds are asked (open, with its pictures).
   * The TV shows it instead of the current round's questions; the questions still go to the phones.
   */
  pinned?: CurrentRound;
  /**
   * TV and admin: when two or more picture rounds are kept on the TV, they take turns. rounds is
   * the turn order (round number), pinned is the one up now; hold: the quiz master has stopped the
   * automatic swap; swapInMs: time until the next swap (null while held).
   */
  keptTv?: { rounds: { id: number; number: number; title: string }[]; hold: boolean; swapInMs: number | null };
  /** TV and admin: the divider slide, while one is up. */
  divider?: Divider;
  /** Admin only: what Next does now (absent when there's nothing left to do). */
  next?: NextStep;
  /** Team only: rounds that have been opened, and this team's own answers by question id. */
  rounds?: TeamRound[];
  myAnswers?: Record<number, string>;
  /** Admin only: every team's answers. */
  answers?: AnswerAdmin[];
  /** TV and admin: away counts per team per round. */
  away?: AwaySummary[];
  /** Admin only: every counted absence. */
  absences?: Absence[];
  /** TV and admin, answers phase: the question on screen. */
  answersView?: AnswersView;
  /** Admin only: ids of questions already revealed, and every deduction. */
  revealed?: number[];
  deductions?: Deduction[];
  /** Team only, answers phase: own marks for revealed questions, own deductions, and running score. */
  myMarks?: Record<number, number>;
  myDeductions?: Deduction[];
  myScore?: number;
  /** Team only, once the quiz has finished: final place. */
  myPosition?: { position: number; joint: boolean; of: number };
  /** TV and admin: the scoreboard on the TV, if one is showing. */
  scoreboard?: Scoreboard;
  /** TV and admin: the end-of-night stats page on the TV, if one is up (over the final scores). */
  stats?: StatsView;
  /** Admin only: full standings and adjustments. */
  standings?: Standing[];
  adjustments?: Adjustment[];
  /** TV and admin: whether new teams can join, and the secret the TV's QR code carries. */
  joining?: { open: boolean; key?: string; showQr?: boolean };
  /** TV and admin: the "how this quiz works" diagram is up on the TV. */
  explainer?: boolean;
  /** TV and admin: every round is asked and locked (two or more), waiting for the answers. How many. */
  allLocked?: number;
  /** Admin only: the key that lets a screen show the TV view, and teams asking to be let in. */
  tvKey?: string;
  joinRequests?: JoinRequest[];
  /** Admin only: the tie-breaker question from Setup. */
  tiebreakSetup?: TiebreakAdmin;
  /** TV and admin: the tie-breaker, while it's being asked or shown. */
  tiebreak?: TiebreakView;
  /** Team only: the tie-breaker, while it's being asked or shown. */
  myTiebreak?: TeamTiebreak;
}

/** A team that typed the quiz code (rather than scanning the QR code) and is waiting to be let in. */
export interface JoinRequest {
  id: string;
  name: string;
  createdAt: number;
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
  | { type: "quiz.theme"; theme: ThemeId }
  | { type: "quiz.motion"; motion: MotionId }
  | { type: "quiz.mascot"; on: boolean }
  | { type: "round.add"; roundType: RoundType; title?: string; scenario?: string }
  /** expect: the Next label the quiz master pressed. If the step has already moved on (a double tap), nothing happens. */
  | { type: "show.next"; expect?: string }
  | { type: "question.show"; questionId: number; shown: boolean }
  | {
      type: "round.import";
      roundType: RoundType;
      title: string;
      questions: { text: string; expectedAnswer: string; maxMarks: number }[];
      scenario?: string;
    }
  | { type: "round.update"; roundId: number; title?: string; roundType?: RoundType; tvLayout?: TvLayout; keepOnTv?: boolean; scenario?: string }
  | { type: "round.move"; roundId: number; direction?: "up" | "down"; to?: number }
  | { type: "round.delete"; roundId: number }
  | { type: "question.add"; roundId: number }
  | { type: "question.update"; questionId: number; text?: string; expectedAnswer?: string; maxMarks?: number }
  | { type: "question.delete"; questionId: number }
  | { type: "question.move"; questionId: number; to: number }
  | { type: "team.rename"; teamId: string; name: string }
  | { type: "team.remove"; teamId: string }
  | { type: "team.rejoinCode"; teamId: string }
  /** Lock or unlock joining for new teams. Teams already in are unaffected. */
  | { type: "joining.set"; open: boolean }
  /** New QR code: the old one (and any photo of it) stops working. */
  | { type: "joining.newKey" }
  /** Put the join QR code on the TV over whatever is showing (for late arrivals and rejoins). */
  | { type: "tv.qr"; show: boolean }
  /** Put the "how this quiz works" diagram on the TV over whatever is showing. */
  | { type: "tv.explainer"; show: boolean }
  | { type: "request.approve"; requestId: string }
  | { type: "request.decline"; requestId: string }
  | { type: "round.open"; roundId: number }
  | { type: "round.lock"; roundId: number }
  | { type: "round.lockAll" }
  /** Which picture the TV shows in "single" layout: an absolute index (0-based) or a step of ±1. Wraps. */
  | { type: "tv.picture"; index?: number; step?: number }
  /** Kept picture rounds taking turns on the TV: show one (roundId) or the next/previous (step), or hold/release the automatic swap. */
  | { type: "tv.kept"; roundId?: number; step?: number; hold?: boolean }
  // ---- answers phase ----
  | { type: "answers.start" }
  | { type: "answers.stop" }
  | { type: "answers.goto"; questionId: number }
  | { type: "answers.step"; step: number }
  | { type: "answers.reveal" }
  | { type: "answers.showCorrect"; show: boolean }
  | { type: "mark.set"; teamId: string; questionId: number; marks: number | null }
  | { type: "answer.hide"; teamId: string; questionId: number; hidden: boolean }
  | { type: "deduction.add"; teamId: string; questionId?: number | null; points: number; reason?: string }
  | { type: "deduction.remove"; id: number }
  // ---- scoring ----
  | { type: "adjustment.add"; teamId: string; points: number; reason?: string }
  | { type: "adjustment.remove"; id: number }
  | { type: "scoreboard.show"; mode: "total" | "round"; roundId?: number }
  | { type: "scoreboard.hide" }
  /** Final scoreboard, revealed from the bottom; step reveals one more place, "all" reveals the rest. */
  | { type: "final.start" }
  | { type: "final.step"; all?: boolean }
  /** Undo finishing: back to marking. */
  | { type: "quiz.reopen" }
  // ---- tie-breaker ----
  /** answer: a number, or null / "" to clear it. */
  | { type: "tiebreak.update"; text?: string; answer?: number | string | null }
  | { type: "tiebreak.lock" }
  | { type: "tiebreak.reveal" }
  /** Clear the guesses and put it back to not asked. */
  | { type: "tiebreak.cancel" };

/** Messages only a team phone may send. */
export type TeamMessage =
  | { type: "answer.save"; questionId: number; text: string }
  /** A team tied for 1st answers the tie-breaker (a number, typed). */
  | { type: "tiebreak.answer"; guess: string | number }
  | { type: "away.start" }
  /** The team picks its emoji (one of TEAM_EMOJI). */
  | { type: "team.emoji"; emoji: string }
  /** hiddenMs: how long the page was hidden, as measured by the phone (used only if away.start was lost). */
  | { type: "away.end"; hiddenMs?: number };

export type ClientMessage = Ping | AdminMessage | TeamMessage;

// ---- limits and codes ----

/** Emojis a team can pick: a fixed set, so nothing odd can reach the TV. */
export const TEAM_EMOJI = [
  "🦊", "🐻", "🐼", "🐨", "🦁", "🐯", "🐸", "🐙", "🦉", "🐧", "🦄", "🐝",
  "🦖", "🐳", "🦩", "🦔", "🐌", "🦀", "🍕", "🌮", "🍩", "🧀", "🍾", "🥂",
  "🍷", "🍸", "🎩", "👑", "🎸", "🎲", "🚀", "⚡", "🔥", "🌈", "❄️", "⛄",
  "🎄", "🎆", "💎", "🍀", "🌵", "🧠", "🤓", "😎", "🤠", "👻", "👽", "🤖",
] as const;

export function isTeamEmoji(value: unknown): value is (typeof TEAM_EMOJI)[number] {
  return typeof value === "string" && (TEAM_EMOJI as readonly string[]).includes(value);
}

export const LIMITS = {
  quizTitle: 80,
  roundTitle: 60,
  scenario: 1500,
  questionText: 500,
  expectedAnswer: 200,
  teamName: 30,
  /** Most teams one quiz takes, so a phone with the QR code can't flood the TV with fake teams. */
  maxTeams: 30,
  answer: 200,
  maxMarks: 20,
  maxRounds: 20,
  maxQuestionsPerRound: 50,
  deductionReason: 100,
  maxDeduction: 20,
  maxAdjustment: 50,
  adjustmentReason: 100,
  maxTiebreakNumber: 1e12,
} as const;

/** WebSocket close code: the team token is not (or no longer) valid for this quiz. */
export const CLOSE_UNKNOWN_TEAM = 4003;
/** WebSocket close code: this screen is not authorised to show the TV view. */
export const CLOSE_NOT_AUTHORISED = 4001;
/** WebSocket close code: the team now plays on another phone (moved with a rejoin code). */
export const CLOSE_TEAM_MOVED = 4004;
/** WebSocket close code: the server stopped hearing pings from this socket (phone off the Wi-Fi). */
export const CLOSE_NO_HEARTBEAT = 4008;

/**
 * Heartbeat. Every socket pings this often. A phone that hears nothing back for `clientStaleMs`
 * treats its connection as dead and reconnects; the server treats a team socket that has sent
 * nothing for `serverDeadMs` as gone (so the quiz master sees it offline) and checks every
 * `sweepMs`. serverDeadMs allows for pages loaded before the interval came down from 25 s.
 */
export const HEARTBEAT = { pingMs: 10_000, clientStaleMs: 25_000, probeMs: 5_000, serverDeadMs: 45_000, sweepMs: 15_000 } as const;

/** Teams waiting to be let in: how many at once, and how long a request lasts. */
export const JOIN_REQUESTS = { maxPending: 20, maxPendingPerIp: 10, ttlMs: 30 * 60 * 1000 } as const;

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
/** Picture rounds kept on the TV take turns: each is up this long before the next. */
export const KEPT_TV = { swapSeconds: 20 } as const;
export const IMAGE_KEY_PATTERN = /^[A-Za-z0-9_-]{22}$/;
export type ImageVariant = "tv" | "thumb";

export function imageUrl(code: string, key: string, variant: ImageVariant): string {
  return `/api/quizzes/${code}/images/${key}/${variant}`;
}

/** A phone that switches away from the quiz page for this long or more counts as having left. */
export const AWAY_THRESHOLD_MS = 1000;
/**
 * A lost connection (or a reload, or a closed tab) must last this long to count. Reconnecting
 * takes over a second by design, so a Wi-Fi blip, a reload or a deploy would otherwise count.
 */
export const DISCONNECT_AWAY_MS = 5000;
/** A page that is hidden and loses its socket within this window was reloaded or closed. */
export const UNLOAD_WINDOW_MS = 1500;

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

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  return `${n}${["th", "st", "nd", "rd"][n % 10] ?? "th"}`;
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

/** Icon that marks a round's type wherever rounds are listed (empty for ordinary rounds). */
export function roundIcon(type: RoundType): string {
  return type === "picture" ? "🖼️" : type === "wine" ? "🍷" : type === "scenario" ? "📜" : "";
}

/** A round's short name for tabs: its title, or a fallback from its type. */
export function roundName(r: { number: number; title: string; type: RoundType }): string {
  if (r.title.trim()) return r.title.trim();
  return r.type === "picture" ? "Pictures" : r.type === "wine" ? "Wine" : r.type === "scenario" ? "Scenario" : `Round ${r.number}`;
}

/** Admin label: "R2 · 🖼️ Pictures", or just "R2" for an untitled ordinary round. */
export function roundLabel(r: { number: number; title: string; type: RoundType }, prefix = "R"): string {
  const head = `${prefix}${r.number}`;
  if (!r.title.trim() && !roundIcon(r.type)) return head;
  const icon = roundIcon(r.type);
  return `${head} · ${icon ? `${icon} ` : ""}${roundName(r)}`;
}

/** How a question is numbered to players: "(a)", "(b)" … in a scenario round, else "1", "2" … */
export function questionTag(type: RoundType, n: number): string {
  if (type !== "scenario") return String(n);
  let s = "";
  for (let i = n; i > 0; i = Math.floor((i - 1) / 26)) s = String.fromCharCode(97 + ((i - 1) % 26)) + s;
  return `(${s})`;
}

/** "Q2", or "(b)" in a scenario round. */
export function questionLabel(type: RoundType, n: number): string {
  return type === "scenario" ? questionTag(type, n) : `Q${n}`;
}

/** Tidies a scenario: trims each line, keeps paragraph breaks, at most LIMITS.scenario characters. */
export function cleanScenario(s: unknown): string | null {
  if (typeof s !== "string") return null;
  return s
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((l) => l.replace(/[ \t]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim()
    .slice(0, LIMITS.scenario);
}

// ---- wine rounds ----
// Each question is one wine ("Wine 1"). Its correct answer and each team's answer hold the five
// details in one string, "Red | Merlot | France | 2019 | Bordeaux", so anything that shows the raw
// text still reads sensibly. A detail can't contain "|" (the boxes swap it for "/").

export const WINE_FIELDS = [
  { key: "colour", label: "Colour" },
  { key: "grape", label: "Grape" },
  { key: "country", label: "Country" },
  { key: "year", label: "Year" },
  { key: "region", label: "Region" },
] as const;

/** Longest one detail can be: five of them, with separators, fit LIMITS.answer and LIMITS.expectedAnswer. */
export const WINE_FIELD_MAX = 36;

/** The five details of a wine answer, in WINE_FIELDS order ("" for any not given). */
export function parseWine(text: string | null | undefined): string[] {
  const parts = (text ?? "").split("|").map((p) => p.trim());
  return WINE_FIELDS.map((_, i) => parts[i] ?? "");
}

/** Five details back into one answer string ("" when all are blank). */
export function formatWine(fields: readonly string[]): string {
  const clean = WINE_FIELDS.map((_, i) => (fields[i] ?? "").replace(/\|/g, "/").replace(/\s+/g, " ").trim().slice(0, WINE_FIELD_MAX));
  return clean.some(Boolean) ? clean.join(" | ") : "";
}

/** Loose match for marking hints: case, accents, spaces and punctuation ignored. */
export function wineFieldMatches(given: string, correct: string): boolean {
  const norm = (s: string) =>
    s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const g = norm(given);
  const c = norm(correct);
  return !!g && !!c && g === c;
}

/** Marks a new wine question is worth: one per detail. */
export const WINE_DEFAULT_MARKS = WINE_FIELDS.length;
