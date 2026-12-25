-- 지표 최신 날짜 조회(lib/macroFresh.ts MACRO_FRESH_SQL)가 오늘 뒤 날짜를 빼고, 같은 ref_date를 한 번만 세고,
-- 400일 창 안의 점만으로 평소 간격(중앙값)을 내고, 창 밖·미래 행만 있는 계열도 한 행으로 내는지. 아래 문장은 상수와 글자 그대로 같아야 한다
-- ($1만 날짜로 바꿈, tests/macroFresh.test.mjs가 비교). 오늘 = 2032-06-30, 창 첫날 = 2031-05-27. 가짜 계열·값 0만 쓰고 끝에 지운다.
insert into macro_series (series, ref_date, release_date, value, source) values
  -- 매일: 06-27은 발표가 두 번(한 번만 센다)
  ('FAKE_D', '2032-06-26', '2032-06-27', 0, 'fake'),
  ('FAKE_D', '2032-06-27', '2032-06-28', 0, 'fake'),
  ('FAKE_D', '2032-06-27', '2032-06-29', 0, 'fake'),
  ('FAKE_D', '2032-06-28', '2032-06-29', 0, 'fake'),
  ('FAKE_D', '2032-06-30', '2032-06-30', 0, 'fake'),
  -- 매주
  ('FAKE_W', '2032-06-08', '2032-06-09', 0, 'fake'),
  ('FAKE_W', '2032-06-15', '2032-06-16', 0, 'fake'),
  ('FAKE_W', '2032-06-22', '2032-06-23', 0, 'fake'),
  ('FAKE_W', '2032-06-29', '2032-06-30', 0, 'fake'),
  -- 매달 1일
  ('FAKE_M', '2032-01-01', '2032-01-15', 0, 'fake'),
  ('FAKE_M', '2032-02-01', '2032-02-15', 0, 'fake'),
  ('FAKE_M', '2032-03-01', '2032-03-15', 0, 'fake'),
  ('FAKE_M', '2032-04-01', '2032-04-15', 0, 'fake'),
  ('FAKE_M', '2032-05-01', '2032-05-15', 0, 'fake'),
  ('FAKE_M', '2032-06-01', '2032-06-15', 0, 'fake'),
  -- 점 1개
  ('FAKE_ONE', '2032-06-20', '2032-06-21', 0, 'fake'),
  -- 오늘 뒤 행이 섞임(그 행만 source가 다르다)
  ('FAKE_FUT', '2032-06-28', '2032-06-29', 0, 'fake'),
  ('FAKE_FUT', '2032-06-29', '2032-06-30', 0, 'fake'),
  ('FAKE_FUT', '2032-07-05', '2032-07-06', 0, 'fake_future'),
  -- 오늘 뒤 행만
  ('FAKE_FUTONLY', '2032-07-05', '2032-07-06', 0, 'fake'),
  -- 점이 모두 창 밖
  ('FAKE_OLD', '2031-01-01', '2031-01-02', 0, 'fake'),
  ('FAKE_OLD', '2031-01-02', '2031-01-03', 0, 'fake'),
  -- 창 경계: 하루 밖(안 셈), 첫날(셈), 그 뒤 두 점
  ('FAKE_EDGE', '2031-05-26', '2031-05-27', 0, 'fake'),
  ('FAKE_EDGE', '2031-05-27', '2031-05-28', 0, 'fake'),
  ('FAKE_EDGE', '2031-05-29', '2031-05-30', 0, 'fake'),
  ('FAKE_EDGE', '2031-06-02', '2031-06-03', 0, 'fake');

create temp table t70_fresh as
with s as (select distinct series from macro_series),
  r as (select distinct on (series, ref_date) series, ref_date, source from macro_series
  where ref_date <= '2032-06-30'::date order by series, ref_date, source),
  l as (select distinct on (series) series, source, to_char(ref_date, 'YYYY-MM-DD') as last_ref from r order by series, ref_date desc),
  d as (select series, ref_date - lag(ref_date) over (partition by series order by ref_date) as diff from r
  where ref_date >= '2032-06-30'::date - 400),
  g as (select series, count(*)::int as points, percentile_cont(0.5) within group (order by diff) as gap from d group by series)
  select s.series, l.source, l.last_ref, coalesce(g.points, 0) as points, g.gap
  from s left join l on l.series = s.series left join g on g.series = s.series order by s.series;

do $$
declare
  e record;
  a record;
  n int;
begin
  for e in
    select * from (values
      ('FAKE_D', '2032-06-30', 'fake', 4, 1),
      ('FAKE_W', '2032-06-29', 'fake', 4, 7),
      ('FAKE_M', '2032-06-01', 'fake', 6, 31),
      ('FAKE_ONE', '2032-06-20', 'fake', 1, null),
      ('FAKE_FUT', '2032-06-29', 'fake', 2, 1),
      ('FAKE_FUTONLY', null, null, 0, null),
      ('FAKE_OLD', '2031-01-02', 'fake', 0, null),
      ('FAKE_EDGE', '2031-06-02', 'fake', 3, 3)
    ) as x(series, last_ref, source, points, gap)
  loop
    select count(*) into n from t70_fresh where series = e.series;
    if n is distinct from 1 then
      raise exception '%: 정확히 한 행이어야 하는데 %행이다', e.series, n;
    end if;
    select * into a from t70_fresh where series = e.series;
    if a.last_ref is distinct from e.last_ref then
      raise exception '%: last_ref가 %이어야 하는데 %이다', e.series, e.last_ref, a.last_ref;
    end if;
    if a.source is distinct from e.source then
      raise exception '%: source가 %이어야 하는데 %이다', e.series, e.source, a.source;
    end if;
    if a.points is distinct from e.points then
      raise exception '%: points가 %이어야 하는데 %이다', e.series, e.points, a.points;
    end if;
    if a.gap is distinct from e.gap then
      raise exception '%: gap이 %이어야 하는데 %이다', e.series, e.gap, a.gap;
    end if;
  end loop;
end $$;

drop table t70_fresh;
delete from macro_series where series in ('FAKE_D', 'FAKE_W', 'FAKE_M', 'FAKE_ONE', 'FAKE_FUT', 'FAKE_FUTONLY', 'FAKE_OLD', 'FAKE_EDGE');
