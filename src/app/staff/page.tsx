import Link from "next/link";
import { ActionForm } from "@/components/ActionForm";
import { college, collegeGroup, Field } from "@/components/ui";
import { staffSignIn } from "../actions";

export const dynamic = "force-dynamic";
export const metadata = { title: "Staff Portal" };

export default function StaffLogin() {
  return (
    <main className="enter">
      <div className="banner">
        {collegeGroup() && <p>{collegeGroup()}</p>}
        <h1>{college()}</h1>
        <p>Staff Portal</p>
      </div>
      <section><ActionForm action={staffSignIn}>
        <Field label="Staff email"><input name="email" type="email" autoComplete="username" required /></Field>
        <Field label="Password"><input name="password" type="password" autoComplete="current-password" required /></Field>
        <button>Sign in as staff</button>
      </ActionForm></section>
      <p className="muted">Forgotten your password? Ask the portal admin for a new temporary one. Not staff? <Link href="/login">Main sign-in</Link></p>
    </main>
  );
}
