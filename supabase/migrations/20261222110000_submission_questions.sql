-- Questions the Google Form asked and the site did not: advisor, people / animals / hazardous
-- materials, use of AI, and the confirmation of the rules. Columns are nullable because projects
-- saved before this migration have no answers; save_submission() requires them from now on.
alter table public.submissions
  add column advisor text check (char_length(advisor) <= 300),
  add column ethics_involved boolean,
  add column ethics_permission boolean, -- only when ethics_involved
  add column ai_use text check (char_length(ai_use) <= 1000),
  add column rules_confirmed_at timestamptz;

drop function public.save_submission(text, text, text, text, text);
create function public.save_submission(
  p_title text, p_project_type text, p_abstract text, p_video_url text, p_file_path text,
  p_advisor text, p_ethics_involved boolean, p_ethics_permission boolean, p_ai_use text, p_rules_confirmed boolean
) returns void
language plpgsql security definer set search_path = '' as $$
declare uid uuid := public._require_user(); tid uuid := public.my_team_id();
begin
  perform public._require_open();
  if tid is null then perform public._fail('not_in_team'); end if;
  if p_file_path is not null and p_file_path <> (tid::text || '/loyiha.pdf') then
    perform public._fail('invalid_file');
  end if;
  if p_rules_confirmed is not true then perform public._fail('rules_not_confirmed'); end if;
  if p_ethics_involved is null or (p_ethics_involved and p_ethics_permission is null)
     or coalesce(btrim(p_ai_use), '') = '' then
    perform public._fail('answers_missing');
  end if;
  insert into public.submissions as s (team_id, title, project_type, abstract, video_url, file_path,
    advisor, ethics_involved, ethics_permission, ai_use, rules_confirmed_at, updated_by)
  values (tid, btrim(p_title), p_project_type, btrim(p_abstract), nullif(btrim(coalesce(p_video_url, '')), ''), p_file_path,
    nullif(btrim(coalesce(p_advisor, '')), ''), p_ethics_involved, case when p_ethics_involved then p_ethics_permission end,
    btrim(p_ai_use), now(), uid)
  on conflict (team_id) do update set
    title = excluded.title, project_type = excluded.project_type, abstract = excluded.abstract,
    video_url = excluded.video_url, file_path = coalesce(excluded.file_path, s.file_path),
    advisor = excluded.advisor, ethics_involved = excluded.ethics_involved, ethics_permission = excluded.ethics_permission,
    ai_use = excluded.ai_use, rules_confirmed_at = excluded.rules_confirmed_at,
    updated_by = uid, updated_at = now();
end $$;

revoke execute on function public.save_submission(text, text, text, text, text, text, boolean, boolean, text, boolean)
  from public, anon, authenticated;
grant execute on function public.save_submission(text, text, text, text, text, text, boolean, boolean, text, boolean)
  to authenticated;
