import { cookies } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { NotFound, type Role, type User } from "./access";
import { sessionUser } from "./accounts";

const COOKIE = "portal_session";

export async function currentToken() {
  return (await cookies()).get(COOKIE)?.value;
}

export async function setSession(token: string | null) {
  const jar = await cookies();
  if (!token) jar.delete(COOKIE);
  else jar.set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: !process.env.APP_URL?.startsWith("http://"), path: "/", maxAge: 12 * 60 * 60 });
}

/** The signed-in person. Sends everyone else to sign in, and new accounts to choose a password. */
export async function requireUser({ allowTemporaryPassword = false } = {}): Promise<User> {
  const token = await currentToken();
  const user = token ? await sessionUser(token) : undefined;
  if (!user) redirect("/login");
  if (user.must_change_password && !allowTemporaryPassword) redirect("/password");
  return user;
}

/** Runs a page's data loading and turns "missing or not yours" into the not-found page. */
export async function load<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof NotFound) notFound();
    throw error;
  }
}

export const pageId = (value: string) => (/^\d{1,9}$/.test(value) ? Number(value) : notFound());
export const allow = (user: User, ...roles: Role[]) => { if (!roles.includes(user.role)) notFound(); };
