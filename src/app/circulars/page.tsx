import Link from "next/link";
import { Empty, Page, showDate } from "@/components/ui";
import { listCirculars } from "@/lib/documents";
import { allow, requireUser } from "@/lib/session";

export default async function Circulars() {
  const user = await requireUser();
  allow(user, "mentor", "mentee");
  const rows = await listCirculars(user);
  const mentor = user.role === "mentor";
  return (
    <Page user={user} title="Circulars">
      {mentor && <p><Link className="button" href="/circulars/new">New circular</Link></p>}
      <section>{rows.length ? <ul className="items">{rows.map((r) => (
        <li key={r.id}><span><Link href={`/documents/${r.id}`}>{r.title}</Link> {!mentor && `from ${r.about}`}</span>
          <span>{r.waiting && <span className="tag wait">Not approved</span>} {r.approved_at && showDate(r.approved_at)} {mentor && r.sent ? `, read by ${r.reads} of ${r.sent}` : ""} {!mentor && !r.read_at && <span className="tag wait">New</span>}</span></li>))}</ul>
        : <Empty>{mentor ? "You have not written a circular yet." : "Circulars from your mentor appear here."}</Empty>}</section>
    </Page>
  );
}
