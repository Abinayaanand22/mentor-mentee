import Link from "next/link";
import type { ReactNode } from "react";
import type { User } from "@/lib/access";
import { signOut } from "@/app/actions";

export const college = () => process.env.COLLEGE_NAME || "Mentor-Mentee Portal";
/** The trust or group the college belongs to, shown above its name when set. */
export const collegeGroup = () => process.env.COLLEGE_GROUP || "";
const LOW = () => Number(process.env.LOW_ATTENDANCE) || 75;

export const showDate = (value: string | Date | null) => {
  if (!value) return "";
  const date = typeof value === "string" ? new Date(`${value}T00:00:00+05:30`) : value;
  return date.toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kolkata" });
};
export const showTime = (value: Date) => value.toLocaleString("en-IN", { day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit", timeZone: "Asia/Kolkata" });
export const showMonth = (value: string) => new Date(`${value}-15T00:00:00Z`).toLocaleDateString("en-IN", { month: "short", year: "numeric", timeZone: "UTC" });
export const todayInput = () => new Date().toLocaleDateString("en-CA", { timeZone: "Asia/Kolkata" });
export const yearOf = (semester: number) => Math.ceil(semester / 2);

const ROLE = { admin: "Admin", hod: "Head of department", mentor: "Mentor", mentee: "Mentee" };
const LINKS: Record<User["role"], [string, string][]> = {
  admin: [["/", "People"], ["/admin/import", "Import"]],
  hod: [["/", "Department"]],
  mentor: [["/", "Staff portal"], ["/reports", "Reports"], ["/meetings/new", "New meeting"], ["/circulars", "Circulars"]],
  mentee: [["/", "My file"], ["/circulars", "Circulars"]],
};

export function Page({ user, title, lead, children }: { user: User; title: string; lead?: ReactNode; children: ReactNode }) {
  return (
    <>
      <header className="top">
        <strong>{college()}</strong>
        <nav aria-label="Main">{LINKS[user.role].map(([href, label]) => <Link key={href} href={href}>{label}</Link>)}</nav>
        <span className="who">{user.name}, {ROLE[user.role]}</span>
        <Link href="/password">Password</Link>
        <form action={signOut}><button className="plain">Sign out</button></form>
      </header>
      <main><title>{title}</title><h1>{title}</h1>{lead && <p className="lead">{lead}</p>}{children}</main>
    </>
  );
}

export function Attendance({ value }: { value: number | null }) {
  if (value === null) return <span className="muted">No data</span>;
  return value < LOW() ? <span className="tag bad">{value}% low</span> : <>{value}%</>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="empty">{children}</p>;
}

export function Field({ label, children, hint }: { label: string; children: ReactNode; hint?: string }) {
  return <label className="field"><span>{label}</span>{children}{hint && <small>{hint}</small>}</label>;
}

/** Two ways to start any document. */
export function DraftButtons({ what }: { what: string }) {
  return <div className="row"><button name="how" value="ai">Draft {what} with AI</button><button name="how" value="hand" className="quiet">Write by hand</button></div>;
}
