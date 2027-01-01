import { EXAMS, type Term } from "@/lib/reports";

export type Search = Record<string, string | undefined>;
export const KINDS = [["attendance", "Monthly attendance"], ["exam", "AT1, AT2 and model marks"], ["university", "University results"], ["placement", "Placement and activities"], ["advice", "Mentoring records"], ["circular", "Circular and minutes"]] as const;

export function readQuery(search: Search) {
  const now = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(search.month ?? "") ? search.month! : now.slice(0, 7);
  return {
    kind: KINDS.find(([k]) => k === search.kind)?.[0] ?? "attendance",
    month, today: now,
    date: /^\d{4}-\d{2}-\d{2}$/.test(search.date ?? "") ? search.date! : "",
    year: [1, 2, 3, 4].includes(Number(search.year)) ? Number(search.year) : 0,
    term: (search.term === "even" ? "even" : "odd") as Term,
    exam: EXAMS.find(([code]) => code === search.exam)?.[0] ?? "AT1",
    subjects: (search.subjects ?? "").split(",").map((s) => s.trim()).filter(Boolean).slice(0, 12),
  };
}
