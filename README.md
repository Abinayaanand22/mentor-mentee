# Mentor-Mentee Portal

Each mentor keeps one file per mentee across four years: personal details, attendance, marks, meetings and activities. AI drafts remarks, circulars and minutes. Nothing is official until the mentor approves it.

## Try it on a Windows laptop

1. Install [Docker Desktop](https://www.docker.com/products/docker-desktop/) and start it.
2. Unzip this folder and open PowerShell inside it.
3. Run `copy .env.example .env`, then `notepad .env`. Set `DB_PASSWORD` and `COLLEGE_NAME`. Save.
4. Run `docker compose up -d --build`. The first run takes a few minutes.
5. To practise with made-up people: `docker compose exec app npm run sample-data`. It prints the sign-in details.
6. Open http://localhost:3000.

To remove the practice data and start clean: `docker compose down -v` (**this deletes everything in the database**), then repeat step 4.

## Set it up for real use

1. Do **not** load the sample data.
2. Create the first admin: `docker compose exec app npm run create-admin -- "Full Name" name@college.edu`
3. Sign in as the admin, then add departments and batches on the People page.
4. On the Import page, add staff, then students, then attendance, marks and results. Each page shows the column names and gives blank templates.
5. Give each person their temporary password. They must change it at first sign-in.

### Before any real student data goes in

- **HTTPS is required.** Put the portal behind your college's HTTPS web server and set `APP_URL=https://...`. Without HTTPS, passwords cross the network unprotected. Ask your IT staff to do this.
- **Backups.** Run these daily and keep the file off the server, then practise a restore once:
  `docker compose exec db pg_dump -U portal -Fc -f /tmp/portal.backup portal`
  `docker compose cp db:/tmp/portal.backup ./portal.backup`
  Restore: `docker compose cp ./portal.backup db:/tmp/portal.backup`, then `docker compose exec db pg_restore -U portal --clean --if-exists -d portal /tmp/portal.backup`
- **Security review and privacy notice.** Have someone other than the author review the portal, and have the college confirm its duties under the Digital Personal Data Protection Act.

## AI drafting

Set `ANTHROPIC_API_KEY` in `.env` and run `docker compose up -d`. Keys come from https://platform.claude.com and usage is billed to that account. Without a key, mentors write the text by hand and approve it the same way.

Before text is sent, the portal replaces the names, roll numbers, phone numbers and addresses it knows with placeholders. It cannot catch everything typed into notes, so mentors should keep sensitive matters in private notes, which are never sent. The provider keeps request data for 30 days.

## Who sees what

| | Mentee file | Drafts | Approved documents | Raw meeting notes | Private notes |
|---|---|---|---|---|---|
| Current mentor | Yes | Yes | Yes | Yes | Own only |
| Mentee | Own | No | Own | No | No |
| Head of department | Own department | No | Own department | No | No |
| Admin | No | No | No | No | No |

Meeting topics, dates and action items appear in the mentee's file as soon as the meeting is saved.

## Put it online with Vercel

1. Push this folder to a GitHub repository (a private one is best).
2. At https://vercel.com/new, import the repository. Under Environment Variables add `COLLEGE_NAME`, `ADMIN_EMAIL` and `ADMIN_PASSWORD` (at least 12 characters), then click Deploy. This first build fails because there is no database yet.
3. In the project, open Storage, create a Neon Postgres database in Singapore and connect it to the project.
4. Open Deployments and redeploy the latest one. Tables and the first admin are created during the build.
5. Sign in with `ADMIN_EMAIL` and `ADMIN_PASSWORD`, choose a new password, then delete both variables in Vercel.

Vercel's free Hobby plan is for personal, non-commercial use. A college needs a paid plan or its own server. The database is kept outside India, so the college must approve that before real student data goes in.

## For developers

Needs Node 22.9+ and PostgreSQL 16. `npm ci`, `npm run migrate`, `npm run dev`. Tests (`npm test`) **erase** the database in `TEST_DATABASE_URL`, so point it at an empty one.

Access rules are in `src/lib/access.ts`, approval rules in `src/lib/documents.ts`, AI in `src/lib/ai.ts`.

## Not built yet

Email or SMS delivery, parent login, college ERP link, photo and certificate uploads, Hindi and other languages, college letterhead templates, automatic database backups.
