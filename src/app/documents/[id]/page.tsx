import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { DraftButtons, Page, showTime } from "@/components/ui";
import { openDocument, unsupportedFigures } from "@/lib/documents";
import { load, pageId, requireUser } from "@/lib/session";
import { redraft, reviewDraft, revise } from "../../actions";

export default async function DocumentPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ ai?: string }> }) {
  const user = await requireUser();
  const id = pageId((await params).id);
  const { doc, manage, draft, approved, versions, recipients } = await load(() => openDocument(user, id));
  const figures = draft ? unsupportedFigures(draft.body, draft.facts) : [];
  const aiFailed = (await searchParams).ai === "off" && draft && !draft.body;
  return (
    <Page user={user} title={doc.title}>
      {draft && <section className="panel draft">
        <h2>{draft.origin === "ai" ? "AI draft, not approved" : "Draft, not approved"}</h2>
        <p>Only you can see this. {doc.type === "circular" ? "Approving it sends it to the mentees you selected." : "Approving it makes it visible to the mentee and the head of department."}</p>
        {aiFailed && <p className="note bad">The AI could not write this draft. You can write the text below by hand.</p>}
        {figures.length > 0 && <p className="note bad">Check these figures. They are not in the recorded facts: {figures.join(", ")}.</p>}
        <div className="two">
          <div><h3>Recorded facts</h3><dl className="facts">{draft.facts.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></div>
          <ActionForm action={reviewDraft}>
            <input type="hidden" name="document" value={id} /><input type="hidden" name="version" value={draft.id} />
            <label key={draft.id} className="field"><span>Text to approve</span><textarea name="body" defaultValue={draft.body} /></label>
            <div className="row"><button name="do" value="approve">Approve this text</button><button name="do" value="save" className="quiet">Save draft</button>
              <button name="do" value="redraft" className="quiet" data-confirm="Replace this text with a new AI draft?">New AI draft</button><button name="do" value="reject" className="quiet" data-confirm="Reject this draft?">Reject</button></div>
          </ActionForm>
        </div>
      </section>}
      {approved && <section><h2>{draft ? "Approved version, still in use" : doc.type === "circular" ? "Circular" : "Approved text"}</h2>
        <p className="body">{approved.body}</p>
        <p className="muted">Approved by {approved.approver}, {showTime(approved.approved_at!)}. <Link href={`/documents/${id}/print`}>Print or save as PDF</Link></p>
        {manage && !draft && <ActionForm action={revise}><input type="hidden" name="document" value={id} /><button className="quiet">Revise</button></ActionForm>}</section>}
      {manage && !draft && !approved && <section><h2>Draft rejected</h2><ActionForm action={redraft}><input type="hidden" name="document" value={id} /><DraftButtons what="again" /></ActionForm></section>}
      {recipients.length > 0 && <section><h2>Read by {recipients.filter((r) => r.read_at).length} of {recipients.length}</h2><ul className="items">{recipients.map((r) => <li key={r.roll_no}><span>{r.name}, {r.roll_no}</span><span>{r.read_at ? showTime(r.read_at) : "Not read"}</span></li>)}</ul></section>}
      {versions.length > 0 && <section><details><summary>All versions ({versions.length})</summary>{versions.map((v) => <div key={v.id}><h3>{showTime(v.created_at)}, {v.origin === "ai" ? "AI draft" : `written by ${v.author}`} {v.approved_at && <span className="tag">Approved by {v.approver}</span>}</h3><p className="body">{v.body || "(blank)"}</p></div>)}</details></section>}
    </Page>
  );
}
