import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Field, Page, showTime } from "@/components/ui";
import { all, pool } from "@/lib/db";
import { COLUMNS } from "@/lib/imports";
import { allow, requireUser } from "@/lib/session";
import { uploadImport } from "../../actions";

export default async function Import() {
  const user = await requireUser();
  allow(user, "admin");
  const recent = await all<{ id: number; kind: string; filename: string; created_at: Date; applied_at: Date | null }>(pool, "select id, kind, filename, created_at, applied_at from imports order by id desc limit 20");
  return (
    <Page user={user} title="Import from Excel" lead="You will see every row and any errors before anything is saved.">
      <section><ActionForm action={uploadImport}>
        <div className="grid">
          <Field label="What the file contains"><select name="kind">{Object.keys(COLUMNS).map((k) => <option key={k} value={k}>{k[0].toUpperCase() + k.slice(1)}</option>)}</select></Field>
          <Field label="File (.xlsx or .csv)"><input name="file" type="file" accept=".xlsx,.csv" required /></Field>
        </div><button>Check file</button>
      </ActionForm></section>
      <section><h2>Exam result sheets</h2><p>You can upload a department result analysis workbook (.xlsx) as it is. Choose Marks. The portal reads the sheet that has all subjects side by side, takes the semester and exam name from its title, counts marks out of 100 and records A as absent. Students must be imported first.</p></section>
      <section><h2>Column names for the first row</h2>
        {Object.entries(COLUMNS).map(([kind, c]) => {
          const names = [...c.required, ...(c.optional ?? [])];
          return <div key={kind}><h3>{kind[0].toUpperCase() + kind.slice(1)}{c.optional && <span className="muted"> ({c.optional.join(", ")} can be blank)</span>}</h3>
            <div className="scroll"><table><thead><tr>{names.map((n) => <th key={n}>{n}</th>)}</tr></thead><tbody><tr>{c.example.map((v, i) => <td key={i}>{v}</td>)}</tr></tbody></table></div>
            <p><a download={`${kind}-template.csv`} href={`data:text/csv;charset=utf-8,${encodeURIComponent(names.join(",") + "\r\n")}`}>Download a blank {kind} template</a></p></div>;
        })}
      </section>
      {recent.length > 0 && <section><h2>Recent files</h2><ul className="items">{recent.map((r) => <li key={r.id}><span><Link href={`/admin/import/${r.id}`}>{r.filename}</Link>, {r.kind}</span><span>{r.applied_at ? `Imported ${showTime(r.applied_at)}` : <span className="tag wait">Not imported</span>}</span></li>)}</ul></section>}
    </Page>
  );
}
