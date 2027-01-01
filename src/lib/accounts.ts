import { createHash, randomBytes } from "node:crypto";
import { audit, requireRole, UserError, type User } from "./access";
import { one, pool, transaction } from "./db";
import { checkPassword, hashPassword, temporaryPassword } from "./password";

const SESSION_HOURS = 12;
const MAX_FAILURES = 5;
const USER_FIELDS = "u.id, u.name, u.email, u.role, u.department_id, u.must_change_password";
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
// Compared against when the email is unknown, so both cases take the same time.
const dummyHash = hashPassword("no such account");

export async function signIn(rawEmail: string, password: string) {
  const email = rawEmail.trim().toLowerCase();
  const recent = await one<{ n: number }>(pool,
    "select count(*)::int as n from login_failures where email = $1 and at > now() - interval '15 minutes'", [email]);
  if (recent!.n >= MAX_FAILURES) throw new UserError("Too many attempts. Wait 15 minutes, then try again.");
  const user = await one<User & { password_hash: string }>(pool,
    `select ${USER_FIELDS}, u.password_hash from users u where email = $1 and active`, [email]);
  const correct = await checkPassword(password, user?.password_hash ?? (await dummyHash));
  if (!user || !correct) {
    await pool.query("insert into login_failures (email) values ($1)", [email]);
    throw new UserError("The email or password is not correct.");
  }
  await pool.query("delete from login_failures where email = $1 or at < now() - interval '1 day'", [email]);
  await pool.query("delete from sessions where expires_at < now()");
  const token = await startSession(user.id);
  await audit(user, "signed in");
  return token;
}

async function startSession(userId: number) {
  const token = randomBytes(32).toString("base64url");
  await pool.query("insert into sessions values ($1, $2, now() + make_interval(hours => $3))", [digest(token), userId, SESSION_HOURS]);
  return token;
}

export const sessionUser = (token: string) => one<User>(pool,
  `select ${USER_FIELDS} from sessions s join users u on u.id = s.user_id where s.token_hash = $1 and s.expires_at > now() and u.active`,
  [digest(token)]);

export const signOut = (token: string) => pool.query("delete from sessions where token_hash = $1", [digest(token)]);

/** Changes the password, ends every existing session and returns a new one. */
export async function changePassword(user: User, current: string, next: string) {
  const row = await one<{ password_hash: string }>(pool, "select password_hash from users where id = $1", [user.id]);
  if (!(await checkPassword(current, row!.password_hash))) throw new UserError("Your current password is not correct.");
  if (next.length < 10) throw new UserError("Use at least 10 characters for the new password.");
  if (next === current) throw new UserError("Choose a password that is different from the current one.");
  await pool.query("update users set password_hash = $1, must_change_password = false where id = $2", [await hashPassword(next), user.id]);
  await pool.query("delete from sessions where user_id = $1", [user.id]);
  await audit(user, "changed password");
  return startSession(user.id);
}

/** One mentor or head of department, without preparing a file. */
export async function addStaff(admin: User, input: { name: string; email: string; role: string; department: number }) {
  requireRole(admin, "admin");
  const email = input.email.trim().toLowerCase();
  if (!input.name) throw new UserError("Enter the staff member's name.");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) throw new UserError("Enter an email address. It is what they sign in with.");
  if (!["mentor", "hod"].includes(input.role)) throw new UserError("Choose mentor or head of department.");
  if (!(await one(pool, "select 1 from departments where id = $1", [input.department]))) throw new UserError("Choose a department.");
  const password = temporaryPassword();
  const added = await one(pool, "insert into users (name, email, role, department_id, password_hash) values ($1, $2, $3, $4, $5) on conflict (email) do nothing returning id",
    [input.name, email, input.role, input.department, await hashPassword(password)]);
  if (!added) throw new UserError("That email already has an account.");
  await audit(admin, "added staff", email);
  return { name: input.name, email, password };
}

export async function resetPassword(admin: User, userId: number) {
  requireRole(admin, "admin");
  const password = temporaryPassword();
  const user = await one<{ email: string }>(pool,
    "update users set password_hash = $1, must_change_password = true where id = $2 returning email", [await hashPassword(password), userId]);
  if (!user) throw new UserError("That account no longer exists.");
  await pool.query("delete from sessions where user_id = $1", [userId]);
  await pool.query("delete from login_failures where email = $1", [user.email]);
  await audit(admin, "reset password", user.email);
  return { email: user.email, password };
}

export async function setActive(admin: User, userId: number, active: boolean) {
  requireRole(admin, "admin");
  if (userId === admin.id) throw new UserError("You cannot deactivate your own account.");
  const mentees = await one<{ n: number }>(pool,
    "select count(*)::int as n from mentor_assignments where mentor_id = $1 and end_date is null", [userId]);
  if (!active && mentees!.n) throw new UserError(`This mentor still has ${mentees!.n} mentees. Assign them to someone else first.`);
  await pool.query("update users set active = $1 where id = $2", [active, userId]);
  if (!active) await pool.query("delete from sessions where user_id = $1", [userId]);
  await audit(admin, active ? "activated account" : "deactivated account", String(userId));
}

export async function addDepartment(admin: User, name: string) {
  requireRole(admin, "admin");
  if (!name) throw new UserError("Enter the department name.");
  const added = await one(pool, "insert into departments (name) values ($1) on conflict do nothing returning id", [name]);
  if (!added) throw new UserError("That department already exists.");
  await audit(admin, "added department", name);
}

export async function addBatch(admin: User, departmentId: number, name: string, semester: number) {
  requireRole(admin, "admin");
  if (!name) throw new UserError("Enter the batch name.");
  if (!(semester >= 1 && semester <= 8)) throw new UserError("Choose a semester from 1 to 8.");
  if (!(await one(pool, "select 1 from departments where id = $1", [departmentId]))) throw new UserError("Choose a department.");
  const added = await one(pool,
    "insert into batches (department_id, name, semester) values ($1, $2, $3) on conflict do nothing returning id", [departmentId, name, semester]);
  if (!added) throw new UserError("A batch with that name already exists.");
  await audit(admin, "added batch", name);
}

export async function removeBatch(admin: User, batchId: number) {
  requireRole(admin, "admin");
  const gone = await one<{ name: string }>(pool, "delete from batches b where id = $1 and not exists (select 1 from mentees where batch_id = b.id) returning name", [batchId]);
  if (!gone) throw new UserError("Only a batch with no students can be removed.");
  await audit(admin, "removed batch", gone.name);
}

export async function removeDepartment(admin: User, departmentId: number) {
  requireRole(admin, "admin");
  const gone = await one<{ name: string }>(pool, `delete from departments d where id = $1
    and not exists (select 1 from batches where department_id = d.id) and not exists (select 1 from users where department_id = d.id) returning name`, [departmentId]);
  if (!gone) throw new UserError("Remove its batches first. A department with staff or students cannot be removed.");
  await audit(admin, "removed department", gone.name);
}

/** `from` is the semester the admin saw, so pressing the button twice cannot skip one. */
export async function advanceBatch(admin: User, batchId: number, from: number) {
  requireRole(admin, "admin");
  const batch = await one<{ name: string; semester: number; graduated: boolean }>(pool, `
    update batches set graduated = semester = 8, semester = least(semester + 1, 8)
    where id = $1 and semester = $2 and not graduated returning name, semester, graduated`, [batchId, from]);
  if (!batch) throw new UserError("This batch has already moved. Reload the page to see where it is.");
  await audit(admin, "advanced batch", `${batch.name} to ${batch.graduated ? "graduated" : `semester ${batch.semester}`}`);
}

export async function assignMentor(admin: User, menteeIds: number[], mentorId: number) {
  requireRole(admin, "admin");
  if (!menteeIds.length) throw new UserError("Select at least one mentee.");
  await transaction(async (db) => {
    if (!(await one(db, "select 1 from users where id = $1 and role = 'mentor' and active", [mentorId]))) throw new UserError("Choose a mentor.");
    const keep = "mentee_id = any($1) and end_date is null and mentor_id";
    await db.query(`update mentor_assignments set end_date = current_date where ${keep} <> $2`, [menteeIds, mentorId]);
    await db.query(`insert into mentor_assignments (mentee_id, mentor_id)
      select id, $2 from mentees where id = any($1) and id not in (select mentee_id from mentor_assignments where ${keep} = $2)`, [menteeIds, mentorId]);
    await audit(admin, "assigned mentor", `mentees ${menteeIds.join(", ")} to user ${mentorId}`, db);
  });
}
