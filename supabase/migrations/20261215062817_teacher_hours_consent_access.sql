-- Service boundary: only the verified Firebase handler supplies the account.
-- Do not infer a signature from a diary, or write a diary while signing hours.
create or replace function public.portal_hours_consent(p_uid text, p_name text, p_request jsonb)
returns jsonb language plpgsql security invoker set search_path = ''
as $$
declare
  first_day constant date := date '2027-01-01';
  today_kst date := (statement_timestamp() at time zone 'Asia/Seoul')::date;
  action_name text := coalesce(p_request->>'action', 'status');
  wanted date := nullif(p_request->>'date','')::date;
  teacher text;
  days jsonb;
  target jsonb;
  lesson public.attendance_logs%rowtype;
  reason text;
  event_id uuid;
  saved_at timestamptz;
  result jsonb;
begin
  if action_name not in ('status','sign','report') or
     (action_name <> 'status' and (wanted is null or wanted < first_day or wanted > today_kst)) then
    raise exception 'Invalid hours request' using errcode='22023';
  end if;
  select i.teacher_name into teacher from public.portal_identities i
    join public.teachers t on t.id=i.teacher_id and t.active
    where i.firebase_uid=p_uid and i.active and i.role in ('teacher','homeroom')
      and t.display_name=i.teacher_name and i.teacher_name<>''
      and regexp_replace(btrim(p_name), '\s*T$', '', 'i')=i.teacher_name
      and not exists (select 1 from public.portal_identities x where x.active and x.teacher_name=i.teacher_name and x.firebase_uid<>p_uid);
  if teacher is null then
    return jsonb_build_object('success',false,'code','identity');
  end if;
  if action_name <> 'status' then
    perform pg_advisory_xact_lock(hashtextextended(teacher || '|' || wanted::text,0));
    perform 1 from public.attendance_logs where class_date=wanted and teacher_name=teacher for share;
  end if;
  -- Include yesterday as a dismissible reminder. Today is reviewable on demand.
  -- An uploaded lesson without a verified positive credit cannot create a lock.
  with candidates as (
    select a.*,b.source batch_source
    from public.attendance_logs a join public.import_batches b on a.import_batch_id=b.id
    where a.teacher_name=teacher and a.class_date>=first_day
      and (a.class_date<today_kst or (a.class_date=today_kst and wanted=today_kst))
      and b.status='completed' and b.source in ('intranet','access-daily','access-monthly-hours','access-monthly','access-export')
      and (b.metadata->'sourceDates' ? a.class_date::text or a.class_date::text in (b.metadata->>'minDate',b.metadata->>'maxDate'))
      and a.hours>0 and coalesce(a.status,'') !~ '당일\s*취소|당취'
      and (coalesce(a.status,'') not like '%예고%' or a.status='결석예고 · 실제 대체수업')
      and not exists (select 1 from public.signatures s where s.teacher_name=teacher and s.class_date=a.class_date and s.signed)
      and not exists (select 1 from public.teacher_hours_issue_reports r where r.teacher_name=teacher
        and r.lesson_date=a.class_date and r.workflow_status in ('received','held'))
  ), daily as (
    select d.class_date, latest.*
    from (select distinct class_date from candidates where batch_source<>'intranet') d
    join lateral (
      select b.id, coalesce((b.metadata#>>'{uploadPlanSummary,preserved}')::int,0)>0 as preserved,
        coalesce(nullif(snapshot.n,0),case when jsonb_array_length(b.metadata->'sourceDates')=1 then b.row_count end,
          coalesce((b.metadata->'uploadSummary'->'addedByDate'->>d.class_date::text)::int,0)
          +coalesce((b.metadata->'uploadSummary'->'changedByDate'->>d.class_date::text)::int,0)) as expected
      from public.import_batches b
      cross join lateral (select count(*) n from jsonb_array_elements(
        case when jsonb_typeof(b.metadata->'accessRowsSnapshot')='array' then b.metadata->'accessRowsSnapshot' else '[]'::jsonb end
      ) x where coalesce(x->>'date',x->>'class_date')=d.class_date::text) snapshot
      where b.source='access-daily' and b.status='completed'
        and (b.metadata->'sourceDates' ? d.class_date::text or d.class_date::text in (b.metadata->>'minDate',b.metadata->>'maxDate') or snapshot.n>0)
      order by b.imported_at desc limit 1
    ) latest on true
  ), grouped as (
    select a.class_date, sum(a.hours) total,
      jsonb_agg(jsonb_build_object('id',a.id,'student',a.student_name,'start',a.start_time_text,
        'end',a.end_time_text,'type',coalesce(nullif(a.lesson_type,''),a.category),'status',a.status,'hours',a.hours)
        order by a.start_time_text,a.student_name,a.id) lessons
    from candidates a left join daily b on b.class_date=a.class_date
    where a.batch_source='intranet' or b.id is null or b.preserved or
      (a.import_batch_id=b.id and b.expected<=(select count(*) from public.attendance_logs all_rows
       where all_rows.class_date=a.class_date and (all_rows.import_batch_id=b.id or all_rows.raw_row->>'originalImportBatchId'=b.id::text)))
    group by a.class_date
  )
  select coalesce(jsonb_agg(jsonb_build_object('date',class_date,'due',class_date+2,
    'blocked',class_date+2<=today_kst,'total',total,'lessons',lessons,
    'revision',md5(teacher||class_date::text||lessons::text)) order by class_date),'[]'::jsonb)
    into days from grouped;
  result := jsonb_build_object('success',true,'today',today_kst,'teacher',teacher);
  if action_name <> 'status' then
    select value into target from jsonb_array_elements(days) where value->>'date'=wanted::text;
    if target is null or (target->>'revision') is distinct from (p_request->>'revision') then
      return jsonb_build_object('success',false,'code','changed');
    end if;
    if action_name='sign' then
      if (p_request->'confirmed') is distinct from 'true'::jsonb then raise exception 'Confirmation required'; end if;
      insert into public.signatures(class_date,teacher_name,signed,signed_at,signed_by,payload)
        values(wanted,teacher,true,now(),teacher,jsonb_build_object('actorUid',p_uid,'source','hours-consent',
          'revision',target->>'revision','hours',target->'total'))
        on conflict on constraint signatures_class_date_teacher_name_key do update
          set signed=true,signed_at=excluded.signed_at,signed_by=excluded.signed_by,payload=excluded.payload
          where public.signatures.signed is not true
        returning id,signed_at into event_id,saved_at;
      if not found then return jsonb_build_object('success',false,'code','changed'); end if;
      delete from public.teacher_hours_monthly_summaries where month_key=to_char(wanted,'YYYY-MM') and teacher_name=teacher;
      insert into public.audit_events(actor,event_type,entity_table,entity_id,after_data)
        values(p_uid,'hours_consent_signed','signatures',event_id,jsonb_build_object('date',wanted,'hours',target->'total'));
      result := result || jsonb_build_object('signedDate',wanted,'signedAt',saved_at);
    else
      reason:=btrim(p_request->>'reason');
      if reason is null or length(reason) not between 2 and 1000 or not exists (
        select from jsonb_array_elements(target->'lessons') x where x->>'id'=p_request->>'lessonId'
      ) then raise exception 'Invalid report'; end if;
      select * into strict lesson from public.attendance_logs a where a.teacher_name=teacher and a.class_date=wanted and a.id=(p_request->>'lessonId')::uuid;
      insert into public.teacher_hours_issue_reports(client_request_id,attendance_log_id,lesson_fingerprint,lesson_date,
        reporter_uid,teacher_name,student_name,student_school,student_grade,subject,lesson_type,attendance_status,
        start_time_text,end_time_text,hours,issue_category,issue_text,source_snapshot)
      values(gen_random_uuid(),lesson.id,concat_ws('|',wanted,teacher,lesson.student_name,coalesce(lesson.start_time_text,''),
        coalesce(lesson.end_time_text,''),coalesce(lesson.category,'')),wanted,p_uid,teacher,lesson.student_name,
        coalesce(lesson.student_school,''),coalesce(lesson.student_grade::text,''),coalesce(lesson.subject,''),coalesce(lesson.lesson_type,''),
        coalesce(lesson.status,''),coalesce(lesson.start_time_text,''),coalesce(lesson.end_time_text,''),lesson.hours,'hours_time',reason,
        jsonb_build_object('source','hours-consent','attendanceLogId',lesson.id,'dateKey',wanted,'teacher',teacher,'student',lesson.student_name,
          'start',lesson.start_time_text,'end',lesson.end_time_text,'hours',lesson.hours,'category',lesson.category,'status',lesson.status))
      returning id into event_id;
      insert into public.audit_events(actor,event_type,entity_table,entity_id,after_data)
        values(p_uid,'teacher_hours_issue_submitted','teacher_hours_issue_reports',event_id,jsonb_build_object('lessonDate',wanted,'teacherName',teacher));
      result := result || jsonb_build_object('reportedDate',wanted);
    end if;
    select coalesce(jsonb_agg(value order by ordinality),'[]'::jsonb) into days
      from jsonb_array_elements(days) with ordinality where value<>target;
  end if;
  return result || jsonb_build_object('days',days,'blocked',exists(select from jsonb_array_elements(days) d where d->'blocked'='true'::jsonb));
end;
$$;
revoke all on function public.portal_hours_consent(text,text,jsonb) from public,anon,authenticated;
grant execute on function public.portal_hours_consent(text,text,jsonb) to service_role;
