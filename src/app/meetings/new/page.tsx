import { ActionForm, SelectAll } from "@/components/ActionForm";
import { Empty, Field, Page, todayInput } from "@/components/ui";
import { listMentees } from "@/lib/access";
import { MEETING_KINDS } from "@/lib/mentees";
import { allow, requireUser } from "@/lib/session";
import { addMeeting } from "../../actions";

export default async function NewMeeting() {
  const user = await requireUser();
  allow(user, "mentor");
  const mentees = (await listMentees(user)).filter((m) => !m.graduated);
  return (
    <Page user={user} title="New meeting" lead="Rough notes are enough. You can turn them into minutes on the next screen.">
      <section>{mentees.length ? <ActionForm action={addMeeting}>
        <div className="grid"><Field label="Date"><input type="date" name="held_on" defaultValue={todayInput()} required /></Field>
          <Field label="Type"><select name="kind">{MEETING_KINDS.map((k) => <option key={k}>{k}</option>)}</select></Field>
          <Field label="Topic"><input name="topic" required /></Field></div>
        <h3>Who attended</h3>{mentees.length > 1 && <SelectAll name="mentee" />}
        <div className="checks">{mentees.map((m) => <label key={m.id} className="check"><input type="checkbox" name="mentee" value={m.id} /> {m.name}, {m.roll_no}</label>)}</div>
        <Field label="Your notes" hint="Only you can read these notes, but the AI uses them for the minutes, and every mentee at the meeting can read the approved minutes. Put sensitive matters in a private note instead."><textarea name="notes" required /></Field>
        <h3>Action items</h3>
        {[0, 1, 2, 3].map((i) => <div className="grid" key={i}><Field label="Action"><input name={`action_${i}`} /></Field>
          <Field label="For"><select name={`action_for_${i}`}><option value="">Everyone who attended</option>{mentees.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></Field>
          <Field label="Due"><input type="date" name={`due_${i}`} /></Field></div>)}
        <button>Save meeting</button></ActionForm> : <Empty>No mentees are assigned to you yet.</Empty>}</section>
    </Page>
  );
}
