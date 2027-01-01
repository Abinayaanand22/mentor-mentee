alter table advice add column remarks text not null default '';

-- The mentor's circular calling a mentoring meeting, and the minutes of it. One per mentor per meeting date.
create table mentoring_meetings (
  mentor_id integer not null references users,
  meeting_date date not null,
  circular_date date not null,
  ref text not null default '',
  meeting_time text not null default '',
  venue text not null default '',
  agenda text not null default '',
  minutes text not null default '',
  primary key (mentor_id, meeting_date)
);
