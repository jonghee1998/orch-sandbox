-- 지표 최신 기준일 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열마다 마지막 기준일·창 안 점 수·이웃 간격 중앙값을 맞게 내는지,
-- 오늘 뒤 기준일을 빼는지, 한 기준일에 발표일이 여러 개여도 한 번만 세는지, 창(400일) 밖 점을 빼는지.
-- 아래 문장은 상수와 글자 그대로 같아야 한다($1만 '2030-06-30'으로 바꿈, tests/macroFresh.test.mjs가 비교).
-- 가짜 계열·의미 없는 상수 0·source 'fake'만 쓰고 끝에 지운다.
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_D', d::date, d::date, 0, 'fake' from generate_series('2030-06-01'::date, '2030-06-30'::date, interval '1 day') d;

insert into macro_series (series, ref_date, release_date, value, source) values
  ('FAKE_D', '2030-06-30', '2030-07-01', 0, 'fake'),
  ('FAKE_W', '2029-01-01', '2029-01-02', 0, 'fake'),
  ('FAKE_W', '2030-06-02', '2030-06-03', 0, 'fake'),
  ('FAKE_W', '2030-06-09', '2030-06-10', 0, 'fake'),
  ('FAKE_W', '2030-06-16', '2030-06-17', 0, 'fake'),
  ('FAKE_W', '2030-06-23', '2030-06-24', 0, 'fake'),
  ('FAKE_M', '2030-01-01', '2030-02-01', 0, 'fake'),
  ('FAKE_M', '2030-02-01', '2030-03-01', 0, 'fake'),
  ('FAKE_M', '2030-03-01', '2030-04-01', 0, 'fake'),
  ('FAKE_M', '2030-04-01', '2030-05-01', 0, 'fake'),
  ('FAKE_M', '2030-05-01', '2030-06-01', 0, 'fake'),
  ('FAKE_M', '2030-06-01', '2030-07-01', 0, 'fake'),
  ('FAKE_ONE', '2030-05-01', '2030-05-02', 0, 'fake'),
  ('FAKE_FUT', '2030-06-20', '2030-06-21', 0, 'fake'),
  ('FAKE_FUT', '2030-06-27', '2030-06-28', 0, 'fake'),
  ('FAKE_FUT', '2030-07-04', '2030-07-05', 0, 'fake_future');

create temp table t70 as
with d as (select distinct series, ref_date from macro_series where ref_date <= '2030-06-30'::date),
  w as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as gap from d where ref_date >= '2030-06-30'::date - 400),
  s as (select distinct on (series) series, source from macro_series where ref_date <= '2030-06-30'::date order by series, ref_date desc, release_date desc),
  l as (select series, max(ref_date)::text as last_ref from d group by series),
  p as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by gap) as gap from w group by series)
  select l.series, s.source, l.last_ref, coalesce(p.points, 0) as points, p.gap from l join s on s.series = l.series
  left join p on p.series = l.series order by l.series;

do $$
begin
  if (select count(*) from t70 where series like 'FAKE\_%') <> 5 then
    raise exception 'FAKE_ 계열 5개가 한 행씩 나와야 한다';
  end if;
  -- FAKE_D: 매일, 2030-06-30에 발표일 두 개 → 한 번만 센다
  if (select last_ref from t70 where series = 'FAKE_D') is distinct from '2030-06-30' then
    raise exception 'FAKE_D 마지막 기준일이 2030-06-30이어야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_D') <> 30 then
    raise exception '같은 기준일에 발표일이 여러 개여도 한 번만 세야 한다(FAKE_D 점 30개)';
  end if;
  if (select gap from t70 where series = 'FAKE_D') is distinct from 1::double precision then
    raise exception 'FAKE_D 평소 간격은 1일이어야 한다';
  end if;
  -- FAKE_W: 7일 간격, 창(2030-06-30 − 400일) 밖 2029-01-01은 점 수·간격에서 빠진다
  if (select points from t70 where series = 'FAKE_W') <> 4 then
    raise exception '창 밖 기준일은 점 수에서 빠져야 한다(FAKE_W 점 4개)';
  end if;
  if (select gap from t70 where series = 'FAKE_W') is distinct from 7::double precision then
    raise exception 'FAKE_W 평소 간격은 7일이어야 한다';
  end if;
  if (select last_ref from t70 where series = 'FAKE_W') is distinct from '2030-06-23' then
    raise exception 'FAKE_W 마지막 기준일이 2030-06-23이어야 한다';
  end if;
  -- FAKE_M: 매달 1일 → 30 또는 31
  if (select gap from t70 where series = 'FAKE_M') not between 30 and 31 then
    raise exception 'FAKE_M 평소 간격은 30~31일이어야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_M') <> 6 then
    raise exception 'FAKE_M 점 6개여야 한다';
  end if;
  -- FAKE_ONE: 점 1개 → 간격 null
  if (select gap from t70 where series = 'FAKE_ONE') is not null or (select points from t70 where series = 'FAKE_ONE') <> 1 then
    raise exception 'FAKE_ONE은 점 1개·간격 null이어야 한다';
  end if;
  -- FAKE_FUT: 오늘 뒤 2030-07-04는 마지막 기준일·점 수·source에서 모두 빠진다
  if (select last_ref from t70 where series = 'FAKE_FUT') is distinct from '2030-06-27' then
    raise exception '오늘 뒤 기준일은 마지막 기준일에서 빠져야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_FUT') <> 2 or (select gap from t70 where series = 'FAKE_FUT') is distinct from 7::double precision then
    raise exception '오늘 뒤 기준일은 점 수·간격에서 빠져야 한다';
  end if;
  if (select source from t70 where series = 'FAKE_FUT') is distinct from 'fake' then
    raise exception 'source는 오늘까지 가장 늦은 기준일 행에서 가져와야 한다';
  end if;
end $$;

drop table t70;
delete from macro_series where series in ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT');
