"use client";

import { startTransition, useActionState, useEffect, useRef, type ReactNode } from "react";
import type { Result } from "@/app/actions";

type Props = {
  action: (previous: Result, form: FormData) => Promise<Result>;
  children: ReactNode;
  className?: string;
  /** Empty the fields after a successful save, for forms that add something. */
  clear?: boolean;
  confirm?: string;
};

export function ActionForm({ action, children, className, clear, confirm: question }: Props) {
  const [state, submit, pending] = useActionState(action, null);
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => { if (state?.ok && clear) ref.current?.reset(); }, [state, clear]);

  return (
    <form ref={ref} className={className} onSubmit={(event) => {
      event.preventDefault(); // keeps what was typed when the server reports a problem
      const button = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
      const ask = button?.dataset.confirm ?? question;
      if (ask && !window.confirm(ask)) return;
      const data = new FormData(event.currentTarget, button);
      startTransition(() => submit(data));
    }}>
      <fieldset disabled={pending}>{children}</fieldset>
      <div role="status">
        {pending && <p className="note">Working...</p>}
        {!pending && state?.error && <p className="note bad">{state.error}</p>}
        {!pending && state?.ok && <p className="note good">{state.ok}</p>}
      </div>
      {!pending && state?.credentials && <Credentials rows={state.credentials} />}
    </form>
  );
}

const quote = (value: string) => `"${(/^[=+\-@]/.test(value) ? `'${value}` : value).replaceAll('"', '""')}"`;

function Credentials({ rows }: { rows: { name: string; email: string; password: string }[] }) {
  const csv = ["name,email,temporary password", ...rows.map((r) => [r.name, r.email, r.password].map(quote).join(","))].join("\r\n");
  return (
    <div className="panel draft">
      <h3>Temporary passwords</h3>
      <p>These are shown only now. Save them, then give each person their own. They must choose a new password when they sign in.</p>
      <p><a className="button" download="temporary-passwords.csv" href={`data:text/csv;charset=utf-8,${encodeURIComponent(csv)}`}>Download the list</a></p>
      <div className="scroll"><table><thead><tr><th>Email</th><th>Temporary password</th></tr></thead>
        <tbody>{rows.slice(0, 20).map((r) => <tr key={r.email}><td>{r.email}</td><td><code>{r.password}</code></td></tr>)}</tbody></table></div>
      {rows.length > 20 && <p>The download has all {rows.length}.</p>}
    </div>
  );
}

export function PrintButton() {
  return <button type="button" onClick={() => window.print()}>Print or save as PDF</button>;
}

export function SelectAll({ name }: { name: string }) {
  return <label className="check"><input type="checkbox" onChange={(event) => {
    for (const box of event.currentTarget.form!.querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)) box.checked = event.currentTarget.checked;
  }} /> Select all</label>;
}
