// Who may join a quiz. Scanning the TV's QR code carries the quiz's join key, which lets a team
// straight in. Typing the 4-letter code instead only puts in a request, which the quiz master
// lets in or turns away. The quiz master can lock joining, and issue a new QR code if a photo of
// the old one gets about.

import { JOIN_REQUESTS, type JoinRequest } from "../shared/protocol";
import * as teams from "./teams";

export interface Keys {
  joinKey: string;
  tvKey: string;
  joiningOpen: boolean;
  showQr: boolean;
}

/** Gives the quiz its keys if it has none yet (quizzes created before keys existed). */
export function ensureKeys(sql: SqlStorage): void {
  const row = sql
    .exec<{ join_key: string | null; tv_key: string | null }>("SELECT join_key, tv_key FROM quiz WHERE id = 1")
    .toArray()[0];
  if (!row) return;
  if (!row.join_key) sql.exec("UPDATE quiz SET join_key = ? WHERE id = 1", teams.randomToken());
  if (!row.tv_key) sql.exec("UPDATE quiz SET tv_key = ? WHERE id = 1", teams.randomToken());
}

export function keys(sql: SqlStorage): Keys | null {
  const row = sql
    .exec<{ join_key: string; tv_key: string; joining_open: number; tv_qr: number }>(
      "SELECT join_key, tv_key, joining_open, tv_qr FROM quiz WHERE id = 1",
    )
    .toArray()[0];
  return row
    ? { joinKey: row.join_key, tvKey: row.tv_key, joiningOpen: row.joining_open === 1, showQr: row.tv_qr === 1 }
    : null;
}

/** Constant-time comparison for keys of a known format. */
export function sameKey(a: unknown, b: string): boolean {
  if (typeof a !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export function setJoining(sql: SqlStorage, open: unknown): string | null {
  if (typeof open !== "boolean") return "Bad request";
  sql.exec("UPDATE quiz SET joining_open = ? WHERE id = 1", open ? 1 : 0);
  return null;
}

export function setTvQr(sql: SqlStorage, show: unknown): string | null {
  if (typeof show !== "boolean") return "Bad request";
  sql.exec("UPDATE quiz SET tv_qr = ? WHERE id = 1", show ? 1 : 0);
  return null;
}

/** The "how this quiz works" diagram, over whatever the TV is showing. */
export function setTvExplainer(sql: SqlStorage, show: unknown): string | null {
  if (typeof show !== "boolean") return "Bad request";
  sql.exec("UPDATE quiz SET tv_explainer = ? WHERE id = 1", show ? 1 : 0);
  return null;
}

export function tvExplainer(sql: SqlStorage): boolean {
  return sql.exec<{ tv_explainer: number }>("SELECT tv_explainer FROM quiz WHERE id = 1").toArray()[0]?.tv_explainer === 1;
}

export function newJoinKey(sql: SqlStorage): string | null {
  sql.exec("UPDATE quiz SET join_key = ? WHERE id = 1", teams.randomToken());
  return null;
}

function expireRequests(sql: SqlStorage, now: number): void {
  sql.exec("DELETE FROM join_request WHERE created_at < ?", now - JOIN_REQUESTS.ttlMs);
}

export type RequestResult =
  | { ok: true; id: string; secret: string; name: string }
  | { ok: false; code: string; message: string };

/** A team without the QR code asks to be let in. */
export function requestJoin(sql: SqlStorage, rawName: unknown, ip: string, now = Date.now()): RequestResult {
  expireRequests(sql, now);
  const name = teams.validName(rawName);
  if (typeof name !== "string") return { ok: false, code: "bad_name", message: name.error };
  const key = teams.nameKey(name);
  const clash =
    teams.nameTaken(sql, name) ||
    sql.exec("SELECT 1 FROM join_request WHERE name_key = ? AND status = 'pending'", key).toArray().length > 0;
  if (clash) return { ok: false, code: "name_taken", message: "That name is taken. Pick another." };
  const pending = (where = "", ...args: unknown[]) =>
    sql
      .exec<{ n: number }>(`SELECT COUNT(*) AS n FROM join_request WHERE status = 'pending' ${where}`, ...args)
      .one().n;
  if (pending() >= JOIN_REQUESTS.maxPending || pending("AND ip = ?", ip) >= JOIN_REQUESTS.maxPendingPerIp) {
    return { ok: false, code: "too_many_requests", message: "Too many teams are waiting. Ask the quiz master." };
  }
  const id = crypto.randomUUID();
  const secret = teams.randomToken();
  sql.exec(
    "INSERT INTO join_request (id, name, name_key, secret, ip, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    id,
    name,
    key,
    secret,
    ip,
    now,
  );
  return { ok: true, id, secret, name };
}

export type RequestStatus =
  | { status: "pending" }
  | { status: "declined" }
  | { status: "approved"; teamId: string; name: string; token: string };

/** The waiting phone checks whether it has been let in. Unknown or expired requests read as declined. */
export function requestStatus(sql: SqlStorage, id: unknown, secret: unknown, now = Date.now()): RequestStatus {
  expireRequests(sql, now);
  if (typeof id !== "string") return { status: "declined" };
  const r = sql
    .exec<{ secret: string; status: string; team_id: string | null }>(
      "SELECT secret, status, team_id FROM join_request WHERE id = ?",
      id,
    )
    .toArray()[0];
  if (!r || !sameKey(secret, r.secret)) return { status: "declined" };
  if (r.status === "pending") return { status: "pending" };
  if (r.status === "approved" && r.team_id) {
    const t = sql
      .exec<{ name: string; token: string }>("SELECT name, token FROM team WHERE id = ?", r.team_id)
      .toArray()[0];
    if (t) return { status: "approved", teamId: r.team_id, name: t.name, token: t.token };
  }
  return { status: "declined" };
}

export function approve(sql: SqlStorage, id: unknown, now = Date.now()): string | null {
  expireRequests(sql, now);
  const r =
    typeof id === "string"
      ? sql.exec<{ name: string }>("SELECT name FROM join_request WHERE id = ? AND status = 'pending'", id).toArray()[0]
      : undefined;
  if (!r) return "That request has gone (it may have expired)";
  const joined = teams.joinTeam(sql, r.name);
  if (!joined.ok) return joined.message;
  sql.exec("UPDATE join_request SET status = 'approved', team_id = ? WHERE id = ?", joined.teamId, id);
  return null;
}

export function decline(sql: SqlStorage, id: unknown): string | null {
  if (typeof id !== "string") return "Bad request";
  sql.exec("UPDATE join_request SET status = 'declined' WHERE id = ? AND status = 'pending'", id);
  return null;
}

export function pendingRequests(sql: SqlStorage, now = Date.now()): JoinRequest[] {
  return sql
    .exec<{ id: string; name: string; created_at: number }>(
      "SELECT id, name, created_at FROM join_request WHERE status = 'pending' AND created_at >= ? ORDER BY created_at",
      now - JOIN_REQUESTS.ttlMs,
    )
    .toArray()
    .map((r) => ({ id: r.id, name: r.name, createdAt: r.created_at }));
}
