import Link from "next/link";
import type { ReactNode } from "react";
import { PrintButton } from "@/components/ActionForm";
import { college, collegeGroup, showDate } from "@/components/ui";
import { activityRows, adviceRows, attendanceRows, examSheet, myStudents, resultRows, type Student } from "@/lib/reports";
import { allow, requireUser } from "@/lib/session";
import { readQuery, type Search } from "../query";

const YEAR = ["", "I", "II", "III", "IV"];
const EXAM_TITLE = { AT1: "AT-I", AT2: "AT-II", MODEL: "MODEL EXAMINATION" };
const dotted = (date: string) => date.split("-").reverse().join(".");

export default async function PrintReport({ searchParams }: { searchParams: Promise<Search> }) {
  const user = await requireUser();
  allow(user, "mentor");
  const q = readQuery(await searchParams);
  const students = await myStudents(user);
  const years = [...new Set(students.map((s) => s.year))];
  const department = students[0]?.department ?? "";

  const sheet = (title: string, children: ReactNode, key: string | number = 0) => (
    <article className={q.kind === "attendance" ? "sheet report" : "sheet report wide"} key={key}>
      <header>{collegeGroup() && <p>{collegeGroup()}</p>}<h1>{college()}</h1><p>DEPARTMENT OF {department.toUpperCase()}</p></header>
      <h2>{title}</h2>{children}
      <p className="sign">MENTOR<span>{user.name}</span></p>
    </article>
  );
  const grid = (head: string[], body: ReactNode) => <table><thead><tr><th>S.No.</th><th>Register No.</th><th>Name</th>{head.map((h) => <th key={h}>{h}</th>)}</tr></thead><tbody>{body}</tbody></table>;
  const row = (n: number, s: Student, cells: ReactNode[], key: number) => <tr key={key}><td>{n}</td><td>{s.roll_no}</td><td>{s.name}</td>{cells.map((c, i) => <td key={i}>{c}</td>)}</tr>;

  let pages: ReactNode;
  if (q.kind === "attendance") {
    const rows = await attendanceRows(user, q.month);
    const known = rows.filter((r) => r.present !== null);
    const [y, m] = q.month.split("-").map(Number);
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const average = known.length ? (known.reduce((sum, r) => sum + Number(r.percent), 0) / known.length).toFixed(2) : "0";
    pages = sheet(`MENTEES ATTENDANCE REPORT (${dotted(`${q.month}-01`)} To ${dotted(`${q.month}-${last}`)})`, <>
      {grid(["Total No. of Days", "Total No. of Days Present", "Attendance Percentage", "Remarks"], rows.map((r, i) => [
        r.year !== rows[i - 1]?.year && <tr key={`y${r.year}`}><th colSpan={7}>{YEAR[r.year]} YEAR</th></tr>,
        row(i + 1, r, [r.held, r.present?.toFixed(2), r.percent, r.remarks], r.id)]))}
      <p>Mentees with attendance data: {known.length} | Average attendance: {average}% | Below 75%: {known.filter((r) => Number(r.percent) < 75).length}</p></>);
  } else if (q.kind === "exam") {
    pages = await Promise.all(years.map(async (year) => {
      const s = await examSheet(user, year, q.term, q.exam);
      return sheet(`${EXAM_TITLE[q.exam]} ACADEMIC PERFORMANCE OF MENTEES, ${YEAR[year]} YEAR`,
        grid([...s.subjects.map((x) => x.title), "No. of Subjects Failed"], s.students.map((r, i) => row(i + 1, r, [...r.marks, r.failed], r.id))), year);
    }));
  } else if (q.kind === "university") {
    pages = await Promise.all(years.map(async (year) => {
      const s = await resultRows(user, year, q.term);
      return sheet(`UNIVERSITY EXAMINATION RESULT OF MENTEES, ${YEAR[year]} YEAR, SEMESTER ${s.semester}`,
        grid(["SGPA", "CGPA", "Arrears"], s.students.map((r, i) => row(i + 1, r, [r.result?.sgpa, r.result?.cgpa, r.result?.arrears], r.id))), year);
    }));
  } else if (q.kind === "placement") {
    const rows = await activityRows(user);
    pages = sheet("PLACEMENT AND OTHER ACTIVITIES OF MENTEES", grid(["Semester", "Type", "Activity", "Details"], rows.map((r, i) => row(i + 1, r.student, [r.semester, r.kind, r.title, r.details], r.id))));
  } else {
    const rows = await adviceRows(user);
    pages = sheet("ACTION TAKEN AND ADVICE GIVEN TO MENTEES", grid(["Date", "Concern", "Action taken", "Advice given"], rows.map((r, i) => row(i + 1, r.student, [showDate(r.noted_on), r.concern, r.action_taken, r.advice], r.id))));
  }

  return (<>
    <title>Mentor report</title>
    <div className="tools"><PrintButton /> <Link href={`/reports?kind=${q.kind}`}>Back to reports</Link></div>
    {students.length ? pages : <p className="tools">No mentees are assigned to you yet.</p>}
  </>);
}
