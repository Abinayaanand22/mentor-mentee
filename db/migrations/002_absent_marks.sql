-- A mark with no score means the student was absent for that exam.
alter table marks alter column score drop not null;
