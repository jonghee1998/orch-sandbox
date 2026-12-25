-- 지표 최신 날짜 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열을 빠뜨리지 않고 마지막 기준일·점 수·평소 간격을 맞게 내는지.
-- 아래 문장은 상수와 글자 그대로 같아야 한다($1만 날짜로 바꿈, tests/macroFresh.test.mjs가 비교).
-- 가짜 계열·합성 행(value는 의미 없는 0)만 쓰고 끝에 지운다. 오늘 = 2030-06-30, 창 첫날 = 2029-05-26(-400일).
insert into macro_series (series, ref_date, release_date, value, source)
select v.series, v.ref::date, v.rel::date, 0, 'fake' from (values
  ('FAKE_D', '2030-06-27', '2030-06-28'),
  ('FAKE_D', '2030-06-28', '2030-06-29'),
  ('FAKE_D', '2030-06-28', '2030-06-30'),
  ('FAKE_D', '2030-06-29', '2030-06-30'),
  ('FAKE_D', '2030-06-30', '2030-06-30'),
  ('FAKE_W', '2030-06-07', '2030-06-08'),
  ('FAKE_W', '2030-06-14', '2030-06-15'),
  ('FAKE_W', '2030-06-21', '2030-06-22'),
  ('FAKE_M', '2030-03-01', '2030-04-10'),
  ('FAKE_M', '2030-04-01', '2030-05-10'),
  ('FAKE_M', '2030-05-01', '2030-06-10'),
  ('FAKE_ONE', '2030-06-01', '2030-06-02'),
  ('FAKE_FUT', '2030-06-20', '2030-06-20'),
  ('FAKE_FUT', '2030-06-27', '2030-06-27'),
  ('FAKE_FUT', '2030-07-01', '2030-07-01'),
  ('FAKE_FUTONLY', '2030-07-01', '2030-07-01'),
  ('FAKE_FUTONLY', '2030-07-02', '2030-07-02'),
  ('FAKE_OLD', '2029-04-01', '2029-04-02'),
  ('FAKE_OLD', '2029-05-01', '2029-05-02'),
  ('FAKE_EDGE', '2029-05-25', '2029-05-25'),
  ('FAKE_EDGE', '2029-05-26', '2029-05-26'),
  ('FAKE_EDGE', '2030-06-30', '2030-06-30')
) as v(series, ref, rel);

create temp table t70_fresh as
with s as (select distinct series from macro_series),
  l as (select distinct on (series) series, source, ref_date from macro_series
    where ref_date <= '2030-06-30'::date order by series, ref_date desc, source),
  d as (select distinct series, ref_date from macro_series where ref_date between '2030-06-30'::date - 400 and '2030-06-30'::date),
  g as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as diff from d),
  w as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by diff::double precision) as gap from g group by series)
  select s.series, l.source, to_char(l.ref_date, 'YYYY-MM-DD') as last_ref, coalesce(w.points, 0) as points, w.gap
  from s left join l on l.series = s.series left join w on w.series = s.series order by s.series;

do $$
begin
  if (select count(*) from t70_fresh where series in ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT', 'FAKE_FUTONLY', 'FAKE_OLD', 'FAKE_EDGE')) <> 8 then
    raise exception '계열마다 정확히 한 행이 나와야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_D' and source = 'fake' and last_ref = '2030-06-30' and points = 4 and gap = 1) then
    raise exception 'FAKE_D: 같은 기준일의 발표가 여러 개여도 한 번만 세고 간격은 1이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_W' and last_ref = '2030-06-21' and points = 3 and gap = 7) then
    raise exception 'FAKE_W: 간격은 7이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_M' and last_ref = '2030-05-01' and points = 3 and gap between 30 and 31) then
    raise exception 'FAKE_M: 간격은 30~31이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_ONE' and last_ref = '2030-06-01' and points = 1 and gap is null) then
    raise exception 'FAKE_ONE: 점이 1개면 간격은 null이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_FUT' and last_ref = '2030-06-27' and points = 2 and gap = 7) then
    raise exception 'FAKE_FUT: 오늘 뒤 기준일은 계산에서 빠져야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_FUTONLY' and source is null and last_ref is null and points = 0 and gap is null) then
    raise exception 'FAKE_FUTONLY: 기준일이 모두 오늘 뒤여도 행은 남고 last_ref는 null이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_OLD' and source = 'fake' and last_ref = '2029-05-01' and points = 0 and gap is null) then
    raise exception 'FAKE_OLD: 창 밖 계열도 행이 남고 last_ref는 창과 무관해야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_EDGE' and last_ref = '2030-06-30' and points = 2 and gap = 400) then
    raise exception 'FAKE_EDGE: -400일은 포함하고 -401일은 빼야 한다';
  end if;
end $$;

drop table t70_fresh;
delete from macro_series where series in ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT', 'FAKE_FUTONLY', 'FAKE_OLD', 'FAKE_EDGE');
