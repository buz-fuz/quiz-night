import { DurableObject } from "cloudflare:workers";
import { CLOSE_UNKNOWN_TEAM } from "../shared/protocol";
import type {
  ClientMessage,
  QuizPhase,
  Role,
  ServerMessage,
  StateSync,
  TeamSummary,
} from "../shared/protocol";
import type { Env } from "./env";
import { migrate } from "./schema";

/** Stored on each hibernatable WebSocket so it survives the object being evicted. */
interface SocketInfo {
  role: Role;
  teamId?: string;
}

export const MAX_TEAM_NAME = 30;

export type JoinResult =
  | { ok: true; teamId: string; name: string; token: string }
  | { ok: false; code: string; message: string };

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** Headers the Worker sets after authenticating; never trusted from the browser. */
export const ROLE_HEADER = "X-Quiz-Role";
export const TEAM_TOKEN_HEADER = "X-Quiz-Team-Token";

/**
 * One instance per quiz, addressed by quiz code. Holds the quiz's database and every
 * open WebSocket (TV, admin, team phones), and is the single source of truth.
 */
export class QuizRoom extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.storage.transactionSync(() => migrate(this.sql));
    // Keep-alive pings are answered without waking the object from hibernation.
    ctx.setWebSocketAutoResponse(
      new WebSocketRequestResponsePair(JSON.stringify({ type: "ping" }), JSON.stringify({ type: "pong" })),
    );
  }

  /** Called once by the Worker when the quiz is created. */
  init(code: string, title: string): void {
    this.sql.exec(
      "INSERT OR IGNORE INTO quiz (id, code, title, phase, created_at) VALUES (1, ?, ?, 'setup', ?)",
      code,
      title,
      Date.now(),
    );
  }

  /** A phone registers a team. The token returned is that phone's credential. */
  joinTeam(rawName: string): JoinResult {
    const name = rawName.replace(/\s+/g, " ").trim();
    if (name.length < 1 || name.length > MAX_TEAM_NAME) {
      return { ok: false, code: "bad_name", message: `Team name must be 1 to ${MAX_TEAM_NAME} characters` };
    }
    const quiz = this.quizRow();
    if (!quiz) return { ok: false, code: "no_quiz", message: "No quiz with that code" };
    if (quiz.phase === "finished") return { ok: false, code: "finished", message: "This quiz has finished" };
    const nameKey = name.toLocaleLowerCase("en-GB");
    if (this.sql.exec("SELECT 1 FROM team WHERE name_key = ?", nameKey).toArray().length) {
      return { ok: false, code: "name_taken", message: "That name is taken. Pick another." };
    }
    const teamId = crypto.randomUUID();
    const token = randomToken();
    this.sql.exec(
      "INSERT INTO team (id, name, name_key, token, created_at) VALUES (?, ?, ?, ?, ?)",
      teamId,
      name,
      nameKey,
      token,
      Date.now(),
    );
    this.broadcastTeams();
    return { ok: true, teamId, name, token };
  }

  async fetch(request: Request): Promise<Response> {
    if (request.headers.get("Upgrade") !== "websocket") {
      return new Response("Expected WebSocket", { status: 426 });
    }
    if (!this.quizRow()) return new Response("Quiz not found", { status: 404 });

    const role = request.headers.get(ROLE_HEADER) as Role | null;
    if (role !== "tv" && role !== "admin" && role !== "team") {
      return new Response("Bad role", { status: 400 });
    }

    const pair = new WebSocketPair();
    const [client, server] = [pair[0], pair[1]];

    const info: SocketInfo = { role };
    if (role === "team") {
      const token = request.headers.get(TEAM_TOKEN_HEADER) ?? "";
      const team = this.sql
        .exec<{ id: string }>("SELECT id FROM team WHERE token = ?", token)
        .toArray()[0];
      if (!team) {
        // Browsers can't read an HTTP status from a failed upgrade, so accept, explain, close.
        server.accept();
        this.send(server, { type: "error", code: "unknown_team", message: "This phone is not registered for this quiz" });
        server.close(CLOSE_UNKNOWN_TEAM, "unknown team");
        return new Response(null, { status: 101, webSocket: client });
      }
      info.teamId = team.id;
    }

    const tags: string[] = [role];
    if (info.teamId) tags.push(`team:${info.teamId}`);
    this.ctx.acceptWebSocket(server, tags);
    server.serializeAttachment(info);

    this.send(server, this.stateFor(info));
    if (role === "team") this.broadcastTeams();
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
    } catch {
      this.send(ws, { type: "error", code: "bad_json", message: "Message was not valid JSON" });
      return;
    }
    switch (msg.type) {
      case "ping":
        this.send(ws, { type: "pong" });
        return;
      default:
        this.send(ws, { type: "error", code: "unknown_type", message: "Unknown message type" });
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    const info = ws.deserializeAttachment() as SocketInfo | null;
    try {
      ws.close(code === 1005 ? 1000 : code, "closing");
    } catch {
      // already closed
    }
    if (info?.role === "team") this.broadcastTeams();
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  // ---- state ----

  private quizRow(): { code: string; title: string; phase: QuizPhase } | undefined {
    return this.sql
      .exec<{ code: string; title: string; phase: QuizPhase }>(
        "SELECT code, title, phase FROM quiz WHERE id = 1",
      )
      .toArray()[0];
  }

  private teams(): TeamSummary[] {
    const connected = new Set(
      this.ctx
        .getWebSockets("team")
        .filter((ws) => ws.readyState === WebSocket.OPEN)
        .map((ws) => (ws.deserializeAttachment() as SocketInfo).teamId),
    );
    return this.sql
      .exec<{ id: string; name: string }>("SELECT id, name FROM team ORDER BY created_at")
      .toArray()
      .map((t) => ({ id: t.id, name: t.name, connected: connected.has(t.id) }));
  }

  private stateFor(info: SocketInfo): StateSync {
    const quiz = this.quizRow()!;
    const state: StateSync = { type: "state.sync", role: info.role, quiz, teams: this.teams() };
    if (info.role === "team" && info.teamId) {
      const t = this.sql
        .exec<{ name: string }>("SELECT name FROM team WHERE id = ?", info.teamId)
        .one();
      state.you = { teamId: info.teamId, name: t.name };
    }
    return state;
  }

  private broadcastTeams(): void {
    for (const ws of this.ctx.getWebSockets()) {
      const info = ws.deserializeAttachment() as SocketInfo;
      if (info.role === "tv" || info.role === "admin") this.send(ws, this.stateFor(info));
    }
  }

  private send(ws: WebSocket, msg: ServerMessage): void {
    try {
      ws.send(JSON.stringify(msg));
    } catch {
      // socket closing; the client resyncs on reconnect
    }
  }
}
