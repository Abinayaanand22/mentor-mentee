import { NotFound, requireMentor, requireRole, UserError, type User } from "./access";
import { all, one, pool, transaction } from "./db";

// The reports a mentor files for the department: one row per mentee, grouped by year of study.

export const EXAMS = [["AT1", "AT-I"], ["AT2", "AT-II"], ["MODEL", "Model examination"]] as const;
export const DAYS = "DAYS"; // the "subject" that holds whole-day attendance
const PASS = 0.5;

export type Student = { id: number; roll_no: string; name: string; department: string; year: number };
export type Term = "odd" | "even";

export const semesterOf = (year: number, term: Term) => year * 2 - (term === "odd" ? 1 : 0);
/** June to December is the odd semester, January to May the even one. */
export const termOfMonth = (month: string): Term => (Number(month.slice(5)) >= 6 ? "odd" : "even");

export async function myStudents(user: User) {
  requireRole(user, "mentor");
  return all<Student>(pool, `
    select m.id, m.roll_no, u.name, d.name as department, (b.semester + 1) / 2 as year
    from mentor_assignments ma join mentees m on m.id = ma.mentee_id join users u on u.id = m.user_id
    join batches b on b.id = m.batch_id join departments d on d.id = b.department_id
    where ma.mentor_id = $1 and ma.end_date is null and not b.graduated order by year, m.roll_no`, [user.id]);
}

async function daysSubject() {
  await pool.query("insert into subjects (code, name) values ($1, 'Working days') on conflict do nothing", [DAYS]);
  return (await one<{ id: number }>(pool, "select id from subjects where code = $1", [DAYS]))!.id;
}

const checkMonth = (month: string) => { if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new UserError("Choose the month."); };

export async function attendanceRows(user: User, month: string) {
  checkMonth(month);
  const students = await myStudents(user);
  const saved = await all<{ mentee_id: number; held: number; attended: number; remarks: string }>(pool,
    "select mentee_id, held, attended, remarks from attendance a join subjects s on s.id = a.subject_id where s.code = $1 and month = $2 and mentee_id = any($3)",
    [DAYS, month, students.map((s) => s.id)]);
  return students.map((s) => {
    const row = saved.find((r) => r.mentee_id === s.id);
    return { ...s, held: row?.held ?? null, present: row?.attended ?? null, remarks: row?.remarks ?? "", percent: row ? ((100 * row.attended) / row.held).toFixed(2) : "" };
  });
}

export async function saveAttendanceSheet(user: User, month: string, total: string, rows: { mentee: number; held: string; present: string; remarks: string }[]) {
  checkMonth(month);
  await requireMentor(user, rows.map((r) => r.mentee));
  const students = await myStudents(user);
  const subject = await daysSubject();
  await transaction(async (db) => {
    for (const row of rows) {
      const name = students.find((s) => s.id === row.mentee)?.name;
      const year = students.find((s) => s.id === row.mentee)?.year;
      if (!year) throw new NotFound();
      await db.query("delete from attendance where mentee_id = $1 and subject_id = $2 and month = $3", [row.mentee, subject, month]);
      if (!row.present) continue;
      const held = Number(row.held || total), present = Number(row.present);
      if (!(held > 0 && held <= 31 && present >= 0 && present <= held)) throw new UserError(`${name}: days present must be between 0 and the total days.`);
      await db.query("insert into attendance values ($1, $2, $3, $4, $5, $6, $7)", [row.mentee, subject, semesterOf(year, termOfMonth(month)), month, held, present, row.remarks]);
    }
  });
}

const splitSubject = (title: string) => {
  const parts = /^([A-Z]{2,5}\d{2,5})\s+(.+)$/i.exec(title);
  return { code: (parts?.[1] ?? title).toUpperCase(), name: parts?.[2] ?? title };
};

/** One year's marks for one exam. `extra` adds subject columns that have no marks yet. */
export async function examSheet(user: User, year: number, term: Term, exam: string, extra: string[] = []) {
  const students = (await myStudents(user)).filter((s) => s.year === year);
  const ids = students.map((s) => s.id), semester = semesterOf(year, term);
  const marks = await all<{ mentee_id: number; exam: string; code: string; name: string; score: number | null; max_score: number }>(pool,
    "select mentee_id, exam, code, name, score, max_score from marks m join subjects s on s.id = m.subject_id where mentee_id = any($1) and semester = $2 order by code", [ids, semester]);
  const own = marks.filter((m) => m.exam === exam);
  // Before any mark is entered, offer the subjects already used for this semester's other exams.
  const columns = new Map((own.length ? own : marks).map((m) => [m.code, m.name]));
  for (const title of extra) { const s = splitSubject(title); if (!columns.has(s.code)) columns.set(s.code, s.name); }
  const subjects = [...columns].map(([code, name]) => ({ code, name, title: code === name.toUpperCase() ? name : `${code} ${name}` }));
  return {
    semester, subjects,
    students: students.map((s) => {
      const cells = subjects.map((subject) => own.find((m) => m.mentee_id === s.id && m.code === subject.code));
      const failed = cells.filter((m) => m && m.score !== null && m.score < m.max_score * PASS).length;
      const absent = cells.filter((m) => m && m.score === null).length;
      const summary = !cells.some(Boolean) ? "" : [failed || (absent ? "" : "NIL"), absent && `${absent} AB`].filter(Boolean).join(", ");
      return { ...s, marks: cells.map((m) => (!m ? "" : m.score === null ? "AB" : String(m.score))), failed: summary };
    }),
  };
}

export async function saveExamSheet(user: User, input: { semester: number; exam: string; subjects: string[]; rows: { mentee: number; marks: string[] }[] }) {
  if (!EXAMS.some(([code]) => code === input.exam)) throw new UserError("Choose the exam.");
  if (!(input.semester >= 1 && input.semester <= 8)) throw new UserError("Choose the semester.");
  await requireMentor(user, input.rows.map((r) => r.mentee));
  await transaction(async (db) => {
    const ids: number[] = [];
    for (const title of input.subjects) {
      const s = splitSubject(title);
      await db.query("insert into subjects (code, name) values ($1, $2) on conflict do nothing", [s.code, s.name]);
      ids.push((await one<{ id: number }>(db, "select id from subjects where code = $1", [s.code]))!.id);
    }
    for (const row of input.rows) {
      for (const [i, value] of row.marks.entries()) {
        const key = [row.mentee, ids[i], input.semester, input.exam];
        if (!value) { await db.query("delete from marks where mentee_id = $1 and subject_id = $2 and semester = $3 and exam = $4", key); continue; }
        const absent = /^(a|ab|absent)$/i.test(value);
        if (!absent && !(/^\d+(\.\d+)?$/.test(value) && Number(value) <= 100)) throw new UserError(`"${value}" is not a mark. Enter 0 to 100, or AB for absent.`);
        await db.query(`insert into marks values ($1, $2, $3, $4, $5, 100)
          on conflict (mentee_id, subject_id, semester, exam) do update set score = excluded.score, max_score = excluded.max_score`, [...key, absent ? null : Number(value)]);
      }
    }
  });
}

export async function resultRows(user: User, year: number, term: Term) {
  const students = (await myStudents(user)).filter((s) => s.year === year);
  const semester = semesterOf(year, term);
  const saved = await all<{ mentee_id: number; sgpa: number; cgpa: number; arrears: number }>(pool,
    "select mentee_id, sgpa, cgpa, arrears from semester_results where semester = $1 and mentee_id = any($2)", [semester, students.map((s) => s.id)]);
  return { semester, students: students.map((s) => ({ ...s, result: saved.find((r) => r.mentee_id === s.id) })) };
}

export async function saveResultSheet(user: User, semester: number, rows: { mentee: number; sgpa: string; cgpa: string; arrears: string }[]) {
  if (!(semester >= 1 && semester <= 8)) throw new UserError("Choose the semester.");
  await requireMentor(user, rows.map((r) => r.mentee));
  const students = await myStudents(user);
  await transaction(async (db) => {
    for (const row of rows) {
      if (!row.sgpa && !row.cgpa && !row.arrears) { await db.query("delete from semester_results where mentee_id = $1 and semester = $2", [row.mentee, semester]); continue; }
      const [sgpa, cgpa, arrears] = [row.sgpa, row.cgpa, row.arrears].map((v) => (v === "" ? NaN : Number(v)));
      if (!(sgpa >= 0 && sgpa <= 10 && cgpa >= 0 && cgpa <= 10 && Number.isInteger(arrears) && arrears >= 0))
        throw new UserError(`${students.find((s) => s.id === row.mentee)?.name}: fill in SGPA and CGPA (0 to 10) and arrears (0 or more).`);
      await db.query(`insert into semester_results values ($1, $2, $3, $4, $5)
        on conflict (mentee_id, semester) do update set sgpa = excluded.sgpa, cgpa = excluded.cgpa, arrears = excluded.arrears`, [row.mentee, semester, sgpa, cgpa, arrears]);
    }
  });
}

export async function activityRows(user: User) {
  const students = await myStudents(user);
  const rows = await all<{ id: number; mentee_id: number; semester: number; kind: string; title: string; details: string }>(pool,
    "select id, mentee_id, semester, kind, title, details from activities where mentee_id = any($1) order by semester, id", [students.map((s) => s.id)]);
  return students.flatMap((s) => rows.filter((r) => r.mentee_id === s.id).map((r) => ({ ...r, student: s })));
}

export async function adviceRows(user: User) {
  const students = await myStudents(user);
  const rows = await all<{ id: number; mentee_id: number; noted_on: string; concern: string; action_taken: string; advice: string; remarks: string }>(pool,
    "select id, mentee_id, to_char(noted_on, 'YYYY-MM-DD') as noted_on, concern, action_taken, advice, remarks from advice where mentee_id = any($1) order by noted_on, id", [students.map((s) => s.id)]);
  return students.flatMap((s) => rows.filter((r) => r.mentee_id === s.id).map((r) => ({ ...r, student: s })));
}

export async function addAdvice(user: User, input: { mentee: number; noted_on: string; concern: string; action_taken: string; advice: string; remarks: string }) {
  await requireMentor(user, [input.mentee]);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.noted_on)) throw new UserError("Choose the date.");
  if (!input.concern || (!input.action_taken && !input.advice)) throw new UserError("Enter the concern, and the action taken or the advice given.");
  const year = (await myStudents(user)).find((s) => s.id === input.mentee)!.year;
  await pool.query("insert into advice (mentee_id, mentor_id, semester, noted_on, concern, action_taken, advice, remarks) values ($1, $2, $3, $4, $5, $6, $7, $8)",
    [input.mentee, user.id, semesterOf(year, termOfMonth(input.noted_on.slice(0, 7))), input.noted_on, input.concern, input.action_taken, input.advice, input.remarks]);
}

export async function removeAdvice(user: User, id: number) {
  const row = await one<{ mentee_id: number }>(pool, "select mentee_id from advice where id = $1", [id]);
  if (!row) throw new NotFound();
  await requireMentor(user, [row.mentee_id]);
  await pool.query("delete from advice where id = $1", [id]);
}

// ---------- mentoring circular and minutes ----------

export type Meeting = { meeting_date: string; circular_date: string; ref: string; meeting_time: string; venue: string; agenda: string; minutes: string };

export async function mentoringMeetings(user: User) {
  requireRole(user, "mentor");
  return all<Meeting>(pool, `select to_char(meeting_date, 'YYYY-MM-DD') as meeting_date, to_char(circular_date, 'YYYY-MM-DD') as circular_date, ref, meeting_time, venue, agenda, minutes
    from mentoring_meetings where mentor_id = $1 order by meeting_date desc`, [user.id]);
}

export async function saveMentoringMeeting(user: User, input: Meeting) {
  requireRole(user, "mentor");
  if (![input.meeting_date, input.circular_date].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) throw new UserError("Choose the circular date and the meeting date.");
  if (!input.agenda) throw new UserError("Enter the agenda, one point on each line.");
  await pool.query(`insert into mentoring_meetings (mentor_id, meeting_date, circular_date, ref, meeting_time, venue, agenda, minutes) values ($1, $2, $3, $4, $5, $6, $7, $8)
    on conflict (mentor_id, meeting_date) do update set circular_date = excluded.circular_date, ref = excluded.ref, meeting_time = excluded.meeting_time, venue = excluded.venue, agenda = excluded.agenda, minutes = excluded.minutes`,
    [user.id, input.meeting_date, input.circular_date, input.ref, input.meeting_time, input.venue, input.agenda, input.minutes]);
}
