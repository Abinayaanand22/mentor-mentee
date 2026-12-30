import { PrintButton } from "@/components/ActionForm";
import { college, showDate, yearOf } from "@/components/ui";
import { loadSemester, openFile } from "@/lib/mentees";
import { load, pageId, requireUser } from "@/lib/session";
import { Records } from "../file";

export default async function PrintFile({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = pageId((await params).id);
  const { access, profile: p } = await load(() => openFile(user, id));
  const semesters = await Promise.all(Array.from({ length: p.semester }, (_, i) => loadSemester(access, id, i + 1)));
  return (<>
    <title>{`${p.roll_no} mentee file`}</title>
    <div className="tools"><PrintButton /></div>
    <article className="sheet">
      <header><h1>{college()}</h1><p>Mentee file</p></header>
      <h2>{p.name}</h2>
      <p>Roll number {p.roll_no}. {p.department}, {p.batch}. Mentor: {p.mentor ?? "not assigned"}.</p>
      <p>Date of birth: {showDate(p.date_of_birth) || "not given"}. Phone: {p.phone || "not given"}. Parent or guardian: {p.guardian_name || "not given"} {p.guardian_phone}.</p>
      {semesters.map((s) => <section key={s.semester} className={s.semester % 2 && s.semester > 1 ? "year" : undefined}>
        <h2>Year {yearOf(s.semester)}, semester {s.semester}</h2><Records s={s} />
        {s.remark?.body && <div className="keep"><h3>Mentor's remark</h3><p className="body">{s.remark.body}</p><p>Approved by {s.remark.approver}, {showDate(s.remark.approved_at)}</p></div>}
        {s.meetings.length > 0 && <><h3>Meetings</h3><ul>{s.meetings.map((m) => <li key={m.id}>{showDate(m.held_on)}, {m.kind}: {m.topic}</li>)}</ul></>}
        {s.activities.some((a) => a.verified) && <><h3>Activities</h3><ul>{s.activities.filter((a) => a.verified).map((a) => <li key={a.id}>{a.kind}: {a.title} {a.details}</li>)}</ul></>}
      </section>)}
    </article></>);
}
