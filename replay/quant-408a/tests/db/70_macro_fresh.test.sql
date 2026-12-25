-- 지표 최신 날짜 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열마다 한 행을 남기고, 마지막 기준일은 창과 무관하게,
-- 점 수·간격 중앙값은 [오늘 − 400일, 오늘] 창으로만 구하는지. 아래 문장은 상수와 글자 그대로 같아야 한다
-- ($1만 날짜로 바꿈, tests/macroFresh.test.mjs가 비교). 오늘 = 2032-06-30, 창 첫날 = 2031-05-27.
-- 가짜 계열·합성 행(값은 모두 0)만 쓰고 끝에 지운다. source가 'fake_other'인 행은 마지막 기준일의 source로 뽑히면 안 된다.
insert into macro_series (series, ref_date, release_date, value, source) values
  ('FAKE_D', '2032-06-20', '2032-06-21', 0, 'fake'),
  ('FAKE_D', '2032-06-24', '2032-06-25', 0, 'fake'),
  ('FAKE_D', '2032-06-25', '2032-06-26', 0, 'fake'),
  ('FAKE_D', '2032-06-26', '2032-06-27', 0, 'fake'),
  ('FAKE_D', '2032-06-26', '2032-06-28', 0, 'fake'), -- 같은 기준일, 발표일만 다름
  ('FAKE_D', '2032-06-27', '2032-06-28', 0, 'fake'),
  ('FAKE_D', '2032-06-28', '2032-06-29', 0, 'fake'),
  ('FAKE_W', '2032-06-03', '2032-06-04', 0, 'fake_other'),
  ('FAKE_W', '2032-06-10', '2032-06-11', 0, 'fake'),
  ('FAKE_W', '2032-06-17', '2032-06-18', 0, 'fake'),
  ('FAKE_W', '2032-06-24', '2032-06-25', 0, 'fake'),
  ('FAKE_M', '2032-01-01', '2032-02-15', 0, 'fake'),
  ('FAKE_M', '2032-02-01', '2032-03-15', 0, 'fake'),
  ('FAKE_M', '2032-03-01', '2032-04-15', 0, 'fake'),
  ('FAKE_M', '2032-04-01', '2032-05-15', 0, 'fake'),
  ('FAKE_M', '2032-05-01', '2032-06-15', 0, 'fake'),
  ('FAKE_ONE', '2032-06-20', '2032-06-21', 0, 'fake'),
  ('FAKE_FUT', '2032-06-27', '2032-06-28', 0, 'fake'),
  ('FAKE_FUT', '2032-06-28', '2032-06-29', 0, 'fake'),
  ('FAKE_FUT', '2032-06-29', '2032-06-30', 0, 'fake'),
  ('FAKE_FUT', '2032-07-01', '2032-07-02', 0, 'fake_other'),
  ('FAKE_FUTONLY', '2032-07-01', '2032-07-02', 0, 'fake'),
  ('FAKE_FUTONLY', '2032-07-02', '2032-07-03', 0, 'fake'),
  ('FAKE_OLD', '2031-05-10', '2031-05-11', 0, 'fake'),
  ('FAKE_OLD', '2031-05-20', '2031-05-21', 0, 'fake'),
  ('FAKE_EDGE', '2031-05-26', '2031-05-27', 0, 'fake'), -- 오늘 − 401일
  ('FAKE_EDGE', '2031-05-27', '2031-05-28', 0, 'fake'), -- 오늘 − 400일
  ('FAKE_EDGE', '2032-06-30', '2032-07-01', 0, 'fake');

create temp table t70_fresh as
with s as (select distinct series from macro_series),
  l as (select distinct on (series) series, source, ref_date from macro_series where ref_date <= '2032-06-30'::date
  order by series, ref_date desc, source),
  p as (select distinct series, ref_date from macro_series where ref_date between '2032-06-30'::date - 400 and '2032-06-30'::date),
  g as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as gap from p),
  a as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by gap) as gap from g group by series)
  select s.series, l.source, l.ref_date::text as last_ref, coalesce(a.points, 0) as points, a.gap
  from s left join l on l.series = s.series left join a on a.series = s.series order by s.series;

do $$
begin
  if (select count(*) from t70_fresh where series like 'FAKE\_%') <> 8 then
    raise exception '가짜 계열 8개가 한 행씩 나와야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_D'
      and (source, last_ref, points, gap) is not distinct from ('fake', '2032-06-28', 6, 1)) then
    raise exception 'FAKE_D: 마지막 날·간격 중앙값 1이고, 발표일이 여러 개인 기준일은 한 번만 세야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_W'
      and (source, last_ref, points, gap) is not distinct from ('fake', '2032-06-24', 4, 7)) then
    raise exception 'FAKE_W: 7일 간격이고 source는 마지막 기준일 행의 것이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_M'
      and last_ref = '2032-05-01' and points = 5 and gap between 30 and 31) then
    raise exception 'FAKE_M: 매달 1일 계열의 간격은 30~31일이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_ONE'
      and (source, last_ref, points, gap) is not distinct from ('fake', '2032-06-20', 1, null)) then
    raise exception 'FAKE_ONE: 점이 1개면 간격은 null이어야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_FUT'
      and (source, last_ref, points, gap) is not distinct from ('fake', '2032-06-29', 3, 1)) then
    raise exception 'FAKE_FUT: 오늘보다 뒤 기준일은 모든 계산에서 빠져야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_FUTONLY'
      and (source, last_ref, points, gap) is not distinct from (null, null, 0, null)) then
    raise exception 'FAKE_FUTONLY: 미래 기록뿐인 계열도 빈 값으로 행이 남아야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_OLD'
      and (source, last_ref, points, gap) is not distinct from ('fake', '2031-05-20', 0, null)) then
    raise exception 'FAKE_OLD: 창 밖 기록뿐인 계열도 마지막 기준일과 함께 행이 남아야 한다';
  end if;
  if not exists (select 1 from t70_fresh where series = 'FAKE_EDGE'
      and (source, last_ref, points, gap) is not distinct from ('fake', '2032-06-30', 2, 400)) then
    raise exception 'FAKE_EDGE: 오늘 − 400일은 창에 들고 오늘 − 401일은 빠져야 한다';
  end if;
end $$;

drop table t70_fresh;
delete from macro_series where series like 'FAKE\_%';
