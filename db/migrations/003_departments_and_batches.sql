-- Common engineering departments, each with the four batches now in college (January 2027).
-- Semesters start at the odd one so they can be moved forward from the People page; there is no moving back.
-- Empty departments and batches can be removed on that page.
create temporary table seed (department text, short text) on commit drop;
insert into seed values
  ('Computer Science and Engineering', 'CSE'),
  ('CSE (Cyber Security)', 'CSE-CS'),
  ('Information Technology', 'IT'),
  ('Artificial Intelligence and Data Science', 'AIDS'),
  ('Electronics and Communication Engineering', 'ECE'),
  ('Electrical and Electronics Engineering', 'EEE'),
  ('Mechanical Engineering', 'MECH'),
  ('Civil Engineering', 'CIVIL');

insert into departments (name)
  select department from seed where not exists (select 1 from departments d where lower(d.name) = lower(department));

insert into batches (department_id, name, semester)
  select d.id, s.short || ' ' || b.years, b.semester
  from seed s
  join departments d on lower(d.name) = lower(s.department)
  cross join (values ('2023-27', 7), ('2024-28', 5), ('2025-29', 3), ('2026-30', 1)) as b(years, semester)
  on conflict do nothing;
