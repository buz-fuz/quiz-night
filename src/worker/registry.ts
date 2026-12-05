import { DurableObject } from "cloudflare:workers";
import { QUIZ_CODE_ALPHABET } from "../shared/protocol";
import type { Env } from "./env";

export interface QuizListing {
  code: string;
  title: string;
  createdAt: number;
}

const LOGIN_WINDOW_MS = 10 * 60 * 1000;
const LOGIN_MAX_FAILURES = 5;

/**
 * Single instance (idFromName("registry")). Lists quiz codes so the admin can find
 * past quizzes, hands out unique codes, and throttles admin PIN guessing.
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

  /** True if another PIN attempt is allowed right now. */
  loginAllowed(now = Date.now()): boolean {
    this.sql.exec("DELETE FROM login_failure WHERE at < ?", now - LOGIN_WINDOW_MS);
    const n = this.sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM login_failure").one().n;
    return n < LOGIN_MAX_FAILURES;
  }

  recordLoginFailure(now = Date.now()): void {
    this.sql.exec("INSERT INTO login_failure (at) VALUES (?)", now);
  }

  clearLoginFailures(): void {
    this.sql.exec("DELETE FROM login_failure");
  }
}

function randomCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(4));
  return Array.from(bytes, (b) => QUIZ_CODE_ALPHABET[b % QUIZ_CODE_ALPHABET.length]).join("");
}
