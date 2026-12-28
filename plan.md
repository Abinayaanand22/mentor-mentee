# Mentor-Mentee Portal: plan

Status: draft for your approval, 28 December 2026. No code has been written.

Items marked **[Assumed]** are my guesses. Please correct any that are wrong. Section 11 lists the questions only you can answer.

## 1. What we are building

Each mentor keeps one digital file for every mentee, from first year to final year. The file holds personal details, attendance, marks and meeting records. AI drafts remarks, circulars and minutes. Nothing the AI writes becomes official until the mentor has checked and approved it.

The first version succeeds if:

- A mentor can open a mentee's file and see all four years in one place.
- A mentor can go from rough meeting notes to approved minutes without retyping.
- No draft can be sent, printed as final or shown to a student without a recorded approval.
- When a mentee changes mentor, the file moves with them and nothing is lost.

## 2. Who uses it

| Role | Can do | Cannot do |
|---|---|---|
| Mentor | View and update the files of their own mentees, record meetings, request drafts, edit and approve them, issue circulars | See other mentors' mentees |
| Mentee | Fill in and correct their own personal details, see their attendance, marks, approved minutes and circulars | See drafts, private notes or other students |
| Admin **[Assumed]** | Create accounts, assign mentors, import attendance and marks, move students to the next year | Read private notes, approve drafts |
| Head of department **[Assumed]** | View files and reports for the department | Edit files, approve on a mentor's behalf |

Parents have no login in the first version **[Assumed]**. A mentor can record a call or meeting with a parent.

## 3. What the mentee file contains

The sections below draw on a published [student mentorship booklet](https://agcamritsar.in/aqar-2023-2024/criterion-II/pdf/Student-Mentorship-Booklet-Record.pdf) and a college [mentoring policy](https://iare.ac.in/sites/default/files/Policies/Mentoring_Policy.pdf). Your college's own form should replace them if it has one.

| Section | Contents | Entered by |
|---|---|---|
| Profile | Name, roll number, photo, date of birth, contact details, address, hostel or day scholar, parent or guardian contacts | Mentee, checked by mentor |
| Attendance | Percentage by subject and month, for each semester | Admin import, or mentor |
| Marks | Internal and semester marks by subject, SGPA, CGPA, arrears | Admin import, or mentor |
| Meetings | Date, type, attendees, points discussed, action items, approved minutes | Mentor |
| Remarks | One approved remark per semester **[Assumed]** | AI draft, approved by mentor |
| Activities | Events, internships, certificates, placements | Mentee, checked by mentor |
| Private notes | Sensitive matters the mentor wants to remember | Mentor only |

Some paper forms also ask for caste category, family income and health details. I have left these out, because the portal should hold them only if the college has a stated reason to.

## 4. How a draft becomes official

1. The mentor picks what they need: a remark, a circular or minutes.
2. The portal gathers the facts. For a remark, that is the semester's attendance, marks and past approved minutes. For minutes, it is the mentor's notes. For a circular, it is the subject, audience, date and key points.
3. The AI writes a draft, which is labelled "AI draft, not approved".
4. The mentor sees the draft beside the facts it used, then edits, regenerates or rejects it.
5. The mentor approves. The portal records who approved it, when, and the exact text.
6. Only then can it be shown to the mentee, sent, or exported as a PDF.

Rules the server enforces, not just the screen:

- Only the mentee's current mentor can approve a remark or minutes. Only the mentor issuing a circular can approve it.
- There is no "approve all" button.
- Approved text is locked. A change creates a new version that needs a fresh approval, and the old version is kept.
- Attendance and marks shown in a document come from the database. The AI does not calculate them.
- If the AI service is down, the mentor can write the text by hand and approve it in the same way.

## 5. Screens

**Mentor**
- Dashboard: my mentees, drafts waiting for me, overdue action items, low attendance
- Mentee file, with a Year 1 to Year 4 switcher
- New meeting: one mentee or a group
- Draft review: facts on one side, editable draft on the other
- Circulars: write, approve, send, and see who has read them

**Mentee**
- My details
- My attendance and marks
- My meetings and action items
- Circulars

**Admin**
- Users and mentor assignment
- Import attendance and marks from Excel or CSV, with a preview and error list before anything is saved
- Move a batch to the next year

## 6. Technology

All of this is my recommendation and can change before we start.

| Part | Choice | Why |
|---|---|---|
| Web app | Next.js 16 with TypeScript | One codebase for screens and server. Version 16 is the [active long-term support release](https://nextjs.org/support-policy). |
| Database | PostgreSQL | The data is strongly linked: student, semester, subject, marks. |
| Files | Private object storage | Photos and certificates open only through short-lived links. |
| Sign-in | College Google or Microsoft account if there is one, otherwise email and password | Avoids another password where possible. |
| AI | Claude Opus 5.6, called only from the server | Strong writing quality. The key never reaches the browser. |
| PDF | Generated on the server from fixed college templates | Printed files look the same each time. |

It will work in a phone browser. There is no separate mobile app in the first version.

## 7. Main data tables

- `users`, `departments`, `batches`
- `mentees`: profile and current year
- `mentor_assignments`: mentor, mentee, start date, end date, so the history survives a change of mentor
- `semesters`, `subjects`, `attendance`, `marks`
- `meetings`, `meeting_attendees`, `action_items`
- `documents`: type (remark, circular, minutes) and state (draft, approved, rejected, replaced)
- `document_versions`: the text, whether AI or a person wrote it, and the facts used
- `approvals`: version, approver, time
- `circular_recipients`: sent and read times
- `private_notes`: separate from the rest, with stricter access
- `audit_log`: who viewed or changed what

## 8. Privacy and AI safety

- **Law [Assumed: the college is in India].** Most duties under the Digital Personal Data Protection Rules, including notice, security safeguards and breach reporting, [apply from 13 May 2027](https://www.mondaq.com/india/data-protection/1706890/a-closer-look-at-the-dpdp-rules-2025). The portal should be ready for them from the start. The college should have its own adviser confirm what applies, especially for first-year students under 18.
- **What the AI receives.** Names, roll numbers, phone numbers and addresses are replaced with placeholders and restored afterwards. A mentor's free-text notes may still identify someone, so the screen will remind them. Private notes are never sent.
- **What the AI provider keeps.** Claude Opus 5.6 requires the provider to retain data for 30 days. If the college cannot accept that, we would look at Claude Opus 5.5 under a zero-retention agreement.
- **Tone.** Remarks must stick to the supplied facts. They must not guess at health, family or character.
- **Instructions hidden in notes.** Notes are treated as information only. The AI has no ability to send, approve or change anything.
- **Access.** Every request is checked on the server against the current mentor assignment. Access logs are kept for at least one year.

## 9. Build order

Each phase ends with something you can try.

| Phase | Delivers | Done when |
|---|---|---|
| 1. Foundation | Sign-in, roles, mentor assignment, sample data | A mentor sees only their own mentees, proven by automated tests |
| 2. Mentee file | Profile, attendance, marks, year switcher, Excel import | A full four-year sample file can be viewed, and a bad import row is reported instead of saved |
| 3. Meetings | Individual and group meetings, action items, private notes | A meeting can be recorded and its actions tracked |
| 4. AI drafts | Remarks, minutes and circulars, with review and approval | Tests prove that an unapproved draft cannot be sent, exported or seen by a mentee |
| 5. Sharing | Circular delivery, read status, PDF export, full-file export | An approved circular reaches its audience and a mentee file exports as one PDF |
| 6. Trial | Security review, backup and restore test, one department's real data | Mentors have used it for real and their fixes are in |

If you need something to show early, phases 1, 2 and 4 with sample data make the shortest useful demo. In that case, meeting notes would be typed directly into the draft screen.

**Left out of the first version:** parent login, mobile app, chat, SMS or WhatsApp, timetable, fees, automatic risk scoring, and live links to the college ERP.

## 10. Running cost of the AI

This is an estimate, not a quote. At $4 per million input tokens and $20 per million output tokens, a draft using about 2,000 input and 800 output tokens costs about $0.024. With 8 drafts per student per year, 1,000 students would cost about $190 a year. Regenerating drafts adds to this. Hosting and email are separate and depend on question 2.

## 11. Questions for you

The first three affect what gets built first.

1. **Is this a working portal for a college, or a project to demonstrate?** I have assumed a real portal, built in phases.
2. **Where must it run?** On a cloud service, or on the college's own server? I have assumed cloud.
3. **Where are attendance and marks today?** Excel, an ERP or paper? I have assumed Excel or CSV files. A sample with names removed would help.
4. **Do you have the current mentor form, and sample minutes and circulars?** I would match their fields and format.
5. **Who else needs access?** Please confirm the admin and head of department roles, and whether parents need any.
6. **How should circulars go out?** I have assumed inside the portal and by email.
7. **Which languages are needed?** I have assumed English only.
8. **Roughly how many mentors and mentees will use it?**
9. **How long should a file be kept after the student graduates?**

## 12. What happens after approval

Reply with your corrections, or say "approved" to accept the assumptions as written. I would then start phase 1 with made-up sample data, so no real student data is needed yet.
