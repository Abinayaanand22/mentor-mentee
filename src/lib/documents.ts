import { createHash } from "node:crypto";
import { audit, fileAccess, isCurrentMentor, menteeIdOf, NotFound, requireMentor, requireRole, UserError, type User } from "./access";
import { aiConfigured, draftWithClaude, type Drafter, type Secrets } from "./ai";
import { all, one, pool, transaction, type Db } from "./db";

export type DocumentType = "remark" | "minutes" | "circular";
export type Fact = [label: string, value: string];
export type Circular = { subject: string; date: string; points: string; audience: number[] };

export type Doc = {
  id: number; type: DocumentType; title: string; mentor_id: number; mentee_id: number | null; semester: number | null;
  meeting_id: number | null; circular: Circular | null; draft_version_id: number | null; approved_version_id: number | null;
};
export type Version = { id: number; body: string; origin: "ai" | "person"; model: string | null; facts: Fact[]; created_at: Date; author: string; approved_at: Date | null; approver: string | null };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
const clean = (text: string) => text.replace(/\r\n/g, "\n").trim();

async function menteesOf(doc: Pick<Doc, "type" | "mentee_id" | "meeting_id">, db: Db = pool) {
  if (doc.type === "remark") return [doc.mentee_id!];
  return (await all<{ mentee_id: number }>(db, "select mentee_id from meeting_attendees where meeting_id = $1", [doc.meeting_id])).map((r) => r.mentee_id);
}

/** Who may see drafts, edit and approve. */
async function canManage(user: User, doc: Doc, db: Db = pool) {
  if (doc.type === "circular") return user.role === "mentor" && doc.mentor_id === user.id;
  return isCurrentMentor(user, await menteesOf(doc, db), db);
}

// ---------- facts ----------

async function remarkFacts(menteeId: number, semester: number): Promise<Fact[]> {
  const facts: Fact[] = [];
  const student = await one<{ name: string; batch: string }>(pool,
    "select u.name, b.name as batch from mentees m join users u on u.id = m.user_id join batches b on b.id = m.batch_id where m.id = $1", [menteeId]);
  facts.push(["Student", student!.name], ["Batch", student!.batch], ["Semester", String(semester)]);
  const attendance = await all<{ subject: string | null; pct: number }>(pool, `
    select s.name as subject, round(100.0 * sum(attended) / sum(held), 1) as pct from attendance a join subjects s on s.id = a.subject_id
    where mentee_id = $1 and semester = $2 group by rollup (s.name) order by s.name nulls first`, [menteeId, semester]);
  for (const row of attendance) facts.push([row.subject ? `Attendance in ${row.subject}` : "Overall attendance", `${row.pct}%`]);
  const marks = await all<{ subject: string; exam: string; score: number | null; max_score: number }>(pool,
    "select s.name as subject, exam, score, max_score from marks m join subjects s on s.id = m.subject_id where mentee_id = $1 and semester = $2 order by exam, s.name", [menteeId, semester]);
  for (const row of marks) facts.push([`${row.exam}, ${row.subject}`, row.score === null ? "absent" : `${row.score} out of ${row.max_score}`]);
  const results = await all<{ semester: number; sgpa: number; cgpa: number; arrears: number }>(pool,
    "select semester, sgpa, cgpa, arrears from semester_results where mentee_id = $1 and semester <= $2 order by semester desc limit 2", [menteeId, semester]);
  for (const row of results) facts.push([`Semester ${row.semester} result`, `SGPA ${row.sgpa}, CGPA ${row.cgpa}, arrears ${row.arrears}`]);
  if (facts.length === 3) throw new UserError("There is no attendance, mark or result for this semester yet, so there is nothing to base a remark on.");
  const minutes = await all<{ held_on: string; body: string }>(pool, `
    select mt.held_on, v.body from documents d join meetings mt on mt.id = d.meeting_id
    join meeting_attendees a on a.meeting_id = mt.id and a.mentee_id = $1 and a.semester = $2
    join document_versions v on v.id = d.approved_version_id
    where mt.kind <> 'Group' order by mt.held_on`, [menteeId, semester]);
  for (const row of minutes) facts.push([`Approved minutes of ${row.held_on}`, row.body]);
  const activities = await all<{ kind: string; title: string }>(pool,
    "select kind, title from activities where mentee_id = $1 and semester = $2 and verified_by is not null order by id", [menteeId, semester]);
  for (const row of activities) facts.push([row.kind, row.title]);
  return facts;
}

async function minutesFacts(meetingId: number): Promise<Fact[]> {
  const meeting = await one<{ held_on: string; kind: string; topic: string; notes: string }>(pool, "select held_on, kind, topic, notes from meetings where id = $1", [meetingId]);
  if (!meeting) throw new NotFound();
  const present = await all<{ name: string }>(pool,
    "select u.name from meeting_attendees a join mentees m on m.id = a.mentee_id join users u on u.id = m.user_id where a.meeting_id = $1 order by m.roll_no", [meetingId]);
  const actions = await all<{ name: string; body: string; due_on: string | null }>(pool,
    "select u.name, i.body, i.due_on from action_items i join mentees m on m.id = i.mentee_id join users u on u.id = m.user_id where i.meeting_id = $1 order by i.id", [meetingId]);
  return [
    ["Date", meeting.held_on], ["Type", meeting.kind], ["Topic", meeting.topic],
    ["Mentees", present.map((p) => p.name).join(", ")],
    ["Mentor's notes", meeting.notes],
    ...actions.map((a): Fact => ["Action", `${a.name}: ${a.body}${a.due_on ? `, due ${a.due_on}` : ""}`]),
  ];
}

const circularFacts = (circular: Circular): Fact[] =>
  [["Subject", circular.subject], ["Date", circular.date], ["Key points", circular.points], ["Audience", `${circular.audience.length} mentees`]];

async function peopleToHide(mentor: User, menteeIds: number[]): Promise<Secrets> {
  const rows = await all<{ name: string; roll_no: string; phone: string; address: string; guardian_name: string; guardian_phone: string }>(pool, `
    select u.name, m.roll_no, m.phone, m.address, m.guardian_name, m.guardian_phone from mentees m join users u on u.id = m.user_id
    where m.id = any($1) or m.id in (select mentee_id from mentor_assignments where mentor_id = $2 and end_date is null)
    order by m.id = any($1) desc, m.id`, [menteeIds, mentor.id]);
  return [
    ...rows.map((r, i) => ({ placeholder: `STUDENT_${i + 1}`, name: r.name, others: [r.roll_no, r.phone, r.address] })),
    ...rows.flatMap((r, i) => (r.guardian_name ? [{ placeholder: `GUARDIAN_${i + 1}`, name: r.guardian_name, others: [r.guardian_phone] }] : [])),
    { placeholder: "MENTOR", name: mentor.name },
  ];
}

/** Figures in the text that do not appear in the facts, for the mentor to double-check. */
export function unsupportedFigures(body: string, facts: Fact[]) {
  const figures = (text: string) => text.match(/\d+(?:\.\d+)?/g)?.map(Number) ?? [];
  const known = new Set(figures(facts.flat().join(" ")));
  const withoutNumbering = body.replace(/^\s*\d+[.)]\s/gm, "");
  return [...new Set(figures(withoutNumbering).filter((n) => !known.has(n)))];
}

// ---------- drafting ----------

async function gather(user: User, doc: Doc) {
  if (doc.type === "remark") return remarkFacts(doc.mentee_id!, doc.semester!);
  if (doc.type === "minutes") return minutesFacts(doc.meeting_id!);
  return circularFacts(doc.circular!);
}

async function addVersion(db: Db, doc: { id: number }, user: User, version: { body: string; origin: "ai" | "person"; model?: string; facts: Fact[] }) {
  const row = await one<{ id: number }>(db,
    "insert into document_versions (document_id, body, origin, model, facts, created_by) values ($1, $2, $3, $4, $5, $6) returning id",
    [doc.id, version.body, version.origin, version.model ?? null, JSON.stringify(version.facts), user.id]);
  await db.query("update documents set draft_version_id = $1 where id = $2", [row!.id, doc.id]);
  return row!.id;
}

/** Writes a fresh draft. Returns a message when the AI could not be used and a blank draft was opened instead. */
async function draft(user: User, doc: Doc, byHand: boolean, drafter: Drafter): Promise<string | undefined> {
  const facts = await gather(user, doc);
  let body = "", model: string | undefined, warning: string | undefined;
  if (!byHand && drafter === draftWithClaude && !aiConfigured()) {
    warning = "AI drafting is not set up yet, so please write the text by hand.";
  } else if (!byHand) {
    try {
      const people = await peopleToHide(user, doc.type === "circular" ? [] : await menteesOf(doc));
      ({ body, model } = await drafter(doc.type, facts, people));
    } catch (error) {
      console.error("AI draft failed:", error instanceof Error ? error.message : error);
      warning = "The AI service could not write a draft just now. Try again, or write the text by hand.";
    }
  }
  if (warning && doc.draft_version_id) return warning; // keep the draft they already have
  await transaction(async (db) => {
    const now = await lock(db, doc.id);
    if (now.draft_version_id !== doc.draft_version_id) throw new UserError("This draft changed while a new one was being written. Reload to see it.");
    await addVersion(db, doc, user, { body, origin: model ? "ai" : "person", model, facts });
    await audit(user, model ? "AI draft created" : "blank draft created", `document ${doc.id}`, db);
  });
  return warning;
}

async function lock(db: Db, id: number) {
  const doc = await one<Doc>(db, "select * from documents where id = $1 for update", [id]);
  if (!doc) throw new NotFound();
  return doc;
}

type Started = { id: number; warning?: string };

export async function startRemark(user: User, menteeId: number, semester: number, byHand = false, drafter = draftWithClaude): Promise<Started> {
  await requireMentor(user, [menteeId]);
  const existing = await one<Doc>(pool, "select * from documents where type = 'remark' and mentee_id = $1 and semester = $2", [menteeId, semester]);
  if (existing) return { id: existing.id };
  await remarkFacts(menteeId, semester);
  const doc = await one<Doc>(pool,
    "insert into documents (type, title, mentor_id, mentee_id, semester) values ('remark', $1, $2, $3, $4) returning *",
    [`Semester ${semester} remark`, user.id, menteeId, semester]);
  return { id: doc!.id, warning: await draft(user, doc!, byHand, drafter) };
}

export async function startMinutes(user: User, meetingId: number, byHand = false, drafter = draftWithClaude): Promise<Started> {
  const ids = await menteesOf({ type: "minutes", mentee_id: null, meeting_id: meetingId });
  await requireMentor(user, ids);
  const existing = await one<Doc>(pool, "select * from documents where type = 'minutes' and meeting_id = $1", [meetingId]);
  if (existing) return { id: existing.id };
  const doc = await one<Doc>(pool, `
    insert into documents (type, title, mentor_id, meeting_id) select 'minutes', 'Minutes: ' || topic, $1, id from meetings where id = $2 returning *`, [user.id, meetingId]);
  return { id: doc!.id, warning: await draft(user, doc!, byHand, drafter) };
}

export async function startCircular(user: User, input: { subject: string; points: string; audience: number[] }, byHand = false, drafter = draftWithClaude): Promise<Started> {
  requireRole(user, "mentor");
  if (!input.subject || !input.points) throw new UserError("Enter a subject and the key points.");
  if (!input.audience.length) throw new UserError("Select at least one mentee to receive it.");
  await requireMentor(user, input.audience);
  const doc = await one<Doc>(pool, "insert into documents (type, title, mentor_id, circular) values ('circular', $1, $2, $3) returning *",
    [input.subject, user.id, JSON.stringify({ ...input, date: today() })]);
  return { id: doc!.id, warning: await draft(user, doc!, byHand, drafter) };
}

async function managed(user: User, id: number) {
  const doc = await one<Doc>(pool, "select * from documents where id = $1", [id]);
  if (!doc || !(await canManage(user, doc))) throw new NotFound();
  return doc;
}

export async function redraft(user: User, id: number, byHand = false, drafter = draftWithClaude) {
  return draft(user, await managed(user, id), byHand, drafter);
}

/** Saves the mentor's wording. `versionId` is the draft they were looking at. */
async function saveIn(db: Db, user: User, id: number, versionId: number, rawBody: string) {
  const doc = await lock(db, id);
  if (!(await canManage(user, doc, db))) throw new NotFound();
  if (doc.draft_version_id !== versionId) throw new UserError("This draft has changed since you opened it. Reload the page and check the latest text.");
  const body = clean(rawBody);
  if (!body) throw new UserError("Write some text first.");
  const version = await one<Version>(db, "select * from document_versions where id = $1", [versionId]);
  if (version!.body === body) return { doc, versionId, body };
  return { doc, versionId: await addVersion(db, doc, user, { body, origin: "person", facts: version!.facts }), body };
}

export async function saveDraft(user: User, id: number, versionId: number, body: string) {
  await transaction((db) => saveIn(db, user, id, versionId, body));
}

/** Makes exactly the text the mentor submitted official. */
export async function approve(user: User, id: number, versionId: number, rawBody: string) {
  await transaction(async (db) => {
    const saved = await saveIn(db, user, id, versionId, rawBody);
    if (/\[to be filled\]/i.test(saved.body)) throw new UserError("Replace every [to be filled] before approving.");
    await db.query("insert into approvals (document_id, version_id, approver_id, body_sha256) values ($1, $2, $3, $4)",
      [id, saved.versionId, user.id, createHash("sha256").update(saved.body).digest("hex")]);
    await db.query("update documents set approved_version_id = $1, draft_version_id = null where id = $2", [saved.versionId, id]);
    if (saved.doc.type === "circular") {
      await db.query(`insert into circular_recipients (document_id, mentee_id) select $1, unnest($2::int[])
        on conflict (document_id, mentee_id) do update set read_at = null`, [id, saved.doc.circular!.audience]);
    }
    await audit(user, "approved", `document ${id}, version ${saved.versionId}`, db);
  });
}

export async function reject(user: User, id: number, versionId: number) {
  await transaction(async (db) => {
    const doc = await lock(db, id);
    if (!(await canManage(user, doc, db))) throw new NotFound();
    if (doc.draft_version_id !== versionId) throw new UserError("This draft has changed since you opened it. Reload the page first.");
    await db.query("update documents set draft_version_id = null where id = $1", [id]);
    await audit(user, "rejected draft", `document ${id}, version ${versionId}`, db);
  });
}

/** Opens a new draft from the approved text. The approved text stays official until the new one is approved. */
export async function revise(user: User, id: number) {
  await transaction(async (db) => {
    const doc = await lock(db, id);
    if (!(await canManage(user, doc, db))) throw new NotFound();
    if (doc.draft_version_id) throw new UserError("There is already a draft waiting for this document.");
    if (!doc.approved_version_id) throw new UserError("There is no approved text to revise.");
    const version = await one<Version>(db, "select * from document_versions where id = $1", [doc.approved_version_id]);
    await addVersion(db, doc, user, { body: version!.body, origin: "person", facts: version!.facts });
  });
}

// ---------- reading ----------

const VERSION_SQL = `select v.*, u.name as author, a.approved_at, au.name as approver from document_versions v
  join users u on u.id = v.created_by left join approvals a on a.version_id = v.id left join users au on au.id = a.approver_id`;

export type OpenDoc = { doc: Doc; manage: boolean; approved?: Version; draft?: Version; versions: Version[]; recipients: { name: string; roll_no: string; read_at: Date | null }[] };

/** Everyone except the managing mentor gets approved text only. Drafts never leave this function for them. */
export async function openDocument(user: User, id: number): Promise<OpenDoc> {
  const doc = await one<Doc>(pool, "select * from documents where id = $1", [id]);
  if (!doc) throw new NotFound();
  const recipients = await all<{ mentee_id: number; name: string; roll_no: string; read_at: Date | null }>(pool,
    "select r.mentee_id, u.name, m.roll_no, r.read_at from circular_recipients r join mentees m on m.id = r.mentee_id join users u on u.id = m.user_id where document_id = $1 order by m.roll_no", [id]);
  if (await canManage(user, doc)) {
    const versions = await all<Version>(pool, `${VERSION_SQL} where v.document_id = $1 order by v.id desc`, [id]);
    return {
      doc, manage: true, versions, recipients,
      draft: versions.find((v) => v.id === doc.draft_version_id), approved: versions.find((v) => v.id === doc.approved_version_id),
    };
  }
  if (!doc.approved_version_id || !(await canRead(user, doc, recipients.map((r) => r.mentee_id)))) throw new NotFound();
  const approved = await one<Version>(pool, `${VERSION_SQL} where v.id = $1`, [doc.approved_version_id]);
  if (doc.type === "circular" && user.role === "mentee") {
    await pool.query("update circular_recipients set read_at = coalesce(read_at, now()) where document_id = $1 and mentee_id = $2", [id, await menteeIdOf(user)]);
  }
  return { doc: { ...doc, draft_version_id: null }, manage: false, approved: { ...approved!, facts: [], model: null }, versions: [], recipients: [] };
}

async function canRead(user: User, doc: Doc, recipientIds: number[]) {
  const ids = doc.type === "circular" ? recipientIds : await menteesOf(doc);
  if (user.role === "mentee") return ids.includes((await menteeIdOf(user)) ?? -1);
  if (doc.type === "circular" && user.role === "mentor") return false;
  for (const id of ids) if (await fileAccess(user, id).then(() => true, () => false)) return true;
  return false;
}

export type DocRow = { id: number; type: DocumentType; title: string; about: string; created_at: Date; approved_at: Date | null; waiting: boolean; read_at?: Date | null; reads?: number; sent?: number };

export async function draftsWaiting(user: User) {
  requireRole(user, "mentor");
  const docs = await all<DocRow & Doc>(pool, `
    select d.*, true as waiting, null as approved_at,
      coalesce((select u.name from mentees m join users u on u.id = m.user_id where m.id = d.mentee_id),
               (select string_agg(u.name, ', ') from meeting_attendees a join mentees m on m.id = a.mentee_id join users u on u.id = m.user_id where a.meeting_id = d.meeting_id),
               'Circular') as about
    from documents d where draft_version_id is not null
      and case when d.type = 'circular' then d.mentor_id = $1 else exists (
        select 1 from mentor_assignments ma where ma.mentor_id = $1 and ma.end_date is null
          and (ma.mentee_id = d.mentee_id or ma.mentee_id in (select mentee_id from meeting_attendees a where a.meeting_id = d.meeting_id))) end
    order by d.id desc`, [user.id]);
  const allowed = await Promise.all(docs.map((doc) => canManage(user, doc)));
  return docs.filter((_, i) => allowed[i]);
}

export async function listCirculars(user: User) {
  if (user.role === "mentee") {
    return all<DocRow>(pool, `select d.id, d.type, d.title, u.name as about, d.created_at, a.approved_at, false as waiting, r.read_at
      from circular_recipients r join documents d on d.id = r.document_id join approvals a on a.version_id = d.approved_version_id
      join users u on u.id = d.mentor_id where r.mentee_id = $1 order by a.approved_at desc`, [await menteeIdOf(user)]);
  }
  requireRole(user, "mentor");
  return all<DocRow>(pool, `select d.id, d.type, d.title, '' as about, d.created_at, a.approved_at, d.draft_version_id is not null as waiting,
      (select count(*)::int from circular_recipients r where r.document_id = d.id) as sent,
      (select count(read_at)::int from circular_recipients r where r.document_id = d.id) as reads
    from documents d left join approvals a on a.version_id = d.approved_version_id
    where d.type = 'circular' and d.mentor_id = $1 order by d.id desc`, [user.id]);
}
