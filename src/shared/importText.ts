<<<<<<< HEAD
import { cleanScenario, formatWine, isValidMaxMarks, LIMITS, WINE_DEFAULT_MARKS, WINE_FIELDS, type RoundType } from "./protocol";
=======
import { formatWine, isValidMaxMarks, LIMITS, WINE_DEFAULT_MARKS, WINE_FIELDS, type RoundType } from "./protocol";
>>>>>>> origin/main

/** A round as written in the import box, before it is sent to the quiz. */
export interface ImportRound {
  roundType: RoundType;
  title: string;
  /** Scenario rounds only. */
  scenario?: string;
  questions: { text: string; expectedAnswer: string; maxMarks: number }[];
}

export const IMPORT_EXAMPLE = `Round: News of the year
Who won the Women's Rugby World Cup? | England | 1
Which two companies hit $3 trillion before Apple? | Nvidia and Microsoft | 2

Picture round: Pictures
Name the film | The Truman Show | 1

Wine round: Wine tasting
<<<<<<< HEAD
Red | Merlot | France | 2019 | Bordeaux | 5

Scenario round: Champagne tower
Scenario: You're building a pyramid of coupes for 60 guests. Each coupe holds 150 ml.
How many levels does the smallest tower have? | 7 | 1
How many coupes is that? | 84 | 1`;
=======
Red | Merlot | France | 2019 | Bordeaux | 5`;
>>>>>>> origin/main

/**
 * Parses the import box. One round per "Round: title" (or "Picture round: title") line, then one
 * question per line as "question | answer | marks". Marks are optional (default 1). A "Wine round:"
 * takes one wine per line as "colour | grape | country | year | region | marks" (marks optional,
<<<<<<< HEAD
 * default 5), and names the wines "Wine 1", "Wine 2"... A "Scenario round:" takes its scenario from
 * "Scenario: …" lines (several make paragraphs) before its questions. Blank lines and lines starting
 * with # are ignored.
=======
 * default 5), and names the wines "Wine 1", "Wine 2"... Blank lines and lines starting with # are ignored.
>>>>>>> origin/main
 */
export function parseImport(input: string): { rounds: ImportRound[]; errors: string[] } {
  const rounds: ImportRound[] = [];
  const errors: string[] = [];
  input.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    const at = `Line ${i + 1}`;
    if (!line || line.startsWith("#")) return;
<<<<<<< HEAD
    const header = line.match(/^(picture\s+round|wine\s+round|scenario\s+round|round)\s*:\s*(.*)$/i);
    if (header) {
      if (rounds.length >= LIMITS.maxRounds) return errors.push(`${at}: a quiz can have at most ${LIMITS.maxRounds} rounds`);
      rounds.push({
        roundType: /^picture/i.test(header[1]!) ? "picture" : /^wine/i.test(header[1]!) ? "wine" : /^scenario/i.test(header[1]!) ? "scenario" : "standard",
=======
    const header = line.match(/^(picture\s+round|wine\s+round|round)\s*:\s*(.*)$/i);
    if (header) {
      if (rounds.length >= LIMITS.maxRounds) return errors.push(`${at}: a quiz can have at most ${LIMITS.maxRounds} rounds`);
      rounds.push({
        roundType: /^picture/i.test(header[1]!) ? "picture" : /^wine/i.test(header[1]!) ? "wine" : "standard",
>>>>>>> origin/main
        title: header[2]!.trim().slice(0, LIMITS.roundTitle),
        questions: [],
      });
      if (rounds.at(-1)!.roundType === "scenario") rounds.at(-1)!.scenario = "";
      return;
    }
    const current = rounds.at(-1);
    if (!current) return errors.push(`${at}: start with a "Round: title" line`);
<<<<<<< HEAD
    const scenario = line.match(/^scenario\s*:\s*(.*)$/i);
    if (scenario) {
      if (current.roundType !== "scenario") return errors.push(`${at}: "Scenario:" lines go in a "Scenario round: title" round`);
      if (current.questions.length) return errors.push(`${at}: put the scenario before the round's questions`);
      current.scenario = cleanScenario([current.scenario, scenario[1]].filter(Boolean).join("\n\n")) ?? "";
      return;
    }
=======
>>>>>>> origin/main
    if (current.roundType === "wine") {
      const parts = line.split("|").map((s) => s.trim());
      if (parts.length < WINE_FIELDS.length || parts.length > WINE_FIELDS.length + 1) {
        return errors.push(`${at}: a wine needs colour | grape | country | year | region (then marks, if not ${WINE_DEFAULT_MARKS})`);
      }
      const marksRaw = parts[WINE_FIELDS.length];
      const marks = marksRaw ? Number(marksRaw.replace("½", ".5").replace(/^\./, "0.")) : WINE_DEFAULT_MARKS;
      if (!isValidMaxMarks(marks)) return errors.push(`${at}: marks must be ½ to ${LIMITS.maxMarks}, in steps of ½`);
      if (current.questions.length >= LIMITS.maxQuestionsPerRound) {
        return errors.push(`${at}: a round can have at most ${LIMITS.maxQuestionsPerRound} questions`);
      }
      current.questions.push({
        text: `Wine ${current.questions.length + 1}`,
        expectedAnswer: formatWine(parts.slice(0, WINE_FIELDS.length)),
        maxMarks: marks,
      });
      return;
    }
    const [text = "", answer = "", marksRaw, ...extra] = line.split("|").map((s) => s.trim());
    if (extra.length) return errors.push(`${at}: too many | separators`);
    if (!text && current.roundType !== "picture") return errors.push(`${at}: question text is missing`);
    const marks = marksRaw ? Number(marksRaw.replace("½", ".5").replace(/^\./, "0.")) : 1;
    if (!isValidMaxMarks(marks)) return errors.push(`${at}: marks must be ½ to ${LIMITS.maxMarks}, in steps of ½`);
    if (current.questions.length >= LIMITS.maxQuestionsPerRound) {
      return errors.push(`${at}: a round can have at most ${LIMITS.maxQuestionsPerRound} questions`);
    }
    current.questions.push({
      text: text.slice(0, LIMITS.questionText),
      expectedAnswer: answer.slice(0, LIMITS.expectedAnswer),
      maxMarks: marks,
    });
  });
  rounds.forEach((r, i) => {
    if (!r.questions.length) errors.push(`Round ${i + 1}${r.title ? ` (${r.title})` : ""} has no questions`);
    if (r.roundType === "scenario" && !r.scenario) errors.push(`Round ${i + 1}${r.title ? ` (${r.title})` : ""} needs a "Scenario: …" line`);
  });
  return { rounds, errors };
}
