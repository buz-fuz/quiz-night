import { isValidMaxMarks, LIMITS, type RoundType } from "./protocol";

/** A round as written in the import box, before it is sent to the quiz. */
export interface ImportRound {
  roundType: RoundType;
  title: string;
  questions: { text: string; expectedAnswer: string; maxMarks: number }[];
}

export const IMPORT_EXAMPLE = `Round: News of the year
Who won the Women's Rugby World Cup? | England | 1
Which two companies hit $3 trillion before Apple? | Nvidia and Microsoft | 2

Picture round: Pictures
Name the film | The Truman Show | 1`;

/**
 * Parses the import box. One round per "Round: title" (or "Picture round: title") line, then one
 * question per line as "question | answer | marks". Marks are optional (default 1). Blank lines
 * and lines starting with # are ignored.
 */
export function parseImport(input: string): { rounds: ImportRound[]; errors: string[] } {
  const rounds: ImportRound[] = [];
  const errors: string[] = [];
  input.split(/\r?\n/).forEach((raw, i) => {
    const line = raw.trim();
    const at = `Line ${i + 1}`;
    if (!line || line.startsWith("#")) return;
    const header = line.match(/^(picture\s+round|round)\s*:\s*(.*)$/i);
    if (header) {
      if (rounds.length >= LIMITS.maxRounds) return errors.push(`${at}: a quiz can have at most ${LIMITS.maxRounds} rounds`);
      rounds.push({
        roundType: /^picture/i.test(header[1]!) ? "picture" : "standard",
        title: header[2]!.trim().slice(0, LIMITS.roundTitle),
        questions: [],
      });
      return;
    }
    const current = rounds.at(-1);
    if (!current) return errors.push(`${at}: start with a "Round: title" line`);
    const [text = "", answer = "", marksRaw, ...extra] = line.split("|").map((s) => s.trim());
    if (extra.length) return errors.push(`${at}: too many | separators`);
    if (!text && current.roundType === "standard") return errors.push(`${at}: question text is missing`);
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
  });
  return { rounds, errors };
}
