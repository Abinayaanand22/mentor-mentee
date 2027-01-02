import { createHash, randomBytes, scryptSync } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import pg from "pg";

const dir = new URL("../db/migrations/", import.meta.url);
// Hosted databases give a second, direct address that is better for changing tables.
const url = process.env.DATABASE_URL_UNPOOLED || process.env.DATABASE_URL;
if (!url) throw new Error("DATABASE_URL is not set. Connect a PostgreSQL database first.");
const db = new pg.Client({ connectionString: url });
await db.connect();
await db.query("create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())");
const done = new Set((await db.query("select name from schema_migrations")).rows.map((r) => r.name));
for (const name of readdirSync(dir).filter((f) => f.endsWith(".sql")).sort()) {
  if (done.has(name)) continue;
  await db.query("begin");
  try {
    await db.query(readFileSync(new URL(name, dir), "utf8"));
    await db.query("insert into schema_migrations (name) values ($1)", [name]);
    await db.query("commit");
    console.log("applied", name);
  } catch (error) {
    await db.query("rollback");
    throw error;
  }
}
// Where there is no command line (hosted deployments), the first admin comes from two settings.
const { ADMIN_EMAIL: email, ADMIN_PASSWORD: password } = process.env;
if (email && password && !(await db.query("select 1 from users where role = 'admin'")).rowCount) {
  if (password.length < 12) throw new Error("ADMIN_PASSWORD must be at least 12 characters.");
  const salt = randomBytes(16);
  const hash = `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
  await db.query("insert into users (name, email, role, password_hash) values ('Portal Admin', $1, 'admin', $2)", [email.trim().toLowerCase(), hash]);
  console.log("first admin account created");
}
// A forgotten admin password: set ADMIN_RESET_PASSWORD and redeploy. Each value works once, so later
// deployments do not undo a password the admin chooses later. The one set here is kept until then.
const reset = process.env.ADMIN_RESET_PASSWORD;
if (reset) {
  if (reset.length < 12) throw new Error("ADMIN_RESET_PASSWORD must be at least 12 characters.");
  const marker = `admin-reset:${createHash("sha256").update(reset).digest("hex").slice(0, 16)}`;
  if (!done.has(marker)) {
    const salt = randomBytes(16);
    const hash = `${salt.toString("hex")}:${scryptSync(reset, salt, 64).toString("hex")}`;
    const admin = (await db.query(`update users set password_hash = $1, must_change_password = false, active = true
      where id = (select id from users where role = 'admin' order by id limit 1) returning id, email`, [hash])).rows[0];
    if (admin) {
      await db.query("delete from sessions where user_id = $1", [admin.id]);
      await db.query("delete from login_failures where email = $1", [admin.email]);
      await db.query("insert into schema_migrations (name) values ($1)", [marker]);
      console.log("admin password reset for", admin.email);
    }
  }
}
await db.end();
console.log("database is up to date");
