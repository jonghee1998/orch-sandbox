-- 지표 최신 날짜 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열마다 마지막 기준일·창 안 점 수·간격 중앙값을 맞게 내는지,
-- 오늘 뒤 기준일을 빼고 같은 기준일의 여러 발표일을 한 번만 세는지. 아래 문장은 상수와 글자 그대로 같아야 한다
-- ($1만 날짜로 바꿈, tests/macroFresh.test.mjs가 비교). 오늘 = 2031-06-30, 창 첫날 = 2030-05-26. 가짜 계열·의미 없는 0만 쓰고 끝에 지운다.
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_D', d::date, d::date + 1, 0, 'fake' from generate_series('2031-06-21'::date, '2031-06-30'::date, interval '1 day') as d;
insert into macro_series (series, ref_date, release_date, value, source) values
  -- 같은 기준일의 두 번째 발표
  ('FAKE_D', '2031-06-24', '2031-06-28', 0, 'fake'),
  ('FAKE_D', '2031-06-30', '2031-07-05', 0, 'fake'),
  -- 7일 간격, 한 번만 21일 빈다(중앙값은 7, 평균이면 9.8). 옛 행은 source가 다르다
  ('FAKE_W', '2031-05-05', '2031-05-06', 0, 'fake_old'),
  ('FAKE_W', '2031-05-26', '2031-05-27', 0, 'fake'),
  ('FAKE_W', '2031-06-02', '2031-06-03', 0, 'fake'),
  ('FAKE_W', '2031-06-09', '2031-06-10', 0, 'fake'),
  ('FAKE_W', '2031-06-16', '2031-06-17', 0, 'fake'),
  ('FAKE_W', '2031-06-23', '2031-06-24', 0, 'fake'),
  ('FAKE_M', '2031-01-01', '2031-02-15', 0, 'fake'),
  ('FAKE_M', '2031-02-01', '2031-03-15', 0, 'fake'),
  ('FAKE_M', '2031-03-01', '2031-04-15', 0, 'fake'),
  ('FAKE_M', '2031-04-01', '2031-05-15', 0, 'fake'),
  ('FAKE_M', '2031-05-01', '2031-06-15', 0, 'fake'),
  ('FAKE_M', '2031-06-01', '2031-07-15', 0, 'fake'),
  -- 점 1개(발표는 두 번)
  ('FAKE_ONE', '2031-06-10', '2031-06-11', 0, 'fake'),
  ('FAKE_ONE', '2031-06-10', '2031-06-20', 0, 'fake'),
  -- 오늘 뒤 기준일
  ('FAKE_FUT', '2031-06-28', '2031-06-29', 0, 'fake'),
  ('FAKE_FUT', '2031-06-29', '2031-06-30', 0, 'fake'),
  ('FAKE_FUT', '2031-07-01', '2031-07-02', 0, 'fake_future'),
  ('FAKE_FUT', '2032-01-01', '2032-01-02', 0, 'fake_future'),
  ('FAKE_FUTONLY', '2031-07-01', '2031-07-02', 0, 'fake_future'),
  -- 창 경계: 401일 전은 밖, 400일 전은 안
  ('FAKE_EDGE', '2030-05-25', '2030-05-26', 0, 'fake'),
  ('FAKE_EDGE', '2030-05-26', '2030-05-27', 0, 'fake'),
  -- 오래 멈춰 창 안에 점이 없는 계열
  ('FAKE_OLD', '2030-01-01', '2030-01-02', 0, 'fake'),
  ('FAKE_OLD', '2030-01-02', '2030-01-03', 0, 'fake');

create temp table t70_fresh as
with l as (select distinct on (series) series, source, ref_date from macro_series
  where ref_date <= '2031-06-30'::date order by series, ref_date desc, source),
  d as (select distinct series, ref_date from macro_series
  where ref_date between '2031-06-30'::date - 400 and '2031-06-30'::date),
  g as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as days from d),
  w as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by days) as gap from g group by series)
  select l.series, l.source, l.ref_date::text as last_ref, coalesce(w.points, 0) as points, w.gap
  from l left join w on w.series = l.series order by l.series;

do $$
declare
  bad text;
begin
  -- 계열마다 한 행씩, 기대한 값 그대로(없는 행·다른 행 모두 잡는다)
  select string_agg(coalesce(e.series, a.series), ', ') into bad
  from (values
    ('FAKE_D', 'fake', '2031-06-30', 10, 1::double precision),
    ('FAKE_W', 'fake', '2031-06-23', 6, 7),
    ('FAKE_M', 'fake', '2031-06-01', 6, 31),
    ('FAKE_ONE', 'fake', '2031-06-10', 1, null),
    ('FAKE_FUT', 'fake', '2031-06-29', 2, 1),
    ('FAKE_EDGE', 'fake', '2030-05-26', 1, null),
    ('FAKE_OLD', 'fake', '2030-01-02', 0, null)
  ) as e(series, source, last_ref, points, gap)
  full join (select * from t70_fresh where series like 'FAKE\_%') a on a.series = e.series
  where (e.series, e.source, e.last_ref, e.points, e.gap) is distinct from (a.series, a.source, a.last_ref, a.points, a.gap);
  if bad is not null then
    raise exception '계열별 결과(source·last_ref·points·gap)가 기대와 다르다: %', bad;
  end if;
  if (select points from t70_fresh where series = 'FAKE_D') is distinct from 10 then
    raise exception '같은 기준일의 여러 발표일은 한 번만 세야 한다';
  end if;
  if exists (select 1 from t70_fresh where series like 'FAKE\_%' and last_ref > '2031-06-30') then
    raise exception '오늘 뒤 기준일이 결과에 들어갔다';
  end if;
  if exists (select 1 from t70_fresh where series = 'FAKE_FUTONLY') then
    raise exception '오늘 뒤 기준일만 있는 계열은 나오면 안 된다';
  end if;
  if (select count(*) from t70_fresh where series like 'FAKE\_%') <> 7 then
    raise exception '계열마다 한 행이어야 한다';
  end if;
end $$;

drop table t70_fresh;
delete from macro_series where series in
  ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT', 'FAKE_FUTONLY', 'FAKE_EDGE', 'FAKE_OLD');
