-- 지표 최신 날짜 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열마다 마지막 기준일·창(400일) 안 점 수·이웃 간격 중앙값을 내는지,
-- 오늘 뒤 기준일을 빼고 같은 기준일의 여러 발표(release_date)를 한 번만 세는지. 아래 문장은 상수와 글자 그대로 같아야 한다
-- ($1만 '2030-06-30'으로 바꿈, tests/macroFresh.test.mjs가 비교). 가짜 계열·합성 행(value는 의미 없는 0)만 쓰고 끝에 지운다.
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_D', d::date, d::date + 1, 0, 'fake' from generate_series('2030-06-20'::date, '2030-06-28'::date, interval '1 day') as d;
insert into macro_series (series, ref_date, release_date, value, source) values
  ('FAKE_D', '2030-06-28', '2030-06-30', 0, 'fake'),
  ('FAKE_D', '2030-06-25', '2030-06-27', 0, 'fake_other');
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_W', d::date, d::date + 3, 0, 'fake' from generate_series('2030-05-05'::date, '2030-06-23'::date, interval '7 days') as d;
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_M', d::date, d::date + 20, 0, 'fake' from generate_series('2030-01-01'::date, '2030-06-01'::date, interval '1 month') as d;
insert into macro_series (series, ref_date, release_date, value, source) values
  ('FAKE_M', '2028-01-01', '2028-01-20', 0, 'fake'),
  ('FAKE_ONE', '2030-03-15', '2030-04-01', 0, 'fake'),
  ('FAKE_FUT', '2030-06-10', '2030-06-11', 0, 'fake'),
  ('FAKE_FUT', '2030-06-20', '2030-06-21', 0, 'fake'),
  ('FAKE_FUT', '2030-07-01', '2030-07-02', 0, 'fake_future'),
  ('FAKE_FUT', '2030-07-05', '2030-07-06', 0, 'fake_future'),
  ('FAKE_MED', '2030-06-01', '2030-06-02', 0, 'fake'),
  ('FAKE_MED', '2030-06-02', '2030-06-03', 0, 'fake'),
  ('FAKE_MED', '2030-06-04', '2030-06-05', 0, 'fake'),
  ('FAKE_MED', '2030-06-14', '2030-06-15', 0, 'fake');

create temp table t70_fresh as
with m as (select distinct series, ref_date, source from macro_series where ref_date <= '2030-06-30'::date),
  l as (select distinct on (series) series, source, ref_date as last_ref from m order by series, ref_date desc, source),
  d as (select distinct series, ref_date from m where ref_date >= '2030-06-30'::date - 400),
  g as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as diff from d),
  c as (select series, count(*)::int as points from d group by series),
  q as (select series, percentile_cont(0.5) within group (order by diff) as gap from g where diff is not null group by series)
  select l.series, l.source, l.last_ref::text as last_ref, coalesce(c.points, 0) as points, q.gap
  from l left join c on c.series = l.series left join q on q.series = l.series order by l.series;

do $$
begin
  if (select count(*) from t70_fresh where series like 'FAKE\_%') <> 6 then
    raise exception 'FAKE_ 계열마다 한 행씩(6행) 나와야 한다';
  end if;
  if (select row(last_ref, points, gap) from t70_fresh where series = 'FAKE_D') is distinct from row('2030-06-28'::text, 9, 1::double precision) then
    raise exception 'FAKE_D: 마지막 2030-06-28·점 9개(같은 기준일의 두 발표·두 source는 한 번)·간격 1이어야 한다';
  end if;
  if (select row(last_ref, points, gap) from t70_fresh where series = 'FAKE_W') is distinct from row('2030-06-23'::text, 8, 7::double precision) then
    raise exception 'FAKE_W: 마지막 2030-06-23·점 8개·간격 7이어야 한다';
  end if;
  if (select last_ref from t70_fresh where series = 'FAKE_M') <> '2030-06-01'
     or (select points from t70_fresh where series = 'FAKE_M') <> 6
     or (select gap from t70_fresh where series = 'FAKE_M') not between 30 and 31 then
    raise exception 'FAKE_M: 마지막 2030-06-01·창 안 점 6개(2028년 점 제외)·간격 30~31이어야 한다';
  end if;
  if (select row(last_ref, points) from t70_fresh where series = 'FAKE_ONE') is distinct from row('2030-03-15'::text, 1)
     or (select gap from t70_fresh where series = 'FAKE_ONE') is not null then
    raise exception 'FAKE_ONE: 점 1개면 간격은 null이어야 한다';
  end if;
  if (select row(last_ref, points, gap, source) from t70_fresh where series = 'FAKE_FUT')
     is distinct from row('2030-06-20'::text, 2, 10::double precision, 'fake'::text) then
    raise exception 'FAKE_FUT: 오늘 뒤 기준일(2030-07-01·07-05)은 마지막 날·점 수·간격·source 모두에서 빠져야 한다';
  end if;
  if (select row(points, gap) from t70_fresh where series = 'FAKE_MED') is distinct from row(4, 2::double precision) then
    raise exception 'FAKE_MED: 간격 1·2·10의 중앙값은 2여야 한다(평균·다른 분위수 아님)';
  end if;
  if (select string_agg(series, ',' order by series) from t70_fresh where series like 'FAKE\_%') <> 'FAKE_D,FAKE_FUT,FAKE_M,FAKE_MED,FAKE_ONE,FAKE_W' then
    raise exception '계열 이름이 맞지 않는다';
  end if;
end $$;

drop table t70_fresh;
delete from macro_series where series like 'FAKE\_%';
