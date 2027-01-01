/** Fills an EMPTY database with made-up people so you can try the portal. Never run this on the real one. */
import { one, pool } from "../src/lib/db";
import { hashPassword } from "../src/lib/password";

const PASSWORD = "try-the-portal-1";
if ((await one<{ n: number }>(pool, "select count(*)::int as n from users"))!.n) {
  console.error("This database already has accounts, so no sample data was added.");
  process.exit(1);
}
const hash = await hashPassword(PASSWORD);
const insert = async (sql: string, params: unknown[]) => (await one<{ id: number }>(pool, `${sql} returning id`, params))!.id;
const account = (name: string, email: string, role: string, department: number | null) =>
  insert("insert into users (name, email, role, department_id, password_hash, must_change_password) values ($1,$2,$3,$4,$5,false)", [name, email, role, department, hash]);

const department = await insert("insert into departments (name) values ($1)", ["Computer Science"]);
await account("Sample Admin", "admin@sample.test", "admin", null);
await account("Sample HOD", "hod@sample.test", "hod", department);
const mentors = [await account("Meena Rao", "meena@sample.test", "mentor", department), await account("Ravi Kumar", "ravi@sample.test", "mentor", department)];
const batch = await insert("insert into batches (department_id, name, semester) values ($1,'Sample CSE 2023-27',7)", [department]);
const subjects = [await insert("insert into subjects (code, name) values ($1,$2)", ["CS101", "Core Subject A"]), await insert("insert into subjects (code, name) values ($1,$2)", ["CS102", "Core Subject B"])];

const students = ["Arjun Nair", "Divya Sharma", "Kiran Das", "Fathima Noor", "Vikram Singh", "Sneha Iyer"];
for (const [i, name] of students.entries()) {
  const user = await account(name, `student${i + 1}@sample.test`, "mentee", department);
  const mentee = await insert("insert into mentees (user_id, batch_id, roll_no) values ($1,$2,$3)", [user, batch, `23CS00${i + 1}`]);
  await pool.query("insert into mentor_assignments (mentee_id, mentor_id) values ($1,$2)", [mentee, mentors[i < 3 ? 0 : 1]]);
  for (let semester = 1; semester <= 7; semester++) {
    const attendance = i === 1 ? 19 - semester : 15 + ((i + semester) % 5);
    const year = 2023 + Math.floor(semester / 2);
    for (const [s, subject] of subjects.entries()) {
      await pool.query("insert into attendance values ($1,$2,$3,$4,20,$5)", [mentee, subject, semester, `${year}-${semester % 2 ? "08" : "02"}`, Math.min(20, attendance + s)]);
      await pool.query("insert into marks values ($1,$2,$3,'Internal 1',$4,50)", [mentee, subject, semester, 28 + ((i * 7 + semester * 3 + s * 5) % 20)]);
    }
    if (semester < 7) {
      const grade = 6.4 + ((i * 3 + semester) % 8) / 4;
      await pool.query("insert into semester_results values ($1,$2,$3,$4,$5)", [mentee, semester, grade, grade, i === 2 && semester < 4 ? 1 : 0]);
    }
  }
}
await pool.end();
console.log(`Sample data added. Every sample account uses the password: ${PASSWORD}
  admin@sample.test, hod@sample.test, meena@sample.test, ravi@sample.test, student1@sample.test to student6@sample.test`);
