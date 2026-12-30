import { all, one, pool, type Db } from "./db";

export type Role = "admin" | "hod" | "mentor" | "mentee";
export type User = { id: number; name: string; email: string; role: Role; department_id: number | null; must_change_password: boolean };

/** A problem the person can fix. The message is shown to them as written. */
export class UserError extends Error {}
/** Missing and forbidden look the same, so nobody can probe for other people's records. */
export class NotFound extends Error {}

export function requireRole(user: User, ...roles: Role[]) {
  if (!roles.includes(user.role)) throw new NotFound();
}

export async function isCurrentMentor(user: User, menteeIds: number[], db: Db = pool) {
  if (user.role !== "mentor" || !menteeIds.length) return false;
  const row = await one<{ n: number }>(db,
    "select count(distinct mentee_id)::int as n from mentor_assignments where mentor_id = $1 and end_date is null and mentee_id = any($2)",
    [user.id, menteeIds]);
  return row!.n === new Set(menteeIds).size;
}

export async function requireMentor(user: User, menteeIds: number[], db: Db = pool) {
  if (!(await isCurrentMentor(user, menteeIds, db))) throw new NotFound();
}

export type FileAccess = "mentor" | "self" | "hod";

export async function fileAccess(user: User, menteeId: number): Promise<FileAccess> {
  if (await isCurrentMentor(user, [menteeId])) return "mentor";
  const mentee = await one<{ user_id: number; department_id: number }>(pool,
    "select m.user_id, b.department_id from mentees m join batches b on b.id = m.batch_id where m.id = $1", [menteeId]);
  if (mentee && user.role === "mentee" && mentee.user_id === user.id) return "self";
  if (mentee && user.role === "hod" && mentee.department_id === user.department_id) return "hod";
  throw new NotFound();
}

export async function audit(user: User | null, action: string, detail = "", db: Db = pool) {
  await db.query("insert into audit_log (user_id, action, detail) values ($1, $2, $3)", [user?.id ?? null, action, detail]);
}

export async function menteeIdOf(user: User) {
  return (await one<{ id: number }>(pool, "select id from mentees where user_id = $1", [user.id]))?.id;
}

export type MenteeRow = {
  id: number; name: string; roll_no: string; batch: string; semester: number; graduated: boolean;
  attendance: number | null; cgpa: number | null; arrears: number | null; mentor: string | null; verified: boolean;
};

export async function listMentees(user: User) {
  requireRole(user, "mentor", "hod");
  return all<MenteeRow>(pool, `
    select m.id, u.name, m.roll_no, b.name as batch, b.semester, b.graduated, m.verified_at is not null as verified,
      (select round(100.0 * sum(attended) / sum(held), 1) from attendance a where a.mentee_id = m.id and a.semester = b.semester) as attendance,
      r.cgpa, r.arrears, mu.name as mentor
    from mentees m join users u on u.id = m.user_id join batches b on b.id = m.batch_id
    left join mentor_assignments ma on ma.mentee_id = m.id and ma.end_date is null
    left join users mu on mu.id = ma.mentor_id
    left join lateral (select cgpa, arrears from semester_results where mentee_id = m.id order by semester desc limit 1) r on true
    where case when $1 = 'mentor' then ma.mentor_id = $2 else b.department_id = $3 end
    order by b.graduated, b.semester, m.roll_no`, [user.role, user.id, user.department_id]);
}
