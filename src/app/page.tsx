import Link from "next/link";
import { ActionForm, SelectAll } from "@/components/ActionForm";
import { Attendance, DraftButtons, Empty, Field, Page, showDate } from "@/components/ui";
import { listMentees, menteeIdOf, type MenteeRow, type User } from "@/lib/access";
import { all, pool } from "@/lib/db";
import { draftsWaiting } from "@/lib/documents";
import { needsAttention } from "@/lib/flags";
import { mentorActions } from "@/lib/mentees";
import { requireUser } from "@/lib/session";
import { addBatch, addDepartment, addStaff, advanceBatch, assignMentor, removeBatch, removeDepartment, resetPassword, setActionDone, setActive, startRemark } from "./actions";
import { MenteeFile } from "./mentees/[id]/file";
import { KINDS } from "./reports/query";

export default async function Home({ searchParams }: { searchParams: Promise<{ year?: string; q?: string }> }) {
  const user = await requireUser();
  const search = await searchParams;
  if (user.role === "admin") return <Admin user={user} q={search.q?.trim() ?? ""} />;
  if (user.role === "hod") return <Department user={user} />;
  if (user.role === "mentor") return <Mentor user={user} />;
  return <MenteeFile user={user} id={(await menteeIdOf(user))!} year={search.year} base="/" />;
}

function MenteeTable({ rows, mentor }: { rows: MenteeRow[]; mentor?: boolean }) {
  return (
    <div className="scroll"><table>
      <thead><tr><th>Roll no.</th><th>Name</th><th>Batch</th><th>Year</th><th>Attendance</th><th className="n">CGPA</th><th className="n">Arrears</th>{mentor && <th>Mentor</th>}<th>Details</th></tr></thead>
      <tbody>{rows.map((m) => (
        <tr key={m.id}>
          <td>{m.roll_no}</td><td><Link href={`/mentees/${m.id}`}>{m.name}</Link></td><td>{m.batch}</td>
          <td>{m.graduated ? "Graduated" : `Year ${Math.ceil(m.semester / 2)}, sem ${m.semester}`}</td><td><Attendance value={m.attendance} /></td>
          <td className="n">{m.cgpa ?? ""}</td><td className="n">{m.arrears ? <span className="tag bad">{m.arrears}</span> : m.arrears}</td>
          {mentor && <td>{m.mentor ?? <span className="tag bad">None</span>}</td>}<td>{m.verified ? "Checked" : <span className="tag wait">To check</span>}</td>
        </tr>))}</tbody>
    </table></div>
  );
}

async function Mentor({ user }: { user: User }) {
  const [mentees, drafts, actions, flags] = await Promise.all([listMentees(user), draftsWaiting(user), mentorActions(user), needsAttention(user)]);
  return (
    <Page user={user} title="Staff portal" lead={`Welcome, ${user.name}.`}>
      <section><h2>Reports to fill and print</h2>
        <div className="row">{KINDS.map(([kind, label]) => <Link key={kind} className="button" href={`/reports?kind=${kind}`}>{label}</Link>)}</div>
      </section>
      <section className={drafts.length ? "panel draft" : undefined}>
        <h2>{drafts.length ? `${drafts.length} ${drafts.length === 1 ? "draft needs" : "drafts need"} your decision` : "No drafts waiting"}</h2>
        {drafts.length ? <ul className="items">{drafts.map((d) => <li key={d.id}><span><Link href={`/documents/${d.id}`}>{d.title}</Link>, {d.about}</span><span>{showDate(d.created_at)}</span></li>)}</ul>
          : <Empty>AI drafts appear here until you approve or reject them.</Empty>}
      </section>
      <section><h2>Needs attention{flags.length > 0 && ` (${flags.length})`}</h2>
        {flags.length ? <ul className="items">{flags.map((f) => (
          <li key={f.id}><span><Link href={`/mentees/${f.id}`}>{f.name}</Link> <span className="muted">{f.roll_no}, semester {f.semester}</span>{f.reasons.map((r) => <span key={r} style={{ display: "block" }}>{r}</span>)}</span>
            {f.remark ? <Link href={`/documents/${f.remark}`}>{f.approved ? "Approved remark" : "Open draft remark"}</Link>
              : <ActionForm action={startRemark}><input type="hidden" name="mentee" value={f.id} /><input type="hidden" name="semester" value={f.semester} /><DraftButtons what="remark" /></ActionForm>}</li>))}</ul>
          : <Empty>No mentee has a failed subject, an absence, low attendance or arrears in their latest records.</Empty>}
      </section>
      <section><h2>Mentees</h2>{mentees.length ? <MenteeTable rows={mentees} /> : <Empty>No mentees are assigned to you yet. The portal admin assigns them.</Empty>}</section>
      <section><h2>Open action items</h2>
        {actions.length ? <ul className="items">{actions.map((a) => (
          <li key={a.id}><span><Link href={`/mentees/${a.mentee_id}`}>{a.name}</Link>: {a.body} {a.due_on && <span className={a.overdue ? "tag bad" : "muted"}>{a.overdue ? "Overdue, " : "Due "}{showDate(a.due_on)}</span>}</span>
            <ActionForm action={setActionDone}><input type="hidden" name="action" value={a.id} /><button className="small quiet" name="done" value="yes">Mark done</button></ActionForm></li>))}</ul>
          : <Empty>Action items from your meetings appear here.</Empty>}
      </section>
    </Page>
  );
}

async function Department({ user }: { user: User }) {
  const mentees = await listMentees(user);
  const current = mentees.filter((m) => !m.graduated);
  const low = current.filter((m) => m.attendance !== null && m.attendance < (Number(process.env.LOW_ATTENDANCE) || 75));
  return (
    <Page user={user} title="Department" lead="You can read files and approved documents. Drafts and mentors' own notes are not shown.">
      <section>
        <dl className="figures"><div><dt>Current mentees</dt><dd>{current.length}</dd></div><div><dt>Low attendance</dt><dd>{low.length}</dd></div>
          <div><dt>With arrears</dt><dd>{current.filter((m) => m.arrears).length}</dd></div><div><dt>Without a mentor</dt><dd>{current.filter((m) => !m.mentor).length}</dd></div></dl>
        {mentees.length ? <MenteeTable rows={mentees} mentor /> : <Empty>No students have been added to this department yet.</Empty>}
      </section>
    </Page>
  );
}

const LIMIT = 200;

async function Admin({ user, q }: { user: User; q: string }) {
  type Person = { id: number; name: string; email: string; role: string; active: boolean; department: string | null };
  type Student = { id: number; name: string; roll_no: string; batch: string; mentor: string | null };
  const like = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
  const [departments, batches, people, students, mentors] = await Promise.all([
    all<{ id: number; name: string }>(pool, "select * from departments order by name"),
    all<{ id: number; name: string; department: string; semester: number; graduated: boolean; n: number }>(pool, `select b.*, d.name as department, (select count(*)::int from mentees where batch_id = b.id) as n
      from batches b join departments d on d.id = b.department_id order by b.graduated, b.semester, b.name`),
    all<Person>(pool, `select u.id, u.name, u.email, u.role, u.active, d.name as department from users u left join departments d on d.id = u.department_id
      where u.name ilike $1 or u.email ilike $1 order by array_position(array['admin','hod','mentor','mentee'], u.role), u.name limit $2`, [like, LIMIT]),
    all<Student>(pool, `select m.id, u.name, m.roll_no, b.name as batch, mu.name as mentor from mentees m join users u on u.id = m.user_id join batches b on b.id = m.batch_id
      left join mentor_assignments ma on ma.mentee_id = m.id and ma.end_date is null left join users mu on mu.id = ma.mentor_id
      where not b.graduated and (u.name ilike $1 or m.roll_no ilike $1 or b.name ilike $1) order by ma.id is not null, m.roll_no limit $2`, [like, LIMIT]),
    all<{ id: number; name: string; n: number }>(pool, `select u.id, u.name, (select count(*)::int from mentor_assignments where mentor_id = u.id and end_date is null) as n
      from users u where role = 'mentor' and active order by u.name`),
  ]);
  return (
    <Page user={user} title="People" lead={<>Add staff, students, attendance and marks from Excel on the <Link href="/admin/import">Import</Link> page.</>}>
      <section><form className="row"><input name="q" defaultValue={q} placeholder="Find by name, email, roll number or batch" aria-label="Find people" style={{ flex: 1 }} /><button className="quiet">Find</button></form></section>
      <section>
        <h2>Add a staff member</h2>
        <p className="muted">Each staff member gets their own sign-in and sees only their own mentees. Then assign students to them below.</p>
        {departments.length ? <ActionForm action={addStaff} clear><div className="grid">
          <Field label="Name"><input name="name" required /></Field>
          <Field label="Email"><input name="email" type="email" required /></Field>
          <Field label="Role"><select name="role"><option value="mentor">Mentor</option><option value="hod">Head of department</option></select></Field>
          <Field label="Department"><select name="department">{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
        </div><button>Create staff login</button></ActionForm> : <Empty>Add a department first.</Empty>}
      </section>
      <section>
        <h2>Assign mentors</h2>
        {students.length ? <ActionForm action={assignMentor} clear>
          <SelectAll name="mentee" />
          <div className="scroll" style={{ maxHeight: 420 }}><table><thead><tr><th></th><th>Roll no.</th><th>Name</th><th>Batch</th><th>Current mentor</th></tr></thead>
            <tbody>{students.map((s) => <tr key={s.id}><td><input type="checkbox" name="mentee" value={s.id} aria-label={`Select ${s.name}`} style={{ width: 20, height: 20 }} /></td><td>{s.roll_no}</td><td>{s.name}</td><td>{s.batch}</td><td>{s.mentor ?? <span className="tag bad">None</span>}</td></tr>)}</tbody></table></div>
          {students.length === LIMIT && <p className="muted">Showing the first {LIMIT}. Use Find to narrow the list.</p>}
          <div className="row" style={{ marginTop: 14 }}><select name="mentor" aria-label="Mentor" required defaultValue="" style={{ width: "auto" }}><option value="" disabled>Choose a mentor</option>{mentors.map((m) => <option key={m.id} value={m.id}>{m.name} ({m.n} mentees)</option>)}</select><button>Assign to selected</button></div>
        </ActionForm> : <Empty>No students found. Add them from the Import page.</Empty>}
      </section>
      <section>
        <h2>Batches</h2>
        {batches.length > 0 && <ul className="items">{batches.map((b) => (
          <li key={b.id}><span><strong>{b.name}</strong>, {b.department}, {b.n} students, {b.graduated ? "graduated" : `semester ${b.semester}`}</span>
            {!b.graduated && <ActionForm action={advanceBatch} confirm={`Move ${b.name} ${b.semester === 8 ? "to graduated" : `to semester ${b.semester + 1}`}? This cannot be undone here.`}><input type="hidden" name="batch" value={b.id} /><input type="hidden" name="from" value={b.semester} />
              <button className="small quiet">{b.semester === 8 ? "Mark as graduated" : `Move to semester ${b.semester + 1}`}</button></ActionForm>}
            {b.n === 0 && <ActionForm action={removeBatch} confirm={`Remove the batch ${b.name}?`}><input type="hidden" name="batch" value={b.id} /><button className="small quiet">Remove</button></ActionForm>}</li>))}</ul>}
        {departments.length > 0 && <><h3>Departments</h3><ul className="items">{departments.map((d) => (
          <li key={d.id}><span>{d.name}</span>
            {!batches.some((b) => b.department === d.name) && <ActionForm action={removeDepartment} confirm={`Remove the department ${d.name}?`}><input type="hidden" name="department" value={d.id} /><button className="small quiet">Remove</button></ActionForm>}</li>))}</ul></>}
        <div className="two" style={{ marginTop: 20 }}>
          <div><h3>Add a department</h3><ActionForm action={addDepartment} clear><Field label="Name"><input name="name" required /></Field><button>Add department</button></ActionForm></div>
          <div><h3>Add a batch</h3>{departments.length ? <ActionForm action={addBatch} clear><div className="grid">
            <Field label="Name"><input name="name" placeholder="CSE 2026-30" required /></Field>
            <Field label="Department"><select name="department">{departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></Field>
            <Field label="Current semester"><select name="semester">{[1, 2, 3, 4, 5, 6, 7, 8].map((n) => <option key={n}>{n}</option>)}</select></Field></div><button>Add batch</button></ActionForm> : <Empty>Add a department first.</Empty>}</div>
        </div>
      </section>
      <section>
        <h2>Accounts</h2>
        <ul className="items">{people.map((p) => (
          <li key={p.id}><span>{p.name} <span className="muted">{p.email}, {p.role === "hod" ? "head of department" : p.role}{p.department && `, ${p.department}`}</span> {!p.active && <span className="tag bad">Deactivated</span>}</span>
            {p.id !== user.id && <span className="row"><ActionForm action={resetPassword} confirm={`Give ${p.name} a new temporary password? Their current one stops working.`}><input type="hidden" name="user" value={p.id} /><button className="small quiet">Reset password</button></ActionForm>
              <ActionForm action={setActive}><input type="hidden" name="user" value={p.id} /><button className="small quiet" name="active" value={p.active ? "no" : "yes"}>{p.active ? "Deactivate" : "Activate"}</button></ActionForm></span>}</li>))}</ul>
        {people.length === LIMIT && <p className="muted">Showing the first {LIMIT}. Use Find to narrow the list.</p>}
      </section>
    </Page>
  );
}
