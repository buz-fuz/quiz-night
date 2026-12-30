import { env } from "cloudflare:workers";
import { runInDurableObject } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import type { AnswerUpdated, AwayUpdated, ServerMessage, StateSync } from "../src/shared/protocol";
import * as asking from "../src/worker/asking";
import type { Env } from "../src/worker/env";
import type { QuizRoom } from "../src/worker/quiz-room";
import { adminSocket, createQuiz, joinTeam, login, openSocket, tvSocket } from "./helpers";

type Sock = Awaited<ReturnType<typeof openSocket>>;
const nextOf = <T extends ServerMessage["type"]>(s: Sock, type: T) => s.nextOf(type);

/** A quiz with one 2-question round (second worth 3) and one connected team. */
async function setupQuiz() {
  const code = await createQuiz();
  const admin = await adminSocket(code);
  admin.send({ type: "round.add", roundType: "standard", title: "General" });
  let s = await admin.nextState();
  const round = s.setup!.rounds[0]!;
  admin.send({ type: "question.add", roundId: round.id });
  s = await admin.nextState();
  const [q1, q2] = s.setup!.rounds[0]!.questions;
  admin.send({ type: "question.update", questionId: q1!.id, text: "Secret question text", expectedAnswer: "Secret answer" });
  await admin.nextState();
  admin.send({ type: "question.update", questionId: q2!.id, maxMarks: 3 });
  await admin.nextState();
  const { team, token } = (await (await joinTeam(code, "Team A")).json()) as { team: { id: string }; token: string };
  await admin.nextState();
  const phone = await openSocket(code, `role=team&token=${token}`);
  await phone.nextState();
  await nextOf(admin, "teams.updated");
  return { code, admin, phone, roundId: round.id, q1: q1!.id, q2: q2!.id, teamId: team.id };
}

function stub(code: string) {
  const ns = (env as unknown as Env).QUIZ_ROOM;
  return ns.get(ns.idFromName(code)) as DurableObjectStub<QuizRoom>;
}

describe("opening and locking rounds", () => {
  it("shows an opened round to the team without question text or answers", async () => {
    const { admin, phone, roundId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    const s = await phone.nextState();
    expect(s.quiz.phase).toBe("asking");
    expect(s.current).toMatchObject({ id: roundId, number: 1, status: "open" });
    expect(s.rounds).toHaveLength(1);
    expect(s.rounds![0]!.questions.map((q) => q.maxMarks)).toEqual([1, 3]);
    const raw = JSON.stringify(s);
    expect(raw).not.toContain("Secret question text");
    expect(raw).not.toContain("Secret answer");
  });

  it("does not show rounds that haven't been opened", async () => {
    const { admin, phone } = await setupQuiz();
    admin.send({ type: "round.add", roundType: "standard" });
    const s = await phone.nextState();
    expect(s.rounds).toEqual([]);
    expect(s.current).toBeNull();
  });

  it("refuses to open a round with no questions", async () => {
    const { code, admin } = await setupQuiz();
    admin.send({ type: "round.add", roundType: "standard" });
    const s = await admin.nextState();
    const r2 = s.setup!.rounds[1]!;
    await runInDurableObject(stub(code), (_i, state) => {
      state.storage.sql.exec("DELETE FROM question WHERE round_id = ?", r2.id);
    });
    admin.send({ type: "round.open", roundId: r2.id });
    expect(await admin.next()).toMatchObject({ type: "error", code: "rejected" });
  });
});

describe("answers", () => {
  it("saves answers while open, tells the admin, and refuses edits once locked", async () => {
    const { admin, phone, roundId, q1, teamId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await phone.nextState();
    await admin.nextState();

    phone.send({ type: "answer.save", questionId: q1, text: "Paris" });
    expect(await nextOf(phone, "answer.saved")).toMatchObject({ questionId: q1, text: "Paris" });
    const upd = (await nextOf(admin, "answer.updated")) as AnswerUpdated;
    expect(upd.answer).toMatchObject({ teamId, questionId: q1, text: "Paris" });

    phone.send({ type: "answer.save", questionId: q1, text: "Lyon" });
    expect((await nextOf(phone, "answer.saved")).text).toBe("Lyon");

    admin.send({ type: "round.lock", roundId });
    const locked = await phone.nextState();
    expect(locked.rounds![0]!.status).toBe("locked");
    expect(locked.myAnswers![q1]).toBe("Lyon");

    phone.send({ type: "answer.save", questionId: q1, text: "Too late" });
    expect(await phone.next()).toMatchObject({ type: "error", code: "rejected" });
    expect((await phone.nextState()).myAnswers![q1]).toBe("Lyon");

    // Reopen, edit, lock all.
    admin.send({ type: "round.open", roundId });
    await phone.nextState();
    phone.send({ type: "answer.save", questionId: q1, text: "Marseille" });
    expect((await nextOf(phone, "answer.saved")).text).toBe("Marseille");
    admin.send({ type: "round.lockAll" });
    expect((await phone.nextState()).rounds![0]!.status).toBe("locked");
  });

  it("caps answers at 200 characters and gives the admin all answers on connect", async () => {
    const { code, admin, phone, roundId, q2 } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await phone.nextState();
    phone.send({ type: "answer.save", questionId: q2, text: "x".repeat(300) });
    expect((await nextOf(phone, "answer.saved")).text).toHaveLength(200);
    const admin2 = await openSocket(code, `role=admin&token=${encodeURIComponent(await login())}`);
    const s: StateSync = await admin2.nextState();
    expect(s.answers).toEqual([expect.objectContaining({ questionId: q2 })]);
  });

  it("refuses answer messages from the TV and admin-only messages from teams", async () => {
    const { code, phone, roundId, q1 } = await setupQuiz();
    const tv = await tvSocket(code);
    await tv.nextState();
    tv.send({ type: "answer.save", questionId: q1, text: "hi" });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
    phone.send({ type: "round.open", roundId });
    expect(await phone.next()).toMatchObject({ type: "error", code: "forbidden" });
  });
});

describe("away tracking (rules)", () => {
  it("only counts absences of 1 s or more, only while a round is open, against the current round", async () => {
    const { code, admin, roundId, teamId } = await setupQuiz();
    await runInDurableObject(stub(code), (_i, state) => {
      const sql = state.storage.sql;
      const t0 = 1_000_000;
      // No round open: ignored.
      expect(asking.startAbsence(sql, teamId, "hidden", t0)).toBe(false);
    });
    admin.send({ type: "round.open", roundId });
    await admin.nextState();
    await runInDurableObject(stub(code), (_i, state) => {
      const sql = state.storage.sql;
      const t0 = Date.now();
      expect(asking.startAbsence(sql, teamId, "hidden", t0)).toBe(true);
      expect(asking.startAbsence(sql, teamId, "disconnected", t0 + 100)).toBe(false); // already away
      expect(asking.awaySummary(sql, t0 + 900)).toEqual([]); // under 1 s: not yet counted
      expect(asking.awaySummary(sql, t0 + 1000)).toEqual([
        { teamId, roundId, count: 1, totalMs: 1000, awayNow: true },
      ]);
      expect(asking.nextAwayThreshold(sql, t0)).toBe(t0 + 1000);
      asking.endAbsence(sql, teamId, undefined, t0 + 900); // back after 0.9 s
      expect(asking.awaySummary(sql, t0 + 60_000)).toEqual([]);

      asking.startAbsence(sql, teamId, "hidden", t0 + 10_000);
      asking.endAbsence(sql, teamId, undefined, t0 + 22_000); // 12 s
      expect(asking.awaySummary(sql, t0 + 60_000)).toEqual([
        { teamId, roundId, count: 1, totalMs: 12_000, awayNow: false },
      ]);
    });
  });

  it("uses the phone's own measure if the start was lost, but never double-counts", async () => {
    const { code, admin, roundId, teamId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await admin.nextState();
    await runInDurableObject(stub(code), (_i, state) => {
      const sql = state.storage.sql;
      const t0 = Date.now();
      expect(asking.endAbsence(sql, teamId, 900, t0)).toBe(false); // under 1 s
      expect(asking.endAbsence(sql, teamId, 8000, t0)).toBe(true);
      expect(asking.awaySummary(sql, t0)[0]).toMatchObject({ count: 1, totalMs: 8000 });
      // A disconnect absence just closed by reconnecting covers the same gap.
      asking.startAbsence(sql, teamId, "disconnected", t0 + 10_000);
      asking.endAbsence(sql, teamId, undefined, t0 + 20_000);
      expect(asking.endAbsence(sql, teamId, 10_000, t0 + 20_500)).toBe(false);
      expect(asking.awaySummary(sql, t0 + 30_000)[0]!.count).toBe(2);
    });
  });

  it("needs 5 s offline to count a lost connection, and treats a reload as one", async () => {
    const { code, admin, roundId, teamId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await admin.nextState();
    await runInDurableObject(stub(code), (_i, state) => {
      const sql = state.storage.sql;
      const t0 = Date.now();
      // Wi-Fi blip: offline 3 s, then reconnects. Not counted.
      asking.startAbsence(sql, teamId, "disconnected", t0);
      expect(asking.nextAwayThreshold(sql, t0)).toBe(t0 + 5000);
      asking.endAbsence(sql, teamId, undefined, t0 + 3000);
      expect(asking.awaySummary(sql, t0 + 60_000)).toEqual([]);

      // Reload: hidden, socket closes straight after, back 2 s later. Not counted.
      asking.startAbsence(sql, teamId, "hidden", t0 + 10_000);
      expect(asking.hiddenBecameUnload(sql, teamId, t0 + 10_050)).toBe(true);
      asking.endAbsence(sql, teamId, undefined, t0 + 12_000);
      expect(asking.awaySummary(sql, t0 + 60_000)).toEqual([]);

      // Switched app; the socket only dropped 8 s later. Stays "switched away" and counts.
      asking.startAbsence(sql, teamId, "hidden", t0 + 20_000);
      expect(asking.hiddenBecameUnload(sql, teamId, t0 + 28_000)).toBe(false);
      asking.endAbsence(sql, teamId, undefined, t0 + 30_000);

      // Offline 6 s: counts.
      asking.startAbsence(sql, teamId, "disconnected", t0 + 40_000);
      asking.endAbsence(sql, teamId, undefined, t0 + 46_000);
      expect(asking.absences(sql, t0 + 60_000).map((a) => [a.source, (a.endedAt ?? 0) - a.startedAt])).toEqual([
        ["hidden", 10_000],
        ["disconnected", 6000],
      ]);
    });
  });

  it("closes running absences when the last open round is locked", async () => {
    const { code, admin, roundId, teamId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await admin.nextState();
    await runInDurableObject(stub(code), (_i, state) => {
      const sql = state.storage.sql;
      const t0 = Date.now() - 20_000;
      asking.startAbsence(sql, teamId, "hidden", t0);
      asking.lockRound(sql, roundId, t0 + 9000);
      expect(asking.awaySummary(sql, t0 + 60_000)).toEqual([
        { teamId, roundId, count: 1, totalMs: 9000, awayNow: false },
      ]);
    });
  });
});

describe("away tracking (live)", () => {
  it("shows the TV and admin when a team's phone reports a long absence", async () => {
    const { code, admin, phone, roundId, teamId } = await setupQuiz();
    const tv = await tvSocket(code);
    await tv.nextState();
    admin.send({ type: "round.open", roundId });
    await tv.nextState();
    await admin.nextState();
    await phone.nextState();

    phone.send({ type: "away.end", hiddenMs: 7000 });
    const tvAway = (await nextOf(tv, "away.updated")) as AwayUpdated;
    expect(tvAway.away).toEqual([expect.objectContaining({ teamId, roundId, count: 1 })]);
    expect(tvAway.absences).toBeUndefined();
    const adminAway = (await nextOf(admin, "away.updated")) as AwayUpdated;
    expect(adminAway.absences).toHaveLength(1);
  });

  it("starts an absence when the team's connection drops during an open round", async () => {
    const { code, admin, phone, roundId, teamId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await admin.nextState();
    phone.ws.close(1000, "bye");
    await nextOf(admin, "teams.updated");
    await runInDurableObject(stub(code), (_i, state) => {
      const open = state.storage.sql
        .exec("SELECT source FROM absence WHERE team_id = ? AND ended_at IS NULL", teamId)
        .toArray();
      expect(open).toEqual([{ source: "disconnected" }]);
    });
  });
});

describe("heartbeat", () => {
  it("drops a team socket that has stopped pinging, logs it away and shows it offline", async () => {
    const { code, admin, phone, roundId, teamId } = await setupQuiz();
    admin.send({ type: "round.open", roundId });
    await admin.nextState();
    phone.send({ type: "ping" });
    expect((await phone.nextOf("pong")).type).toBe("pong");

    // The ping is answered by the auto-response, which the sweep reads.
    const stamped = await runInDurableObject(stub(code), (_i, state) =>
      state.getWebSockets("team").map((ws) => state.getWebSocketAutoResponseTimestamp(ws) !== null),
    );
    expect(stamped).toEqual([true]);

    // Still fresh: nothing dropped.
    expect(await runInDurableObject(stub(code), (room) => room.sweepDeadSockets())).toBe(0);

    // A minute later with no pings (phone off the Wi-Fi): dropped.
    const dropped = await runInDurableObject(stub(code), (room) => room.sweepDeadSockets(Date.now() + 60_000));
    expect(dropped).toBe(1);
    const teams = await nextOf(admin, "teams.updated");
    expect(teams.teams.find((t) => t.id === teamId)?.connected).toBe(false);
    await runInDurableObject(stub(code), (_i, state) => {
      const open = state.storage.sql
        .exec("SELECT source FROM absence WHERE team_id = ? AND ended_at IS NULL", teamId)
        .toArray();
      expect(open).toEqual([{ source: "disconnected" }]);
    });
    // Nothing left to sweep.
    expect(await runInDurableObject(stub(code), (room) => room.sweepDeadSockets(Date.now() + 120_000))).toBe(0);
  });

  it("leaves the TV and admin sockets alone", async () => {
    const { code } = await setupQuiz();
    await tvSocket(code);
    const dropped = await runInDurableObject(stub(code), (room) => room.sweepDeadSockets(Date.now() + 60_000));
    expect(dropped).toBe(1); // the phone only
  });
});
