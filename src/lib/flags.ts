import { requireRole, type User } from "./access";
import { all, pool } from "./db";

// The rules for who needs help. Plain arithmetic on the records, so it works without an AI key
// and a mentor can check every line against the student's file.
const PASS = 0.5; // 50% of the maximum, as on the department's result sheets
const lowAttendance = () => Number(process.env.LOW_ATTENDANCE) || 75;

export type Flag = { id: number; name: string; roll_no: string; semester: number; reasons: string[]; weight: number; remark: number | null; approved: boolean };

/** The mentor's current mentees who have a problem in their latest semester with records, worst first. */
export async function needsAttention(user: User): Promise<Flag[]> {
  requireRole(user, "mentor");
  const students = await all<{ id: number; name: string; roll_no: string; semester: number | null }>(pool, `
    select m.id, u.name, m.roll_no, (select max(semester) from (
        select semester from marks where mentee_id = m.id union all
        select semester from attendance where mentee_id = m.id union all
        select semester from semester_results where mentee_id = m.id) r where semester <= b.semester) as semester
    from mentor_assignments ma join mentees m on m.id = ma.mentee_id join users u on u.id = m.user_id join batches b on b.id = m.batch_id
    where ma.mentor_id = $1 and ma.end_date is null and not b.graduated order by m.roll_no`, [user.id]);
  const ids = students.map((s) => s.id);
  const [marks, attendance, results, remarks] = await Promise.all([
    all<{ mentee_id: number; semester: number; exam: string; code: string; score: number | null; max_score: number }>(pool,
      "select mentee_id, semester, exam, code, score, max_score from marks m join subjects s on s.id = m.subject_id where mentee_id = any($1) order by exam, code", [ids]),
    all<{ mentee_id: number; semester: number; pct: number }>(pool,
      "select mentee_id, semester, round(100.0 * sum(attended) / sum(held), 1) as pct from attendance where mentee_id = any($1) group by mentee_id, semester", [ids]),
    all<{ mentee_id: number; semester: number; arrears: number }>(pool,
      "select mentee_id, semester, arrears from semester_results where mentee_id = any($1) order by semester desc", [ids]),
    all<{ mentee_id: number; semester: number; id: number; approved: boolean }>(pool,
      "select mentee_id, semester, id, approved_version_id is not null as approved from documents where type = 'remark' and mentee_id = any($1)", [ids]),
  ]);
  return students.flatMap(({ semester, ...student }) => {
    if (!semester) return [];
    const mine = <T extends { mentee_id: number; semester: number }>(rows: T[]) => rows.filter((r) => r.mentee_id === student.id && r.semester === semester);
    const reasons: string[] = [];
    let weight = 0;
    const exams = mine(marks);
    for (const exam of new Set(exams.map((m) => m.exam))) {
      const own = exams.filter((m) => m.exam === exam);
      const failed = own.filter((m) => m.score !== null && m.score < m.max_score * PASS);
      const absent = own.filter((m) => m.score === null);
      if (failed.length) reasons.push(`Failed in ${exam}: ${failed.map((m) => `${m.code} (${m.score}/${m.max_score})`).join(", ")}`);
      if (absent.length) reasons.push(`Absent in ${exam}: ${absent.map((m) => m.code).join(", ")}`);
      weight += failed.length + absent.length;
    }
    const pct = mine(attendance)[0]?.pct;
    if (pct !== undefined && pct < lowAttendance()) { reasons.push(`Attendance ${pct}%`); weight++; }
    const arrears = results.find((r) => r.mentee_id === student.id && r.semester <= semester)?.arrears;
    if (arrears) { reasons.push(`${arrears} ${arrears === 1 ? "arrear" : "arrears"}`); weight += arrears; }
    if (!reasons.length) return [];
    const remark = mine(remarks)[0];
    return [{ ...student, semester, reasons, weight, remark: remark?.id ?? null, approved: remark?.approved ?? false }];
  }).sort((a, b) => b.weight - a.weight);
}
