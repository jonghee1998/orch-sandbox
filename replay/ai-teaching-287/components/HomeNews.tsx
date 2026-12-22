'use client';

import Link from 'next/link';
import { createElement, type ReactNode } from 'react';
import { homeNews, type LessonUpdate } from '../lib/lesson-updates';
import { useProgress } from './useProgress';
import { HomeNewsView, type LinkRenderer } from './UpdatesView';

// 홈 '새 소식'(클라이언트). 정적 HTML에는 없고, 진도를 읽은 뒤에만 그려요.
// 기준은 학습 시작 시각(startedAt): 시작한 날보다 늦게 추가된(added) 레슨 가운데 아직 안 본 레슨만 보여요.
// 로그인 여부는 /api/auth/me·/api/me/* 응답으로 알아요(서버 세션을 읽지 않아요).

const nextLink: LinkRenderer = (href, className, children) => createElement(Link, { href, className }, ...children);

export function HomeNews({
  lessons,
  titles,
  arrow,
}: {
  lessons: { id: string; updates?: LessonUpdate[] }[];
  titles: Record<string, string>;
  arrow?: ReactNode;
}) {
  const { snapshot } = useProgress();
  if (snapshot.status !== 'ready') return null;
  const items = homeNews(lessons, snapshot.progress, snapshot.startedAt);
  return <HomeNewsView items={items} titles={titles} arrow={arrow} link={nextLink} />;
}
