-- 지표 최신 기준일 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 계열마다 마지막 기준일·창 안 점 수·이웃 간격 중앙값을 맞게 내는지,
-- 오늘 뒤 기준일을 빼는지, 한 기준일에 발표일이 여러 개여도 한 번만 세는지, 창(400일) 밖 점을 빼는지,
-- 같은 최신 기준일에 source가 여럿이어도 발표일이 아니라 이름순으로 정하는지.
-- 아래 문장은 상수와 글자 그대로 같아야 한다($1만 '2031-06-30'으로 바꿈, tests/macroFresh.test.mjs가 비교).
-- 조회 기준일 2031-06-30 → 창 시작 2030-05-26(포함). 창 밖 점도 2030년대 안에 둔다.
-- 가짜 계열·의미 없는 상수 0·fake로 시작하는 source만 쓰고 끝에 지운다.
-- 모든 비교는 NULL에도 예외가 나도록 is distinct from / is null로 쓴다.
insert into macro_series (series, ref_date, release_date, value, source)
select 'FAKE_D', d::date, d::date, 0, 'fake' from generate_series('2031-06-01'::date, '2031-06-30'::date, interval '1 day') d;

insert into macro_series (series, ref_date, release_date, value, source) values
  -- 같은 기준일·더 늦은 발표일·이름이 뒤인 source: 발표일로 고르면 'fake_b', 이름순이면 'fake'
  ('FAKE_D', '2031-06-30', '2031-07-01', 0, 'fake_b'),
  ('FAKE_W', '2030-05-25', '2030-05-26', 0, 'fake'),
  ('FAKE_W', '2030-05-26', '2030-05-27', 0, 'fake'),
  ('FAKE_W', '2031-06-02', '2031-06-03', 0, 'fake'),
  ('FAKE_W', '2031-06-09', '2031-06-10', 0, 'fake'),
  ('FAKE_W', '2031-06-16', '2031-06-17', 0, 'fake'),
  ('FAKE_W', '2031-06-23', '2031-06-24', 0, 'fake'),
  ('FAKE_M', '2031-01-01', '2031-02-01', 0, 'fake'),
  ('FAKE_M', '2031-02-01', '2031-03-01', 0, 'fake'),
  ('FAKE_M', '2031-03-01', '2031-04-01', 0, 'fake'),
  ('FAKE_M', '2031-04-01', '2031-05-01', 0, 'fake'),
  ('FAKE_M', '2031-05-01', '2031-06-01', 0, 'fake'),
  ('FAKE_M', '2031-06-01', '2031-07-01', 0, 'fake'),
  ('FAKE_ONE', '2031-05-01', '2031-05-02', 0, 'fake'),
  ('FAKE_FUT', '2031-06-20', '2031-06-21', 0, 'fake'),
  ('FAKE_FUT', '2031-06-27', '2031-06-28', 0, 'fake'),
  ('FAKE_FUT', '2031-07-04', '2031-07-05', 0, 'fake_future');

create temp table t70 as
with d as (select distinct series, ref_date from macro_series where ref_date <= '2031-06-30'::date),
  w as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as gap from d where ref_date >= '2031-06-30'::date - 400),
  s as (select distinct on (series) series, source from macro_series where ref_date <= '2031-06-30'::date order by series, ref_date desc, source),
  l as (select series, max(ref_date)::text as last_ref from d group by series),
  p as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by gap) as gap from w group by series)
  select l.series, s.source, l.last_ref, coalesce(p.points, 0) as points, p.gap from l join s on s.series = l.series
  left join p on p.series = l.series order by l.series;

do $$
begin
  if (select count(*) from t70 where series like 'FAKE\_%') is distinct from 5::bigint then
    raise exception 'FAKE_ 계열 5개가 한 행씩 나와야 한다';
  end if;
  -- FAKE_D: 매일, 2031-06-30에 발표일 두 개 → 한 번만 센다, source는 발표일이 아니라 이름순
  if (select last_ref from t70 where series = 'FAKE_D') is distinct from '2031-06-30' then
    raise exception 'FAKE_D 마지막 기준일이 2031-06-30이어야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_D') is distinct from 30 then
    raise exception '같은 기준일에 발표일이 여러 개여도 한 번만 세야 한다(FAKE_D 점 30개)';
  end if;
  if (select gap from t70 where series = 'FAKE_D') is distinct from 1::double precision then
    raise exception 'FAKE_D 평소 간격은 1일이어야 한다';
  end if;
  if (select source from t70 where series = 'FAKE_D') is distinct from 'fake' then
    raise exception '같은 기준일 source 동률은 발표일이 아니라 이름순으로 정해야 한다(FAKE_D source fake)';
  end if;
  -- FAKE_W: 7일 간격, 창 시작 2030-05-26(400일 전)은 들어가고 2030-05-25(401일 전)는 빠진다
  if (select points from t70 where series = 'FAKE_W') is distinct from 5 then
    raise exception '창 경계: 400일 전은 포함, 401일 전은 빠져야 한다(FAKE_W 점 5개)';
  end if;
  if (select gap from t70 where series = 'FAKE_W') is distinct from 7::double precision then
    raise exception 'FAKE_W 평소 간격은 7일이어야 한다';
  end if;
  if (select last_ref from t70 where series = 'FAKE_W') is distinct from '2031-06-23' then
    raise exception 'FAKE_W 마지막 기준일이 2031-06-23이어야 한다';
  end if;
  if (select source from t70 where series = 'FAKE_W') is distinct from 'fake' then
    raise exception 'FAKE_W source가 fake여야 한다';
  end if;
  -- FAKE_M: 매달 1일 → 30 또는 31 (NULL이면 실패)
  if (select gap from t70 where series = 'FAKE_M') is null
     or (select gap from t70 where series = 'FAKE_M') not between 30 and 31 then
    raise exception 'FAKE_M 평소 간격은 30~31일이어야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_M') is distinct from 6 then
    raise exception 'FAKE_M 점 6개여야 한다';
  end if;
  if (select last_ref from t70 where series = 'FAKE_M') is distinct from '2031-06-01' then
    raise exception 'FAKE_M 마지막 기준일이 2031-06-01이어야 한다';
  end if;
  -- FAKE_ONE: 점 1개 → 간격 null (행이 없어도 실패하도록 행 존재를 따로 본다)
  if not exists (select 1 from t70 where series = 'FAKE_ONE') then
    raise exception 'FAKE_ONE 행이 있어야 한다';
  end if;
  if (select gap from t70 where series = 'FAKE_ONE') is not null then
    raise exception 'FAKE_ONE은 간격 null이어야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_ONE') is distinct from 1 then
    raise exception 'FAKE_ONE은 점 1개여야 한다';
  end if;
  if (select last_ref from t70 where series = 'FAKE_ONE') is distinct from '2031-05-01' then
    raise exception 'FAKE_ONE 마지막 기준일이 2031-05-01이어야 한다';
  end if;
  -- FAKE_FUT: 오늘 뒤 2031-07-04는 마지막 기준일·점 수·간격·source에서 모두 빠진다
  if (select last_ref from t70 where series = 'FAKE_FUT') is distinct from '2031-06-27' then
    raise exception '오늘 뒤 기준일은 마지막 기준일에서 빠져야 한다';
  end if;
  if (select points from t70 where series = 'FAKE_FUT') is distinct from 2 then
    raise exception '오늘 뒤 기준일은 점 수에서 빠져야 한다';
  end if;
  if (select gap from t70 where series = 'FAKE_FUT') is distinct from 7::double precision then
    raise exception '오늘 뒤 기준일은 간격에서 빠져야 한다';
  end if;
  if (select source from t70 where series = 'FAKE_FUT') is distinct from 'fake' then
    raise exception 'source는 오늘까지 가장 늦은 기준일 행에서 가져와야 한다';
  end if;
end $$;

drop table t70;
delete from macro_series where series in ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT');
