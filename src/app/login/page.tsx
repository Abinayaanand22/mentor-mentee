import { ActionForm } from "@/components/ActionForm";
import { college, collegeGroup, Field } from "@/components/ui";
import { signIn } from "../actions";

export const dynamic = "force-dynamic";

export default function Login() {
  return (
    <main className="enter">
      <div className="banner">
        {collegeGroup() && <p>{collegeGroup()}</p>}
        <h1>{college()}</h1>
        <p>Mentor-Mentee Portal</p>
      </div>
      <section><ActionForm action={signIn}>
        <Field label="Email"><input name="email" type="email" autoComplete="username" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
        <button>Sign in</button>
      </ActionForm></section>
      <p className="muted">Forgotten your password? Ask the portal admin for a new temporary one.</p>
    </main>
  );
}
