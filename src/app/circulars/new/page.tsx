import { ActionForm, SelectAll } from "@/components/ActionForm";
import { DraftButtons, Empty, Field, Page } from "@/components/ui";
import { listMentees } from "@/lib/access";
import { allow, requireUser } from "@/lib/session";
import { startCircular } from "../../actions";

export default async function NewCircular() {
  const user = await requireUser();
  allow(user, "mentor");
  const mentees = (await listMentees(user)).filter((m) => !m.graduated);
  return (
    <Page user={user} title="New circular" lead="Nothing is sent until you approve the text on the next screen.">
      <section>{mentees.length ? <ActionForm action={startCircular}>
        <Field label="Subject"><input name="subject" required /></Field>
        <Field label="Key points" hint="Include dates, places and deadlines."><textarea name="points" required /></Field>
        <h3>Who receives it</h3>{mentees.length > 1 && <SelectAll name="mentee" />}
        <div className="checks">{mentees.map((m) => <label key={m.id} className="check"><input type="checkbox" name="mentee" value={m.id} /> {m.name}, year {Math.ceil(m.semester / 2)}</label>)}</div>
        <DraftButtons what="circular" /></ActionForm> : <Empty>No mentees are assigned to you yet.</Empty>}</section>
    </Page>
  );
}
