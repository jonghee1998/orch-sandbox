-- 끝낸 날. 옛 줄은 모름(null). 되돌리기: alter table todos drop column done_on;
alter table todos add column done_on date;
