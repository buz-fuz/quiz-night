// Schema for each quiz's own SQLite database (inside its QuizRoom Durable Object).
// Append new migrations to the end; never edit one that has shipped.

import type { RoundType } from "../shared/protocol";

export const MIGRATIONS: string[] = [
  /* 1: initial schema */ `
  CREATE TABLE quiz (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    code TEXT NOT NULL,
    title TEXT NOT NULL,
    phase TEXT NOT NULL DEFAULT 'setup'
      CHECK (phase IN ('setup','lobby','asking','answers','finished')),
    current_round_id INTEGER,
    current_question_id INTEGER,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE round (
    id INTEGER PRIMARY KEY,
    number INTEGER NOT NULL UNIQUE,
    title TEXT NOT NULL DEFAULT '',
    type TEXT NOT NULL DEFAULT 'standard' CHECK (type IN ('standard','picture')),
    status TEXT NOT NULL DEFAULT 'pending'
      CHECK (status IN ('pending','open','locked','revealing','done')),
    tv_layout TEXT NOT NULL DEFAULT 'grid' CHECK (tv_layout IN ('grid','single','cycle'))
  );
  CREATE TABLE question (
    id INTEGER PRIMARY KEY,
    round_id INTEGER NOT NULL REFERENCES round(id) ON DELETE CASCADE,
    number INTEGER NOT NULL,
    text TEXT NOT NULL DEFAULT '',
    expected_answer TEXT NOT NULL DEFAULT '',
    max_marks REAL NOT NULL DEFAULT 1 CHECK (max_marks > 0 AND max_marks * 2 = CAST(max_marks * 2 AS INTEGER)),
    UNIQUE (round_id, number)
  );
  CREATE TABLE image (
    id INTEGER PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
    variant TEXT NOT NULL CHECK (variant IN ('tv','thumb')),
    mime TEXT NOT NULL,
    bytes BLOB NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    UNIQUE (question_id, variant)
  );
  CREATE TABLE team (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL UNIQUE,
    token TEXT NOT NULL UNIQUE,
    rejoin_code TEXT,
    created_at INTEGER NOT NULL
  );
  CREATE TABLE answer (
    id INTEGER PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
    question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
    text TEXT NOT NULL DEFAULT '',
    updated_at INTEGER NOT NULL,
    marks_awarded REAL,
    hidden_on_tv INTEGER NOT NULL DEFAULT 0,
    UNIQUE (team_id, question_id)
  );
  CREATE TABLE deduction (
    id INTEGER PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
    question_id INTEGER REFERENCES question(id) ON DELETE SET NULL,
    points REAL NOT NULL CHECK (points > 0),
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  CREATE TABLE adjustment (
    id INTEGER PRIMARY KEY,
    team_id TEXT NOT NULL REFERENCES team(id) ON DELETE CASCADE,
    points REAL NOT NULL,
    reason TEXT NOT NULL DEFAULT '',
    created_at INTEGER NOT NULL
  );
  `,
  /* 2: rejoin codes expire; throttle guessing */ `
  ALTER TABLE team ADD COLUMN rejoin_expires_at INTEGER;
  CREATE TABLE rejoin_failure (at INTEGER NOT NULL);
  `,
  /* 3: leaving the quiz page during a round */ `
  CREATE TABLE absence (
    id INTEGER PRIMARY KEY,
    team_id TEXT NOT NULL,
    round_id INTEGER NOT NULL,
    started_at INTEGER NOT NULL,
    ended_at INTEGER,
    source TEXT NOT NULL CHECK (source IN ('hidden','disconnected'))
  );
  CREATE INDEX absence_team ON absence (team_id, ended_at);
  `,
  /* 4: pictures are fetched by an unguessable key; TV picture position */ `
  ALTER TABLE image ADD COLUMN key TEXT NOT NULL DEFAULT '';
  ALTER TABLE image ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX image_key ON image (key);
  ALTER TABLE quiz ADD COLUMN tv_picture INTEGER NOT NULL DEFAULT 0;
  `,
  /* 5: answers phase */ `
  ALTER TABLE question ADD COLUMN revealed_at INTEGER;
  ALTER TABLE quiz ADD COLUMN show_correct INTEGER NOT NULL DEFAULT 0;
  CREATE INDEX deduction_team ON deduction (team_id);
  `,
  /* 6: scoreboards */ `
  ALTER TABLE quiz ADD COLUMN tv_scoreboard TEXT CHECK (tv_scoreboard IN ('total','round','final'));
  ALTER TABLE quiz ADD COLUMN scoreboard_round_id INTEGER;
  ALTER TABLE quiz ADD COLUMN final_revealed INTEGER NOT NULL DEFAULT 0;
  `,
  /* 7: themes */ `
  ALTER TABLE quiz ADD COLUMN theme TEXT NOT NULL DEFAULT 'classic';
  `,
  /* 8: TV animation setting */ `
  ALTER TABLE quiz ADD COLUMN motion TEXT NOT NULL DEFAULT 'full';
  `,
  /* 9: answers follow the order rounds were asked in */ `
  ALTER TABLE round ADD COLUMN opened_at INTEGER;
  `,
  /* 10: running the night step by step: questions put on screen, round divider slides */ `
  ALTER TABLE question ADD COLUMN shown_at INTEGER;
  ALTER TABLE quiz ADD COLUMN divider_round_id INTEGER;
  `,
  /* 11: joining needs the QR code's key or the quiz master's say-so; the TV needs its own key */ `
  ALTER TABLE quiz ADD COLUMN join_key TEXT;
  ALTER TABLE quiz ADD COLUMN tv_key TEXT;
  ALTER TABLE quiz ADD COLUMN joining_open INTEGER NOT NULL DEFAULT 1;
  CREATE TABLE join_request (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    name_key TEXT NOT NULL,
    secret TEXT NOT NULL,
    ip TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','declined')),
    team_id TEXT,
    created_at INTEGER NOT NULL
  );
  `,
  /* 12: quiz master can put the join QR code on the TV over anything */ `
  ALTER TABLE quiz ADD COLUMN tv_qr INTEGER NOT NULL DEFAULT 0;
  `,
  /* 13: answer pictures (e.g. the bottle in a wine tasting), shown on the TV with the correct answer */ `
  CREATE TABLE answer_image (
    id INTEGER PRIMARY KEY,
    question_id INTEGER NOT NULL REFERENCES question(id) ON DELETE CASCADE,
    variant TEXT NOT NULL CHECK (variant IN ('tv','thumb')),
    mime TEXT NOT NULL,
    bytes BLOB NOT NULL,
    width INTEGER NOT NULL,
    height INTEGER NOT NULL,
    key TEXT NOT NULL,
    created_at INTEGER NOT NULL,
    UNIQUE (question_id, variant)
  );
  CREATE INDEX answer_image_key ON answer_image (key);
  `,
  /* 14: a picture round can stay open on the TV while the other rounds are asked */ `
  ALTER TABLE round ADD COLUMN keep_on_tv INTEGER NOT NULL DEFAULT 0;
  `,
  /* 15: a phone a team has moved off is told so, rather than offered to join as a new team */ `
  CREATE TABLE moved_token (
    token TEXT PRIMARY KEY,
    team_id TEXT NOT NULL
  );
  `,
  /* 16: a nearest-number tie-breaker question, put to the teams tied for 1st before the winner is revealed */ `
  ALTER TABLE quiz ADD COLUMN tiebreak_text TEXT NOT NULL DEFAULT '';
  ALTER TABLE quiz ADD COLUMN tiebreak_answer REAL;
  ALTER TABLE quiz ADD COLUMN tiebreak_status TEXT NOT NULL DEFAULT 'none'
    CHECK (tiebreak_status IN ('none','open','locked','revealed','done'));
  CREATE TABLE tiebreak_entry (
    team_id TEXT PRIMARY KEY REFERENCES team(id) ON DELETE CASCADE,
    guess REAL,
    updated_at INTEGER
  );
  `,
  /* 17: quiz master can put a "how this quiz works" diagram on the TV over anything */ `
  ALTER TABLE quiz ADD COLUMN tv_explainer INTEGER NOT NULL DEFAULT 0;
  `,
  /* 18: each team has an emoji, shown beside its name on the phones and the TV */ `
  ALTER TABLE team ADD COLUMN emoji TEXT NOT NULL DEFAULT '';
  `,
  /* 19: the 3D quiz host in the corner of the TV and phones (off until the quiz master turns it on) */ `
  ALTER TABLE quiz ADD COLUMN mascot INTEGER NOT NULL DEFAULT 0;
  `,
  /* 20: wine rounds. round.type's CHECK predates them and SQLite can't change it in place (rebuilding
     the table would cascade-delete the questions), so a wine round is stored as type 'standard' with
     wine = 1. Read it with roundTypeSql(). */ `
  ALTER TABLE round ADD COLUMN wine INTEGER NOT NULL DEFAULT 0;
  `,
  /* 21: scenario rounds: a short story the round's questions are all about. Stored, like a wine round,
     as type 'standard', with the scenario text set (NULL for every other round). */ `
  ALTER TABLE round ADD COLUMN scenario TEXT;
  `,
  /* 22: several picture rounds kept on the TV take turns. Which one is up and since when (for the
     automatic swap), whether the quiz master has held it there, and each round's place in its
     pictures while another has the TV. */ `
  ALTER TABLE quiz ADD COLUMN tv_kept_round_id INTEGER;
  ALTER TABLE quiz ADD COLUMN tv_kept_since INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE quiz ADD COLUMN tv_kept_hold INTEGER NOT NULL DEFAULT 0;
  ALTER TABLE round ADD COLUMN tv_picture INTEGER NOT NULL DEFAULT 0;
  `,
  /* 23: stats for the end of the night. Every change to a team's answer is logged (the answer table
     keeps only the latest text), questions remember when they first went on screen (shown_at is
     cleared if one is taken off), and which stats page is on the TV (NULL = none). */ `
  CREATE TABLE answer_edit (
    id INTEGER PRIMARY KEY,
    team_id TEXT NOT NULL,
    question_id INTEGER NOT NULL,
    text TEXT NOT NULL,
    at INTEGER NOT NULL
  );
  CREATE INDEX answer_edit_answer ON answer_edit (team_id, question_id, id);
  ALTER TABLE question ADD COLUMN first_shown_at INTEGER;
  UPDATE question SET first_shown_at = shown_at;
  ALTER TABLE quiz ADD COLUMN tv_stats INTEGER;
  `,
];

/** SQL for a round's RoundType ("standard", "picture", "wine" or "scenario"), for `SELECT ${roundTypeSql("r")} AS type`. */
export function roundTypeSql(alias?: string): string {
  const p = alias ? `${alias}.` : "";
  return `CASE WHEN ${p}wine = 1 THEN 'wine' WHEN ${p}scenario IS NOT NULL THEN 'scenario' ELSE ${p}type END`;
}

/**
 * Column values that store a RoundType (see migrations 20 and 21). scenario: true means keep the
 * round's scenario text (or start it empty); false clears it.
 */
export function roundTypeColumns(type: RoundType): { type: string; wine: number; scenario: boolean } {
  if (type === "wine") return { type: "standard", wine: 1, scenario: false };
  if (type === "scenario") return { type: "standard", wine: 0, scenario: true };
  return { type, wine: 0, scenario: false };
}

export function migrate(sql: SqlStorage): void {
  sql.exec("CREATE TABLE IF NOT EXISTS _schema (version INTEGER NOT NULL)");
  const row = sql.exec<{ version: number }>("SELECT version FROM _schema").toArray()[0];
  let version = row?.version ?? 0;
  if (!row) sql.exec("INSERT INTO _schema (version) VALUES (0)");
  while (version < MIGRATIONS.length) {
    sql.exec(MIGRATIONS[version]!);
    version++;
    sql.exec("UPDATE _schema SET version = ?", version);
  }
}
