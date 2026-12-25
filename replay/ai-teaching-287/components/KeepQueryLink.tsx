'use client';

import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { Suspense, type ComponentProps } from 'react';
import { withQuery } from '../lib/lesson-page';

// 레슨 사이를 옮길 때 지금 주소의 ?level·?ai를 그대로 붙이는 링크.
// 정적 HTML(Suspense fallback)에는 쿼리 없는 링크가 들어가요.

type Props = Omit<ComponentProps<typeof Link>, 'href'> & { href: string };

function WithQuery({ href, ...rest }: Props) {
  const params = useSearchParams();
  return <Link href={withQuery(href, params.toString())} {...rest} />;
}

export function KeepQueryLink(props: Props) {
  return (
    <Suspense fallback={<Link {...props} />}>
      <WithQuery {...props} />
    </Suspense>
  );
}
