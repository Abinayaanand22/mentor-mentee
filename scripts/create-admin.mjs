import { randomBytes, scryptSync } from "node:crypto";
import pg from "pg";

const [name, email] = process.argv.slice(2);
if (!name || !email?.includes("@")) {
  console.error('Usage: npm run create-admin -- "Full Name" name@college.edu');
  process.exit(1);
}
const password = randomBytes(9).toString("base64url");
const salt = randomBytes(16);
const hash = `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
await db.query("insert into users (name, email, role, password_hash) values ($1, $2, 'admin', $3)", [name, email.toLowerCase(), hash]);
await db.end();
console.log(`Admin account created for ${email}\nTemporary password: ${password}\nYou will be asked to change it when you sign in.`);
