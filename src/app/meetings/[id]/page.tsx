import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { DraftButtons, Empty, Page, showDate } from "@/components/ui";
import { openMeeting } from "@/lib/mentees";
import { load, pageId, requireUser } from "@/lib/session";
import { startMinutes } from "../../actions";

export default async function Meeting({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const id = pageId((await params).id);
  const { meeting: m, attendees, actions } = await load(() => openMeeting(user, id));
  return (
    <Page user={user} title={m.topic} lead={`${m.kind}, ${showDate(m.held_on)}, recorded by ${m.mentor}`}>
      <section><h2>Minutes</h2>
        {m.document_id ? <p><Link href={`/documents/${m.document_id}`}>Open the minutes</Link> {m.approved && <span className="tag">Approved</span>} {m.waiting && <span className="tag wait">Draft waiting</span>}</p>
          : <ActionForm action={startMinutes}><input type="hidden" name="meeting" value={m.id} /><DraftButtons what="minutes" /></ActionForm>}</section>
      <section><h2>Attended</h2><ul>{attendees.map((a) => <li key={a.id}><Link href={`/mentees/${a.id}`}>{a.name}</Link>, {a.roll_no}</li>)}</ul></section>
      <section><h2>Your notes</h2><p className="body">{m.notes}</p></section>
      <section><h2>Action items</h2>{actions.length ? <ul className="items">{actions.map((a) => <li key={a.id}><span>{a.name}: {a.body}</span><span>{a.done_at ? <span className="tag">Done</span> : a.due_on && `Due ${showDate(a.due_on)}`}</span></li>)}</ul> : <Empty>No action items.</Empty>}</section>
    </Page>
  );
}
