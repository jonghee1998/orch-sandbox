/** 분을 "2시간 5분"처럼 적는다. 0인 자리는 적지 않는다. */
export const hourText = (min) => [min >= 60 && `${Math.floor(min / 60)}시간`, (min % 60 || min < 60) && `${min % 60}분`].filter(Boolean).join(" ");
