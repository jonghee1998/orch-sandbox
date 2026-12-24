// 새 형식(format 2) 가짜 레슨 픽스처(테스트 전용, 지어낸 문장).
// goodV2: 도식 없음, none 블록에 가입 단계(AI별 준비) 하나. bareV2: 도식도 AI별 블록도 없음.
import { LEVELS } from '../../lib/curriculum.ts';

const WHY_OK = '정답은 레슨에서 본 장면과 맞기 때문이에요. 가장 그럴듯한 오답은 내 기기 탓으로 보지만, 실제로는 멀리 있는 컴퓨터 쪽 사정이라 틀려요.';

// ---------- 정상 가짜 새 형식 레슨 ----------
function level(lv) {
  return {
    explain: ['회사 공유 폴더에서 파일을 못 찾은 적이 있을 거예요. 파일은 있는데 위치를 모를 뿐이에요.', '폴더는 파일을 묶어 두는 곳이에요.'],
    misconception: 'AI가 내 컴퓨터 파일을 알아서 본다고 생각하기 쉬워요. 실제로는 내가 골라 올려야 봐요.',
    practice: {
      steps: ['아래 프롬프트를 붙여 넣고 보내요.', '답을 레슨 설명과 비교해요.'],
      prompt: '컴퓨터의 파일과 폴더 차이를 세 줄로 설명해 줘.',
      check: '답에서 파일과 폴더의 차이가 레슨 설명과 같은지 봐요.',
      ...(lv === 'advanced' ? { selfCheck: ['차이를 한 문장으로 말할 수 있다', '예외를 하나 들 수 있다'] } : {}),
      minPlan: 'free',
      load: 'light',
      byAi: { none: { via: 'chatgpt', steps: ['가짜 가입 단계'] } },
    },
    quiz: [
      { kind: 'situation', q: '상황 문제?', choices: ['가', '나', '다'], answer: 0, why: WHY_OK },
      { kind: 'misconception', q: '오해 문제?', choices: ['가', '나', '다'], answer: 1, why: WHY_OK },
      { kind: 'apply', q: '적용 문제?', choices: ['가', '나', '다'], answer: 2, why: WHY_OK },
    ],
  };
}

export function goodV2() {
  return {
    format: 2,
    id: '1-1',
    module: 1,
    title: '가짜 새 형식 레슨',
    summary: ['첫 줄이에요.', '둘째 줄이에요.', '셋째 줄이에요.'],
    byLevel: Object.fromEntries(LEVELS.map((lv) => [lv, level(lv)])),
    terms: ['server'],
  };
}

/** 도식·AI별 블록(byAi) 없이 공통 실습만 있는 새 형식 레슨 */
export function bareV2() {
  const l = goodV2();
  l.id = '1-9';
  for (const lv of LEVELS) delete l.byLevel[lv].practice.byAi;
  return l;
}
