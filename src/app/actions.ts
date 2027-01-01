"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import * as accounts from "@/lib/accounts";
import { NotFound, UserError, type User } from "@/lib/access";
import * as documents from "@/lib/documents";
import * as imports from "@/lib/imports";
import * as mentees from "@/lib/mentees";
import * as reports from "@/lib/reports";
import { currentToken, requireUser, setSession } from "@/lib/session";

export type Result = { ok?: string; error?: string; credentials?: imports.Credential[] } | null;
type Outcome = { ok?: string; warning?: string; go?: string; credentials?: imports.Credential[] };

const text = (form: FormData, key: string) => String(form.get(key) ?? "").trim();
const int = (form: FormData, key: string) => { const v = text(form, key); return /^\d{1,9}$/.test(v) ? Number(v) : NaN; };
const num = (form: FormData, key: string) => { const v = text(form, key); return v === "" ? NaN : Number(v); };
const id = (form: FormData, key: string) => { const v = int(form, key); if (Number.isNaN(v)) throw new NotFound(); return v; };
const ids = (form: FormData, key: string) => [...new Set(form.getAll(key).map(Number).filter(Number.isInteger))];

async function run(work: (user: User) => Promise<Outcome | void>): Promise<Result> {
  const user = await requireUser();
  let outcome: Outcome;
  try {
    outcome = (await work(user)) ?? {};
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    if (error instanceof NotFound) return { error: "You no longer have access to this. Reload the page." };
    console.error(error);
    return { error: "Something went wrong and nothing was saved. Please try again." };
  }
  revalidatePath("/", "layout");
  if (outcome.go) redirect(outcome.go);
  return outcome.warning ? { error: outcome.warning } : { ok: outcome.ok ?? "Saved.", credentials: outcome.credentials };
}

// ---------- accounts ----------

export async function signIn(_: Result, form: FormData): Promise<Result> {
  try {
    await setSession(await accounts.signIn(text(form, "email"), String(form.get("password") ?? "")));
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  redirect("/");
}

/** The staff sign-in page: the same accounts, but only mentors and heads of department get in. */
export async function staffSignIn(_: Result, form: FormData): Promise<Result> {
  try {
    const token = await accounts.signIn(text(form, "email"), String(form.get("password") ?? ""));
    const role = (await accounts.sessionUser(token))?.role;
    if (role !== "mentor" && role !== "hod") {
      await accounts.signOut(token);
      return { error: "This page is for staff. Use the main sign-in page." };
    }
    await setSession(token);
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  redirect("/");
}

export async function signOut() {
  const token = await currentToken();
  if (token) await accounts.signOut(token);
  await setSession(null);
  redirect("/login");
}

export async function changePassword(_: Result, form: FormData): Promise<Result> {
  const user = await requireUser({ allowTemporaryPassword: true });
  const next = String(form.get("next") ?? "");
  if (next !== String(form.get("again") ?? "")) return { error: "The two new passwords do not match." };
  try {
    await setSession(await accounts.changePassword(user, String(form.get("current") ?? ""), next));
  } catch (error) {
    if (error instanceof UserError) return { error: error.message };
    throw error;
  }
  redirect("/");
}

// ---------- admin ----------

export async function addDepartment(_: Result, form: FormData) {
  return run(async (user) => { await accounts.addDepartment(user, text(form, "name")); return { ok: "Department added." }; });
}
export async function addBatch(_: Result, form: FormData) {
  return run(async (user) => { await accounts.addBatch(user, int(form, "department"), text(form, "name"), int(form, "semester")); return { ok: "Batch added." }; });
}
export async function advanceBatch(_: Result, form: FormData) {
  return run(async (user) => { await accounts.advanceBatch(user, id(form, "batch"), id(form, "from")); return { ok: "Batch moved." }; });
}
export async function removeBatch(_: Result, form: FormData) {
  return run(async (user) => { await accounts.removeBatch(user, id(form, "batch")); return { ok: "Batch removed." }; });
}
export async function removeDepartment(_: Result, form: FormData) {
  return run(async (user) => { await accounts.removeDepartment(user, id(form, "department")); return { ok: "Department removed." }; });
}
export async function assignMentor(_: Result, form: FormData) {
  return run(async (user) => { await accounts.assignMentor(user, ids(form, "mentee"), int(form, "mentor")); return { ok: "Mentor assigned." }; });
}
export async function addStaff(_: Result, form: FormData) {
  return run(async (user) => {
    const made = await accounts.addStaff(user, { name: text(form, "name"), email: text(form, "email"), role: text(form, "role"), department: int(form, "department") || 0 });
    return { ok: "Staff account created.", credentials: [made] };
  });
}
export async function resetPassword(_: Result, form: FormData) {
  return run(async (user) => {
    const { email, password } = await accounts.resetPassword(user, id(form, "user"));
    return { ok: "New temporary password. It is shown only once.", credentials: [{ name: "", email, password }] };
  });
}
export async function setActive(_: Result, form: FormData) {
  return run((user) => accounts.setActive(user, id(form, "user"), text(form, "active") === "yes"));
}
export async function uploadImport(_: Result, form: FormData) {
  return run(async (user) => {
    const file = form.get("file");
    if (!(file instanceof File) || !file.size) throw new UserError("Choose a file.");
    if (file.size > 4 * 1024 * 1024) throw new UserError("The file is larger than 4 MB. Split it into smaller files.");
    return { go: `/admin/import/${await imports.uploadImport(user, text(form, "kind") as imports.ImportKind, file.name, Buffer.from(await file.arrayBuffer()))}` };
  });
}
export async function applyImport(_: Result, form: FormData) {
  return run(async (user) => {
    const done = await imports.applyImport(user, id(form, "import"));
    return { ok: `${done.saved} rows imported${done.skipped ? `, ${done.skipped} skipped` : ""}.`, credentials: done.credentials.length ? done.credentials : undefined };
  });
}

// ---------- mentee file ----------

export async function saveProfile(_: Result, form: FormData) {
  return run((user) => mentees.saveProfile(user, id(form, "mentee"), Object.fromEntries(
    ["date_of_birth", "phone", "address", "residence", "guardian_name", "guardian_relation", "guardian_phone"].map((key) => [key, text(form, key)]))));
}
export async function verifyProfile(_: Result, form: FormData) {
  return run((user) => mentees.verifyProfile(user, id(form, "mentee")));
}
export async function saveAttendance(_: Result, form: FormData) {
  return run((user) => mentees.saveAttendance(user, id(form, "mentee"), {
    semester: int(form, "semester"), code: text(form, "code"), subject: text(form, "subject"), month: text(form, "month"), held: num(form, "held"), attended: num(form, "attended") }));
}
export async function saveMark(_: Result, form: FormData) {
  return run((user) => mentees.saveMark(user, id(form, "mentee"), {
    semester: int(form, "semester"), code: text(form, "code"), subject: text(form, "subject"), exam: text(form, "exam"), score: num(form, "score"), max: num(form, "max") }));
}
export async function saveResult(_: Result, form: FormData) {
  return run((user) => mentees.saveResult(user, id(form, "mentee"), { semester: int(form, "semester"), sgpa: num(form, "sgpa"), cgpa: num(form, "cgpa"), arrears: num(form, "arrears") }));
}
export async function addActivity(_: Result, form: FormData) {
  return run((user) => mentees.addActivity(user, id(form, "mentee"), { semester: int(form, "semester"), kind: text(form, "kind"), title: text(form, "title"), details: text(form, "details") }));
}
export async function verifyActivity(_: Result, form: FormData) {
  return run((user) => mentees.verifyActivity(user, id(form, "mentee"), id(form, "activity")));
}
export async function addPrivateNote(_: Result, form: FormData) {
  return run((user) => mentees.addPrivateNote(user, id(form, "mentee"), text(form, "body")));
}

// ---------- mentor reports ----------

export async function saveAttendanceSheet(_: Result, form: FormData) {
  return run((user) => reports.saveAttendanceSheet(user, text(form, "month"), text(form, "total"),
    ids(form, "mentee").map((m) => ({ mentee: m, held: text(form, `held_${m}`), present: text(form, `present_${m}`), remarks: text(form, `remarks_${m}`) }))));
}
export async function saveExamSheet(_: Result, form: FormData) {
  return run((user) => {
    const subjects = form.getAll("subject").map(String);
    return reports.saveExamSheet(user, { semester: int(form, "semester"), exam: text(form, "exam"), subjects,
      rows: ids(form, "mentee").map((m) => ({ mentee: m, marks: subjects.map((_, i) => text(form, `mark_${m}_${i}`)) })) });
  });
}
export async function saveResultSheet(_: Result, form: FormData) {
  return run((user) => reports.saveResultSheet(user, int(form, "semester"),
    ids(form, "mentee").map((m) => ({ mentee: m, sgpa: text(form, `sgpa_${m}`), cgpa: text(form, `cgpa_${m}`), arrears: text(form, `arrears_${m}`) }))));
}
export async function addReportActivity(_: Result, form: FormData) {
  return run(async (user) => {
    const student = (await reports.myStudents(user)).find((s) => s.id === id(form, "mentee"));
    if (!student) throw new NotFound();
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
    await mentees.addActivity(user, student.id, { semester: reports.semesterOf(student.year, reports.termOfMonth(today.slice(0, 7))), kind: text(form, "kind"), title: text(form, "title"), details: text(form, "details") });
  });
}
export async function addAdvice(_: Result, form: FormData) {
  return run((user) => reports.addAdvice(user, { mentee: id(form, "mentee"), noted_on: text(form, "noted_on"), concern: text(form, "concern"), action_taken: text(form, "action_taken"), advice: text(form, "advice"), remarks: text(form, "remarks") }));
}
export async function saveMentoringMeeting(_: Result, form: FormData) {
  return run((user) => reports.saveMentoringMeeting(user, { meeting_date: text(form, "meeting_date"), circular_date: text(form, "circular_date"), ref: text(form, "ref"),
    meeting_time: text(form, "meeting_time"), venue: text(form, "venue"), agenda: text(form, "agenda"), minutes: text(form, "minutes") }));
}
export async function removeAdvice(_: Result, form: FormData) {
  return run((user) => reports.removeAdvice(user, id(form, "advice")));
}

// ---------- meetings ----------

export async function addMeeting(_: Result, form: FormData) {
  return run(async (user) => {
    const actions = [0, 1, 2, 3].map((i) => ({ mentee_id: int(form, `action_for_${i}`) || null, body: text(form, `action_${i}`), due_on: text(form, `due_${i}`) }));
    return { go: `/meetings/${await mentees.addMeeting(user, { held_on: text(form, "held_on"), kind: text(form, "kind"), topic: text(form, "topic"), notes: text(form, "notes"), mentees: ids(form, "mentee"), actions })}` };
  });
}
export async function setActionDone(_: Result, form: FormData) {
  return run((user) => mentees.setActionDone(user, id(form, "action"), text(form, "done") === "yes"));
}

// ---------- documents ----------

const byHand = (form: FormData) => text(form, "how") === "hand";
const opened = ({ id: doc, warning }: { id: number; warning?: string }) => ({ go: `/documents/${doc}${warning ? "?ai=off" : ""}` });

export async function startRemark(_: Result, form: FormData) {
  return run(async (user) => {
    const semester = int(form, "semester");
    if (!(semester >= 1 && semester <= 8)) throw new UserError("Choose a semester.");
    return opened(await documents.startRemark(user, id(form, "mentee"), semester, byHand(form)));
  });
}
export async function startMinutes(_: Result, form: FormData) {
  return run(async (user) => opened(await documents.startMinutes(user, id(form, "meeting"), byHand(form))));
}
export async function startCircular(_: Result, form: FormData) {
  return run(async (user) => opened(await documents.startCircular(user, { subject: text(form, "subject"), points: text(form, "points"), audience: ids(form, "mentee") }, byHand(form))));
}
export async function reviewDraft(_: Result, form: FormData) {
  return run(async (user) => {
    const doc = id(form, "document"), version = id(form, "version"), body = String(form.get("body") ?? "");
    switch (text(form, "do")) {
      case "approve": await documents.approve(user, doc, version, body); return { go: `/documents/${doc}` };
      case "reject": await documents.reject(user, doc, version); return { go: `/documents/${doc}` };
      case "redraft": return { warning: await documents.redraft(user, doc), ok: "New draft ready." };
      default: await documents.saveDraft(user, doc, version, body); return { ok: "Draft saved. It is not approved yet." };
    }
  });
}
export async function redraft(_: Result, form: FormData) {
  return run(async (user) => ({ warning: await documents.redraft(user, id(form, "document"), byHand(form)), ok: "New draft ready." }));
}
export async function revise(_: Result, form: FormData) {
  return run((user) => documents.revise(user, id(form, "document")));
}
