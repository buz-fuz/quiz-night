import { describe, expect, it } from "vitest";
import { adminSocket, call, createQuiz, joinTeam, openSocket } from "./helpers";

async function publicTheme(code: string) {
  const res = await call(`/api/quizzes/${code}`);
  expect(res.status).toBe(200);
  return ((await res.json()) as { quiz: { theme: string } }).quiz.theme;
}

describe("themes", () => {
  it("defaults to Classic for every role and on the join lookup", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const tv = await openSocket(code, "role=tv");
    const { token } = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
    const phone = await openSocket(code, `role=team&token=${token}`);
    expect((await tv.nextState()).quiz.theme).toBe("classic");
    expect((await phone.nextState()).quiz.theme).toBe("classic");
    expect((await admin.latestState()).quiz.theme).toBe("classic");
    expect(await publicTheme(code)).toBe("classic");
  });

  it("the quiz master's choice reaches the TV, phones and the join lookup", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const tv = await openSocket(code, "role=tv");
    await tv.nextState();
    const { token } = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
    const phone = await openSocket(code, `role=team&token=${token}`);
    await phone.nextState();
    await Promise.all([admin.drain(), tv.drain(), phone.drain()]);

    admin.send({ type: "quiz.theme", theme: "nye" });
    expect((await admin.nextState()).quiz.theme).toBe("nye");
    expect((await tv.nextState()).quiz.theme).toBe("nye");
    expect((await phone.nextState()).quiz.theme).toBe("nye");
    expect(await publicTheme(code)).toBe("nye");

    admin.send({ type: "quiz.theme", theme: "snow" });
    expect((await admin.nextState()).quiz.theme).toBe("snow");
    expect((await tv.nextState()).quiz.theme).toBe("snow");

    admin.send({ type: "quiz.theme", theme: "classic" });
    expect((await admin.nextState()).quiz.theme).toBe("classic");
  });

  it("rejects unknown themes, and only the quiz master can change it", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    admin.send({ type: "quiz.theme", theme: "disco" });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Unknown theme" });
    expect((await admin.latestState()).quiz.theme).toBe("classic");

    const tv = await openSocket(code, "role=tv");
    await tv.nextState();
    tv.send({ type: "quiz.theme", theme: "nye" });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
    const { token } = (await (await joinTeam(code, "Alpha")).json()) as { token: string };
    const phone = await openSocket(code, `role=team&token=${token}`);
    await phone.nextState();
    phone.send({ type: "quiz.theme", theme: "nye" });
    expect(await phone.next()).toMatchObject({ type: "error", code: "forbidden" });
    expect(await publicTheme(code)).toBe("classic");
  });

  it("animation setting: defaults to Full, reaches the TV, and is the quiz master's alone", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const tv = await openSocket(code, "role=tv");
    expect((await tv.nextState()).quiz.motion).toBe("full");
    await Promise.all([admin.drain(), tv.drain()]);

    admin.send({ type: "quiz.motion", motion: "calm" });
    expect((await admin.nextState()).quiz.motion).toBe("calm");
    expect((await tv.nextState()).quiz.motion).toBe("calm");

    admin.send({ type: "quiz.motion", motion: "wild" });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Unknown animation setting" });
    expect((await admin.latestState()).quiz.motion).toBe("calm");

    tv.send({ type: "quiz.motion", motion: "off" });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
    const tv2 = await openSocket(code, "role=tv");
    expect((await tv2.nextState()).quiz.motion).toBe("calm");
  });

  it("mascot: off by default, switched by the quiz master, shown to the TV", async () => {
    const code = await createQuiz();
    const admin = await adminSocket(code);
    const tv = await openSocket(code, "role=tv");
    expect((await tv.nextState()).quiz.mascot).toBe(false);
    await Promise.all([admin.drain(), tv.drain()]);

    admin.send({ type: "quiz.mascot", on: true });
    expect((await admin.nextState()).quiz.mascot).toBe(true);
    expect((await tv.nextState()).quiz.mascot).toBe(true);

    admin.send({ type: "quiz.mascot", on: "yes" as unknown as boolean });
    expect(await admin.nextOf("error")).toMatchObject({ message: "Mascot must be on or off" });

    tv.send({ type: "quiz.mascot", on: false });
    expect(await tv.next()).toMatchObject({ type: "error", code: "forbidden" });
    const tv2 = await openSocket(code, "role=tv");
    expect((await tv2.nextState()).quiz.mascot).toBe(true);
  });
});
