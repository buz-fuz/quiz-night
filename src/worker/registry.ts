import { DurableObject } from "cloudflare:workers";
import { QUIZ_CODE_ALPHABET } from "../shared/protocol";
import type { Env } from "./env";

export interface QuizListing {
  code: string;
  title: string;
  createdAt: number;
}

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
/** Wrong PINs allowed per address in the window, and from everywhere together. */
const LOGIN_MAX_FAILURES = 3;
const LOGIN_MAX_FAILURES_ALL = 10;
/**
 * Wrong quiz codes allowed per address in the window. Generous, because a whole pub can share one
 * Wi-Fi address, and a guessed code now only gets a stranger onto the waiting list.
 */
const MISS_WINDOW_MS = 10 * 60 * 1000;
const MISS_MAX = 100;

/**
 * Single instance (idFromName("registry")). Lists quiz codes so the admin can find
 * past quizzes, hands out unique codes, and throttles PIN and quiz-code guessing.
 */
export class Registry extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    this.sql.exec(`
      CREATE TABLE IF NOT EXISTS quiz (
        code TEXT PRIMARY KEY,
        title TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS login_failure (at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS login_failure_ip (ip TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS code_miss (ip TEXT NOT NULL, at INTEGER NOT NULL);
      CREATE INDEX IF NOT EXISTS code_miss_ip ON code_miss (ip, at);
    `);
  }

  createQuiz(title: string): QuizListing {
    for (let attempt = 0; attempt < 50; attempt++) {
      const code = randomCode();
      const taken = this.sql.exec("SELECT 1 FROM quiz WHERE code = ?", code).toArray().length > 0;
      if (taken) continue;
      const createdAt = Date.now();
      this.sql.exec("INSERT INTO quiz (code, title, created_at) VALUES (?, ?, ?)", code, title, createdAt);
      return { code, title, createdAt };
    }
    throw new Error("Could not allocate a quiz code");
  }

  listQuizzes(): QuizListing[] {
    return this.sql
      .exec<{ code: string; title: string; created_at: number }>(
        "SELECT code, title, created_at FROM quiz ORDER BY created_at DESC",
      )
      .toArray()
      .map((r) => ({ code: r.code, title: r.title, createdAt: r.created_at }));
  }

  getQuiz(code: string): QuizListing | null {
    const r = this.sql
      .exec<{ code: string; title: string; created_at: number }>(
        "SELECT code, title, created_at FROM quiz WHERE code = ?",
        code,
      )
      .toArray()[0];
    return r ? { code: r.code, title: r.title, createdAt: r.created_at } : null;
  }

  /**
   * Public lookup by code, for players' pages. Wrong codes count against the caller's address;
   * past the limit every lookup from that address fails for a while, right or wrong.
   */
  lookupQuiz(code: string, ip: string, now = Date.now()): QuizListing | "throttled" | null {
    this.sql.exec("DELETE FROM code_miss WHERE at < ?", now - MISS_WINDOW_MS);
    const misses = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM code_miss WHERE ip = ?", ip).one().n;
    if (misses >= MISS_MAX) return "throttled";
    const quiz = this.getQuiz(code);
    if (!quiz) this.sql.exec("INSERT INTO code_miss (ip, at) VALUES (?, ?)", ip, now);
    return quiz;
  }

  /**
   * True if another PIN attempt is allowed right now from this address. A trusted device (signed in
   * here before) is counted on its own and ignores the everyone-together limit, so others' wrong
   * guesses can't lock it out.
   */
  loginAllowed(ip = "", now = Date.now(), trusted = false): boolean {
    this.sql.exec("DELETE FROM login_failure_ip WHERE at < ?", now - LOGIN_WINDOW_MS);
    const mine = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM login_failure_ip WHERE ip = ?", ip).one().n;
    if (trusted) return mine < LOGIN_MAX_FAILURES;
    const all = this.sql
      .exec<{ n: number }>("SELECT COUNT(*) AS n FROM login_failure_ip WHERE ip NOT LIKE 'device:%'")
      .one().n;
    return mine < LOGIN_MAX_FAILURES && all < LOGIN_MAX_FAILURES_ALL;
  }

  recordLoginFailure(ip = "", now = Date.now()): void {
    this.sql.exec("INSERT INTO login_failure_ip (ip, at) VALUES (?, ?)", ip, now);
  }

  /** After a right PIN: forget that address's misses. With no address (tests), forget all. */
  clearLoginFailures(ip?: string): void {
    if (ip === undefined) {
      this.sql.exec("DELETE FROM login_failure_ip");
      this.sql.exec("DELETE FROM code_miss");
    } else this.sql.exec("DELETE FROM login_failure_ip WHERE ip = ?", ip);
  }
}

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => QUIZ_CODE_ALPHABET[b % QUIZ_CODE_ALPHABET.length]).join("");
}
