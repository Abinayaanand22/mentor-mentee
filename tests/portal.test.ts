import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createServer } from "node:http";
import { after, before, test } from "node:test";

process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://portal@127.0.0.1:5433/portal_test";
delete process.env.ANTHROPIC_API_KEY;

const { pool, one, all } = await import("../src/lib/db");
const access = await import("../src/lib/access");
const accounts = await import("../src/lib/accounts");
const ai = await import("../src/lib/ai");
const documents = await import("../src/lib/documents");
const imports = await import("../src/lib/imports");
const mentees = await import("../src/lib/mentees");
type User = import("../src/lib/access").User;

const csv = (text: string) => Buffer.from(text);
const fake: import("../src/lib/ai").Drafter = async (type, facts) => ({ body: `AI ${type} from ${facts.length} facts`, model: "test-model" });
const hidden = (work: Promise<unknown>) => assert.rejects(work, access.NotFound);

let admin: User, mentorA: User, mentorB: User, hod: User, otherHod: User, arjun: User, divya: User;
let arjunId: number, divyaId: number, kiranId: number;

const user = async (email: string) => (await one<User>(pool, "select id, name, email, role, department_id, must_change_password from users where email = $1", [email]))!;
const version = async (doc: number) => (await one<{ draft_version_id: number }>(pool, "select draft_version_id from documents where id = $1", [doc]))!.draft_version_id;

async function importFile(kind: import("../src/lib/imports").ImportKind, content: string) {
  return imports.applyImport(admin, await imports.uploadImport(admin, kind, "f.csv", csv(content)));
}

before(async () => {
  await pool.query("drop schema public cascade; create schema public");
  execFileSync("node", ["scripts/migrate.mjs"], { env: process.env });
  execFileSync("node", ["scripts/create-admin.mjs", "Office Admin", "admin@c.edu"], { env: process.env });
  admin = await user("admin@c.edu");
  await accounts.addDepartment(admin, "CSE");
  await accounts.addDepartment(admin, "ECE");
  const [cse] = await all<{ id: number }>(pool, "select id from departments where name = 'CSE'");
  await accounts.addBatch(admin, cse.id, "CSE 2023", 7);
  await importFile("staff", "name,email,role,department\nMeena Rao,a@c.edu,mentor,CSE\nRavi Kumar,b@c.edu,mentor,CSE\nHead One,hod@c.edu,hod,CSE\nHead Two,hod2@c.edu,hod,ECE");
  await importFile("students", "roll_no,name,email,batch,mentor_email\n23CS001,Arjun Nair,arjun@c.edu,CSE 2023,a@c.edu\n23CS002,Divya Sharma,divya@c.edu,CSE 2023,a@c.edu\n23CS003,Kiran Das,kiran@c.edu,CSE 2023,b@c.edu");
  [mentorA, mentorB, hod, otherHod, arjun, divya] = await Promise.all(["a@c.edu", "b@c.edu", "hod@c.edu", "hod2@c.edu", "arjun@c.edu", "divya@c.edu"].map(user));
  [arjunId, divyaId, kiranId] = (await all<{ id: number }>(pool, "select id from mentees order by roll_no")).map((r) => r.id);
  await importFile("attendance", "roll_no,subject_code,subject_name,semester,month,held,attended\n23CS001,CS701,Compilers,7,2026-08,20,13");
});
after(() => pool.end());

test("people only reach the files they are allowed to", async () => {
  assert.equal((await mentees.openFile(mentorA, arjunId)).access, "mentor");
  assert.equal((await mentees.openFile(arjun, arjunId)).access, "self");
  assert.equal((await mentees.openFile(hod, arjunId)).access, "hod");
  for (const outsider of [mentorB, divya, otherHod, admin]) await hidden(mentees.openFile(outsider, arjunId));
  assert.deepEqual((await access.listMentees(mentorB)).map((m) => m.roll_no), ["23CS003"]);
  await hidden(mentees.saveMark(arjun, arjunId, { semester: 7, code: "CS701", subject: "", exam: "Internal 1", score: 50, max: 50 }));
  await hidden(mentees.addMeeting(mentorA, { held_on: "2026-09-01", kind: "Group", topic: "t", notes: "n", mentees: [arjunId, kiranId], actions: [] }));
  await hidden(accounts.addDepartment(mentorA, "X"));
});

test("an unapproved draft never reaches the mentee or head of department", async () => {
  const { id } = await documents.startRemark(mentorA, arjunId, 7, false, fake);
  assert.equal((await documents.openDocument(mentorA, id)).draft?.origin, "ai");
  for (const reader of [arjun, hod, mentorB]) await hidden(documents.openDocument(reader, id));
  assert.equal((await mentees.loadSemester("self", arjunId, 7)).remark, undefined);
  await hidden(documents.approve(mentorB, id, await version(id), "x"));
  await hidden(documents.approve(hod, id, await version(id), "x"));

  const seen = await version(id);
  await documents.saveDraft(mentorA, id, seen, "Edited text");
  await assert.rejects(documents.approve(mentorA, id, seen, "stale"), /has changed/);
  await assert.rejects(documents.approve(mentorA, id, await version(id), "Attended [to be filled]"), /to be filled/);
  await documents.approve(mentorA, id, await version(id), "Final wording");
  assert.equal((await documents.openDocument(arjun, id)).approved?.body, "Final wording");
  assert.equal((await mentees.loadSemester("self", arjunId, 7)).remark?.body, "Final wording");

  await documents.revise(mentorA, id);
  await documents.saveDraft(mentorA, id, await version(id), "Unapproved rewrite");
  const view = await documents.openDocument(arjun, id);
  assert.equal(view.approved?.body, "Final wording");
  assert.equal(view.draft, undefined);
  assert.equal(view.versions.length, 0);
  assert.deepEqual(view.approved?.facts, []);
});

test("the database itself refuses to change approved text or approve without a record", async () => {
  await assert.rejects(pool.query("update document_versions set body = 'tampered'"), /cannot be changed/);
  await assert.rejects(pool.query("delete from approvals"), /cannot be changed/);
  await assert.rejects(pool.query("update documents set approved_version_id = draft_version_id where draft_version_id is not null"), /foreign key/);
});

test("circulars go out only after approval and record who read them", async () => {
  await hidden(documents.startCircular(mentorA, { subject: "s", points: "p", audience: [kiranId] }, false, fake));
  const { id } = await documents.startCircular(mentorA, { subject: "Project review", points: "Friday", audience: [arjunId, divyaId] }, false, fake);
  assert.equal((await documents.listCirculars(arjun)).length, 0);
  await hidden(documents.openDocument(arjun, id));
  await documents.approve(mentorA, id, await version(id), "Please attend.");
  assert.equal((await documents.listCirculars(arjun)).length, 1);
  await documents.openDocument(arjun, id);
  assert.equal((await documents.openDocument(mentorA, id)).recipients.filter((r) => r.read_at).length, 1);
  await hidden(documents.openDocument(await user("kiran@c.edu"), id));
});

test("minutes, action items, and a change of mentor", async () => {
  const meeting = await mentees.addMeeting(mentorA, { held_on: "2026-09-02", kind: "Individual", topic: "Attendance", notes: "Missed lab classes.", mentees: [arjunId], actions: [{ mentee_id: null, body: "Attend all labs", due_on: "2026-10-01" }] });
  const { id } = await documents.startMinutes(mentorA, meeting, false, fake);
  await mentees.addPrivateNote(mentorA, arjunId, "Sensitive");
  assert.equal((await documents.draftsWaiting(mentorA)).some((d) => d.id === id), true);

  await assert.rejects(accounts.setActive(admin, mentorA.id, false), /still has/);
  await accounts.assignMentor(admin, [arjunId], mentorB.id);
  await hidden(mentees.openFile(mentorA, arjunId));
  await hidden(documents.openDocument(mentorA, id));
  await hidden(mentees.openMeeting(mentorA, meeting));
  assert.equal((await documents.draftsWaiting(mentorA)).some((d) => d.id === id), false);
  await documents.approve(mentorB, id, await version(id), "Minutes text");
  assert.equal((await mentees.openMeeting(mentorB, meeting)).meeting.notes, "Missed lab classes.");
  assert.equal((await mentees.privateNotes(mentorB, arjunId)).length, 0);
  assert.equal((await mentees.menteeActions(arjunId)).length, 1);
  await accounts.assignMentor(admin, [arjunId], mentorA.id);
});

test("a bad import row is reported and not saved", async () => {
  const id = await imports.uploadImport(admin, "attendance", "a.csv", csv("roll_no,subject_code,subject_name,semester,month,held,attended\n23CS002,CS701,Compilers,7,2026-08,20,18\n23CS002,CS701,Compilers,7,2026-09,20,25\n99XX999,CS701,Compilers,7,2026-08,20,18\n23CS002,CS701,Compilers,7,2026-08,20,19"));
  const preview = await imports.openImport(admin, id);
  assert.deepEqual(preview.rows.map((r) => Boolean(r.error)), [false, true, true, true]);
  const done = await imports.applyImport(admin, id);
  assert.deepEqual([done.saved, done.skipped], [1, 3]);
  assert.equal((await mentees.loadSemester("mentor", divyaId, 7)).overall, 90);
  await assert.rejects(imports.applyImport(admin, id), /already been imported/);
  await assert.rejects(imports.uploadImport(admin, "marks", "m.csv", csv("roll_no\n1")), /Missing/);
});

test("passwords, lockout and sessions", async () => {
  const { password } = await accounts.resetPassword(admin, divya.id);
  const token = await accounts.signIn("DIVYA@c.edu ", password);
  assert.equal((await accounts.sessionUser(token))?.must_change_password, true);
  const next = await accounts.changePassword(divya, password, "a-longer-password");
  assert.equal(await accounts.sessionUser(token), undefined);
  assert.equal((await accounts.sessionUser(next))?.must_change_password, false);
  for (let i = 0; i < 5; i++) await assert.rejects(accounts.signIn("divya@c.edu", "wrong"), /not correct/);
  await assert.rejects(accounts.signIn("divya@c.edu", "a-longer-password"), /Too many/);
});

test("a batch moves one semester at a time", async () => {
  const batch = (await one<{ id: number }>(pool, "select id from batches"))!;
  await accounts.advanceBatch(admin, batch.id, 7);
  await assert.rejects(accounts.advanceBatch(admin, batch.id, 7), /already moved/);
});

test("names and numbers are hidden from the AI service and restored in the draft", async () => {
  let sent = "";
  const server = createServer((req, res) => {
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      sent = body;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-6", stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 }, content: [{ type: "text", text: "[STUDENT_1] met [MENTOR]." }] }));
    });
  });
  await new Promise<void>((done) => server.listen(0, done));
  process.env.ANTHROPIC_BASE_URL = `http://127.0.0.1:${(server.address() as { port: number }).port}`;
  process.env.ANTHROPIC_API_KEY = "test-key";
  try {
    const out = await ai.draftWithClaude("minutes", [["Mentor's notes", "Arjun (23CS001), phone 98765 43210, arjun@c.edu, spoke to Meena Rao."]],
      [{ placeholder: "STUDENT_1", name: "Arjun Nair", others: ["23CS001"] }, { placeholder: "MENTOR", name: "Meena Rao" }]);
    assert.equal(out.body, "Arjun Nair met Meena Rao.");
    for (const secret of ["Arjun", "arjun", "23CS001", "98765", "Meena"]) assert.ok(!sent.includes(secret), `${secret} was sent`);
    assert.equal(JSON.parse(sent).model, "claude-opus-5-6");
  } finally {
    server.close();
    delete process.env.ANTHROPIC_API_KEY;
    delete process.env.ANTHROPIC_BASE_URL;
  }
});

test("without an AI key the mentor still gets a blank draft to write by hand", async () => {
  const meeting = await mentees.addMeeting(mentorA, { held_on: "2026-09-03", kind: "Individual", topic: "Plan", notes: "n", mentees: [divyaId], actions: [] });
  const { id, warning } = await documents.startMinutes(mentorA, meeting);
  assert.match(warning!, /not set up/);
  assert.equal((await documents.openDocument(mentorA, id)).draft?.origin, "person");
  assert.deepEqual(documents.unsupportedFigures("1. Attendance 65% and 80%", [["Overall attendance", "65%"]]), [80]);
});

test("import headings: title row, common spellings, wrong choice", async () => {
  const id = await imports.uploadImport(admin, "results", "r.csv", csv("Semester results,,,,\nRoll No.,Sem,SGPA,CGPA,Backlogs\n23CS001,4,7.8,7.6,0"));
  const { rows } = await imports.openImport(admin, id);
  assert.deepEqual(rows.map((r) => [r.line, r.error, r.data.roll_no]), [[3, undefined, "23CS001"]]);
  await assert.rejects(imports.uploadImport(admin, "results", "s.csv", csv("name,email,role,department\nA,a@x.edu,mentor,CSE")), /looks like a Staff file/);
  await assert.rejects(imports.uploadImport(admin, "results", "x.csv", csv("id,gpa\n1,2")), /Your file has: id, gpa/);
});

test("a result analysis sheet becomes marks, with absentees", async () => {
  // Made-up data in the layout of a department's combined sheet.
  const sheet = csv([",DEPARTMENT OF CSE,,,,", ",ACADEMIC YEAR-2026-27,,,IV YEAR  /  VII SEM,", "AT2 RESULT ANALYSIS ,,,,,",
    "S.no,Register number,Name of the student,AB1001 Maths,AB1002 Physics,NO OF SUB PASS",
    "1,23CS001,Arjun Nair,A,62,1", "2,99XX001,New Student,40,71,1", ",,,,,", ",Total no.of students appeared for the subject,,1,2,"].join("\n"));
  await assert.rejects(imports.uploadImport(admin, "results", "r.csv", sheet), /Choose "Marks"/);
  const id = await imports.uploadImport(admin, "marks", "r.csv", sheet);
  const { rows } = await imports.openImport(admin, id);
  assert.equal(rows.length, 4);
  assert.equal(rows.filter((r) => r.error).length, 2);
  assert.equal((await imports.applyImport(admin, id)).saved, 2);
  const saved = await all<{ score: number | null; exam: string; semester: number }>(pool, "select score, exam, semester from marks m join subjects s on s.id = m.subject_id where mentee_id = $1 and s.code like 'AB100%' order by s.code", [arjunId]);
  assert.deepEqual(saved.map((m) => [m.score, m.exam, m.semester]), [[null, "AT2", 7], [62, "AT2", 7]]);
});

test("the starting departments have a batch for each year, and only empty ones can be removed", async () => {
  const seeded = await all<{ semester: number }>(pool, "select b.semester from batches b join departments d on d.id = b.department_id where d.name = 'Civil Engineering' order by semester");
  assert.deepEqual(seeded.map((b) => b.semester), [1, 3, 5, 7]);
  const civil = (await one<{ id: number }>(pool, "select id from departments where name = 'Civil Engineering'"))!.id;
  await assert.rejects(accounts.removeDepartment(admin, civil), /batches first/);
  for (const b of await all<{ id: number }>(pool, "select id from batches where department_id = $1", [civil])) await accounts.removeBatch(admin, b.id);
  await accounts.removeDepartment(admin, civil);
  const used = (await one<{ batch_id: number }>(pool, "select batch_id from mentees where id = $1", [arjunId]))!.batch_id;
  await assert.rejects(accounts.removeBatch(admin, used), /no students/);
});

test("personal details import keeps blanks, reads Indian dates and needs checking again", async () => {
  await pool.query("update mentees set address = 'Old address' where id = $1", [arjunId]);
  const id = await imports.uploadImport(admin, "details", "d.csv", csv("roll_no,date_of_birth,phone,address,residence\n23CS001,14-08-2005,9876543210,,hostel\n23CS002,31-02-2005,,,"));
  const { rows } = await imports.openImport(admin, id);
  assert.deepEqual(rows.map((r) => !!r.error), [false, true]);
  await imports.applyImport(admin, id);
  const saved = await one<Record<string, unknown>>(pool, "select to_char(date_of_birth, 'YYYY-MM-DD') as dob, phone, address, residence, verified_by from mentees where id = $1", [arjunId]);
  assert.deepEqual(saved, { dob: "2005-08-14", phone: "9876543210", address: "Old address", residence: "Hostel", verified_by: null });
});

test("a mentor sees only their own mentees who need help, with the reasons", async () => {
  const flags = await (await import("../src/lib/flags")).needsAttention(mentorA);
  const own = await access.listMentees(mentorA);
  assert.ok(flags.every((f) => own.some((m) => m.id === f.id)));
  const arjunFlag = flags.find((f) => f.id === arjunId)!;
  assert.ok(arjunFlag.reasons.includes("Absent in AT2: AB1001"), arjunFlag.reasons.join("; "));
  await assert.rejects((await import("../src/lib/flags")).needsAttention(admin));
});

test("mentor reports: day attendance, exam marks with absentees, advice, and no reach beyond own mentees", async () => {
  const reports = await import("../src/lib/reports");
  const me = (await reports.myStudents(mentorA)).find((s) => s.id === arjunId)!;
  const other = (await reports.myStudents(mentorB)).find((s) => !(s.id === arjunId))!;
  await reports.saveAttendanceSheet(mentorA, "2026-09", "22", [{ mentee: arjunId, held: "", present: "18.5", remarks: "ok" }]);
  assert.equal((await reports.attendanceRows(mentorA, "2026-09")).find((r) => r.id === arjunId)!.percent, "84.09");
  await hidden(reports.saveAttendanceSheet(mentorA, "2026-09", "22", [{ mentee: other.id, held: "", present: "1", remarks: "" }]));
  const semester = reports.semesterOf(me.year, "odd");
  await reports.saveExamSheet(mentorA, { semester, exam: "AT1", subjects: ["DS", "JAVA", "OS"], rows: [{ mentee: arjunId, marks: ["41", "AB", "80"] }] });
  const sheet = await reports.examSheet(mentorA, me.year, "odd", "AT1");
  assert.equal(sheet.students.find((r) => r.id === arjunId)!.failed, "1, 1 AB");
  await reports.saveResultSheet(mentorA, semester, [{ mentee: arjunId, sgpa: "8.1", cgpa: "7.9", arrears: "0" }]);
  await reports.addAdvice(mentorA, { mentee: arjunId, noted_on: "2026-09-10", concern: "Low marks", action_taken: "Called parent", advice: "", remarks: "" });
  assert.equal((await reports.adviceRows(mentorA)).length, 1);
  assert.equal((await reports.adviceRows(mentorB)).length, 0);
  const id = await imports.uploadImport(admin, "students", "s.csv", csv("roll_no,name,batch\n811000000001,No Email,CSE 2023"));
  assert.equal((await imports.openImport(admin, id)).rows[0].data.email, "811000000001@student.local");
});

test("the admin can create one staff login, and only the admin", async () => {
  const department = mentorA.department_id!;
  const made = await accounts.addStaff(admin, { name: "New Staff", email: "New.Staff@c.edu", role: "mentor", department });
  assert.equal((await accounts.signIn(made.email, made.password)).length > 10, true);
  await assert.rejects(accounts.addStaff(admin, { name: "Again", email: made.email, role: "mentor", department }), /already has an account/);
  await hidden(accounts.addStaff(mentorA, { name: "X", email: "x@c.edu", role: "mentor", department }));
});

test("mentoring circular and minutes belong to the mentor who saved them", async () => {
  const reports = await import("../src/lib/reports");
  const meeting = { meeting_date: "2026-10-22", circular_date: "2026-10-21", ref: "R/1", meeting_time: "1.10 PM", venue: "Lab", agenda: "One\nTwo", minutes: "Done" };
  await reports.saveMentoringMeeting(mentorA, meeting);
  await reports.saveMentoringMeeting(mentorA, { ...meeting, venue: "Hall" });
  assert.deepEqual((await reports.mentoringMeetings(mentorA)).map((m) => m.venue), ["Hall"]);
  assert.equal((await reports.mentoringMeetings(mentorB)).length, 0);
  await reports.addAdvice(mentorA, { mentee: arjunId, noted_on: "2026-10-22", concern: "c", action_taken: "", advice: "a", remarks: "good" });
  assert.equal((await reports.adviceRows(mentorA)).at(-1)!.remarks, "good");
});

test("a student list can name the mentor, including for students already in the portal", async () => {
  const department = mentorA.department_id!;
  await accounts.addStaff(admin, { name: "Abinaya Anand", email: "abi@c.edu", role: "mentor", department });
  const file = "roll_no,name,batch,mentor\n23CS001,Arjun Nair,CSE 2023,Abinaya\n822000000001,Fresh One,CSE 2023,Abinaya\n23CS002,Divya,CSE 2023,Nobody";
  const id = await imports.uploadImport(admin, "students", "n.csv", csv(file));
  assert.deepEqual((await imports.openImport(admin, id)).rows.map((r) => !!r.error), [false, false, true]);
  const done = await imports.applyImport(admin, id);
  assert.deepEqual([done.saved, done.credentials.length], [2, 1]);
  assert.equal((await access.listMentees(await user("abi@c.edu"))).length, 2);
});
