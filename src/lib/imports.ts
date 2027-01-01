import { parse } from "csv-parse/sync";
import readWorkbook from "read-excel-file/node";
import { audit, NotFound, requireRole, UserError, type User } from "./access";
import { readAnalysis } from "./analysis";
import { all, one, pool, transaction } from "./db";
import { hashPassword, temporaryPassword } from "./password";

export type ImportKind = "students" | "staff" | "details" | "attendance" | "marks" | "results";
type Row = Record<string, string>;
export type CheckedRow = { line: number; data: Row; error?: string };

const DETAILS = ["date_of_birth", "phone", "address", "residence", "guardian_name", "guardian_relation", "guardian_phone"];
const RESIDENCES = ["Day scholar", "Hostel", "Rented accommodation"];

export const COLUMNS: Record<ImportKind, { required: string[]; optional?: string[]; example: string[] }> = {
  staff: { required: ["name", "email", "role", "department"], example: ["Dr. Meena Rao", "meena.rao@college.edu", "mentor", "Computer Science"] },
  students: { required: ["roll_no", "name", "batch"], optional: ["email", "mentor_email"], example: ["23CS001", "Arjun Nair", "23cs001@college.edu", "CSE 2023-27", "meena.rao@college.edu"] },
  details: { required: ["roll_no"], optional: DETAILS, example: ["23CS001", "2005-08-14", "9876543210", "12 Lake Road, Salem", "Day scholar", "Suresh Nair", "Father", "9876500000"] },
  attendance: { required: ["roll_no", "subject_code", "subject_name", "semester", "month", "held", "attended"], example: ["23CS001", "CS301", "Operating Systems", "5", "2026-08", "20", "17"] },
  marks: { required: ["roll_no", "subject_code", "subject_name", "semester", "exam", "score", "max"], example: ["23CS001", "CS301", "Operating Systems", "5", "Internal 1", "38", "50"] },
  results: { required: ["roll_no", "semester", "sgpa", "cgpa", "arrears"], example: ["23CS001", "4", "7.8", "7.6", "0"] },
};

function cell(value: unknown) {
  if (value === null || value === undefined) return "";
  // Excel stores dates (and turns 2026-08 into one); the month column later drops the day.
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).trim();
}

// Spellings colleges commonly use, after punctuation and spaces are normalised.
const ALIASES: Record<string, string> = {
  rollno: "roll_no", roll_number: "roll_no", register_no: "roll_no", register_number: "roll_no", reg_no: "roll_no",
  sem: "semester", arrear: "arrears", no_of_arrears: "arrears", backlogs: "arrears",
  student_name: "name", email_id: "email", mentor_email_id: "mentor_email", mentor: "mentor_email", mentor_name: "mentor_email",
};

function columnName(header: string) {
  const name = header.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "");
  return ALIASES[name] ?? name;
}

/** Finds the heading row (files often start with a title line) and explains what is wrong if there is none. */
function findHeader(kind: ImportKind, table: string[][]) {
  const rows = table.slice(0, 10).map((row) => row.map(columnName));
  // Roll number alone says nothing, so a details file also needs at least one personal detail column.
  const has = (row: string[], k: ImportKind) => COLUMNS[k].required.every((c) => row.includes(c)) && (k !== "details" || DETAILS.some((c) => row.includes(c)));
  const at = rows.findIndex((row) => has(row, kind));
  if (at >= 0) return { at, names: rows[at] };
  const label = (k: string) => k[0].toUpperCase() + k.slice(1);
  // Staff and students share columns with nothing else, so a full match means the wrong choice was made.
  const other = (Object.keys(COLUMNS) as ImportKind[]).find((k) => rows.some((row) => has(row, k)));
  if (other) throw new UserError(`This looks like a ${label(other)} file. Choose "${label(other)}" under "What the file contains" and check it again.`);
  const matches = (row: string[]) => COLUMNS[kind].required.filter((c) => row.includes(c)).length;
  const best = rows.reduce((a, b, i) => (matches(b) > matches(rows[a]) ? i : a), 0);
  const missing = COLUMNS[kind].required.filter((c) => !rows[best]?.includes(c));
  if (!missing.length) missing.push(`at least one of ${DETAILS.join(", ")}`);
  const found = (table[best] ?? []).filter(Boolean).slice(0, 12).join(", ");
  throw new UserError(`The first row must contain these column names. Missing: ${missing.join(", ")}. Your file has: ${found || "an empty row"}. You chose "${label(kind)}"; the blank templates below have the right headings.`);
}

/** Every sheet of an Excel file, or the single table of a CSV file. */
async function readSheets(filename: string, content: Buffer): Promise<string[][][]> {
  try {
    if (/\.xlsx$/i.test(filename)) return (await readWorkbook(content)).map((sheet) => sheet.data.map((row) => row.map(cell)));
    if (/\.csv$/i.test(filename)) return [(parse(content, { bom: true, relax_column_count: true, skip_empty_lines: false }) as string[][]).map((row) => row.map(cell))];
  } catch {
    throw new UserError("This file could not be read. Save it again as .xlsx or .csv and retry.");
  }
  throw new UserError("Choose an .xlsx or .csv file.");
}

export async function uploadImport(user: User, kind: ImportKind, filename: string, content: Buffer) {
  requireRole(user, "admin");
  const spec = COLUMNS[kind];
  if (!spec) throw new UserError("Choose what the file contains.");
  const sheets = await readSheets(filename, content);
  const table = sheets[0] ?? [];
  const analysis = readAnalysis(sheets);
  if (analysis && kind !== "marks") throw new UserError('This is an exam result sheet. Choose "Marks" under "What the file contains" and check it again.');
  let rows: CheckedRow[];
  if (analysis) rows = analysis;
  else {
    if (!table.length) throw new UserError("The file is empty.");
    const { at, names } = findHeader(kind, table);
    const wanted = [...spec.required, ...(spec.optional ?? [])];
    rows = table.slice(at + 1)
      .map((values, i) => ({ line: at + i + 2, data: Object.fromEntries(wanted.map((c) => [c, values[names.indexOf(c)] ?? ""])) }))
      .filter(({ data }) => Object.values(data).some(Boolean));
  }
  if (!rows.length) throw new UserError("The file has no rows under the column names.");
  if (rows.length > 20_000) throw new UserError("Split the file into parts of at most 20,000 rows.");
  const saved = await one<{ id: number }>(pool, "insert into imports (kind, filename, rows, created_by) values ($1, $2, $3, $4) returning id", [kind, filename, JSON.stringify(rows), user.id]);
  return saved!.id;
}

const lookup = async (sql: string) => new Map((await all<{ key: string; id: number }>(pool, sql)).map((r) => [r.key, r.id]));
const ABSENT = /^(a|ab|absent)$/i;
const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/;
const whole = (value: string, min: number, max: number) => /^\d+$/.test(value) && +value >= min && +value <= max;
const number = (value: string, min: number, max: number) => /^\d+(\.\d+)?$/.test(value) && +value >= min && +value <= max;

async function check(kind: ImportKind, rows: CheckedRow[]) {
  const [mentees, emails, batches, mentors, departments] = await Promise.all([
    lookup("select upper(roll_no) as key, id from mentees"), lookup("select email as key, id from users"), lookup("select lower(name) as key, id from batches where not graduated"),
    lookup("select email as key, id from users where role = 'mentor' and active"), lookup("select lower(name) as key, id from departments"),
  ]);
  // A mentor can be named instead of typing their email, when only one mentor matches.
  if (kind === "students") {
    const staff = await all<{ name: string; email: string }>(pool, "select lower(name) as name, email from users where role = 'mentor' and active");
    for (const { data } of rows) {
      const wanted = data.mentor_email?.toLowerCase();
      if (!wanted || wanted.includes("@")) continue;
      const exact = staff.filter((s) => s.name === wanted);
      const found = exact.length ? exact : staff.filter((s) => s.name.startsWith(`${wanted} `));
      if (found.length === 1) data.mentor_email = found[0].email;
    }
  }
  const seen = new Map<string, number>();
  // Dates and months are tidied before checking, so the preview shows what will be saved.
  for (const { data } of rows) {
    if (kind === "attendance") data.month = data.month.replace(/^(\d{4}-\d{2})-\d{2}$/, "$1");
    if (kind === "details") {
      data.date_of_birth = data.date_of_birth.replace(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/, (_, d, m, y) => `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`);
      data.residence = RESIDENCES.find((v) => v.toLowerCase() === data.residence.toLowerCase()) ?? data.residence;
    }
    // Many students have no college email, so the register number becomes the sign-in name.
    if (kind === "students" && !data.email && data.roll_no) data.email = `${data.roll_no.toLowerCase().replace(/[^a-z0-9]/g, "")}@student.local`;
  }
  const problem = (r: Row): string | undefined => {
    for (const column of COLUMNS[kind].required) if (!r[column]) return `${column} is empty`;
    // A student who is already in the portal is only given the mentor named in the row.
    const existing = kind === "students" && mentees.has(r.roll_no.toUpperCase());
    if (existing && !r.mentor_email) return `roll number ${r.roll_no} already exists`;
    if (existing) return mentors.has(r.mentor_email.toLowerCase()) ? undefined : `there is no single active mentor "${r.mentor_email}"`;
    if (kind === "staff" || kind === "students") {
      if (!EMAIL.test(r.email)) return `"${r.email}" is not an email address`;
      if (emails.has(r.email.toLowerCase())) return `${r.email} already has an account`;
    }
    if (kind === "staff") {
      if (!["mentor", "hod"].includes(r.role.toLowerCase())) return "role must be mentor or hod";
      if (!departments.has(r.department.toLowerCase())) return `there is no department called "${r.department}"`;
      return;
    }
    if (kind === "students") {
      if (!batches.has(r.batch.toLowerCase())) return `there is no current batch called "${r.batch}"`;
      if (r.mentor_email && !mentors.has(r.mentor_email.toLowerCase())) return `there is no single active mentor "${r.mentor_email}". Add them under People first`;
      return;
    }
    if (!mentees.has(r.roll_no.toUpperCase())) return `no student has roll number ${r.roll_no}`;
    if (kind === "details") {
      if (!DETAILS.some((c) => r[c])) return "no details filled in";
      const day = new Date(`${r.date_of_birth}T00:00:00Z`);
      if (r.date_of_birth && (!/^\d{4}-\d{2}-\d{2}$/.test(r.date_of_birth) || Number.isNaN(+day) || day.toISOString().slice(0, 10) !== r.date_of_birth)) return "date of birth must look like 14-08-2005";
      for (const c of ["phone", "guardian_phone"]) if (r[c] && !/^\+?[\d\s-]{10,16}$/.test(r[c])) return `${c} needs at least 10 digits`;
      if (r.residence && !RESIDENCES.includes(r.residence)) return `residence must be ${RESIDENCES.join(", ")}`;
      return;
    }
    if (!whole(r.semester, 1, 8)) return "semester must be 1 to 8";
    if (kind === "attendance") {
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(r.month)) return "month must look like 2026-08";
      if (!number(r.held, 0.5, 500)) return "held must be a number from 0.5";
      if (!number(r.attended, 0, +r.held)) return "attended must be between 0 and held";
    } else if (kind === "marks") {
      if (!number(r.max, 1, 1000)) return "max must be a number from 1";
      if (!ABSENT.test(r.score) && !number(r.score, 0, +r.max)) return "score must be between 0 and max, or A for absent";
    } else {
      if (!number(r.sgpa, 0, 10) || !number(r.cgpa, 0, 10)) return "sgpa and cgpa must be between 0 and 10";
      if (!whole(r.arrears, 0, 100)) return "arrears must be a whole number";
    }
  };
  const keys = (r: Row) =>
    kind === "staff" ? [r.email] : kind === "students" ? [r.email, `roll ${r.roll_no}`] : kind === "details" ? [r.roll_no]
      : [[r.roll_no, r.semester, r.subject_code, r.month, r.exam].join("|")];
  return rows.map(({ line, data }): CheckedRow => {
    let error = problem(data);
    if (!error) {
      const own = keys(data).map((k) => k.toLowerCase());
      const earlier = own.map((k) => seen.get(k)).find(Boolean);
      if (earlier) error = `repeats row ${earlier}`;
      else own.forEach((k) => seen.set(k, line));
    }
    return { line, data, error };
  });
}

type Import = { id: number; kind: ImportKind; filename: string; rows: CheckedRow[]; applied_at: Date | null };

export async function openImport(user: User, id: number) {
  requireRole(user, "admin");
  const item = await one<Import>(pool, "select * from imports where id = $1", [id]);
  if (!item) throw new NotFound();
  return { ...item, rows: item.applied_at ? item.rows : await check(item.kind, item.rows) };
}

export type Credential = { name: string; email: string; password: string };

/** Saves the valid rows only. Returns temporary passwords for new accounts; they are not stored anywhere. */
export async function applyImport(user: User, id: number): Promise<{ saved: number; skipped: number; credentials: Credential[] }> {
  const item = await openImport(user, id);
  if (item.applied_at) throw new UserError("This file has already been imported.");
  const good = item.rows.filter((r) => !r.error).map((r) => r.data);
  if (!good.length) throw new UserError("There are no valid rows to import.");
  const isAccounts = item.kind === "staff" || item.kind === "students";
  const present = item.kind === "students" ? await lookup("select upper(roll_no) as key, id from mentees") : new Map<string, number>();
  const fresh = good.filter((r) => !present.has(r.roll_no?.toUpperCase()));
  const accounts = isAccounts ? await Promise.all(fresh.map(async (r) => {
    const password = temporaryPassword();
    return { ...r, email: r.email.toLowerCase(), password, hash: await hashPassword(password) } as Row;
  })) : [];
  await transaction(async (db) => {
    // Claiming the import first stops two clicks from applying it twice.
    if (!(await one(db, "update imports set applied_at = now(), rows = $2 where id = $1 and applied_at is null returning id", [id, JSON.stringify(item.rows)]))) throw new UserError("This file has already been imported.");
    if (isAccounts) {
      await saveAccounts(db, item.kind, accounts);
      for (const r of good.filter((g) => present.has(g.roll_no?.toUpperCase()))) {
        const key = [present.get(r.roll_no.toUpperCase()), r.mentor_email.toLowerCase()];
        const mentor = "(select id from users where email = $2)";
        await db.query(`update mentor_assignments set end_date = current_date where mentee_id = $1 and end_date is null and mentor_id <> ${mentor}`, key);
        await db.query(`insert into mentor_assignments (mentee_id, mentor_id) select $1, ${mentor}
          where not exists (select 1 from mentor_assignments where mentee_id = $1 and end_date is null)`, key);
      }
    }
    else if (item.kind === "details") {
      // Blank cells keep what is already on file. The mentor has to check imported details again.
      const set = DETAILS.map((c) => c === "date_of_birth" ? `${c} = coalesce(nullif(r.${c}, '')::date, m.${c})` : `${c} = coalesce(nullif(r.${c}, ''), m.${c})`).join(", ");
      await db.query(`update mentees m set ${set}, verified_by = null, verified_at = null
        from jsonb_to_recordset($1) as r(roll_no text, ${DETAILS.map((c) => `${c} text`).join(", ")}) where upper(m.roll_no) = r.roll_no`,
      [JSON.stringify(good.map((r) => ({ ...r, roll_no: r.roll_no.toUpperCase() })))]);
    }
    else {
      const data = JSON.stringify(good.map((r) => ({ ...r, score: ABSENT.test(r.score ?? "") ? null : r.score, roll_no: r.roll_no.toUpperCase(), subject_code: r.subject_code?.toUpperCase() })));
      if (item.kind !== "results") await db.query(`insert into subjects (code, name) select distinct on (subject_code) subject_code, subject_name
        from jsonb_to_recordset($1) as r(subject_code text, subject_name text) on conflict do nothing`, [data]);
      const join = "join mentees m on upper(m.roll_no) = r.roll_no";
      const subject = "join subjects s on s.code = r.subject_code";
      if (item.kind === "attendance") await db.query(`insert into attendance (mentee_id, subject_id, semester, month, held, attended) select m.id, s.id, r.semester, r.month, r.held, r.attended
        from jsonb_to_recordset($1) as r(roll_no text, subject_code text, semester int, month text, held numeric, attended numeric) ${join} ${subject}
        on conflict (mentee_id, subject_id, semester, month) do update set held = excluded.held, attended = excluded.attended`, [data]);
      if (item.kind === "marks") await db.query(`insert into marks select m.id, s.id, r.semester, r.exam, r.score, r.max
        from jsonb_to_recordset($1) as r(roll_no text, subject_code text, semester int, exam text, score numeric, max numeric) ${join} ${subject}
        on conflict (mentee_id, subject_id, semester, exam) do update set score = excluded.score, max_score = excluded.max_score`, [data]);
      if (item.kind === "results") await db.query(`insert into semester_results select m.id, r.semester, r.sgpa, r.cgpa, r.arrears
        from jsonb_to_recordset($1) as r(roll_no text, semester int, sgpa numeric, cgpa numeric, arrears int) ${join}
        on conflict (mentee_id, semester) do update set sgpa = excluded.sgpa, cgpa = excluded.cgpa, arrears = excluded.arrears`, [data]);
    }
    await audit(user, "imported file", `${item.kind}, ${item.filename}, ${good.length} rows`, db);
  });
  return { saved: good.length, skipped: item.rows.length - good.length, credentials: accounts.map(({ name, email, password }) => ({ name, email, password })) };
}

async function saveAccounts(db: Parameters<Parameters<typeof transaction>[0]>[0], kind: ImportKind, accounts: Row[]) {
  for (const a of accounts) {
    const department = kind === "staff" ? "(select id from departments where lower(name) = lower($5))" : "(select department_id from batches where lower(name) = lower($5))";
    const created = await one<{ id: number }>(db, `insert into users (name, email, role, password_hash, department_id) values ($1, $2, $3, $4, ${department}) returning id`,
      [a.name, a.email, kind === "staff" ? a.role.toLowerCase() : "mentee", a.hash, kind === "staff" ? a.department : a.batch]);
    if (kind !== "students") continue;
    const mentee = await one<{ id: number }>(db, "insert into mentees (user_id, batch_id, roll_no) values ($1, (select id from batches where lower(name) = lower($2)), $3) returning id", [created!.id, a.batch, a.roll_no.toUpperCase()]);
    if (a.mentor_email) await db.query("insert into mentor_assignments (mentee_id, mentor_id) values ($1, (select id from users where email = lower($2)))", [mentee!.id, a.mentor_email]);
  }
}
