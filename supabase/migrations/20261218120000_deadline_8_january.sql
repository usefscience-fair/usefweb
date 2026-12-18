-- Regulations: applications close on 8 January 2027, 23:59 Tashkent time (was 3 January).
alter table public.settings alter column registration_deadline set default '2027-01-08 23:59:59+05';
update public.settings set registration_deadline = '2027-01-08 23:59:59+05'
 where registration_deadline = '2027-01-03 23:59:59+05';
