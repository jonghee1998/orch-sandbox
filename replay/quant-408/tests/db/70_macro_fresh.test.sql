-- 지표 최신 날짜 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열마다 마지막 기준일·창 안 점 수·평소 간격(중앙값)을 맞게 내는지,
-- 오늘 뒤 기준일을 빼는지, 한 기준일에 발표일이 여러 개여도 한 번만 세는지. 아래 문장은 상수와 글자 그대로 같아야 한다
-- ($1만 '2030-06-30'으로 바꿈, tests/macroFresh.test.mjs가 비교). 가짜 계열·합성 행(값은 의미 없는 상수 0)만 쓰고 끝에 지운다.

-- FAKE_D: 매일 2030-06-01~2030-06-30(30점), 2030-06-15는 발표일 두 개
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_D', d::date, d::date, 0, 'fake' from generate_series('2030-06-01'::date, '2030-06-30'::date, interval '1 day') as d;
insert into macro_series (series, ref_date, release_date, value, source) values ('FAKE_D', '2030-06-15', '2030-06-20', 0, 'fake');

-- FAKE_W: 7일 간격 2030-04-07~2030-06-23(12점)
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_W', d::date, d::date, 0, 'fake' from generate_series('2030-04-07'::date, '2030-06-23'::date, interval '7 days') as d;

-- FAKE_M: 매달 1일 2029-07-01~2030-06-01(12점, 창 안), 창 밖 2029-01-01 한 점
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_M', d::date, (d + interval '10 days')::date, 0, 'fake' from generate_series('2029-07-01'::date, '2030-06-01'::date, interval '1 month') as d;
insert into macro_series (series, ref_date, release_date, value, source) values ('FAKE_M', '2029-01-01', '2029-01-10', 0, 'fake');

-- FAKE_ONE: 점 1개
insert into macro_series (series, ref_date, release_date, value, source) values ('FAKE_ONE', '2030-05-01', '2030-05-02', 0, 'fake');

-- FAKE_FUT: 2030-06-10·2030-06-20, 오늘 뒤 2030-07-05(source 'fake_future' — 결과에 나오면 안 됨)
insert into macro_series (series, ref_date, release_date, value, source) values
  ('FAKE_FUT', '2030-06-10', '2030-06-11', 0, 'fake'),
  ('FAKE_FUT', '2030-06-20', '2030-06-21', 0, 'fake'),
  ('FAKE_FUT', '2030-07-05', '2030-07-06', 0, 'fake_future');

create temp table t70_fresh as
with d as (select distinct series, ref_date from macro_series where ref_date <= '2030-06-30'::date),
  l as (select series, max(ref_date) as last_ref from d group by series),
  s as (select distinct on (series) series, source from macro_series where ref_date <= '2030-06-30'::date
    order by series, ref_date desc, release_date desc, source),
  w as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as diff from d
    where ref_date >= '2030-06-30'::date - 400),
  g as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by diff) as gap from w group by series)
  select l.series, s.source, l.last_ref::text as last_ref, coalesce(g.points, 0) as points, g.gap
  from l join s on s.series = l.series left join g on g.series = l.series order by l.series;

do $$
begin
  if (select count(*) from t70_fresh where series like 'FAKE\_%') <> 5 then
    raise exception 'FAKE_ 계열 다섯 개가 한 행씩 나와야 한다';
  end if;
  -- FAKE_D
  if (select last_ref from t70_fresh where series = 'FAKE_D') is distinct from '2030-06-30' then
    raise exception 'FAKE_D last_ref가 2030-06-30이어야 한다';
  end if;
  if (select points from t70_fresh where series = 'FAKE_D') <> 30 then
    raise exception 'FAKE_D points는 30이어야 한다(같은 기준일의 발표일 두 개는 한 번만)';
  end if;
  if (select gap from t70_fresh where series = 'FAKE_D') is distinct from 1::double precision then
    raise exception 'FAKE_D gap은 1이어야 한다';
  end if;
  -- FAKE_W
  if (select last_ref from t70_fresh where series = 'FAKE_W') is distinct from '2030-06-23'
     or (select points from t70_fresh where series = 'FAKE_W') <> 12
     or (select gap from t70_fresh where series = 'FAKE_W') is distinct from 7::double precision then
    raise exception 'FAKE_W는 last_ref 2030-06-23·points 12·gap 7이어야 한다';
  end if;
  -- FAKE_M(창 밖 2029-01-01은 points·gap에서 빠진다)
  if (select last_ref from t70_fresh where series = 'FAKE_M') is distinct from '2030-06-01'
     or (select points from t70_fresh where series = 'FAKE_M') <> 12 then
    raise exception 'FAKE_M은 last_ref 2030-06-01·points 12(창 밖 점 제외)여야 한다';
  end if;
  if not ((select gap from t70_fresh where series = 'FAKE_M') between 30 and 31) then
    raise exception 'FAKE_M gap은 30~31이어야 한다';
  end if;
  -- FAKE_ONE
  if (select points from t70_fresh where series = 'FAKE_ONE') <> 1
     or (select gap from t70_fresh where series = 'FAKE_ONE') is not null then
    raise exception 'FAKE_ONE은 points 1·gap null이어야 한다';
  end if;
  -- FAKE_FUT: 오늘 뒤 행은 last_ref·source·points·gap 어디에도 들어가면 안 된다
  if (select last_ref from t70_fresh where series = 'FAKE_FUT') is distinct from '2030-06-20'
     or (select source from t70_fresh where series = 'FAKE_FUT') is distinct from 'fake'
     or (select points from t70_fresh where series = 'FAKE_FUT') <> 2
     or (select gap from t70_fresh where series = 'FAKE_FUT') is distinct from 10::double precision then
    raise exception 'FAKE_FUT: 오늘(2030-06-30) 뒤 기준일 행이 계산에 들어갔다';
  end if;
end $$;

drop table t70_fresh;
delete from macro_series where series in ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT');
