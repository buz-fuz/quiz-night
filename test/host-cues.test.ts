import { describe, expect, it } from "vitest";
import type { StateSync } from "../src/shared/protocol";
import { tvCue, type TvMoment } from "../src/web/lib/character/hostCues";
import { teamCue } from "../src/web/lib/character/hostCues";
import { POSES, SEQUENCES } from "../src/web/lib/character/pictureSequences";
import { ACTION_PRIORITY } from "../src/web/lib/character/characterController";

const moment = (m: Partial<TvMoment> = {}): TvMoment => ({ phase: "asking", round: 1, shown: 1, revealed: "", board: "", divider: false, finalDone: false, ...m });

const team = (s: { marks?: Record<number, number>; open?: number[]; position?: number }) =>
  ({
    myMarks: s.marks ?? {},
    rounds: [{ id: 1, status: s.open?.includes(1) ? "open" : "closed", questions: [1, 2, 3, 4, 5].map((id) => ({ id })) }],
    myPosition: s.position ? { position: s.position } : undefined,
  }) as unknown as StateSync;

describe("quiz host cues on the TV", () => {
  it("welcomes when the quiz starts and thinks on each new question", () => {
    expect(tvCue(moment({ phase: "lobby" }), moment())).toBe("welcome");
    expect(tvCue(moment(), moment({ shown: 2 }))).toBe("thinking");
    expect(tvCue(moment(), moment())).toBeNull();
    expect(tvCue(null, moment())).toBeNull();
  });
  it("is surprised by a reveal, celebrates scores and toasts the end", () => {
    expect(tvCue(moment(), moment({ revealed: "7" }))).toBe("surprised");
    expect(tvCue(moment(), moment({ board: "round:1" }))).toBe("celebrate");
    expect(tvCue(moment({ board: "final:" }), moment({ board: "final:", finalDone: true }))).toBe("toast");
  });
});

describe("quiz host cues on a team's phone", () => {
  it("reacts to marks by majority and celebrates a streak of three once", () => {
    expect(teamCue(team({}), team({ marks: { 1: 1 } }))).toBe("correct");
    expect(teamCue(team({}), team({ marks: { 1: 0 } }))).toBe("incorrect");
    expect(teamCue(team({ marks: { 1: 1, 2: 1 } }), team({ marks: { 1: 1, 2: 1, 3: 1 } }))).toBe("celebrate");
    expect(teamCue(team({ marks: { 1: 1, 2: 1, 3: 1 } }), team({ marks: { 1: 1, 2: 1, 3: 1, 4: 1 } }))).toBe("correct");
  });
  it("thinks when a round opens, and is surprised when it locks", () => {
    expect(teamCue(team({}), team({ open: [1] }))).toBe("thinking");
    expect(teamCue(team({ open: [1] }), team({}))).toBe("surprised");
  });
  it("celebrates first place and toasts any other finish", () => {
    expect(teamCue(team({}), team({ position: 1 }))).toBe("celebrate");
    expect(teamCue(team({}), team({ position: 3 }))).toBe("toast");
  });
  it("ranks the toast above every other reaction", () => {
    expect(Math.max(...Object.values(ACTION_PRIORITY))).toBe(ACTION_PRIORITY.toast);
  });
});

describe("picture host", () => {
  it("has a sequence of known poses for every reaction", () => {
    for (const beats of Object.values(SEQUENCES)) {
      expect(beats.length).toBeGreaterThan(0);
      for (const b of beats) expect(POSES).toContain(b.pose);
    }
    expect(Object.keys(SEQUENCES).sort()).toEqual(["celebrate", "correct", "incorrect", "surprised", "thinking", "toast", "welcome"]);
  });
});
