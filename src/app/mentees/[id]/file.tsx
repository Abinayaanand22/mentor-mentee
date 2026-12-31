import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Attendance, DraftButtons, Empty, Field, Page, showDate, showMonth, showTime, yearOf } from "@/components/ui";
import type { FileAccess, User } from "@/lib/access";
import { ACTIVITY_KINDS, loadSemester, menteeActions, openFile, privateNotes, RESIDENCES, type Profile, type Semester } from "@/lib/mentees";
import { load } from "@/lib/session";
import { addActivity, addPrivateNote, saveAttendance, saveMark, saveProfile, saveResult, setActionDone, startRemark, verifyActivity, verifyProfile } from "../../actions";

export async function MenteeFile({ user, id, year: asked, base }: { user: User; id: number; year?: string; base: string }) {
  const { access, profile } = await load(() => openFile(user, id));
  const last = yearOf(profile.semester);
  const year = asked && /^[1-4]$/.test(asked) ? Number(asked) : last;
  const [first, second, actions, notes] = await Promise.all([
    loadSemester(access, id, year * 2 - 1), loadSemester(access, id, year * 2), menteeActions(id), access === "mentor" ? privateNotes(user, id) : [],
  ]);
  return (
    <Page user={user} title={access === "self" ? "My file" : profile.name}
      lead={<>{access === "self" && `${profile.name}, `}{profile.roll_no}, {profile.batch}, {profile.graduated ? "graduated" : `semester ${profile.semester}`}. Mentor: {profile.mentor ?? "not assigned"}. <Link href={`/mentees/${id}/print`}>Print full file</Link></>}>
      <nav className="years" aria-label="Year">{[1, 2, 3, 4].map((y) => <Link key={y} href={`${base}?year=${y}`} aria-current={y === year ? "page" : undefined}>Year {y}</Link>)}</nav>
      {[first, second].map((s) => <SemesterView key={s.semester} s={s} id={id} access={access} current={profile.semester} />)}
      {access !== "hod" && <AddRecords key={year} id={id} year={year} access={access} current={profile.semester} />}
      <section><h2>Action items</h2>
        {actions.length ? <ul className="items">{actions.map((a) => <li key={a.id}><span>{a.body} {a.done_at ? <span className="tag">Done {showDate(a.done_at)}</span> : a.due_on && <span className={a.overdue ? "tag bad" : "muted"}>Due {showDate(a.due_on)}</span>}</span>
          {access === "mentor" && <ActionForm action={setActionDone}><input type="hidden" name="action" value={a.id} /><button className="small quiet" name="done" value={a.done_at ? "no" : "yes"}>{a.done_at ? "Reopen" : "Mark done"}</button></ActionForm>}</li>)}</ul> : <Empty>No action items yet.</Empty>}
      </section>
      <Details profile={profile} access={access} />
      {access === "mentor" && <section><h2>Private notes</h2><p className="muted">Only you can read these. They are never sent to the AI, shown to the mentee or passed to a new mentor.</p>
        <ActionForm action={addPrivateNote} clear><input type="hidden" name="mentee" value={id} /><Field label="New note"><textarea name="body" required /></Field><button>Save note</button></ActionForm>
        {notes.map((n) => <div key={n.id}><h3>{showTime(n.created_at)}</h3><p className="body">{n.body}</p></div>)}</section>}
    </Page>
  );
}

export function Records({ s }: { s: Semester }) {
  const exams = [...new Set(s.marks.map((m) => m.exam))];
  const subjects = [...new Map(s.marks.map((m) => [m.code, m.subject]))];
  return (<>
    <dl className="figures">
      <div><dt>Attendance</dt><dd>{s.overall === null ? "-" : `${s.overall}%`}</dd></div>
      <div><dt>SGPA</dt><dd>{s.result?.sgpa ?? "-"}</dd></div><div><dt>CGPA</dt><dd>{s.result?.cgpa ?? "-"}</dd></div><div><dt>Arrears</dt><dd>{s.result?.arrears ?? "-"}</dd></div>
    </dl>
    {s.attendance.length > 0 && <div className="keep"><h3>Attendance by subject</h3><div className="scroll"><table><thead><tr><th>Subject</th><th className="n">Held</th><th className="n">Attended</th><th>Percentage</th></tr></thead>
      <tbody>{s.attendance.map((a) => <tr key={a.code}><td>{a.code} {a.subject}</td><td className="n">{a.held}</td><td className="n">{a.attended}</td><td><Attendance value={a.pct} /></td></tr>)}</tbody></table></div>
      <p className="muted">By month: {s.months.map((m) => `${showMonth(m.month)} ${m.pct}%`).join(", ")}</p></div>}
    {exams.length > 0 && <div className="keep"><h3>Marks</h3><div className="scroll"><table><thead><tr><th>Subject</th>{exams.map((e) => <th key={e} className="n">{e}</th>)}</tr></thead>
      <tbody>{subjects.map(([code, name]) => <tr key={code}><td>{code} {name}</td>{exams.map((e) => { const m = s.marks.find((x) => x.code === code && x.exam === e); return <td key={e} className="n">{m ? (m.score === null ? "Absent" : `${m.score}/${m.max_score}`) : ""}</td>; })}</tr>)}</tbody></table></div></div>}
  </>);
}

function SemesterView({ s, id, access, current }: { s: Semester; id: number; access: FileAccess; current: number }) {
  if (s.semester > current) return <section><h2>Semester {s.semester}</h2><Empty>This semester has not started.</Empty></section>;
  const hasRecords = s.overall !== null || s.marks.length > 0 || s.result;
  return (
    <section>
      <h2>Semester {s.semester}{s.semester === current && ", current"}</h2>
      {hasRecords ? <Records s={s} /> : <Empty>No attendance or marks recorded.</Empty>}
      <h3>Mentor's remark</h3>
      {s.remark?.body ? <><p className="body">{s.remark.body}</p><p className="muted">Approved by {s.remark.approver}, {showDate(s.remark.approved_at)}. <Link href={`/documents/${s.remark.id}`}>Open</Link></p></>
        : s.remark ? <p><Link href={`/documents/${s.remark.id}`}>Open the draft remark</Link> <span className="tag wait">Not approved</span></p>
          : access === "mentor" && hasRecords ? <ActionForm action={startRemark}><input type="hidden" name="mentee" value={id} /><input type="hidden" name="semester" value={s.semester} /><DraftButtons what="remark" /></ActionForm> : <Empty>No approved remark yet.</Empty>}
      <h3>Meetings</h3>
      {s.meetings.length ? <ul className="items">{s.meetings.map((m) => <li key={m.id}><span>{showDate(m.held_on)}, {m.kind}: {access === "mentor" ? <Link href={`/meetings/${m.id}`}>{m.topic}</Link> : m.topic}</span>
        {m.approved ? <Link href={`/documents/${m.document_id}`}>Approved minutes</Link> : <span className="muted">No approved minutes</span>}</li>)}</ul> : <Empty>No meetings recorded.</Empty>}
      <h3>Activities</h3>
      {s.activities.length ? <ul className="items">{s.activities.map((a) => <li key={a.id}><span>{a.kind}: <strong>{a.title}</strong> {a.details}</span>
        {a.verified ? <span className="tag">Checked</span> : access === "mentor" ? <ActionForm action={verifyActivity}><input type="hidden" name="mentee" value={id} /><input type="hidden" name="activity" value={a.id} /><button className="small quiet">Mark as checked</button></ActionForm> : <span className="tag wait">Not checked yet</span>}</li>)}</ul> : <Empty>No activities recorded.</Empty>}
    </section>
  );
}

function AddRecords({ id, year, access, current }: { id: number; year: number; access: FileAccess; current: number }) {
  const semesters = [year * 2 - 1, year * 2].filter((n) => n <= current);
  if (!semesters.length) return null;
  const common = <><input type="hidden" name="mentee" value={id} /><Field label="Semester"><select name="semester" defaultValue={semesters.at(-1)}>{semesters.map((n) => <option key={n}>{n}</option>)}</select></Field></>;
  const subject = <><Field label="Subject code"><input name="code" required /></Field><Field label="Subject name" hint="Only for a new subject"><input name="subject" /></Field></>;
  return (
    <section><h2>Add to this year</h2>
      {access === "mentor" && <>
        <details><summary>Attendance</summary><ActionForm action={saveAttendance} clear><div className="grid">{common}{subject}<Field label="Month"><input name="month" type="month" required /></Field><Field label="Classes held"><input name="held" inputMode="numeric" required /></Field><Field label="Classes attended"><input name="attended" inputMode="numeric" required /></Field></div><button>Save attendance</button></ActionForm></details>
        <details><summary>Marks</summary><ActionForm action={saveMark} clear><div className="grid">{common}{subject}<Field label="Exam"><input name="exam" placeholder="Internal 1" required /></Field><Field label="Score"><input name="score" inputMode="decimal" required /></Field><Field label="Maximum"><input name="max" inputMode="decimal" required /></Field></div><button>Save marks</button></ActionForm></details>
        <details><summary>Semester result</summary><ActionForm action={saveResult} clear><div className="grid">{common}<Field label="SGPA"><input name="sgpa" inputMode="decimal" required /></Field><Field label="CGPA"><input name="cgpa" inputMode="decimal" required /></Field><Field label="Arrears"><input name="arrears" inputMode="numeric" required /></Field></div><button>Save result</button></ActionForm></details>
        <p className="muted">Saving the same subject and month, or the same exam, again replaces the earlier figure.</p></>}
      <details><summary>Activity, internship or certificate</summary><ActionForm action={addActivity} clear><div className="grid">{common}<Field label="Type"><select name="kind">{ACTIVITY_KINDS.map((k) => <option key={k}>{k}</option>)}</select></Field><Field label="Title"><input name="title" required /></Field><Field label="Details"><input name="details" /></Field></div><button>Save activity</button></ActionForm></details>
    </section>
  );
}

function Details({ profile: p, access }: { profile: Profile; access: FileAccess }) {
  const checked = p.verified_at ? <span className="tag">Checked by {p.verifier}, {showDate(p.verified_at)}</span> : <span className="tag wait">Not checked by the mentor yet</span>;
  const shown: [string, string][] = [["Email", p.email], ["Date of birth", showDate(p.date_of_birth)], ["Phone", p.phone], ["Address", p.address], ["Residence", p.residence], ["Parent or guardian", [p.guardian_name, p.guardian_relation].filter(Boolean).join(", ")], ["Parent or guardian phone", p.guardian_phone]];
  return (
    <section><h2>Personal details</h2><p>{checked}</p>
      <dl className="facts">{shown.map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v || "Not given"}</dd></div>)}</dl>
      {access === "mentor" && !p.verified_at && <ActionForm action={verifyProfile}><input type="hidden" name="mentee" value={p.id} /><button className="quiet">Mark details as checked</button></ActionForm>}
      {access !== "hod" && <details><summary>Edit details</summary><ActionForm action={saveProfile}><input type="hidden" name="mentee" value={p.id} />
        {access === "self" && <p className="muted">Your mentor will check any change you save.</p>}
        <div className="grid">
          <Field label="Date of birth"><input name="date_of_birth" type="date" defaultValue={p.date_of_birth ?? ""} /></Field>
          <Field label="Phone"><input name="phone" type="tel" defaultValue={p.phone} /></Field>
          <Field label="Residence"><select name="residence" defaultValue={p.residence}><option value="">Not given</option>{RESIDENCES.map((r) => <option key={r}>{r}</option>)}</select></Field>
          <Field label="Parent or guardian"><input name="guardian_name" defaultValue={p.guardian_name} /></Field>
          <Field label="Relation"><input name="guardian_relation" defaultValue={p.guardian_relation} /></Field>
          <Field label="Their phone"><input name="guardian_phone" type="tel" defaultValue={p.guardian_phone} /></Field></div>
        <Field label="Address"><textarea name="address" defaultValue={p.address} style={{ minHeight: 80 }} /></Field><button>Save details</button></ActionForm></details>}
    </section>
  );
}
