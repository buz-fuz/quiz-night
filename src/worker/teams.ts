// Teams: joining, renaming, removing, and moving a team to a new phone with a rejoin code.

import { cleanText, isTeamEmoji, LIMITS, REJOIN_CODE_PATTERN, REJOIN_CODE_TTL_MS, TEAM_EMOJI } from "../shared/protocol";

export type TeamResult =
  | { ok: true; teamId: string; name: string; token: string }
  | { ok: false; code: string; message: string };

const REJOIN_WINDOW_MS = 10 * 60 * 1000;
// Per quiz, not per address (a home shares one). High enough that a player spamming wrong codes
// can't lock everyone out of rejoining; a 6-digit code that lasts 15 minutes still can't be guessed.
const REJOIN_MAX_FAILURES = 100;

export function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function nameKey(name: string): string {
  return name.toLocaleLowerCase("en-GB");
}

export function validName(raw: unknown): string | { error: string } {
  const name = cleanText(raw, 1000) ?? "";
  if (name.length < 1 || name.length > LIMITS.teamName) {
    return { error: `Team name must be 1 to ${LIMITS.teamName} characters` };
  }
  return name;
}

export function nameTaken(sql: SqlStorage, name: string, exceptId?: string): boolean {
  return (
    sql.exec("SELECT 1 FROM team WHERE name_key = ? AND id != ?", nameKey(name), exceptId ?? "").toArray().length > 0
  );
}

export function joinTeam(sql: SqlStorage, rawName: unknown): TeamResult {
  const name = validName(rawName);
  if (typeof name !== "string") return { ok: false, code: "bad_name", message: name.error };
  if (nameTaken(sql, name)) return { ok: false, code: "name_taken", message: "That name is taken. Pick another." };
  if (sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM team").one().n >= LIMITS.maxTeams) {
    return { ok: false, code: "quiz_full", message: "This quiz is full. Ask the quiz master." };
  }
  const teamId = crypto.randomUUID();
  const token = randomToken();
  sql.exec(
    "INSERT INTO team (id, name, name_key, token, created_at, emoji) VALUES (?, ?, ?, ?, ?, ?)",
    teamId,
    name,
    nameKey(name),
    token,
    Date.now(),
    spareEmoji(sql),
  );
  return { ok: true, teamId, name, token };
}

/** A random emoji no other team has yet (any, once all are taken). The phone can change it. */
function spareEmoji(sql: SqlStorage): string {
  const used = new Set(sql.exec<{ emoji: string }>("SELECT emoji FROM team").toArray().map((r) => r.emoji));
  const free = TEAM_EMOJI.filter((e) => !used.has(e));
  const pool = free.length ? free : TEAM_EMOJI;
  return pool[crypto.getRandomValues(new Uint32Array(1))[0]! % pool.length]!;
}

/** The team picks its own emoji. Two teams may share one; it's only decoration. */
export function setEmoji(sql: SqlStorage, teamId: string, emoji: unknown): string | null {
  if (!isTeamEmoji(emoji)) return "Pick one of the emojis shown";
  if (!teamExists(sql, teamId)) return "That team no longer exists";
  sql.exec("UPDATE team SET emoji = ? WHERE id = ?", emoji, teamId);
  return null;
}

export function renameTeam(sql: SqlStorage, teamId: unknown, rawName: unknown): string | null {
  if (typeof teamId !== "string" || !teamExists(sql, teamId)) return "That team no longer exists";
  const name = validName(rawName);
  if (typeof name !== "string") return name.error;
  if (nameTaken(sql, name, teamId)) return "Another team already has that name";
  sql.exec("UPDATE team SET name = ?, name_key = ? WHERE id = ?", name, nameKey(name), teamId);
  return null;
}

export function removeTeam(sql: SqlStorage, teamId: unknown): string | null {
  if (typeof teamId !== "string" || !teamExists(sql, teamId)) return "That team no longer exists";
  for (const table of ["answer", "deduction", "adjustment", "absence", "moved_token", "tiebreak_entry"]) {
    sql.exec(`DELETE FROM ${table} WHERE team_id = ?`, teamId);
  }
  sql.exec("DELETE FROM team WHERE id = ?", teamId);
  return null;
}

/** Issues a fresh single-use code (replacing any earlier one) for moving the team to a new phone. */
export function issueRejoinCode(sql: SqlStorage, teamId: unknown, now = Date.now()): string | { error: string } {
  if (typeof teamId !== "string" || !teamExists(sql, teamId)) return { error: "That team no longer exists" };
  let code = "";
  for (let i = 0; i < 20; i++) {
    const n = crypto.getRandomValues(new Uint32Array(1))[0]! % 1_000_000;
    code = String(n).padStart(6, "0");
    if (!sql.exec("SELECT 1 FROM team WHERE rejoin_code = ?", code).toArray().length) break;
  }
  sql.exec(
    "UPDATE team SET rejoin_code = ?, rejoin_expires_at = ? WHERE id = ?",
    code,
    now + REJOIN_CODE_TTL_MS,
    teamId,
  );
  return code;
}

/**
 * Moves a team to the phone presenting the code: issues a new token, which invalidates the
 * old phone's token. Guessing is throttled per quiz.
 */
export function redeemRejoinCode(sql: SqlStorage, rawCode: unknown, now = Date.now()): TeamResult {
  sql.exec("DELETE FROM rejoin_failure WHERE at < ?", now - REJOIN_WINDOW_MS);
  const failures = sql.exec<{ n: number }>("SELECT COUNT(*) AS n FROM rejoin_failure").one().n;
  if (failures >= REJOIN_MAX_FAILURES) {
    return { ok: false, code: "too_many_attempts", message: "Too many wrong codes. Ask the quiz master." };
  }
  const code = typeof rawCode === "string" ? rawCode.replace(/\s/g, "") : "";
  const team = REJOIN_CODE_PATTERN.test(code)
    ? sql
        .exec<{ id: string; name: string; rejoin_expires_at: number | null }>(
          "SELECT id, name, rejoin_expires_at FROM team WHERE rejoin_code = ?",
          code,
        )
        .toArray()[0]
    : undefined;
  if (!team || (team.rejoin_expires_at ?? 0) < now) {
    sql.exec("INSERT INTO rejoin_failure (at) VALUES (?)", now);
    return { ok: false, code: "bad_code", message: "That code is wrong or has expired. Ask the quiz master for a new one." };
  }
  const token = randomToken();
  // Remember the old phone's token so that phone is told its team moved, not offered "Join again".
  sql.exec("INSERT OR IGNORE INTO moved_token (token, team_id) SELECT token, id FROM team WHERE id = ?", team.id);
  sql.exec(
    "UPDATE team SET token = ?, rejoin_code = NULL, rejoin_expires_at = NULL WHERE id = ?",
    token,
    team.id,
  );
  return { ok: true, teamId: team.id, name: team.name, token };
}

/** The team a phone's old token belonged to, if that team has since moved to another phone. */
export function movedTeam(sql: SqlStorage, token: string): { id: string; name: string } | null {
  if (!token) return null;
  return (
    sql
      .exec<{ id: string; name: string }>(
        "SELECT team.id, team.name FROM moved_token JOIN team ON team.id = moved_token.team_id WHERE moved_token.token = ?",
        token,
      )
      .toArray()[0] ?? null
  );
}

function teamExists(sql: SqlStorage, teamId: string): boolean {
  return sql.exec("SELECT 1 FROM team WHERE id = ?", teamId).toArray().length > 0;
}
