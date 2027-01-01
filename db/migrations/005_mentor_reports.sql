-- The college records attendance in days (18.5 of 22), with a remark per month.
alter table attendance alter column held type numeric(6,2), alter column attended type numeric(6,2);
alter table attendance add column remarks text not null default '';

create table advice (
  id integer generated always as identity primary key,
  mentee_id integer not null references mentees,
  mentor_id integer not null references users,
  semester integer not null check (semester between 1 and 8),
  noted_on date not null,
  concern text not null,
  action_taken text not null default '',
  advice text not null default ''
);
create index on advice (mentee_id);
