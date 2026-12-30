create table departments (
  id integer generated always as identity primary key,
  name text not null unique
);

create table users (
  id integer generated always as identity primary key,
  name text not null,
  email text not null unique check (email = lower(email)),
  role text not null check (role in ('admin','hod','mentor','mentee')),
  department_id integer references departments,
  password_hash text not null,
  must_change_password boolean not null default true,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  check (role = 'admin' or department_id is not null)
);

create table sessions (
  token_hash text primary key,
  user_id integer not null references users,
  expires_at timestamptz not null
);

create table login_failures (
  email text not null,
  at timestamptz not null default now()
);
create index on login_failures (email, at);

create table batches (
  id integer generated always as identity primary key,
  department_id integer not null references departments,
  name text not null unique,
  semester integer not null check (semester between 1 and 8),
  graduated boolean not null default false
);

create table mentees (
  id integer generated always as identity primary key,
  user_id integer not null unique references users,
  batch_id integer not null references batches,
  roll_no text not null unique,
  date_of_birth date,
  phone text not null default '',
  address text not null default '',
  residence text not null default '' check (residence in ('','Day scholar','Hostel','Rented accommodation')),
  guardian_name text not null default '',
  guardian_relation text not null default '',
  guardian_phone text not null default '',
  verified_by integer references users,
  verified_at timestamptz
);

create table mentor_assignments (
  id integer generated always as identity primary key,
  mentee_id integer not null references mentees,
  mentor_id integer not null references users,
  start_date date not null default current_date,
  end_date date
);
create unique index one_current_mentor on mentor_assignments (mentee_id) where end_date is null;
create index on mentor_assignments (mentor_id) where end_date is null;

create table subjects (
  id integer generated always as identity primary key,
  code text not null unique,
  name text not null
);

create table attendance (
  mentee_id integer not null references mentees,
  subject_id integer not null references subjects,
  semester integer not null check (semester between 1 and 8),
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  held integer not null check (held > 0),
  attended integer not null check (attended >= 0 and attended <= held),
  primary key (mentee_id, subject_id, semester, month)
);

create table marks (
  mentee_id integer not null references mentees,
  subject_id integer not null references subjects,
  semester integer not null check (semester between 1 and 8),
  exam text not null,
  score numeric(6,2) not null check (score >= 0),
  max_score numeric(6,2) not null check (max_score > 0),
  check (score <= max_score),
  primary key (mentee_id, subject_id, semester, exam)
);

create table semester_results (
  mentee_id integer not null references mentees,
  semester integer not null check (semester between 1 and 8),
  sgpa numeric(4,2) not null check (sgpa between 0 and 10),
  cgpa numeric(4,2) not null check (cgpa between 0 and 10),
  arrears integer not null default 0 check (arrears >= 0),
  primary key (mentee_id, semester)
);

create table activities (
  id integer generated always as identity primary key,
  mentee_id integer not null references mentees,
  semester integer not null check (semester between 1 and 8),
  kind text not null check (kind in ('Event','Internship','Certificate','Placement','Other')),
  title text not null,
  details text not null default '',
  verified_by integer references users,
  created_at timestamptz not null default now()
);

create table meetings (
  id integer generated always as identity primary key,
  mentor_id integer not null references users,
  held_on date not null,
  kind text not null check (kind in ('Individual','Group','Parent contact')),
  topic text not null,
  notes text not null,
  created_at timestamptz not null default now()
);

create table meeting_attendees (
  meeting_id integer not null references meetings,
  mentee_id integer not null references mentees,
  semester integer not null check (semester between 1 and 8),
  primary key (meeting_id, mentee_id)
);
create index on meeting_attendees (mentee_id);

create table action_items (
  id integer generated always as identity primary key,
  meeting_id integer not null references meetings,
  mentee_id integer not null references mentees,
  body text not null,
  due_on date,
  done_at timestamptz
);

create table private_notes (
  id integer generated always as identity primary key,
  mentee_id integer not null references mentees,
  author_id integer not null references users,
  body text not null,
  created_at timestamptz not null default now()
);

create table documents (
  id integer generated always as identity primary key,
  type text not null check (type in ('remark','minutes','circular')),
  title text not null,
  mentor_id integer not null references users,
  mentee_id integer references mentees,
  semester integer,
  meeting_id integer references meetings,
  circular jsonb,
  draft_version_id integer,
  approved_version_id integer,
  created_at timestamptz not null default now(),
  check ((type = 'remark' and mentee_id is not null and semester is not null)
      or (type = 'minutes' and meeting_id is not null)
      or (type = 'circular' and circular is not null))
);
create unique index one_remark_per_semester on documents (mentee_id, semester) where type = 'remark';
create unique index one_minutes_per_meeting on documents (meeting_id) where type = 'minutes';

create table document_versions (
  id integer generated always as identity primary key,
  document_id integer not null references documents,
  body text not null,
  origin text not null check (origin in ('ai','person')),
  model text,
  facts jsonb not null,
  created_by integer not null references users,
  created_at timestamptz not null default now(),
  unique (document_id, id)
);

create table approvals (
  document_id integer not null,
  version_id integer primary key,
  approver_id integer not null references users,
  body_sha256 text not null,
  approved_at timestamptz not null default now(),
  foreign key (document_id, version_id) references document_versions (document_id, id),
  unique (document_id, version_id)
);

-- A document can only point at its own versions, and only an approval record can make one official.
alter table documents
  add foreign key (id, draft_version_id) references document_versions (document_id, id),
  add foreign key (id, approved_version_id) references approvals (document_id, version_id);

create table circular_recipients (
  document_id integer not null references documents,
  mentee_id integer not null references mentees,
  read_at timestamptz,
  primary key (document_id, mentee_id)
);

create table imports (
  id integer generated always as identity primary key,
  kind text not null check (kind in ('staff','students','attendance','marks','results')),
  filename text not null,
  rows jsonb not null,
  created_by integer not null references users,
  created_at timestamptz not null default now(),
  applied_at timestamptz
);

create table audit_log (
  id bigint generated always as identity primary key,
  user_id integer references users,
  action text not null,
  detail text not null default '',
  at timestamptz not null default now()
);

create function refuse_change() returns trigger language plpgsql as $$
begin
  raise exception '% rows cannot be changed or removed', tg_table_name;
end $$;
create trigger versions_locked before update or delete on document_versions for each row execute function refuse_change();
create trigger approvals_locked before update or delete on approvals for each row execute function refuse_change();
create trigger audit_locked before update or delete on audit_log for each row execute function refuse_change();
