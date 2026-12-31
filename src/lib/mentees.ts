import { audit, fileAccess, NotFound, requireMentor, requireRole, UserError, type FileAccess, type User } from "./access";
import { all, one, pool, transaction } from "./db";

export type Profile = {
  id: number; user_id: number; name: string; email: string; roll_no: string; batch: string; department: string; semester: number; graduated: boolean;
  date_of_birth: string | null; phone: string; address: string; residence: string; guardian_name: string; guardian_relation: string; guardian_phone: string;
  verified_at: Date | null; verifier: string | null; mentor: string | null;
};
export type Semester = {
  semester: number; overall: number | null;
  attendance: { subject: string; code: string; held: number; attended: number; pct: number }[];
  months: { month: string; pct: number }[];
  marks: { subject: string; code: string; exam: string; score: number | null; max_score: number }[];
  result?: { sgpa: number; cgpa: number; arrears: number };
  meetings: { id: number; held_on: string; kind: string; topic: string; mentor: string; document_id: number | null; approved: boolean }[];
  activities: { id: number; kind: string; title: string; details: string; verified: boolean }[];
  remark?: { id: number; body: string | null; approver: string | null; approved_at: Date | null };
};

export const RESIDENCES = ["Day scholar", "Hostel", "Rented accommodation"];
export const ACTIVITY_KINDS = ["Event", "Internship", "Certificate", "Placement", "Other"];

export async function openFile(user: User, menteeId: number) {
  const access = await fileAccess(user, menteeId);
  const profile = (await one<Profile>(pool, `
    select m.*, u.name, u.email, b.name as batch, b.semester, b.graduated, d.name as department, v.name as verifier,
      (select mu.name from mentor_assignments ma join users mu on mu.id = ma.mentor_id where ma.mentee_id = m.id and end_date is null) as mentor
    from mentees m join users u on u.id = m.user_id join batches b on b.id = m.batch_id join departments d on d.id = b.department_id
    left join users v on v.id = m.verified_by where m.id = $1`, [menteeId]))!;
  if (access !== "self") await audit(user, "opened mentee file", profile.roll_no);
  return { access, profile };
}

export async function loadSemester(access: FileAccess, menteeId: number, semester: number): Promise<Semester> {
  const key = [menteeId, semester];
  const [attendance, months, overall, marks, result, meetings, activities, remark] = await Promise.all([
    all<Semester["attendance"][number]>(pool, `select s.name as subject, s.code, sum(held)::int as held, sum(attended)::int as attended, round(100.0 * sum(attended) / sum(held), 1) as pct
      from attendance a join subjects s on s.id = a.subject_id where mentee_id = $1 and semester = $2 group by s.id order by s.code`, key),
    all<Semester["months"][number]>(pool, "select month, round(100.0 * sum(attended) / sum(held), 1) as pct from attendance where mentee_id = $1 and semester = $2 group by month order by month", key),
    one<{ pct: number | null }>(pool, "select round(100.0 * sum(attended) / sum(held), 1) as pct from attendance where mentee_id = $1 and semester = $2", key),
    all<Semester["marks"][number]>(pool, "select s.name as subject, s.code, exam, score, max_score from marks m join subjects s on s.id = m.subject_id where mentee_id = $1 and semester = $2 order by exam, s.code", key),
    one<NonNullable<Semester["result"]>>(pool, "select sgpa, cgpa, arrears from semester_results where mentee_id = $1 and semester = $2", key),
    all<Semester["meetings"][number]>(pool, `select mt.id, mt.held_on, mt.kind, mt.topic, u.name as mentor, d.id as document_id, d.approved_version_id is not null as approved
      from meeting_attendees a join meetings mt on mt.id = a.meeting_id join users u on u.id = mt.mentor_id left join documents d on d.meeting_id = mt.id
      where a.mentee_id = $1 and a.semester = $2 order by mt.held_on desc, mt.id desc`, key),
    all<Semester["activities"][number]>(pool, "select id, kind, title, details, verified_by is not null as verified from activities where mentee_id = $1 and semester = $2 order by id desc", key),
    one<NonNullable<Semester["remark"]>>(pool, `select d.id, v.body, u.name as approver, a.approved_at from documents d
      left join document_versions v on v.id = d.approved_version_id left join approvals a on a.version_id = v.id left join users u on u.id = a.approver_id
      where d.type = 'remark' and d.mentee_id = $1 and d.semester = $2`, key),
  ]);
  const showRemark = remark && (remark.body !== null || access === "mentor");
  return { semester, overall: overall?.pct ?? null, attendance, months, marks, result, meetings, activities, remark: showRemark ? remark : undefined };
}

export type Action = { id: number; body: string; due_on: string | null; done_at: Date | null; mentee_id: number; name: string; overdue: boolean };
const ACTIONS = `select i.id, i.body, i.due_on, i.done_at, i.mentee_id, u.name, i.done_at is null and i.due_on < current_date as overdue
  from action_items i join mentees m on m.id = i.mentee_id join users u on u.id = m.user_id`;

export const menteeActions = (menteeId: number) => all<Action>(pool, `${ACTIONS} where i.mentee_id = $1 order by i.done_at is not null, i.due_on nulls last, i.id desc`, [menteeId]);
export const mentorActions = (user: User) => all<Action>(pool, `${ACTIONS}
  join mentor_assignments ma on ma.mentee_id = m.id and ma.end_date is null and ma.mentor_id = $1 where i.done_at is null order by i.due_on nulls last, i.id`, [user.id]);

export async function saveProfile(user: User, menteeId: number, input: Record<string, string>) {
  const access = await fileAccess(user, menteeId);
  if (access === "hod") throw new NotFound();
  if (input.residence && !RESIDENCES.includes(input.residence)) throw new UserError("Choose a residence from the list.");
  if (input.date_of_birth && !/^\d{4}-\d{2}-\d{2}$/.test(input.date_of_birth)) throw new UserError("Enter a valid date of birth.");
  for (const phone of [input.phone, input.guardian_phone]) if (phone && !/^\+?[\d\s-]{10,16}$/.test(phone)) throw new UserError("Enter phone numbers with at least 10 digits.");
  await pool.query(`update mentees set date_of_birth = $2, phone = $3, address = $4, residence = $5, guardian_name = $6, guardian_relation = $7, guardian_phone = $8,
    verified_by = $9::int, verified_at = case when $9::int is null then null else now() end where id = $1`,
    [menteeId, input.date_of_birth || null, input.phone, input.address, input.residence, input.guardian_name, input.guardian_relation, input.guardian_phone, access === "mentor" ? user.id : null]);
  await audit(user, "saved profile", String(menteeId));
}

export async function verifyProfile(user: User, menteeId: number) {
  await requireMentor(user, [menteeId]);
  await pool.query("update mentees set verified_by = $2, verified_at = now() where id = $1", [menteeId, user.id]);
}

const checkSemester = (semester: number) => { if (!(Number.isInteger(semester) && semester >= 1 && semester <= 8)) throw new UserError("Choose a semester from 1 to 8."); };

async function subjectId(code: string, name: string) {
  if (!code) throw new UserError("Enter the subject code.");
  const found = await one<{ id: number }>(pool, "select id from subjects where code = $1", [code.toUpperCase()]);
  if (found) return found.id;
  if (!name) throw new UserError(`${code.toUpperCase()} is a new subject. Enter its name too.`);
  return (await one<{ id: number }>(pool, "insert into subjects (code, name) values ($1, $2) returning id", [code.toUpperCase(), name]))!.id;
}

export async function saveAttendance(user: User, menteeId: number, input: { semester: number; code: string; subject: string; month: string; held: number; attended: number }) {
  await requireMentor(user, [menteeId]);
  checkSemester(input.semester);
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(input.month)) throw new UserError("Choose the month.");
  if (!Number.isInteger(input.held) || !Number.isInteger(input.attended) || input.held < 1 || input.attended < 0 || input.attended > input.held) throw new UserError("Classes attended must be between 0 and the classes held.");
  await pool.query(`insert into attendance values ($1, $2, $3, $4, $5, $6)
    on conflict (mentee_id, subject_id, semester, month) do update set held = excluded.held, attended = excluded.attended`,
    [menteeId, await subjectId(input.code, input.subject), input.semester, input.month, input.held, input.attended]);
  await audit(user, "saved attendance", `mentee ${menteeId}, ${input.code} ${input.month}`);
}

export async function saveMark(user: User, menteeId: number, input: { semester: number; code: string; subject: string; exam: string; score: number; max: number }) {
  await requireMentor(user, [menteeId]);
  checkSemester(input.semester);
  if (!input.exam) throw new UserError("Enter the exam name.");
  if (!(input.max > 0 && input.max <= 1000 && input.score >= 0 && input.score <= input.max)) throw new UserError("Marks must be between 0 and the maximum.");
  await pool.query(`insert into marks values ($1, $2, $3, $4, $5, $6)
    on conflict (mentee_id, subject_id, semester, exam) do update set score = excluded.score, max_score = excluded.max_score`,
    [menteeId, await subjectId(input.code, input.subject), input.semester, input.exam, input.score, input.max]);
  await audit(user, "saved mark", `mentee ${menteeId}, ${input.code} ${input.exam}`);
}

export async function saveResult(user: User, menteeId: number, input: { semester: number; sgpa: number; cgpa: number; arrears: number }) {
  await requireMentor(user, [menteeId]);
  checkSemester(input.semester);
  if (![input.sgpa, input.cgpa].every((n) => n >= 0 && n <= 10)) throw new UserError("SGPA and CGPA must be between 0 and 10.");
  if (!Number.isInteger(input.arrears) || input.arrears < 0) throw new UserError("Enter the number of arrears, or 0.");
  await pool.query(`insert into semester_results values ($1, $2, $3, $4, $5)
    on conflict (mentee_id, semester) do update set sgpa = excluded.sgpa, cgpa = excluded.cgpa, arrears = excluded.arrears`,
    [menteeId, input.semester, input.sgpa, input.cgpa, input.arrears]);
  await audit(user, "saved result", `mentee ${menteeId}, semester ${input.semester}`);
}

export async function addActivity(user: User, menteeId: number, input: { semester: number; kind: string; title: string; details: string }) {
  const access = await fileAccess(user, menteeId);
  if (access === "hod") throw new NotFound();
  checkSemester(input.semester);
  if (!ACTIVITY_KINDS.includes(input.kind) || !input.title) throw new UserError("Choose a type and enter a title.");
  await pool.query("insert into activities (mentee_id, semester, kind, title, details, verified_by) values ($1, $2, $3, $4, $5, $6)",
    [menteeId, input.semester, input.kind, input.title, input.details, access === "mentor" ? user.id : null]);
}

export async function verifyActivity(user: User, menteeId: number, activityId: number) {
  await requireMentor(user, [menteeId]);
  await pool.query("update activities set verified_by = $1 where id = $2 and mentee_id = $3", [user.id, activityId, menteeId]);
}

// ---------- private notes: only the author, and only while they are the mentor ----------

export const privateNotes = async (user: User, menteeId: number) => {
  await requireMentor(user, [menteeId]);
  return all<{ id: number; body: string; created_at: Date }>(pool, "select id, body, created_at from private_notes where mentee_id = $1 and author_id = $2 order by id desc", [menteeId, user.id]);
};

export async function addPrivateNote(user: User, menteeId: number, body: string) {
  await requireMentor(user, [menteeId]);
  if (!body) throw new UserError("Write the note first.");
  await pool.query("insert into private_notes (mentee_id, author_id, body) values ($1, $2, $3)", [menteeId, user.id, body]);
}

// ---------- meetings ----------

export const MEETING_KINDS = ["Individual", "Group", "Parent contact"];
export type NewMeeting = { held_on: string; kind: string; topic: string; notes: string; mentees: number[]; actions: { mentee_id: number | null; body: string; due_on: string }[] };

export async function addMeeting(user: User, input: NewMeeting) {
  requireRole(user, "mentor");
  if (!input.mentees.length) throw new UserError("Select at least one mentee.");
  await requireMentor(user, input.mentees);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.held_on)) throw new UserError("Choose the meeting date.");
  if (!MEETING_KINDS.includes(input.kind)) throw new UserError("Choose the type of meeting.");
  if (input.kind !== "Group" && input.mentees.length > 1) throw new UserError("Choose Group when more than one mentee attends.");
  if (!input.topic || !input.notes) throw new UserError("Enter a topic and your notes.");
  return transaction(async (db) => {
    const meeting = await one<{ id: number }>(db, "insert into meetings (mentor_id, held_on, kind, topic, notes) values ($1, $2, $3, $4, $5) returning id",
      [user.id, input.held_on, input.kind, input.topic, input.notes]);
    await db.query(`insert into meeting_attendees (meeting_id, mentee_id, semester)
      select $1, m.id, b.semester from mentees m join batches b on b.id = m.batch_id where m.id = any($2)`, [meeting!.id, input.mentees]);
    for (const action of input.actions.filter((a) => a.body)) {
      const targets = action.mentee_id ? [action.mentee_id] : input.mentees;
      if (!targets.every((id) => input.mentees.includes(id))) throw new UserError("Action items can only be given to mentees at the meeting.");
      await db.query("insert into action_items (meeting_id, mentee_id, body, due_on) select $1, unnest($2::int[]), $3, $4", [meeting!.id, targets, action.body, action.due_on || null]);
    }
    await audit(user, "recorded meeting", String(meeting!.id), db);
    return meeting!.id;
  });
}

export async function openMeeting(user: User, id: number) {
  const meeting = await one<{ id: number; held_on: string; kind: string; topic: string; notes: string; mentor: string; document_id: number | null; waiting: boolean; approved: boolean }>(pool, `
    select mt.id, mt.held_on, mt.kind, mt.topic, mt.notes, u.name as mentor, d.id as document_id, d.draft_version_id is not null as waiting, d.approved_version_id is not null as approved
    from meetings mt join users u on u.id = mt.mentor_id left join documents d on d.meeting_id = mt.id where mt.id = $1`, [id]);
  if (!meeting) throw new NotFound();
  const attendees = await all<{ id: number; name: string; roll_no: string }>(pool,
    "select m.id, u.name, m.roll_no from meeting_attendees a join mentees m on m.id = a.mentee_id join users u on u.id = m.user_id where a.meeting_id = $1 order by m.roll_no", [id]);
  await requireMentor(user, attendees.map((a) => a.id)); // raw notes are for the current mentor only
  return { meeting, attendees, actions: await all<Action>(pool, `${ACTIONS} where i.meeting_id = $1 order by i.id`, [id]) };
}

export async function setActionDone(user: User, actionId: number, done: boolean) {
  const item = await one<{ mentee_id: number }>(pool, "select mentee_id from action_items where id = $1", [actionId]);
  if (!item) throw new NotFound();
  await requireMentor(user, [item.mentee_id]);
  await pool.query("update action_items set done_at = case when $2 then now() end where id = $1", [actionId, done]);
}
