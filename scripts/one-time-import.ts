/** Loads lists during a deployment, for when they cannot be uploaded by hand. The data comes from the
 *  ONE_TIME_IMPORT setting, never from the repository: {"mentor": {...}, "files": [[kind, csv], ...]}.
 *  Each value runs once. It uses the same checks as the Import page. */
import { createHash } from "node:crypto";

async function main(setting: string) {
  const { pool, one } = await import("../src/lib/db");
  const accounts = await import("../src/lib/accounts");
  const imports = await import("../src/lib/imports");
  try {
    const marker = `import:${createHash("sha256").update(setting).digest("hex").slice(0, 16)}`;
    if (await one(pool, "select 1 from schema_migrations where name = $1", [marker])) return;
    console.log("one-time", marker);
    const { mentor, files } = JSON.parse(setting) as { mentor: { name: string; department: string; email: string; password: string }; files: [import("../src/lib/imports").ImportKind, string][] };
    const admin = (await one<import("../src/lib/access").User>(pool, "select * from users where role = 'admin' order by id limit 1"))!;
    const find = () => one<{ email: string }>(pool, "select email from users where role = 'mentor' and active and (lower(name) = lower($1) or lower(name) like lower($1) || ' %') order by id limit 1", [mentor.name]);
    let found = await find();
    if (!found) {
      const department = (await one<{ id: number }>(pool, "select id from departments where name = $1", [mentor.department]))!.id;
      const made = await accounts.addStaff(admin, { name: mentor.name, email: mentor.email, role: "mentor", department });
      await pool.query("update users set password_hash = $1 where email = $2", [await (await import("../src/lib/password")).hashPassword(mentor.password), made.email]);
      console.log("created the mentor account");
      found = await find();
    } else console.log("using the existing mentor account");
    for (const [kind, text] of files) {
      // The mentor is filled in by email, so a second account with the same name cannot confuse it.
      const id = await imports.uploadImport(admin, kind, `one-time-${kind}.csv`, Buffer.from(text.replaceAll("{mentor}", found!.email)));
      const { rows } = await imports.openImport(admin, id);
      const done = rows.some((r) => !r.error) ? await imports.applyImport(admin, id) : { saved: 0 };
      // Counts and row numbers only: build logs are no place for student details.
      console.log(`${kind}: ${done.saved} saved, ${rows.filter((r) => r.error).length} skipped`, rows.filter((r) => r.error).map((r) => r.line).join(","));
    }
    await pool.query("insert into schema_migrations (name) values ($1)", [marker]);
  } finally {
    await pool.end();
  }
}

// A problem here must not stop the site from deploying.
const setting = process.env.ONE_TIME_IMPORT;
if (setting) main(setting).catch((error) => console.error("one-time import failed:", error.message));
