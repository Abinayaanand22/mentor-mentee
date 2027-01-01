import { UserError } from "./access";

// Reads a department's "result analysis" workbook: one sheet with a column of marks per subject.

type Sheet = string[][];
const tidy = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const ROLL = ["register number", "register no", "reg no", "roll number", "roll no"];
const NAME = ["name of the student", "student name", "name"];
const NOT_SUBJECTS = ["", "s no", "sl no", "no of sub pass", "total", "average", "result", "rank", "remarks"];
const ROMAN = ["I", "II", "III", "IV", "V", "VI", "VII", "VIII"];

/** Returns one marks row per student per subject, or null when no sheet has this layout. */
export function readAnalysis(sheets: Sheet[]) {
  for (const sheet of sheets) {
    const at = sheet.slice(0, 15).findIndex((row) => row.some((c) => ROLL.includes(tidy(c))) && row.some((c) => NAME.includes(tidy(c))));
    if (at < 0) continue;
    const header = sheet[at];
    const roll = header.findIndex((c) => ROLL.includes(tidy(c)));
    const name = header.findIndex((c) => NAME.includes(tidy(c)));
    const subjects = header.map((title, column) => ({ title, column })).filter(({ title, column }) => column !== roll && column !== name && !NOT_SUBJECTS.includes(tidy(title)));
    // One subject alone is a single-subject list, not the combined sheet.
    if (subjects.length < 2) continue;
    const titles = sheet.slice(0, at).flat().join(" \n ");
    // Ordinary import files also have roll number and name columns; only a result sheet has this title.
    if (!/RESULT ANALYSIS/i.test(titles)) continue;
    const semester = ROMAN.indexOf(/\b(VIII|VII|VI|V|IV|III|II|I)\s*SEM/i.exec(titles)?.[1].toUpperCase() ?? "") + 1;
    const exam = /\b([A-Z]+ ?\d|MODEL(?: EXAM(?:INATION)?)?)\s+RESULT ANALYSIS/i.exec(titles)?.[1].toUpperCase().replace(/^MODEL.*/, "MODEL");
    if (!semester || !exam) throw new UserError('Add the semester (for example "VII SEM") and the exam (for example "AT2 RESULT ANALYSIS") above the column names.');
    // The student list ends where the summary (totals and pass percentages) begins.
    return sheet.slice(at + 1).flatMap((row, i) => !/^[A-Z0-9/-]*\d[A-Z0-9/-]*$/i.test(row[roll] ?? "") || !row[name] ? [] : subjects.flatMap(({ title, column }) => {
      const score = row[column] ?? "";
      if (!score) return [];
      const parts = /^([A-Z]{2,5}\d{2,5})\s+(.+)$/i.exec(title.trim());
      return [{ line: at + i + 2, data: { roll_no: row[roll], name: row[name], subject_code: parts?.[1] ?? title.trim(), subject_name: parts?.[2] ?? title.trim(), semester: String(semester), exam, score, max: "100" } }];
    }));
  }
  return null;
}
