import type { MotionId, ThemeId } from "../shared/themes";
import { DurableObject } from "cloudflare:workers";
import {
  CLOSE_NO_HEARTBEAT,
  CLOSE_NOT_AUTHORISED,
  CLOSE_TEAM_MOVED,
  CLOSE_UNKNOWN_TEAM,
  HEARTBEAT,
  type AdminMessage,
  type ClientMessage,
  type TeamMessage,
  type QuizPhase,
  type Role,
  type ServerMessage,
  type StateSync,
  type TeamSummary,
} from "../shared/protocol";
import type { Env } from "./env";
import { migrate } from "./schema";
import * as answers from "./answers";
import * as asking from "./asking";
import * as backup from "./backup";
import * as duplicate from "./duplicate";
import * as exporter from "./export";
import * as images from "./images";
import * as joining from "./joining";
import * as scoring from "./scoring";
import * as setup from "./setup";
import * as show from "./show";
import * as stats from "./stats";
import * as teams from "./teams";
import * as tiebreak from "./tiebreak";

/** Stored on each hibernatable WebSocket so it survives the object being evicted. */
interface SocketInfo {
  role: Role;
  teamId?: string;
  /** When the socket was accepted; the heartbeat sweep counts from here until the first ping. */
  since?: number;
  /** Last ping that came through webSocketMessage rather than the auto-response. */
  seen?: number;
}

export type JoinResult = teams.TeamResult;

/** Headers the Worker sets after authenticating; never trusted from the browser. */
export const ROLE_HEADER = "X-Quiz-Role";
export const TEAM_TOKEN_HEADER = "X-Quiz-Team-Token";
/** TV sockets: "admin" when the Worker has checked an admin login; otherwise the TV key to check here. */
export const TV_AUTH_HEADER = "X-Quiz-Tv-Auth";
export const TV_KEY_HEADER = "X-Quiz-Tv-Key";

/**
 * One instance per quiz, addressed by quiz code. Holds the quiz's database and every
 * open WebSocket (TV, admin, team phones), and is the single source of truth.
 */
export class QuizRoom extends DurableObject<Env> {
  private sql: SqlStorage;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.sql = ctx.storage.sql;
    ctx.storage.transactionSync(() => {
      migrate(this.sql);
      joining.ensureKeys(this.sql);
    });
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
    joining.ensureKeys(this.sql);
  }

  /** Why a new team can't join right now, or null if it can. */
  private joinRefusal(): { ok: false; code: string; message: string } | null {
    const quiz = this.quizRow();
    if (!quiz) return { ok: false, code: "no_quiz", message: "No quiz with that code" };
    if (quiz.phase === "finished") return { ok: false, code: "finished", message: "This quiz has finished" };
    if (!joining.keys(this.sql)!.joiningOpen) {
      return { ok: false, code: "joining_closed", message: "Joining is closed. Ask the quiz master." };
    }
    return null;
  }

  /**
   * A phone that scanned the QR code registers a team. Without the QR code's key it is refused
   * (the phone then asks to join instead). The token returned is that phone's credential.
   */
  joinTeam(rawName: string, joinKey: unknown): JoinResult {
    const refusal = this.joinRefusal();
    if (refusal) return refusal;
    if (!joining.sameKey(joinKey, joining.keys(this.sql)!.joinKey)) {
      return { ok: false, code: "bad_key", message: "That QR code is out of date. Ask to join instead." };
    }
    const result = this.ctx.storage.transactionSync(() => teams.joinTeam(this.sql, rawName));
    if (result.ok) this.broadcastState();
    return result;
  }

  /** A phone that typed the quiz code asks the quiz master to let its team in. */
  requestJoin(rawName: string, ip: string): joining.RequestResult {
    const refusal = this.joinRefusal();
    if (refusal) return refusal;
    const result = this.ctx.storage.transactionSync(() => joining.requestJoin(this.sql, rawName, ip));
    if (result.ok) this.broadcastState(["admin"]);
    return result;
  }

  /** The waiting phone checks whether it has been let in. */
  requestStatus(id: string, secret: string): joining.RequestStatus {
    if (!this.quizRow()) return { status: "declined" };
    return this.ctx.storage.transactionSync(() => joining.requestStatus(this.sql, id, secret));
  }

  /** A new phone takes over a team using a code from the quiz master. The old phone is disconnected. */
  rejoinTeam(rejoinCode: string): JoinResult {
    if (!this.quizRow()) return { ok: false, code: "no_quiz", message: "No quiz with that code" };
    const result = this.ctx.storage.transactionSync(() => teams.redeemRejoinCode(this.sql, rejoinCode));
    if (result.ok) {
      this.disconnectTeam(result.teamId, "moved");
      this.broadcastState();
    }
    return result;
  }

  /** Admin upload (the Worker has checked the login). */
  putImage(
    questionId: number,
    tv: images.ImageUpload,
    thumb: images.ImageUpload,
    slot: images.ImageSlot = "question",
  ): images.ImageResult {
    if (!this.quizRow()) return { ok: false, error: "No quiz with that code" };
    const result = this.ctx.storage.transactionSync(() => images.putImage(this.sql, questionId, tv, thumb, Date.now(), slot));
    if (result.ok) this.broadcastState();
    return result;
  }

  deleteImage(questionId: number, slot: images.ImageSlot = "question"): string | null {
    const err = this.ctx.storage.transactionSync(() => images.deleteImage(this.sql, questionId, slot));
    if (!err) this.broadcastState();
    return err;
  }

  /** Duplicate: this quiz's setup, to copy into a new quiz (the Worker has checked the login). */
  readSetup(): duplicate.SetupCopy | null {
    return duplicate.readSetup(this.sql);
  }

  /** Duplicate: fills a newly created quiz with a copied setup. */
  writeSetup(copy: duplicate.SetupCopy): string | null {
    if (!this.quizRow()) return "No quiz with that code";
    return this.ctx.storage.transactionSync(() => duplicate.writeSetup(this.sql, copy));
  }

  readPicture(ref: duplicate.PictureRef): duplicate.PictureVariant[] {
    return duplicate.readPicture(this.sql, ref);
  }

  writePicture(ref: duplicate.PictureRef, variants: duplicate.PictureVariant[]): void {
    this.ctx.storage.transactionSync(() => duplicate.writePicture(this.sql, ref, variants, images.newKey()));
  }

  /** Backup download: the night so far, as a record (the Worker has checked the login). Read only. */
  readResults(): backup.Results | null {
    if (!this.quizRow()) return null;
    return backup.readResults(this.sql);
  }

  /** Restore: question ids by round and question number, so the browser can upload the pictures. */
  questionIds(): { round: number; question: number; id: number }[] {
    return this.sql
      .exec<{ round: number; question: number; id: number }>(
        "SELECT r.number AS round, q.number AS question, q.id FROM question q JOIN round r ON r.id = q.round_id",
      )
      .toArray();
  }

  /** For the Worker's tests only: the columns of the tables a duplicate copies. */
  columnsForTest(): Record<keyof typeof duplicate.COLUMNS, string[]> {
    return {
      quiz: duplicate.tableColumns(this.sql, "quiz"),
      round: duplicate.tableColumns(this.sql, "round"),
      question: duplicate.tableColumns(this.sql, "question"),
    };
  }

  /** For the Worker's tests only (not reachable over HTTP): the quiz's keys. */
  keysForTest(): joining.Keys | null {
    return joining.keys(this.sql);
  }

  /** Public: the join page styles itself before a team has a connection. */
  publicTheme(): ThemeId | null {
    return this.quizRow()?.theme ?? null;
  }

  /** Admin CSV download (the Worker has checked the login). */
  exportCsv(kind: "answers" | "scores"): string | null {
    if (!this.quizRow()) return null;
    return kind === "answers" ? exporter.answersCsv(this.sql) : exporter.scoresCsv(this.sql);
  }

  getImage(key: string, variant: "tv" | "thumb"): { mime: string; bytes: ArrayBuffer } | null {
    return images.getImage(this.sql, key, variant);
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

    if (role === "tv" && request.headers.get(TV_AUTH_HEADER) !== "admin") {
      const key = request.headers.get(TV_KEY_HEADER) ?? "";
      if (!joining.sameKey(key, joining.keys(this.sql)!.tvKey)) {
        server.accept();
        this.send(server, { type: "error", code: "not_authorised", message: "Open the TV screen from the quiz master page" });
        server.close(CLOSE_NOT_AUTHORISED, "not authorised");
        return new Response(null, { status: 101, webSocket: client });
      }
    }

    const info: SocketInfo = { role, since: Date.now() };
    if (role === "team") {
      const token = request.headers.get(TEAM_TOKEN_HEADER) ?? "";
      const team = this.sql.exec<{ id: string }>("SELECT id FROM team WHERE token = ?", token).toArray()[0];
      if (!team) {
        // Browsers can't read an HTTP status from a failed upgrade, so accept, explain, close.
        server.accept();
        const moved = teams.movedTeam(this.sql, token);
        if (moved) {
          this.send(server, { type: "error", code: "team_moved", message: movedMessage(moved.name) });
          server.close(CLOSE_TEAM_MOVED, "team moved");
          return new Response(null, { status: 101, webSocket: client });
        }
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

    if (role === "team") {
      // Back on the page: close any absence started when the phone dropped off.
      if (asking.endAbsence(this.sql, info.teamId!)) this.broadcastAway();
      this.broadcastTeams(undefined, server); // the new phone gets the full state below
      await this.scheduleAlarm();
    }
    this.send(server, this.stateFor(info));
    return new Response(null, { status: 101, webSocket: client });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer): Promise<void> {
    let msg: ClientMessage;
    try {
      msg = JSON.parse(typeof raw === "string" ? raw : new TextDecoder().decode(raw));
      if (!msg || typeof msg !== "object" || typeof msg.type !== "string") throw new Error();
    } catch {
      this.send(ws, { type: "error", code: "bad_message", message: "Message was not understood" });
      return;
    }
    const info = ws.deserializeAttachment() as SocketInfo;
    if (msg.type === "ping") {
      // Normally answered by the auto-response; if it reaches here, note it for the sweep instead.
      if (info.role === "team") ws.serializeAttachment({ ...info, seen: Date.now() });
      this.send(ws, { type: "pong" });
      return;
    }
    if (info.role === "team" && isTeamMessage(msg)) {
      if (!this.teamAllowed(ws)) return;
      this.handleTeam(ws, info.teamId!, msg);
      return;
    }
    if (info.role !== "admin" || isTeamMessage(msg)) {
      this.send(ws, { type: "error", code: "forbidden", message: "Only the quiz master can do that" });
      return;
    }
    let error: string | null;
    try {
      error = this.ctx.storage.transactionSync(() => this.handleAdmin(msg as AdminMessage));
    } catch (e) {
      console.error("admin message failed", msg.type, e);
      error = "Something went wrong saving that. Try again.";
    }
    if (error) {
      // Nothing changed: resync only the sender so its form snaps back.
      this.send(ws, { type: "error", code: "rejected", message: error });
      this.send(ws, this.stateFor(info));
    } else {
      this.broadcastState();
      // Kept picture rounds may have started (or stopped) taking turns on the TV.
      await this.scheduleAlarm();
    }
  }

  async webSocketClose(ws: WebSocket, code: number): Promise<void> {
    try {
      ws.close(code === 1005 ? 1000 : code, "closing");
    } catch {
      // already closed
    }
    if (this.teamSocketGone(ws)) await this.scheduleAlarm();
  }

  /**
   * A team socket has closed, or been dropped by the heartbeat sweep. Logs the team as away if it
   * has no other connection, and updates the connection dots. Safe to call twice for one socket.
   * Returns true if an absence was started or relabelled (so the alarm needs rescheduling).
   */
  private teamSocketGone(ws: WebSocket): boolean {
    const info = ws.deserializeAttachment() as SocketInfo | null;
    if (info?.role !== "team" || !info.teamId) return false;
    const stillConnected = this.ctx
      .getWebSockets(`team:${info.teamId}`)
      .some((other) => other !== ws && other.readyState === WebSocket.OPEN);
    // A team that was removed or moved has no row any more; don't log it as away.
    const exists = this.sql.exec("SELECT 1 FROM team WHERE id = ?", info.teamId).toArray().length > 0;
    // Hidden a moment ago and now the socket's gone: a reload or a closed tab, so the offline threshold applies.
    const relabelled = !stillConnected && exists && asking.hiddenBecameUnload(this.sql, info.teamId);
    if (relabelled) this.broadcastAway();
    const started = !stillConnected && exists && asking.startAbsence(this.sql, info.teamId, "disconnected");
    this.broadcastTeams(ws);
    return started || relabelled;
  }

  /**
   * Closes team sockets that have gone quiet. A phone that drops off the Wi-Fi (or is switched
   * off) sends no close, so without this it would look connected until the network gave up on
   * it, which can take minutes. Returns how many were dropped.
   */
  sweepDeadSockets(now = Date.now()): number {
    let dropped = 0;
    for (const ws of this.ctx.getWebSockets("team")) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      const info = ws.deserializeAttachment() as SocketInfo;
      const lastPing = this.ctx.getWebSocketAutoResponseTimestamp(ws)?.getTime() ?? 0;
      const lastHeard = Math.max(lastPing, info.seen ?? 0, info.since ?? 0);
      if (now - lastHeard < HEARTBEAT.serverDeadMs) continue;
      try {
        ws.close(CLOSE_NO_HEARTBEAT, "no heartbeat");
      } catch {
        // already closed
      }
      this.teamSocketGone(ws);
      dropped++;
    }
    return dropped;
  }

  /** Fires when a running absence reaches 2 s (so the TV and admin see it without waiting for it to end), and to sweep for dead sockets. */
  async alarm(): Promise<void> {
    this.sweepDeadSockets();
    this.broadcastAway();
    if (this.ctx.storage.transactionSync(() => asking.swapKeptIfDue(this.sql))) this.broadcastState(["tv", "admin"]);
    await this.scheduleAlarm();
  }

  // ---- team actions ----

  /** Per-phone message budget (token bucket), so one phone can't flood the room. In memory: resets if the object sleeps. */
  private buckets = new WeakMap<WebSocket, { tokens: number; at: number; warned: boolean }>();

  private teamAllowed(ws: WebSocket, now = Date.now()): boolean {
    const b = this.buckets.get(ws) ?? { tokens: TEAM_RATE.burst, at: now, warned: false };
    b.tokens = Math.min(TEAM_RATE.burst, b.tokens + ((now - b.at) / 1000) * TEAM_RATE.perSecond);
    b.at = now;
    this.buckets.set(ws, b);
    if (b.tokens >= 1) {
      b.tokens -= 1;
      b.warned = false;
      return true;
    }
    if (!b.warned) {
      b.warned = true;
      this.send(ws, { type: "error", code: "rejected", message: "Slow down a little" });
    }
    return false;
  }

  private handleTeam(ws: WebSocket, teamId: string, msg: TeamMessage): void {
    switch (msg.type) {
      case "answer.save": {
        const r = asking.saveAnswer(this.sql, teamId, msg.questionId, msg.text);
        if (!r.ok) {
          this.send(ws, { type: "error", code: "rejected", message: r.error });
          this.send(ws, this.stateFor(ws.deserializeAttachment() as SocketInfo));
          return;
        }
        for (const sock of this.ctx.getWebSockets(`team:${teamId}`)) {
          this.send(sock, { type: "answer.saved", questionId: r.answer.questionId, text: r.answer.text });
        }
        for (const sock of this.ctx.getWebSockets("admin")) this.send(sock, { type: "answer.updated", answer: r.answer });
        return;
      }
      case "tiebreak.answer": {
        let err: string | null;
        try {
          err = this.ctx.storage.transactionSync(() => tiebreak.saveGuess(this.sql, teamId, msg.guess));
        } catch (e) {
          console.error("tie-breaker answer failed", e);
          err = "Something went wrong saving that. Try again.";
        }
        if (err) {
          this.send(ws, { type: "error", code: "rejected", message: err });
          this.send(ws, this.stateFor(ws.deserializeAttachment() as SocketInfo));
        } else this.broadcastState(["admin", "tv", "team"]);
        return;
      }
      case "team.emoji": {
        const err = teams.setEmoji(this.sql, teamId, msg.emoji);
        if (err) this.send(ws, { type: "error", code: "rejected", message: err });
        else this.broadcastTeams();
        return;
      }
      case "away.start":
        if (asking.startAbsence(this.sql, teamId, "hidden")) void this.scheduleAlarm();
        return;
      case "away.end":
        if (asking.endAbsence(this.sql, teamId, msg.hiddenMs)) this.broadcastAway();
        return;
    }
  }

  async webSocketError(ws: WebSocket): Promise<void> {
    await this.webSocketClose(ws, 1011);
  }

  // ---- admin actions ----

  private handleAdmin(msg: AdminMessage): string | null {
    switch (msg.type) {
      case "quiz.update":
        return setup.updateQuizTitle(this.sql, msg.title);
      case "quiz.theme":
        return setup.setTheme(this.sql, msg.theme);
      case "quiz.motion":
        return setup.setMotion(this.sql, msg.motion);
      case "quiz.mascot":
        return setup.setMascot(this.sql, msg.on);
      case "round.add":
        return setup.addRound(this.sql, msg.roundType, msg.title, msg.scenario);
      case "show.next": {
        const err = show.next(this.sql, Date.now(), typeof msg.expect === "string" ? msg.expect : undefined);
        // The quiz moves on, so take the how-it-works diagram down rather than hide the change behind it.
        if (!err) joining.setTvExplainer(this.sql, false);
        return err;
      }
      case "question.show":
        return asking.showQuestion(this.sql, msg.questionId, msg.shown);
      case "round.import":
        return setup.importRound(this.sql, msg.roundType, msg.title, msg.questions, msg.scenario);
      case "round.update":
        return setup.updateRound(this.sql, msg.roundId, msg);
      case "round.move":
        return setup.moveRound(this.sql, msg.roundId, msg.direction, msg.to);
      case "round.delete":
        return setup.deleteRound(this.sql, msg.roundId);
      case "question.add":
        return setup.addQuestion(this.sql, msg.roundId);
      case "question.update":
        return setup.updateQuestion(this.sql, msg.questionId, msg);
      case "question.delete":
        return setup.deleteQuestion(this.sql, msg.questionId);
      case "question.move":
        return setup.moveQuestion(this.sql, msg.questionId, msg.to);
      case "team.rename":
        return teams.renameTeam(this.sql, msg.teamId, msg.name);
      case "team.remove": {
        const err = teams.removeTeam(this.sql, msg.teamId);
        if (!err) this.disconnectTeam(msg.teamId, "removed");
        return err;
      }
      case "round.open":
        return asking.openRound(this.sql, msg.roundId);
      case "round.lock":
        return asking.lockRound(this.sql, msg.roundId);
      case "round.lockAll":
        return asking.lockAllRounds(this.sql);
      case "tv.picture":
        return asking.setTvPicture(this.sql, msg.index, msg.step);
      case "tv.kept":
        return asking.setKeptTv(this.sql, msg);
      case "answers.start":
        return answers.startAnswers(this.sql);
      case "answers.stop":
        return answers.stopAnswers(this.sql);
      case "answers.goto":
        return answers.gotoQuestion(this.sql, msg.questionId);
      case "answers.step":
        return answers.stepQuestion(this.sql, msg.step);
      case "answers.reveal":
        return answers.reveal(this.sql);
      case "answers.showCorrect":
        return answers.showCorrect(this.sql, msg.show);
      case "mark.set":
        return answers.setMark(this.sql, msg.teamId, msg.questionId, msg.marks);
      case "answer.hide":
        return answers.hideAnswer(this.sql, msg.teamId, msg.questionId, msg.hidden);
      case "deduction.add":
        return answers.addDeduction(this.sql, msg.teamId, msg.questionId, msg.points, msg.reason);
      case "deduction.remove":
        return answers.removeDeduction(this.sql, msg.id);
      case "adjustment.add":
        return scoring.addAdjustment(this.sql, msg.teamId, msg.points, msg.reason);
      case "adjustment.remove":
        return scoring.removeAdjustment(this.sql, msg.id);
      case "scoreboard.show":
        return scoring.showScoreboard(this.sql, msg.mode, msg.roundId);
      case "scoreboard.hide":
        return scoring.hideScoreboard(this.sql);
      case "final.start":
        return scoring.startFinal(this.sql);
      case "final.step":
        return scoring.stepFinal(this.sql, msg.all);
      case "quiz.reopen":
        return scoring.reopen(this.sql);
      case "tiebreak.update":
        return tiebreak.update(this.sql, msg);
      case "tiebreak.lock":
        return tiebreak.lock(this.sql);
      case "tiebreak.reveal":
        return tiebreak.reveal(this.sql);
      case "tiebreak.cancel":
        return tiebreak.cancel(this.sql);
      case "joining.set":
        return joining.setJoining(this.sql, msg.open);
      case "tv.qr":
        return joining.setTvQr(this.sql, msg.show);
      case "tv.explainer":
        return joining.setTvExplainer(this.sql, msg.show);
      case "joining.newKey":
        return joining.newJoinKey(this.sql);
      case "request.approve":
        return joining.approve(this.sql, msg.requestId);
      case "request.decline":
        return joining.decline(this.sql, msg.requestId);
      case "team.rejoinCode": {
        const r = teams.issueRejoinCode(this.sql, msg.teamId);
        return typeof r === "string" ? null : r.error;
      }
      default:
        return "Unknown action";
    }
  }

  // ---- state ----

  private quizRow(): StateSync["quiz"] | undefined {
    const row = this.sql
      .exec<{ code: string; title: string; phase: QuizPhase; theme: ThemeId; motion: MotionId; mascot: number }>(
        "SELECT code, title, phase, theme, motion, mascot FROM quiz WHERE id = 1",
      )
      .toArray()[0];
    return row && { ...row, mascot: row.mascot === 1 };
  }

  private teams(includeRejoin: boolean, closing?: WebSocket): TeamSummary[] {
    const connected = new Set(
      this.ctx
        .getWebSockets("team")
        .filter((ws) => ws !== closing && ws.readyState === WebSocket.OPEN)
        .map((ws) => (ws.deserializeAttachment() as SocketInfo).teamId),
    );
    const now = Date.now();
    return this.sql
      .exec<{ id: string; name: string; emoji: string; rejoin_code: string | null; rejoin_expires_at: number | null }>(
        "SELECT id, name, emoji, rejoin_code, rejoin_expires_at FROM team ORDER BY created_at",
      )
      .toArray()
      .map((t) => {
        const summary: TeamSummary = { id: t.id, name: t.name, emoji: t.emoji, connected: connected.has(t.id) };
        if (includeRejoin && t.rejoin_code && (t.rejoin_expires_at ?? 0) > now) {
          summary.rejoin = { code: t.rejoin_code, expiresAt: t.rejoin_expires_at! };
        }
        return summary;
      });
  }

  private stateFor(info: SocketInfo): StateSync {
    const quiz = this.quizRow()!;
    const isAdmin = info.role === "admin";
    const state: StateSync = {
      type: "state.sync",
      role: info.role,
      quiz,
      teams: this.teams(isAdmin),
      current: asking.currentRound(this.sql, info.role !== "team"),
    };
    if (isAdmin) {
      state.setup = { rounds: setup.loadRounds(this.sql) };
      state.answers = asking.allAnswers(this.sql);
      state.absences = asking.absences(this.sql);
      state.revealed = answers.revealedIds(this.sql);
      state.deductions = answers.deductions(this.sql);
      state.standings = scoring.standings(this.sql);
      state.adjustments = scoring.adjustments(this.sql);
      state.tiebreakSetup = tiebreak.setup(this.sql);
      const step = show.nextStep(this.sql);
      if (step) state.next = { label: step.label, ...(step.detail ? { detail: step.detail } : {}), ...(step.warning ? { warning: step.warning } : {}), ...(step.confirm ? { confirm: true } : {}) };
    }
    if (info.role !== "team") {
      const view = answers.answersView(this.sql, isAdmin);
      if (view) state.answersView = view;
      const board = scoring.scoreboard(this.sql);
      if (board) state.scoreboard = board;
      if (quiz.phase === "finished") {
        // The stats are a bonus: a bug in them must never stop the TV or admin getting state.
        try {
          const st = stats.view(this.sql);
          if (st) state.stats = st;
        } catch (e) {
          console.error("stats failed", e);
        }
      }
      const divider = show.divider(this.sql);
      if (divider) state.divider = divider;
      const tb = tiebreak.view(this.sql, isAdmin);
      if (tb) state.tiebreak = tb;
      const pinned = asking.pinnedRound(this.sql, true);
      if (pinned) state.pinned = pinned;
      const turns = asking.keptTurns(this.sql);
      if (turns) state.keptTv = turns;
    }
    if (info.role !== "team") {
      state.away = asking.awaySummary(this.sql);
      const k = joining.keys(this.sql)!;
      state.joining = { open: k.joiningOpen, key: k.joinKey, showQr: k.showQr };
      if (joining.tvExplainer(this.sql)) state.explainer = true;
      const all = asking.allLockedCount(this.sql);
      if (all) state.allLocked = all;
      if (isAdmin) {
        state.tvKey = k.tvKey;
        state.joinRequests = joining.pendingRequests(this.sql);
      }
    }
    if (info.role === "team" && info.teamId) {
      const t = this.sql.exec<{ name: string }>("SELECT name FROM team WHERE id = ?", info.teamId).toArray()[0];
      if (t) state.you = { teamId: info.teamId, name: t.name };
      state.rounds = asking.teamRounds(this.sql);
      state.myAnswers = asking.teamAnswers(this.sql, info.teamId);
      const tb = tiebreak.forTeam(this.sql, info.teamId);
      if (tb) state.myTiebreak = tb;
      if (quiz.phase === "answers" || quiz.phase === "finished") {
        state.myMarks = answers.teamMarks(this.sql, info.teamId);
        state.myDeductions = answers.deductions(this.sql, info.teamId);
        state.myScore = answers.teamScore(this.sql, info.teamId);
      }
      if (quiz.phase === "finished") {
        // Final score includes the quiz master's adjustments.
        const fin = scoring.finalPosition(this.sql, info.teamId);
        if (fin) {
          state.myScore = fin.total;
          state.myPosition = { position: fin.position, joint: fin.joint, of: fin.of };
        }
      }
    }
    return state;
  }

  /** Sends each open socket the state for its role. */
  private broadcastState(roles: Role[] = ["tv", "admin", "team"]): void {
    for (const ws of this.ctx.getWebSockets()) {
      const info = ws.deserializeAttachment() as SocketInfo;
      if (roles.includes(info.role)) this.send(ws, this.stateFor(info));
    }
  }

  /** Connection dots changed: a small update rather than full state, to every screen. */
  private broadcastTeams(closing?: WebSocket, skip?: WebSocket): void {
    for (const ws of this.ctx.getWebSockets()) {
      if (ws === closing || ws === skip) continue;
      const info = ws.deserializeAttachment() as SocketInfo;
      // Phones too: the waiting room shows who's here and who has dropped off.
      this.send(ws, { type: "teams.updated", teams: this.teams(info.role === "admin", closing) });
    }
  }

  private broadcastAway(): void {
    const away = asking.awaySummary(this.sql);
    let absences: ReturnType<typeof asking.absences> | undefined;
    for (const ws of this.ctx.getWebSockets()) {
      const info = ws.deserializeAttachment() as SocketInfo;
      if (info.role === "tv") this.send(ws, { type: "away.updated", away });
      if (info.role === "admin") {
        absences ??= asking.absences(this.sql);
        this.send(ws, { type: "away.updated", away, absences });
      }
    }
  }

  /** One alarm does both jobs: the next absence reaching 2 s, and the dead-socket sweep while phones are connected. */
  private async scheduleAlarm(): Promise<void> {
    const away = asking.nextAwayThreshold(this.sql);
    const phones = this.ctx.getWebSockets("team").some((ws) => ws.readyState === WebSocket.OPEN);
    const swap = asking.nextKeptSwap(this.sql);
    const candidates = [away === null ? null : away + 50, phones ? Date.now() + HEARTBEAT.sweepMs : null, swap].filter(
      (t): t is number => t !== null,
    );
    if (!candidates.length) return;
    const at = Math.min(...candidates);
    const existing = await this.ctx.storage.getAlarm();
    if (existing === null || existing > at) await this.ctx.storage.setAlarm(at);
  }

  /** Closes every socket belonging to a team (removed, or moved to another phone). */
  private disconnectTeam(teamId: string, why: "moved" | "removed"): void {
    const name =
      why === "moved"
        ? (this.sql.exec<{ name: string }>("SELECT name FROM team WHERE id = ?", teamId).toArray()[0]?.name ?? "")
        : "";
    for (const ws of this.ctx.getWebSockets(`team:${teamId}`)) {
      if (why === "moved") this.send(ws, { type: "error", code: "team_moved", message: movedMessage(name) });
      else this.send(ws, { type: "error", code: "unknown_team", message: "This phone is no longer registered for this quiz" });
      try {
        ws.close(why === "moved" ? CLOSE_TEAM_MOVED : CLOSE_UNKNOWN_TEAM, `team ${why}`);
      } catch {
        // already closed
      }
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

function movedMessage(name: string): string {
  return `${name || "Your team"} is now playing on another phone. Carry on there.`;
}

/** A phone saves an answer at most every few hundred ms while typing, and resends its drafts on reconnect. */
const TEAM_RATE = { burst: 40, perSecond: 10 };

const TEAM_MESSAGES = new Set(["answer.save", "away.start", "away.end", "tiebreak.answer", "team.emoji"]);

function isTeamMessage(msg: ClientMessage): msg is TeamMessage {
  return TEAM_MESSAGES.has(msg.type);
}
