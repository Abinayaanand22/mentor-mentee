import { ActionForm } from "@/components/ActionForm";
import { Page } from "@/components/ui";
import { openImport } from "@/lib/imports";
import { load, pageId, requireUser } from "@/lib/session";
import { applyImport } from "../../../actions";

export default async function Preview({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = pageId((await params).id);
  const item = await load(() => openImport(user, id));
  const bad = item.rows.filter((r) => r.error), good = item.rows.filter((r) => !r.error);
  const columns = Object.keys(item.rows[0].data);
  // A result sheet has names, so students who are not in the portal yet can be listed ready to fill in.
  const unknown = [...new Map(bad.filter((r) => r.data.name && r.error?.startsWith("no student has roll number")).map((r) => [r.data.roll_no, r.data.name]))];
  const quoted = (v: string) => `"${v.replace(/^[=+@-]+/, "").replaceAll('"', '""')}"`;
  const studentList = ["roll_no,name,email,batch,mentor_email", ...unknown.map(([roll, name]) => `${quoted(roll)},${quoted(name)},,,`)].join("\r\n");
  const table = (rows: typeof item.rows, errors: boolean) => (
    <div className="scroll"><table><thead><tr><th>Row</th>{errors && <th>Problem</th>}{columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
      <tbody>{rows.slice(0, 100).map((r) => <tr key={r.line}><td>{r.line}</td>{errors && <td><span className="tag bad">{r.error}</span></td>}{columns.map((c) => <td key={c}>{r.data[c]}</td>)}</tr>)}</tbody></table>
      {rows.length > 100 && <p className="muted">Showing the first 100 of {rows.length}.</p>}</div>);
  return (
    <Page user={user} title={item.filename} lead={`${item.kind}: ${good.length} rows ready, ${bad.length} with problems.`}>
      <section>{item.applied_at && <p>This file has been imported.</p>}
        {/* Stays mounted after importing, so the one-time password list remains on screen. */}
        <ActionForm action={applyImport}><input type="hidden" name="import" value={id} />{!item.applied_at && <button disabled={!good.length}>Import {good.length} rows{bad.length ? `, skip ${bad.length}` : ""}</button>}</ActionForm></section>
      {unknown.length > 0 && <section><h2>{unknown.length} students are not in the portal yet</h2><p>Download the list, fill in each email and the batch name, import it as Students, then upload this result sheet again.</p>
        <p><a download="students-to-add.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(studentList)}`}>Download the student list</a></p></section>}
      {bad.length > 0 && <section><h2>Rows with problems</h2><p className="muted">These are not saved. Fix them in the file and import it again.</p>{table(bad, true)}</section>}
      {good.length > 0 && <section><h2>{item.applied_at ? "Imported rows" : "Rows ready to import"}</h2>{table(good, false)}</section>}
    </Page>
  );
}
