import { DEFAULT_THEME } from "../shared/themes";
import { IMAGE, normaliseQuizCode, QUIZ_CODE_PATTERN, type ImageVariant } from "../shared/protocol";
import { BACKUP_TAIL, backupHead, backupPicture, parseRestore, RESTORE_MAX_BYTES } from "./backup";
import type { ImageSlot, ImageUpload } from "./images";
import { bearerToken, issueAdminToken, issueDeviceToken, safeEqual, verifyAdminToken, verifyDeviceToken } from "./auth";
import type { Env } from "./env";
import { ROLE_HEADER, TEAM_TOKEN_HEADER, TV_AUTH_HEADER, TV_KEY_HEADER } from "./quiz-room";
import type { QuizListing } from "./registry";

export { QuizRoom } from "./quiz-room";
export { Registry } from "./registry";

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { "Content-Type": "application/json", "Cache-Control": "no-store" },
  });

const error = (status: number, code: string, message: string) => json({ error: { code, message } }, status);

function registry(env: Env) {
  return env.REGISTRY.get(env.REGISTRY.idFromName("registry"));
}

function room(env: Env, code: string) {
  return env.QUIZ_ROOM.get(env.QUIZ_ROOM.idFromName(code));
}

async function isAdmin(request: Request, env: Env, token?: string | null): Promise<boolean> {
  if (!env.ADMIN_PIN) return false;
  return verifyAdminToken(env.ADMIN_PIN, token ?? bearerToken(request));
}

function clientIp(request: Request): string {
  return request.headers.get("CF-Connecting-IP") ?? "";
}

/** Public lookup of a quiz by the code in a URL: wrong codes are throttled per address. */
async function findQuiz(request: Request, env: Env, rawCode: string): Promise<QuizListing | Response> {
  const code = normaliseQuizCode(decodeURIComponent(rawCode));
  if (!QUIZ_CODE_PATTERN.test(code)) return error(404, "no_quiz", "No quiz with that code");
  const quiz = await registry(env).lookupQuiz(code, clientIp(request));
  if (quiz === "throttled") return error(429, "too_many_attempts", "Too many wrong codes. Try again in 10 minutes.");
  return quiz ?? error(404, "no_quiz", "No quiz with that code");
}

async function readJson<T>(request: Request): Promise<T | null> {
  try {
    return (await request.json()) as T;
  } catch {
    return null;
  }
}

function joinStatus(code: string): number {
  if (code === "name_taken") return 409;
  if (code === "bad_key" || code === "joining_closed" || code === "finished" || code === "quiz_full") return 403;
  if (code === "too_many_requests") return 429;
  if (code === "no_quiz") return 404;
  return 400;
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname;

    // ---- admin login ----
    if (path === "/api/admin/login" && request.method === "POST") {
      if (!env.ADMIN_PIN) return error(503, "no_pin", "ADMIN_PIN is not configured on the server");
      const reg = registry(env);
      const body = await readJson<{ pin?: unknown; device?: unknown }>(request);
      // A browser that has signed in before is throttled on its own, so others' guesses can't lock it out.
      const trusted = await verifyDeviceToken(env.ADMIN_PIN, body?.device);
      const ip = trusted ? `device:${String(body!.device).slice(-16)}` : clientIp(request);
      if (!(await reg.loginAllowed(ip, undefined, trusted))) {
        return error(429, "too_many_attempts", "Too many wrong PINs. Try again in 10 minutes.");
      }
      const pin = typeof body?.pin === "string" ? body.pin : "";
      if (!(await safeEqual(pin, env.ADMIN_PIN))) {
        await reg.recordLoginFailure(ip);
        return error(401, "wrong_pin", "Wrong PIN");
      }
      await reg.clearLoginFailures(ip);
      return json({ token: await issueAdminToken(env.ADMIN_PIN), device: await issueDeviceToken(env.ADMIN_PIN) });
    }

    // ---- quizzes ----
    if (path === "/api/quizzes") {
      if (!(await isAdmin(request, env))) return error(401, "unauthorised", "Admin login required");
      if (request.method === "GET") return json({ quizzes: await registry(env).listQuizzes() });
      if (request.method === "POST") {
        const body = await readJson<{ title?: unknown }>(request);
        const title = typeof body?.title === "string" ? body.title.trim().slice(0, 80) : "";
        if (!title) return error(400, "bad_title", "Give the quiz a title");
        const listing = await registry(env).createQuiz(title);
        await room(env, listing.code).init(listing.code, listing.title);
        return json({ quiz: listing }, 201);
      }
      return error(405, "method", "Method not allowed");
    }

    // Duplicate: a new quiz with this one's setup (e.g. for a test run), and no teams, answers or scores.
    const duplicateMatch = path.match(/^\/api\/quizzes\/([^/]+)\/duplicate$/);
    if (duplicateMatch && request.method === "POST") {
      if (!(await isAdmin(request, env))) return error(401, "unauthorised", "Admin login required");
      const code = normaliseQuizCode(decodeURIComponent(duplicateMatch[1]!));
      const original = QUIZ_CODE_PATTERN.test(code) ? await registry(env).getQuiz(code) : null;
      if (!original) return error(404, "no_quiz", "No quiz with that code");
      const source = room(env, code);
      const setup = await source.readSetup();
      if (!setup) return error(404, "no_quiz", "No quiz with that code");
      const body = await readJson<{ title?: unknown }>(request);
      const asked = typeof body?.title === "string" ? body.title.trim() : "";
      const title = (asked || `TEST – ${original.title}`).slice(0, 80);
      const listing = await registry(env).createQuiz(title);
      const target = room(env, listing.code);
      await target.init(listing.code, listing.title);
      const err = await target.writeSetup(setup);
      if (err) return error(400, "rejected", err);
      for (const ref of setup.pictures) {
        const variants = await source.readPicture(ref);
        if (variants.length) await target.writePicture(ref, variants);
      }
      return json({ quiz: listing }, 201);
    }

    // Backup: the whole quiz as one file for the quiz master's computer (it holds the answers, so admin only).
    // Streamed a picture at a time. Only reads the quiz.
    const backupMatch = path.match(/^\/api\/quizzes\/([^/]+)\/backup$/);
    if (backupMatch && request.method === "GET") {
      if (!(await isAdmin(request, env))) return error(401, "unauthorised", "Admin login required");
      const code = normaliseQuizCode(decodeURIComponent(backupMatch[1]!));
      const listing = QUIZ_CODE_PATTERN.test(code) ? await registry(env).getQuiz(code) : null;
      if (!listing) return error(404, "no_quiz", "No quiz with that code");
      const source = room(env, code);
      const setup = await source.readSetup();
      const results = await source.readResults();
      if (!setup || !results) return error(404, "no_quiz", "No quiz with that code");
      const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
      const out = writable.getWriter();
      const enc = new TextEncoder();
      ctx.waitUntil(
        (async () => {
          try {
            await out.write(enc.encode(backupHead(listing, setup, results)));
            let first = true;
            for (const ref of setup.pictures) {
              const variants = await source.readPicture(ref);
              if (!variants.length) continue;
              await out.write(enc.encode(backupPicture(ref, variants, first)));
              first = false;
            }
            await out.write(enc.encode(BACKUP_TAIL));
            await out.close();
          } catch (e) {
            // A cut-off file won't parse, so it can't be restored by mistake.
            console.error("backup failed", e);
            await out.abort(e).catch(() => {});
          }
        })(),
      );
      return new Response(readable, {
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "Content-Disposition": `attachment; filename="quiz-${code}-backup.json"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // Restore: a new quiz (own code, keys and picture keys) from a backup file's setup. The browser
    // sends the file without its pictures, then uploads each picture through the ordinary upload.
    if (path === "/api/quizzes/restore" && request.method === "POST") {
      if (!(await isAdmin(request, env))) return error(401, "unauthorised", "Admin login required");
      if (Number(request.headers.get("Content-Length") ?? 0) > RESTORE_MAX_BYTES) {
        return error(413, "too_large", "That file is too large to be a quiz backup");
      }
      const text = await request.text();
      if (text.length > RESTORE_MAX_BYTES) return error(413, "too_large", "That file is too large to be a quiz backup");
      let body: unknown;
      try {
        body = JSON.parse(text);
      } catch {
        return error(400, "bad_backup", "That isn't a quiz backup file");
      }
      const parsed = parseRestore(body);
      if (typeof parsed === "string") return error(400, "bad_backup", parsed);
      const title = `${(parsed.title || "Quiz").slice(0, 69)} (restored)`;
      const listing = await registry(env).createQuiz(title);
      const target = room(env, listing.code);
      await target.init(listing.code, listing.title);
      const err = await target.writeSetup(parsed.setup);
      if (err) return error(400, "rejected", err);
      return json({ quiz: listing, questions: await target.questionIds() }, 201);
    }

    const quizMatch = path.match(/^\/api\/quizzes\/([^/]+)$/);
    if (quizMatch && request.method === "GET") {
      // Public: lets the join page check a code exists before asking for a team name.
      const quiz = await findQuiz(request, env, quizMatch[1]!);
      if (quiz instanceof Response) return quiz;
      const theme = (await room(env, quiz.code).publicTheme()) ?? DEFAULT_THEME;
      return json({ quiz: { code: quiz.code, title: quiz.title, theme } });
    }

    const teamsMatch = path.match(/^\/api\/quizzes\/([^/]+)\/teams$/);
    if (teamsMatch && request.method === "POST") {
      // Straight in, but only with the key from the TV's QR code.
      const quiz = await findQuiz(request, env, teamsMatch[1]!);
      if (quiz instanceof Response) return quiz;
      const body = await readJson<{ name?: unknown; key?: unknown }>(request);
      const result = await room(env, quiz.code).joinTeam(typeof body?.name === "string" ? body.name : "", body?.key);
      if (!result.ok) return error(joinStatus(result.code), result.code, result.message);
      return json({ team: { id: result.teamId, name: result.name }, token: result.token }, 201);
    }

    // ---- asking to join without the QR code ----
    const requestsMatch = path.match(/^\/api\/quizzes\/([^/]+)\/requests$/);
    if (requestsMatch && request.method === "POST") {
      const quiz = await findQuiz(request, env, requestsMatch[1]!);
      if (quiz instanceof Response) return quiz;
      const body = await readJson<{ name?: unknown }>(request);
      const result = await room(env, quiz.code).requestJoin(typeof body?.name === "string" ? body.name : "", clientIp(request));
      if (!result.ok) return error(joinStatus(result.code), result.code, result.message);
      return json({ request: { id: result.id, name: result.name }, secret: result.secret }, 202);
    }

    const requestMatch = path.match(/^\/api\/quizzes\/([^/]+)\/requests\/([^/]+)$/);
    if (requestMatch && request.method === "GET") {
      const quiz = await findQuiz(request, env, requestMatch[1]!);
      if (quiz instanceof Response) return quiz;
      const r = await room(env, quiz.code).requestStatus(decodeURIComponent(requestMatch[2]!), bearerToken(request) ?? "");
      if (r.status === "approved") {
        return json({ status: r.status, team: { id: r.teamId, name: r.name }, token: r.token });
      }
      return json({ status: r.status });
    }

    const rejoinMatch = path.match(/^\/api\/quizzes\/([^/]+)\/rejoin$/);
    if (rejoinMatch && request.method === "POST") {
      const quiz = await findQuiz(request, env, rejoinMatch[1]!);
      if (quiz instanceof Response) return quiz;
      const body = await readJson<{ rejoinCode?: unknown }>(request);
      const result = await room(env, quiz.code).rejoinTeam(typeof body?.rejoinCode === "string" ? body.rejoinCode : "");
      if (!result.ok) return error(result.code === "too_many_attempts" ? 429 : 400, result.code, result.message);
      return json({ team: { id: result.teamId, name: result.name }, token: result.token });
    }

    // ---- pictures ----
    const imageMatch = path.match(/^\/api\/quizzes\/([^/]+)\/images\/([^/]+)\/(tv|thumb)$/);
    if (imageMatch && request.method === "GET") {
      // Anyone with the key: keys are random. Question pictures' keys go out once the round is opened;
      // answer pictures' only to the TV, once that answer is on screen.
      const code = normaliseQuizCode(decodeURIComponent(imageMatch[1]!));
      if (!QUIZ_CODE_PATTERN.test(code)) return error(404, "not_found", "Not found");
      const img = await room(env, code).getImage(imageMatch[2]!, imageMatch[3] as ImageVariant);
      if (!img) return error(404, "not_found", "Not found");
      return new Response(img.bytes, {
        headers: {
          "Content-Type": img.mime,
          // A replaced picture gets a new key, so these never change.
          "Cache-Control": "private, max-age=86400, immutable",
          "X-Content-Type-Options": "nosniff",
        },
      });
    }

    // .../image is the picture-round picture; .../answer-image is shown with the answer (any round).
    const uploadMatch = path.match(/^\/api\/quizzes\/([^/]+)\/questions\/(\d+)\/(image|answer-image)$/);
    if (uploadMatch && (request.method === "PUT" || request.method === "DELETE")) {
      if (!(await isAdmin(request, env))) return error(401, "unauthorised", "Admin login required");
      const code = normaliseQuizCode(decodeURIComponent(uploadMatch[1]!));
      if (!QUIZ_CODE_PATTERN.test(code) || !(await registry(env).getQuiz(code))) {
        return error(404, "no_quiz", "No quiz with that code");
      }
      const questionId = Number(uploadMatch[2]);
      const slot: ImageSlot = uploadMatch[3] === "answer-image" ? "answer" : "question";
      if (request.method === "DELETE") {
        const err = await room(env, code).deleteImage(questionId, slot);
        return err ? error(400, "rejected", err) : json({ ok: true });
      }
      const length = Number(request.headers.get("Content-Length") ?? 0);
      if (length > IMAGE.tvMaxBytes + IMAGE.thumbMaxBytes + 10_000) return error(413, "too_large", "Picture is too large");
      let form: FormData;
      try {
        form = await request.formData();
      } catch {
        return error(400, "bad_upload", "Upload was not understood");
      }
      const part = async (name: string): Promise<ImageUpload | null> => {
        const file = form.get(name);
        if (!file || typeof file === "string") return null;
        return {
          mime: file.type,
          bytes: await file.arrayBuffer(),
          width: Number(form.get(`${name}Width`)),
          height: Number(form.get(`${name}Height`)),
        };
      };
      const tv = await part("tv");
      const thumb = await part("thumb");
      if (!tv || !thumb) return error(400, "bad_upload", "Upload needs a picture and a thumbnail");
      const result = await room(env, code).putImage(questionId, tv, thumb, slot);
      return result.ok ? json({ key: result.key }, 201) : error(400, "rejected", result.error);
    }

    // ---- CSV export ----
    const exportMatch = path.match(/^\/api\/quizzes\/([^/]+)\/export\/(answers|scores)\.csv$/);
    if (exportMatch && request.method === "GET") {
      if (!(await isAdmin(request, env))) return error(401, "unauthorised", "Admin login required");
      const code = normaliseQuizCode(decodeURIComponent(exportMatch[1]!));
      if (!QUIZ_CODE_PATTERN.test(code) || !(await registry(env).getQuiz(code))) {
        return error(404, "no_quiz", "No quiz with that code");
      }
      const body = await room(env, code).exportCsv(exportMatch[2] as "answers" | "scores");
      if (body === null) return error(404, "no_quiz", "No quiz with that code");
      return new Response(body, {
        headers: {
          "Content-Type": "text/csv; charset=utf-8",
          "Content-Disposition": `attachment; filename="quiz-${code}-${exportMatch[2]}.csv"`,
          "Cache-Control": "no-store",
        },
      });
    }

    // ---- WebSocket into a quiz room ----
    const wsMatch = path.match(/^\/ws\/([^/]+)$/);
    if (wsMatch) {
      if (request.headers.get("Upgrade") !== "websocket") {
        return error(426, "upgrade", "Expected a WebSocket upgrade");
      }
      const quiz = await findQuiz(request, env, wsMatch[1]!);
      if (quiz instanceof Response) return quiz;
      const code = quiz.code;
      const role = url.searchParams.get("role");
      const token = url.searchParams.get("token");
      const headers = new Headers(request.headers);
      headers.delete(ROLE_HEADER);
      headers.delete(TEAM_TOKEN_HEADER);
      headers.delete(TV_AUTH_HEADER);
      headers.delete(TV_KEY_HEADER);

      if (role === "admin") {
        if (!(await isAdmin(request, env, token))) return error(401, "unauthorised", "Admin login required");
      } else if (role === "team") {
        if (!token) return error(401, "unauthorised", "Team token required");
        headers.set(TEAM_TOKEN_HEADER, token);
      } else if (role === "tv") {
        // The TV view shows the join QR code, so it needs the quiz's TV key or an admin login.
        if (token && (await isAdmin(request, env, token))) headers.set(TV_AUTH_HEADER, "admin");
        else headers.set(TV_KEY_HEADER, url.searchParams.get("key") ?? "");
      } else {
        return error(400, "bad_role", "role must be tv, team or admin");
      }
      headers.set(ROLE_HEADER, role);
      return room(env, code).fetch(new Request(request.url, { headers }));
    }

    if (path.startsWith("/api/") || path.startsWith("/ws/")) {
      return error(404, "not_found", "Not found");
    }
    return env.ASSETS.fetch(request);
  },
} satisfies ExportedHandler<Env>;
