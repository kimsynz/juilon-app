-- ============================================================================
-- 주일온 (JUIL:ON · 溫) — Supabase 데이터베이스 및 보안(RLS) 통합 스키마
-- Supabase Dashboard -> SQL Editor에 전체 내용을 붙여넣고 Run 한 번만 실행하세요.
-- ============================================================================

create extension if not exists pgcrypto;

-- 1. 부서 테이블
create table if not exists public.departments (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  pastor_name text not null default '',
  pastor_phone text not null default '',
  secretary_name text not null default '',
  secretary_phone text not null default '',
  sms_config jsonb not null default '{"apiKey":"","userId":"","senderPhone":"","testMode":true}'::jsonb,
  created_at timestamptz not null default now()
);

-- 2. 부서별 예배 날짜(주일) 설정 테이블
create table if not exists public.dept_settings (
  dept_id uuid primary key references public.departments(id) on delete cascade,
  dates_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now()
);

-- 3. 사용자 프로필 및 권한 테이블
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  login_id text not null,
  name text not null,
  role text not null default 'teacher' check (role in ('admin', 'officer', 'teacher')),
  dept_id uuid references public.departments(id) on delete set null,
  assigned_class text not null default '미배정',
  phone text not null default '',
  status text not null default 'pending' check (status in ('pending', 'approved')),
  created_at timestamptz not null default now()
);

-- 4. 학생 명단 테이블
create table if not exists public.students (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  name text not null,
  gender text not null default '',
  class_name text not null default '미배정',
  school text not null default '',
  birthday text not null default '',
  baptism text not null default '해당사항 없음',
  parent_contact text not null default '',
  teacher_name text not null default '',
  is_newcomer boolean not null default false,
  note text not null default '',
  photo_url text not null default '',
  created_at timestamptz not null default now()
);

-- 5. 출결 · 암송 · 달란트 기록 테이블
create table if not exists public.attendance_records (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  student_id uuid not null references public.students(id) on delete cascade,
  service_date text not null,
  status text not null default 'unchecked' check (status in ('present', 'online', 'absent', 'unchecked')),
  verse_checked boolean not null default false,
  talent_points integer not null default 0,
  updated_at timestamptz not null default now(),
  unique (student_id, service_date)
);

-- 6. 헌금 내역 테이블
create table if not exists public.offerings (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  service_date text not null,
  sunday_amount integer not null default 0,
  thanksgiving_amount integer not null default 0,
  tithe_amount integer not null default 0,
  other_amount integer not null default 0,
  handler text not null default '',
  pastor_confirmed boolean not null default false,
  director_confirmed boolean not null default false,
  note text not null default '',
  updated_at timestamptz not null default now(),
  unique (dept_id, service_date)
);

-- 7. 연간 계획서 테이블
create table if not exists public.annual_plans (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  year integer not null,
  month integer not null,
  date_label text not null default '',
  title text not null,
  category text not null default '예배',
  manager text not null default '',
  budget integer not null default 0,
  status text not null default '예정',
  note text not null default '',
  created_at timestamptz not null default now()
);

-- 8. 회의록 테이블
create table if not exists public.meeting_minutes (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  meeting_date text not null,
  title text not null,
  attendees text not null default '',
  agenda text not null default '',
  decisions text not null default '',
  actions text not null default '',
  writer text not null default '',
  created_at timestamptz not null default now()
);

-- 9. 주보 · 광고 테이블
create table if not exists public.weekly_bulletins (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  service_date text not null,
  sermon text not null default '',
  verse text not null default '',
  body text not null default '',
  link text not null default '',
  images_json jsonb not null default '[]'::jsonb,
  updated_at timestamptz not null default now(),
  unique (dept_id, service_date)
);

-- 10. 사진첩 테이블
create table if not exists public.gallery_photos (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  photo_date text not null,
  category text not null default '기타',
  title text not null,
  uploader text not null default '',
  uploader_id uuid references auth.users(id) on delete set null,
  image_data_url text not null,
  created_at timestamptz not null default now()
);

-- 11. 문자 발송 이력 테이블
create table if not exists public.sms_history (
  id uuid primary key default gen_random_uuid(),
  dept_id uuid not null references public.departments(id) on delete cascade,
  sent_at text not null,
  sender_name text not null default '',
  scope_class text not null default '',
  recipient_count integer not null default 0,
  recipients_preview text not null default '',
  image_names_json jsonb not null default '[]'::jsonb,
  message text not null,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 보안 헬퍼 함수 (RLS 순환 참조 방지)
-- ============================================================================
create or replace function public.my_profile()
returns public.profiles
language sql
stable
security definer
set search_path = public
as $$
  select * from public.profiles where id = auth.uid() limit 1;
$$;

create or replace function public.is_master()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid() and role = 'admin' and status = 'approved'
  );
$$;

create or replace function public.is_dept_officer(target_dept uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid()
      and status = 'approved'
      and (role = 'admin' or (role = 'officer' and dept_id = target_dept))
  );
$$;

create or replace function public.is_class_teacher(target_dept uuid, target_class text)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists(
    select 1 from public.profiles
    where id = auth.uid()
      and status = 'approved'
      and role = 'teacher'
      and dept_id = target_dept
      and replace(coalesce(assigned_class, ''), ' ', '') = replace(coalesce(target_class, ''), ' ', '')
  );
$$;

-- 로그인 전 초기 설정 여부 및 부서 목록 조회용 공개 RPC
create or replace function public.get_public_boot_info()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'has_accounts', exists(select 1 from public.profiles),
    'departments', coalesce(
      (select jsonb_agg(jsonb_build_object('id', id, 'name', name) order by created_at asc) from public.departments),
      '[]'::jsonb
    )
  );
$$;

-- 로그인 전 회원가입 시 선택한 부서의 반 목록(자동완성용)만 안전하게 반환
create or replace function public.get_public_dept_classes(target_dept_id uuid)
returns text[]
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(array_agg(distinct class_name order by class_name), '{}'::text[])
  from public.students
  where dept_id = target_dept_id and coalesce(class_name, '') <> '';
$$;

-- 최초 1회 마스터 계정 + 첫 부서 생성 RPC (기존 계정이 0명일 때만 허용)
create or replace function public.bootstrap_master(dept_name text, login_id_val text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_dept_id uuid;
  v_email text;
begin
  if v_uid is null then
    raise exception '로그인이 필요합니다.';
  end if;
  if exists(select 1 from public.profiles where role = 'admin') then
    raise exception '이미 마스터 계정이 등록되어 있습니다.';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.departments (name)
  values (trim(dept_name))
  on conflict (name) do update set name = excluded.name
  returning id into v_dept_id;

  insert into public.profiles (id, email, login_id, name, role, dept_id, assigned_class, status)
  values (v_uid, coalesce(v_email, login_id_val), trim(login_id_val), '마스터', 'admin', v_dept_id, '전체', 'approved')
  on conflict (id) do update
    set role = 'admin', status = 'approved', dept_id = v_dept_id, assigned_class = '전체';

  return jsonb_build_object('ok', true, 'dept_id', v_dept_id);
end;
$$;

-- ============================================================================
-- RLS 활성화 및 정책 설정
-- ============================================================================
alter table public.departments enable row level security;
alter table public.dept_settings enable row level security;
alter table public.profiles enable row level security;
alter table public.students enable row level security;
alter table public.attendance_records enable row level security;
alter table public.offerings enable row level security;
alter table public.annual_plans enable row level security;
alter table public.meeting_minutes enable row level security;
alter table public.weekly_bulletins enable row level security;
alter table public.gallery_photos enable row level security;
alter table public.sms_history enable row level security;

-- departments
drop policy if exists "dept_select" on public.departments;
create policy "dept_select" on public.departments
for select using (
  public.is_master() or id = (select dept_id from public.my_profile())
);

drop policy if exists "dept_master_insert" on public.departments;
create policy "dept_master_insert" on public.departments
for insert with check (public.is_master());

drop policy if exists "dept_officer_update" on public.departments;
create policy "dept_officer_update" on public.departments
for update using (public.is_dept_officer(id))
with check (public.is_dept_officer(id));

-- dept_settings
drop policy if exists "dept_settings_select" on public.dept_settings;
create policy "dept_settings_select" on public.dept_settings
for select using (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);

drop policy if exists "dept_settings_write" on public.dept_settings;
create policy "dept_settings_write" on public.dept_settings
for all using (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
)
with check (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);

-- profiles (권한 상승 차단: 일반 가입은 무조건 role='teacher', status='pending'만 허용)
drop policy if exists "profiles_select" on public.profiles;
create policy "profiles_select" on public.profiles
for select using (
  id = auth.uid()
  or public.is_master()
  or (public.is_dept_officer(dept_id) and role <> 'admin')
);

drop policy if exists "profiles_self_insert" on public.profiles;
create policy "profiles_self_insert" on public.profiles
for insert with check (
  (id = auth.uid() and role = 'teacher' and status = 'pending')
  or public.is_master()
);

drop policy if exists "profiles_admin_update" on public.profiles;
create policy "profiles_admin_update" on public.profiles
for update using (
  public.is_master() or (public.is_dept_officer(dept_id) and role <> 'admin')
)
with check (
  public.is_master() or (public.is_dept_officer(dept_id) and role in ('teacher', 'officer'))
);

drop policy if exists "profiles_admin_delete" on public.profiles;
create policy "profiles_admin_delete" on public.profiles
for delete using (
  public.is_master() or (public.is_dept_officer(dept_id) and role <> 'admin' and id <> auth.uid())
);

-- students (teacher는 본인 dept_id + 공백 제거 기준 동일 반만 열람·수정)
drop policy if exists "students_select" on public.students;
create policy "students_select" on public.students
for select using (
  public.is_dept_officer(dept_id) or public.is_class_teacher(dept_id, class_name)
);

drop policy if exists "students_write" on public.students;
create policy "students_write" on public.students
for all using (
  public.is_dept_officer(dept_id) or public.is_class_teacher(dept_id, class_name)
)
with check (
  public.is_dept_officer(dept_id) or public.is_class_teacher(dept_id, class_name)
);

-- attendance_records
drop policy if exists "attendance_select" on public.attendance_records;
create policy "attendance_select" on public.attendance_records
for select using (
  public.is_dept_officer(dept_id)
  or exists(
    select 1 from public.students s
    where s.id = attendance_records.student_id
      and public.is_class_teacher(s.dept_id, s.class_name)
  )
);

drop policy if exists "attendance_write" on public.attendance_records;
create policy "attendance_write" on public.attendance_records
for all using (
  public.is_dept_officer(dept_id)
  or exists(
    select 1 from public.students s
    where s.id = attendance_records.student_id
      and public.is_class_teacher(s.dept_id, s.class_name)
  )
)
with check (
  public.is_dept_officer(dept_id)
  or exists(
    select 1 from public.students s
    where s.id = attendance_records.student_id
      and public.is_class_teacher(s.dept_id, s.class_name)
  )
);

-- offerings, annual_plans, meeting_minutes (officer / master 전용)
drop policy if exists "offerings_officer" on public.offerings;
create policy "offerings_officer" on public.offerings
for all using (public.is_dept_officer(dept_id))
with check (public.is_dept_officer(dept_id));

drop policy if exists "plans_officer" on public.annual_plans;
create policy "plans_officer" on public.annual_plans
for all using (public.is_dept_officer(dept_id))
with check (public.is_dept_officer(dept_id));

drop policy if exists "minutes_officer" on public.meeting_minutes;
create policy "minutes_officer" on public.meeting_minutes
for all using (public.is_dept_officer(dept_id))
with check (public.is_dept_officer(dept_id));

-- weekly_bulletins (열람은 부서 전체 승인 교사, 작성/수정은 officer)
drop policy if exists "bulletins_select" on public.weekly_bulletins;
create policy "bulletins_select" on public.weekly_bulletins
for select using (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);

drop policy if exists "bulletins_write" on public.weekly_bulletins;
create policy "bulletins_write" on public.weekly_bulletins
for all using (public.is_dept_officer(dept_id))
with check (public.is_dept_officer(dept_id));

-- gallery_photos (부서 내 승인 사용자 조회/업로드, 삭제는 관리자 또는 본인)
drop policy if exists "gallery_select" on public.gallery_photos;
create policy "gallery_select" on public.gallery_photos
for select using (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);

drop policy if exists "gallery_insert" on public.gallery_photos;
create policy "gallery_insert" on public.gallery_photos
for insert with check (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);

drop policy if exists "gallery_delete" on public.gallery_photos;
create policy "gallery_delete" on public.gallery_photos
for delete using (
  public.is_dept_officer(dept_id) or uploader_id = auth.uid()
);

-- sms_history
drop policy if exists "sms_select" on public.sms_history;
create policy "sms_select" on public.sms_history
for select using (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);

drop policy if exists "sms_insert" on public.sms_history;
create policy "sms_insert" on public.sms_history
for insert with check (
  public.is_master() or dept_id = (select dept_id from public.my_profile() where status = 'approved')
);
