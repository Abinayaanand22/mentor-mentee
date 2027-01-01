import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Empty, Field, Page, showDate } from "@/components/ui";
import { activityRows, adviceRows, attendanceRows, examSheet, EXAMS, myStudents, resultRows, type Student } from "@/lib/reports";
import { allow, requireUser } from "@/lib/session";
import { addAdvice, addReportActivity, removeAdvice, saveAttendanceSheet, saveExamSheet, saveResultSheet } from "../actions";
import { KINDS, readQuery, type Search } from "./query";

export default async function Reports({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  allow(user, "mentor");
  const q = readQuery(await searchParams);
  const students = await myStudents(user);
  const years = [...new Set(students.map((s) => s.year))];
  const year = years.includes(q.year) ? q.year : years[0];
  const print = new URLSearchParams({ kind: q.kind, month: q.month, term: q.term, exam: q.exam });
  const byYear = q.kind === "exam" || q.kind === "university";

  return (
    <Page user={user} title="Reports" lead="Fill in, save, then print in the department's layout.">
      <nav className="years" aria-label="Report">{KINDS.map(([kind, label]) => <Link key={kind} href={`/reports?kind=${kind}`} aria-current={kind === q.kind ? "page" : undefined}>{label}</Link>)}</nav>
      <section>
        {!students.length ? <Empty>No mentees are assigned to you yet. The portal admin assigns them.</Empty> : <>
          {(q.kind === "attendance" || byYear) && <form className="grid" key={`${q.kind}-${year}-${q.term}-${q.exam}-${q.month}`}>
            <input type="hidden" name="kind" value={q.kind} />
            {q.kind === "attendance" && <Field label="Month"><input name="month" type="month" defaultValue={q.month} /></Field>}
            {byYear && <><Field label="Year"><select name="year" defaultValue={year}>{years.map((y) => <option key={y} value={y}>Year {y}</option>)}</select></Field>
              <Field label="Semester"><select name="term" defaultValue={q.term}><option value="odd">Odd (June to December)</option><option value="even">Even (January to May)</option></select></Field></>}
            {q.kind === "exam" && <><Field label="Exam"><select name="exam" defaultValue={q.exam}>{EXAMS.map(([code, label]) => <option key={code} value={code}>{label}</option>)}</select></Field>
              <Field label="New subjects, separated by commas"><input name="subjects" defaultValue={q.subjects.join(", ")} placeholder="DS, JAVA, OS" /></Field></>}
            <div><button className="quiet">Show</button></div>
          </form>}
          {q.kind === "attendance" && <Attendance rows={await attendanceRows(user, q.month)} month={q.month} />}
          {q.kind === "exam" && <Exam sheet={await examSheet(user, year, q.term, q.exam, q.subjects)} exam={q.exam} />}
          {q.kind === "university" && <University sheet={await resultRows(user, year, q.term)} />}
          {q.kind === "placement" && <Placement rows={await activityRows(user)} students={students} />}
          {q.kind === "advice" && <Advice rows={await adviceRows(user)} students={students} today={q.today} />}
          <p><Link className="button" href={`/reports/print?${print}`}>Open the printable report</Link></p>
        </>}
      </section>
    </Page>
  );
}

const cell = { minWidth: 76 };

function Attendance({ rows, month }: { rows: Awaited<ReturnType<typeof attendanceRows>>; month: string }) {
  return (
    <ActionForm key={month} action={saveAttendanceSheet}>
      <input type="hidden" name="month" value={month} />
      <Field label="Total working days this month"><input name="total" inputMode="decimal" defaultValue={rows.find((r) => r.held)?.held ?? ""} /></Field>
      <div className="scroll"><table><thead><tr><th>Year</th><th>Register no.</th><th>Name</th><th>Days present</th><th>Total, if different</th><th>Percentage</th><th>Remarks</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.year}</td><td>{r.roll_no}</td><td>{r.name}<input type="hidden" name="mentee" value={r.id} /></td>
          <td><input name={`present_${r.id}`} inputMode="decimal" defaultValue={r.present ?? ""} style={cell} aria-label={`Days present, ${r.name}`} /></td>
          <td><input name={`held_${r.id}`} inputMode="decimal" defaultValue={r.held ?? ""} style={cell} aria-label={`Total days, ${r.name}`} /></td>
          <td>{r.percent}</td>
          <td><input name={`remarks_${r.id}`} defaultValue={r.remarks} aria-label={`Remarks, ${r.name}`} style={{ minWidth: 140 }} /></td></tr>)}</tbody></table></div>
      <button>Save attendance</button>
    </ActionForm>
  );
}

function Exam({ sheet, exam }: { sheet: Awaited<ReturnType<typeof examSheet>>; exam: string }) {
  if (!sheet.subjects.length) return <Empty>Type the subject names in the box above, for example DS, JAVA, OS, and press Show.</Empty>;
  return (
    <ActionForm key={`${exam}-${sheet.semester}-${sheet.subjects.length}`} action={saveExamSheet}>
      <input type="hidden" name="semester" value={sheet.semester} /><input type="hidden" name="exam" value={exam} />
      {sheet.subjects.map((s) => <input key={s.code} type="hidden" name="subject" value={s.title} />)}
      <p className="muted">Semester {sheet.semester}. Marks are out of 100. Type AB for absent. Leave blank for no mark.</p>
      <div className="scroll"><table><thead><tr><th>Register no.</th><th>Name</th>{sheet.subjects.map((s) => <th key={s.code}>{s.title}</th>)}<th>Failed</th></tr></thead>
        <tbody>{sheet.students.map((r) => <tr key={r.id}><td>{r.roll_no}</td><td>{r.name}<input type="hidden" name="mentee" value={r.id} /></td>
          {r.marks.map((m, i) => <td key={sheet.subjects[i].code}><input name={`mark_${r.id}_${i}`} defaultValue={m} style={cell} aria-label={`${sheet.subjects[i].title}, ${r.name}`} /></td>)}
          <td>{r.failed}</td></tr>)}</tbody></table></div>
      <button>Save marks</button>
    </ActionForm>
  );
}

function University({ sheet }: { sheet: Awaited<ReturnType<typeof resultRows>> }) {
  return (
    <ActionForm key={sheet.semester} action={saveResultSheet}>
      <input type="hidden" name="semester" value={sheet.semester} />
      <p className="muted">Semester {sheet.semester} university result.</p>
      <div className="scroll"><table><thead><tr><th>Register no.</th><th>Name</th><th>SGPA</th><th>CGPA</th><th>Arrears</th></tr></thead>
        <tbody>{sheet.students.map((r) => <tr key={r.id}><td>{r.roll_no}</td><td>{r.name}<input type="hidden" name="mentee" value={r.id} /></td>
          {(["sgpa", "cgpa", "arrears"] as const).map((f) => <td key={f}><input name={`${f}_${r.id}`} inputMode="decimal" defaultValue={r.result?.[f] ?? ""} style={cell} aria-label={`${f}, ${r.name}`} /></td>)}</tr>)}</tbody></table></div>
      <button>Save results</button>
    </ActionForm>
  );
}

const Mentee = ({ students }: { students: Student[] }) =>
  <Field label="Mentee"><select name="mentee">{students.map((s) => <option key={s.id} value={s.id}>{s.roll_no} {s.name}</option>)}</select></Field>;

function Placement({ rows, students }: { rows: Awaited<ReturnType<typeof activityRows>>; students: Student[] }) {
  return (<>
    <ActionForm action={addReportActivity} clear>
      <div className="grid"><Mentee students={students} />
        <Field label="Type"><select name="kind">{["Placement", "Internship", "Certificate", "Event", "Other"].map((k) => <option key={k}>{k}</option>)}</select></Field>
        <Field label="Activity"><input name="title" required placeholder="Attended campus drive" /></Field>
        <Field label="Details"><input name="details" placeholder="Company, date, result" /></Field></div>
      <button>Add activity</button>
    </ActionForm>
    {rows.length ? <ul className="items">{rows.map((r) => <li key={r.id}><span>{r.student.name}: {r.kind}, <strong>{r.title}</strong> {r.details}</span><span className="muted">Semester {r.semester}</span></li>)}</ul> : <Empty>No activities recorded.</Empty>}
  </>);
}

function Advice({ rows, students, today }: { rows: Awaited<ReturnType<typeof adviceRows>>; students: Student[]; today: string }) {
  return (<>
    <ActionForm action={addAdvice} clear>
      <div className="grid"><Mentee students={students} /><Field label="Date"><input name="noted_on" type="date" defaultValue={today} required /></Field></div>
      <div className="grid">
        <Field label="Concern"><textarea name="concern" required placeholder="Low marks in AT2" /></Field>
        <Field label="Action taken"><textarea name="action_taken" placeholder="Informed parent, arranged extra class" /></Field>
        <Field label="Advice given"><textarea name="advice" placeholder="Revise daily and attend all classes" /></Field></div>
      <button>Add record</button>
    </ActionForm>
    {rows.length ? <ul className="items">{rows.map((r) => <li key={r.id}><span>{showDate(r.noted_on)}, {r.student.name}: <strong>{r.concern}</strong>{r.action_taken && <span style={{ display: "block" }}>Action: {r.action_taken}</span>}{r.advice && <span style={{ display: "block" }}>Advice: {r.advice}</span>}</span>
      <ActionForm action={removeAdvice} confirm="Remove this record?"><input type="hidden" name="advice" value={r.id} /><button className="small quiet">Remove</button></ActionForm></li>)}</ul> : <Empty>Nothing recorded yet.</Empty>}
  </>);
}
