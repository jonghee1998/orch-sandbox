'use client';

// 토큰 쪼개 보기(tokens, 클라이언트). 입력 칸 글·토크나이저·스크린 리더 알림 글을 들고, 그림은 TokenSplitView가 그려요.
// 토크나이저(js-tiktoken o200k_base, MIT)는 이 블록이 화면에 나온 뒤에만 동적 import로 불러요.
//   → 따로 떨어진 파일(chunk)이 되어, 이 블록이 없는 페이지와 첫 화면 묶음에는 들어가지 않아요(tests/build-meta.test.mjs가 빌드 결과로 확인).
//   불러오는 동안과 못 불러왔을 때는 lib/tokens.ts의 대략 계산을 써요.
// 사이트 안 파일만 불러오고, 바깥 요청·저장은 하지 않아요. 입력한 글은 새로 열면 처음 글(sample)로 돌아가요.

import { createElement as h, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import type { TokensBlock } from '../../../lib/curriculum.ts';
import { splitApprox, splitExact, type TokenCodec, type TokenSplitResult } from '../../../lib/tokens.ts';
import { TokenSplitView, tokenSplitLive, type TokenStatus } from './TokenSplitView.ts';

let codecPromise: Promise<TokenCodec> | null = null;

/** 토크나이저를 한 번만 불러와요(실패하면 다음에 다시 시도할 수 있게 비워요). */
export function loadTokenCodec(): Promise<TokenCodec> {
  if (!codecPromise) {
    codecPromise = Promise.all([import('js-tiktoken/lite'), import('js-tiktoken/ranks/o200k_base')]).then(([lite, ranks]) => {
      const enc = new lite.Tiktoken(ranks.default);
      // 특수 토큰 글자(<|endoftext|> 등)도 보통 글로 다뤄요(오류 없이)
      return { encode: (t: string) => enc.encode(t, [], []), decode: (ids: number[]) => enc.decode(ids) };
    });
    codecPromise.catch(() => {
      codecPromise = null;
    });
  }
  return codecPromise;
}

/** 토크나이저가 있으면 정확히, 없거나 오류면 대략 나눠요. */
export function splitText(text: string, codec: TokenCodec | null): TokenSplitResult {
  if (codec) {
    try {
      return splitExact(text, codec);
    } catch {
      /* 대략 계산으로 */
    }
  }
  return splitApprox(text);
}

/** 글을 쓰는 동안은 잠깐 멈췄을 때만 알려요(한 글자마다 읽지 않게) */
const LIVE_DELAY = 800;

export function TokenSplit({ block }: { block: TokensBlock }): ReactNode {
  const [text, setText] = useState(block.sample);
  const [codec, setCodec] = useState<TokenCodec | null>(null);
  const [status, setStatus] = useState<TokenStatus>('loading');
  const [live, setLive] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const id = useId();

  useEffect(() => {
    let on = true;
    loadTokenCodec().then(
      (c) => {
        if (!on) return;
        setCodec(c);
        setStatus('ready');
      },
      () => on && setStatus('failed'),
    );
    return () => {
      on = false;
      if (timer.current) clearTimeout(timer.current);
    };
  }, []);

  const split = useMemo(() => splitText(text, codec), [text, codec]);

  return h(TokenSplitView, {
    block,
    text,
    split,
    status,
    id,
    live,
    onText: (next: string, from: 'input' | 'example') => {
      setText(next);
      if (timer.current) clearTimeout(timer.current);
      const say = () => setLive(tokenSplitLive(block, next, splitText(next, codec)));
      if (from === 'example') say();
      else timer.current = setTimeout(say, LIVE_DELAY);
    },
  });
}
