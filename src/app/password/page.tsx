import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { Field } from "@/components/ui";
import { requireUser } from "@/lib/session";
import { changePassword, signOut } from "../actions";

export default async function Password() {
  const user = await requireUser({ allowTemporaryPassword: true });
  return (
    <main className="enter">
      <h1>Choose a new password</h1>
      <p className="lead">{user.must_change_password ? "Your account has a temporary password. Replace it to continue." : "You will be signed out on your other devices."}</p>
      <section><ActionForm action={changePassword}>
        <Field label="Current password"><input name="current" type="password" autoComplete="current-password" required /></Field>
        <Field label="New password" hint="At least 10 characters"><input name="next" type="password" autoComplete="new-password" minLength={10} required /></Field>
        <Field label="New password again"><input name="again" type="password" autoComplete="new-password" required /></Field>
        <button>Change password</button>
      </ActionForm></section>
      {user.must_change_password ? <form action={signOut}><button className="quiet">Sign out</button></form> : <Link href="/">Back</Link>}
    </main>
  );
}
