// 화면 고정 문구(버튼·안내·탭 이름). 학습자가 읽는 문장이라 해요체만 씁니다.
// tests/tone.test.mjs가 이 값들을 모두 해요체로 검사합니다.

export const UI_TEXT = {
  header: {
    homeLabel: '처음 화면으로 가요',
    /** 데스크톱 위쪽 바 '내 AI' 알약·'바꾸기'(1023px 이하에서는 숨겨요) */
    myAi: '내 AI',
    myAiEmpty: '아직 안 골랐어요',
    myAiOpen: '내 AI 바꾸기',
    change: '바꾸기',
    changeLabel: '내 AI 구성과 수준을 바꿔요',
    feedback: '의견 보내기',
    /** 모바일 사람 아이콘 링크(→ /me) 접근 이름 앞부분: '내 정보 (이름)' */
    meInfo: '내 정보',
  },
  /** 의견 보내기 시트(components/FeedbackSheet.tsx) */
  feedback: {
    open: '의견 보내기',
    title: '의견 보내기',
    lede: '어렵거나 틀린 곳, 고쳤으면 하는 점을 알려 주세요. 로그인하지 않아도 보낼 수 있어요.',
    kindTitle: '어떤 의견인가요?',
    bodyLabel: '내용',
    bodyHint: '어디가 어땠는지 적어 주면 고칠 때 큰 도움이 돼요.',
    remaining: '남은 글자',
    attachTitle: '함께 보내는 정보',
    attachPage: '화면',
    attachLesson: '레슨',
    attachLevel: '수준',
    attachAi: '내 AI',
    attachNoAi: '아직 안 골랐어요',
    close: '닫기',
    send: '보내기',
    sending: '보내고 있어요',
    retry: '다시 보내기',
    cancel: '취소',
    sentTitle: '고마워요!',
    sentBody: '보내 준 의견은 내용을 고칠 때 꼭 읽어 볼게요.',
    errNetwork: '인터넷 연결이 불안정해서 보내지 못했어요. 적은 내용은 그대로 있으니 다시 보내 주세요.',
    errInvalid: '보낸 내용을 확인하지 못했어요. 내용을 살펴본 뒤 다시 보내 주세요.',
    errLimited: '짧은 시간에 의견을 많이 보냈어요. 잠시 뒤 다시 보내 주세요.',
    errFailed: '지금은 의견을 보내지 못했어요. 잠시 뒤 다시 보내 주세요.',
  },
  /** 시트·첫 설문에서 칩 아래에 보이는 '지금 고른 요금제' 한 줄 설명(components/PlanDesc.ts) */
  planDesc: {
    empty: '요금제를 누르면 설명이 나와요.',
    pending: '자세한 내용은 아직 확인 중이에요.',
  },
  /** 상단 '내 AI' 시트(docs/design/comp-account-sheet-d.png) */
  sheet: {
    title: '내 AI 구성',
    lede: '실습 안내가 이 구성에 맞춰 바뀌어요.',
    close: '닫기',
    remove: '빼기',
    removeLabel: '구성에서 빼요',
    add: 'AI 추가하기',
    addTitle: '더할 AI를 골라요',
    none: '안 써봄',
    noneNote: '실습할 때 무료로 가입하는 법을 알려 드려요. 다른 AI를 더하면 안 써봄은 빠져요.',
    addNoneNote: '안 써봄을 더하면 다른 AI는 빠져요.',
    empty: '아직 고른 AI가 없어요. 아래에서 더해 주세요.',
    planPending: '일부 요금제 이름과 포함 기능은 아직 확인 중이라 조금 다를 수 있어요.',
    levelTitle: '내 수준',
    levelLede: '설명의 깊이가 이 수준에 맞춰 바뀌어요.',
    sharedNote: '지금은 공유 링크에 담긴 설정으로 보고 있어요. 저장하면 내 설정이 되고 주소에서 빠져요.',
    loading: '저장된 설정을 불러오고 있어요.',
    save: '저장',
    saving: '저장하고 있어요',
    cancel: '취소',
    needAi: 'AI를 하나 이상 골라 주세요.',
    needPlan: '고른 AI마다 요금제를 골라 주세요. 모르면 잘 모르겠음을 골라요.',
    savedAccount: '계정에 저장했어요.',
    savedBrowser: '이 브라우저에 저장했어요. 로그인하면 계정으로 옮겨져요.',
    dropped: '그사이 다른 계정으로 바뀌어서 저장하지 않았어요. 새로 고친 뒤 다시 해 주세요.',
    failed: '저장하지 못했어요. 잠시 뒤 다시 해 주세요.',
  },
  tabs: {
    label: '화면 이동',
    learn: '배우기',
    glossary: '용어',
    progress: '내 진도',
  },
  /** 용어 화면(/glossary) */
  glossary: {
    title: '용어 모음',
    lede: '레슨에 나오는 낯선 말을 한곳에 모았어요. 장으로 거르거나 글자로 찾아봐요.',
    filterLabel: '장',
    allModules: '모든 장',
    searchLabel: '찾을 말',
    searchPlaceholder: '예: 토큰',
    empty: '맞는 용어가 없어요. 다른 말로 찾아보거나 장을 모든 장으로 바꿔 봐요.',
    firstLesson: '처음 나오는 곳',
    railTitle: '이렇게 써요',
    railBody: ['설명 아래 비유를 먼저 읽으면 쉬워요.', '처음 나오는 레슨을 열면 그 말이 쓰인 장면을 볼 수 있어요.'],
  },
  /** 내 진도 화면(/progress) */
  progress: {
    title: '내 진도',
    lede: '장마다 레슨을 몇 개 봤는지 보여 줘요. 레슨을 열면 본 것으로 남아요.',
    chaptersTitle: '장별 진도',
    chaptersLede: '막대는 그 장에서 열어 본 레슨 수예요. 수준과 AI를 고른 뒤부터 보여요.',
    loginNote: '로그인하면 다른 기기에서도 이어서 볼 수 있어요.',
    loginLink: '로그인',
    railTitle: '기록은 어디에 남나요',
    railBody: ['로그인하지 않으면 이 브라우저에만 남아요.', '로그인하면 계정에 남아서 폰과 컴퓨터에서 같이 이어 볼 수 있어요.'],
  },
  diagram: {
    /** 도식 캡션 앞 이름. 예: '도식 1.3' */
    label: '도식',
    /** 누를 수 있는 칸(detail)이 있는 도식 아래 안내 한 줄(JS로 그려진 뒤에만 보여요) */
    detailHint: '칸을 누르면 자세한 설명이 보여요.',
  },
  lesson: {
    /** 레슨 번호 앞 이름. 예: '레슨 1.3' */
    label: '레슨',
    tocNext: '다음 장',
    tocOpen: '이 장의 레슨 목록',
    summary: '3줄 요약',
    body: '차근차근 알아봐요',
    note: '알아두기',
    stuck: '이해 안 돼요',
    stuckHint: '어디가 어려웠는지 알려 주면 설명을 더 쉽게 고쳐요.',
    practice: '내 AI로 실습',
    practiceTags: {
      free: '무료로 가능',
      paid: '유료 요금제가 필요해요',
      load: { light: '사용량 가벼움', medium: '사용량 보통', heavy: '사용량 많음' },
    },
    material: '예시 자료',
    materialNote: '모두 지어낸 내용이에요. 그대로 복사해 써요.',
    check: '확인할 것',
    selfCheck: '스스로 점검해요',
    via: '무료로 가입해서 해 봐요',
    unverifiedNote:
      '화면 이름·위치, 요금제에서 쓸 수 있는 기능, 이용 한도는 서비스 업데이트로 조금 다를 수 있어요. 화면이 다르면 비슷한 메뉴를 찾아보고, 기능이 안 보이거나 한도 안내가 뜨면 이 단계는 건너뛰어도 돼요.',
    planPending: '(요금제 이름 확인 중이에요)',
    freeAltTitle: '내 요금제로는 그대로 하기 어려워요',
    freeAltLead: '대신 이렇게 해 봐요.',
    /** 실습 칸 위 한 줄(AI를 안 골랐을 때)·미선택 안내 굵은 글자. 버튼 '고르기'가 '내 AI' 시트를 열어요. */
    noAiTitle: '아직 쓰는 AI를 안 골랐어요',
    noAiBody: '아래는 AI를 처음 쓰는 경우의 순서예요. 쓰는 AI와 요금제를 고르면 그 AI에 맞춘 순서로 바꿔 보여 드려요.',
    /** 고른 AI가 둘 이상일 때 실습 칸 맨 위 AI 고르기 탭의 이름(스크린 리더) */
    practicePick: '어느 AI로 해 볼지 고르기',
    noAiLink: '내 AI 고르기',
    /** 실습 칸 위 한 줄 '지금 ○○ 기준이에요'의 틀({ai} 자리에 AI·요금제 이름) — practiceBasisText */
    basis: '지금 {ai} 기준이에요',
    /** '안 써봄' 칸의 기준 이름 */
    basisNoneAi: "'AI를 아직 안 써 봤어요'",
    basisChange: '바꾸기',
    basisPick: '고르기',
    copy: '복사',
    copied: '복사했어요',
    copyFail: '길게 눌러 선택해 복사해요',
    promptLabel: '복사해서 붙여 넣을 프롬프트',
    quiz: '확인 문제',
    quizAnswer: '정답',
    quizHint: '보기를 고르면 바로 정답과 해설이 나와요. 한 번 고르면 바꿀 수 없어요.',
    quizRight: '맞았어요.',
    quizWrong: '아쉬워요.',
    quizPicked: '내가 고른 답',
    quizSaving: '결과를 저장하고 있어요.',
    quizSaved: '결과를 저장했어요.',
    quizSaveFailed: '결과를 저장하지 못했어요. 다시 눌러 주세요.',
    quizRetry: '다시 저장하기',
    endTitle: '이 레슨을 끝까지 봤나요?',
    endLede: '다 읽었으면 눌러 주세요. 왼쪽 목차와 처음 화면에 표시돼요.',
    done: '다 봤어요',
    doneSaving: '저장하고 있어요',
    doneSaved: '이 레슨을 다 봤어요.',
    doneFailed: '저장하지 못했어요. 잠시 뒤 다시 눌러 주세요.',
    tocDone: '(다 봤어요)',
    prev: '이전',
    next: '다음',
    lastLesson: '지금 있는 레슨은 여기까지예요. 처음 화면으로 가요',
    termsTitle: '이 레슨의 용어',
  },
  /** 레슨 형식 3(format 3) 칸 제목. 순서: 알게 되는 것 → 왜 중요한가요 → 소제목 본문 → 자주 하는 실수 → 실습 → 체크 */
  lessonV3: {
    /** 작성 기준 문서의 칸 이름(learn·why). 화면에는 그리지 않아요(레슨 본문 v3 — 이름표 없는 도입·목차) */
    learn: '이 레슨에서 알게 되는 것',
    why: '왜 중요한가요',
    /** 제목 아래 메타 한 줄 조각 */
    readMinutes: (n: number) => `읽는 데 ${n}분`,
    practiceYes: '실습 있음',
    practiceNo: '실습 없음',
    /** 소제목 목차(nav) 이름(스크린 리더) */
    toc: '이 레슨 목차',
    mistakes: '자주 하는 실수',
    practice: '실습',
    quiz: '체크',
    /** 왕초보용 용어 풀이 한 줄 앞 표시(스크린 리더) */
    termLabel: '용어 풀이',
    /** 본문 강조 한 줄(callout) 종류. 화면에는 머리말 없이 면 색으로만 나누고, 스크린 리더에만 앞말로 읽혀요 */
    callout: { remember: '기억할 것', caution: '주의' },
    /** 장단점(proscons) 두 칸 제목과 아래 한 줄 표 이름(스크린 리더) */
    pros: '좋은 점',
    cons: '조심할 점',
    cost: '드는 것',
    /** 따라 하기(walkthrough) */
    need: '준비물',
    walkSteps: '따라 하기 단계',
    see: '이렇게 보이면 성공',
    ifStuck: '막히면',
    done: '끝난 모습',
    /** 시크릿 키(secret) 두 칸 제목 */
    secretWhere: '넣는 곳',
    secretNever: '넣으면 안 되는 곳',
    /** 부탁 바꿔 보기(askswitch) */
    askswitch: {
      /** 제목이 없을 때 버튼 묶음 이름(스크린 리더) */
      group: '부탁 고르기',
      prompt: '보낸 부탁',
      answer: 'AI 답 예시',
      foot: '실제 답은 AI·요금제마다 달라요',
      /** 부탁을 바꿨을 때 스크린 리더에 알리는 한 줄 */
      live: (label: string, prompt: string) => `지금 보는 부탁: ${label}. 보낸 부탁: ${prompt}. 아래 AI 답 예시가 바뀌었어요.`,
    },
    /** 토큰 쪼개 보기(tokens) */
    tokens: {
      input: '여기에 글을 써 봐요',
      /** 예시 버튼 묶음 이름(스크린 리더) */
      examples: '예시 문장 넣기',
      /** 같은 뜻의 한국어·영어 예시 — 버튼을 누르면 입력 칸에 들어가요 */
      exampleKo: { label: '한국어 문장', text: '내일 오후 세 시에 회의실에서 만나요. 자료는 미리 읽어 와 주세요.' },
      exampleEn: { label: '영어 문장', text: "Let's meet in the meeting room at 3 p.m. tomorrow. Please read the materials beforehand." },
      pieces: '토큰으로 나눈 모습',
      empty: '글을 쓰면 여기에 조각으로 나눠 보여 줘요.',
      count: (chars: string, tokens: string) => `글자 ${chars}자 → 토큰 약 ${tokens}개`,
      approx: '대략 계산',
      window: (size: string) => `컨텍스트 창(설명용 ${size}토큰)`,
      fill: (percent: number) => `${percent}% 찼어요`,
      meter: '컨텍스트 창이 찬 정도',
      meterText: (tokens: string, size: string, percent: number) => `${size}토큰 중 ${tokens}토큰, ${percent}%`,
      over: '창보다 글이 길어요. 넘친 앞쪽 내용은 빠지거나 줄어들 수 있어요.',
      real: '설명하려고 창을 작게 잡았어요. 실제 창은 훨씬 커요.',
      foot: 'OpenAI 모델 기준이에요. Claude·Gemini는 쪼개는 방식이 조금 달라요.',
      loading: '토큰 계산기를 불러오는 중이에요. 그동안은 대략 계산이에요.',
      failed: '토큰 계산기를 불러오지 못해 대략 계산했어요.',
      /** 바꿨을 때 스크린 리더에 알리는 한 줄 */
      live: (chars: string, tokens: string, fill: string) => `글자 ${chars}자, 토큰 약 ${tokens}개.${fill ? ` ${fill}` : ''}`,
    },
    /** 연습용 터미널(terminal) */
    terminal: {
      /** 실습 칸 안 두 제목: 터미널(앞) · 원래 따라 하기(뒤) */
      tryHere: '먼저 여기서 연습해요',
      tryMine: '내 컴퓨터에서 해 보기',
      /** 터미널 영역 이름(스크린 리더) */
      region: '연습용 터미널',
      note: '브라우저 안의 연습용 터미널이에요. 실제 컴퓨터에는 아무것도 바뀌지 않고, 새로 열면 처음으로 돌아가요.',
      input: '명령 입력',
      hint: 'Enter로 실행 · 위·아래 화살표로 전에 친 명령 · help로 명령 목록',
      run: '실행',
      reset: '처음부터',
      tasks: '할 일',
      progress: (done: number, all: number) => `${done}/${all}`,
      taskDone: '끝남',
      taskTodo: '아직',
      allDone: '할 일을 모두 끝냈어요. 이제 내 컴퓨터에서 해 봐요.',
      /** 스크린 리더 알림 */
      liveDone: (text: string) => `할 일 끝: ${text}.`,
      liveOutput: (lines: string) => `결과: ${lines}`,
      liveNoOutput: '결과 없이 끝났어요.',
      liveReset: '처음 상태로 돌아왔어요.',
      liveClear: '화면을 지웠어요.',
    },
  },
  account: {
    login: '로그인',
    loading: '잠시만요',
    nameLabel: '이름',
    nameHint: '사이트에서 부를 이름이에요.',
    idLabel: '아이디',
    idPlaceholder: '영문·숫자 4~20자',
    pwLabel: '비밀번호',
    pwPlaceholder: '8자 이상',
    pwConfirmLabel: '비밀번호 확인',
    newPwLabel: '새 비밀번호',
    codeLabel: '복구 코드',
    codePlaceholder: 'ABCD-EFGH-JKLM-NPQR',
    signupTitle: '시작하기',
    signupLede: '하던 곳부터 이어서 볼 수 있게 계정을 만들어요. 이메일은 필요 없어요.',
    terms: '이용약관',
    and: '과 ',
    privacy: '개인정보 처리방침',
    agreeAfter: '에 동의해요.',
    newTab: '(새 창에서 열려요)',
    signupHintBefore: '가입하면 ',
    signupHintStrong: '복구 코드',
    signupHintAfter: '를 한 번 보여 드려요. 비밀번호를 잊었을 때 이 코드로 다시 만들 수 있으니 사진으로 찍어 두세요.',
    signupSubmit: '계정 만들기',
    haveAccount: '이미 계정이 있어요',
    loginTitle: 'AI를 제대로 쓰는 법',
    loginLede: '코딩을 몰라도 괜찮아요. 내가 쓰는 AI에 맞춰 원리부터 차근차근 배워요.',
    loginSubmit: '로그인',
    forgot: '비밀번호를 잊었어요',
    loginOr: '또는',
    guestEntry: '로그인 없이 둘러볼게요',
    guestEntryNote: '둘러보기 진도는 이 기기에만 남아요.',
    signupLink: '회원가입',
    recoverTitle: '비밀번호 다시 만들기',
    recoverLede: '가입할 때 받은 복구 코드로 새 비밀번호를 정해요.',
    recoverSubmit: '새 비밀번호 정하기',
    recoverNoCode: '복구 코드가 없으면 계정을 되찾을 수 없어요. 새로 가입해 주세요.',
    formError: '입력한 내용을 다시 확인해 주세요.',
    codeTitleSignup: '복구 코드를 받았어요',
    codeTitleRecover: '새 복구 코드를 받았어요',
    codeLedeSignup: '비밀번호를 잊었을 때 이 코드로 다시 만들 수 있어요. 이 화면을 벗어나면 다시 볼 수 없어요.',
    codeLedeRecover: '새 비밀번호로 로그인했어요. 다음에 또 잊으면 이 새 코드를 써요.',
    codeOldInvalid: '이전 코드는 이제 못 써요.',
    codePhoto: '사진으로 찍어 두세요.',
    codeCopy: '복사',
    codeCopied: '복사했어요',
    codeCopyFail: '복사가 안 됐어요. 코드를 길게 눌러 선택해 복사해요.',
    codeConfirm: '확인했어요',
    codeRegion: '복구 코드',
  },
  frame: {
    toc: '목차',
    rail: '용어와 실습',
    skip: '본문으로 바로 가요',
  },
  /** 내용 변경 표시(레슨 '업데이트됨'·'다시 보기 권장', 홈 '새 소식') */
  updates: {
    updated: '업데이트됨',
    updatedLabel: '지난번에 본 뒤로 이 레슨이 조금 바뀌었어요',
    reviewTitle: '다시 보기 권장',
    reviewLede: '이 레슨을 끝낸 뒤에 중요한 내용이 바뀌었어요. 바뀐 점만 읽어 봐도 돼요.',
    newsTitle: '새 소식',
    newsLede: '공부를 시작한 뒤에 새로 생긴 레슨이에요. 원할 때 골라 봐요.',
    newsOpen: '읽어 보기',
  },
  home: {
    /** 한 줄 소개. 소개 페이지(lib/about-text.ts ABOUT.lede)도 같은 문장을 써요. */
    lede: '코딩을 몰라도 괜찮아요. 내가 쓰는 AI와 요금제에 맞춰, AI를 쓰는 법을 원리부터 차근차근 배워요.',
    start: '시작하기',
    startNote: '내 수준과 쓰는 AI·요금제를 고르면, 거기에 맞춰 설명과 실습을 보여 드려요.',
    /** 아직 AI를 안 골랐을 때 '시작하기' 아래 둘째 줄 */
    startAiNote: '쓰는 AI는 시작하기를 누른 뒤 나오는 질문에서 골라요. 나중에 레슨의 실습 칸에서 바꿀 수 있어요.',
    aboutLink: '이 사이트가 어떤 곳인지 알아봐요',
    continue: '이어서 하기',
    seenSuffix: '봤어요',
    modulesTitle: '배울 순서',
    modulesLede: '1장부터 차례로 읽으면 돼요. 앞 장을 알면 다음 장이 쉬워져요.',
    /** 장 소개 아래 작은 회색 한 줄: 레슨 수와 읽는 시간 합(형식 3 메타의 합) */
    moduleMeta: (lessons: number, minutes: number) => `레슨 ${lessons}개 · 약 ${minutes}분`,
    /** 장 레슨 목록 펼치기 단추를 펼친 뒤의 글자(접기 전에는 moreLessonsText) */
    collapseLessons: '접기',
    /** 레슨 줄 화면 읽기 프로그램용 덧말: 본 레슨·이어서 할 레슨 */
    lessonSeen: '봤어요',
    lessonCurrent: '이어서 볼 레슨',
    soon: '준비 중이에요',
    railTitle: '이렇게 공부해요',
    railBody: [
      '레슨 하나는 10분 안팎이에요.',
      '실습은 내가 쓰는 AI 창을 옆에 띄우고 따라 해요.',
      '모르는 말은 오른쪽 용어 칸에서 바로 찾아봐요.',
    ],
  },
  survey: {
    title: '시작하기 전에 세 가지만 골라요',
    lede: '고른 내용에 맞춰 설명의 깊이와 실습 안내가 달라져요. 나중에 언제든 바꿀 수 있어요.',
    levelTitle: '내 수준',
    levelHint: '가장 가까운 것 하나를 골라요.',
    aiTitle: '쓰는 AI',
    aiHint: '쓰는 AI를 모두 골라요. 안 써봄을 고르면 다른 AI는 빠져요.',
    planTitle: '요금제',
    planHint: '고른 AI마다 요금제를 골라요. 모르면 잘 모르겠음을 골라요.',
    planPendingNote: '일부 요금제 이름과 포함 기능은 아직 확인 중이라 조금 다를 수 있어요.',
    planEmpty: '쓰는 AI를 먼저 고르면 여기에 나와요.',
    planNone: '안 써봄을 골랐으니 요금제는 고를 필요가 없어요. 실습할 때 무료로 가입하는 법을 알려 드려요.',
    done: '이대로 시작해요',
    needMore: '세 가지를 모두 고르면 시작할 수 있어요.',
    saveLater: '고른 내용은 저장돼요. 로그인했으면 계정에, 아니면 이 브라우저에 남아요.',
    saving: '저장하고 있어요',
    /** 수준 선택지: 이름과 '이런 사람' 예시. 순서는 LEVELS와 같아요. */
    levels: {
      beginner0: { label: '왕초보', who: '파일·폴더도 헷갈리고, AI는 거의 안 써 봤어요.' },
      beginner: { label: '초보', who: 'ChatGPT로 질문이나 숙제 정도는 해 봤어요.' },
      intermediate: { label: '보통', who: 'AI를 일이나 공부에 자주 쓰고, 질문 요령도 알아요.' },
      advanced: { label: '숙련자', who: '코딩 에이전트나 자동화를 써 봤거나, 개발해 본 적이 있어요.' },
    },
    unsure: { label: '잘 모르겠어요', who: '다섯 문제를 풀면 알맞은 수준을 추천해 드려요. 나중에 바꿀 수 있어요.' },
    /** 수준 진단('잘 모르겠어요'를 고르면 열려요 — app/start/DiagnosisPanel.tsx) */
    diagnosis: {
      title: '다섯 문제로 수준 찾기',
      hint: '아는 만큼만 골라요. 틀려도 괜찮아요. 고르면 바로 정답과 해설이 나와요.',
      progress: '문제를 다 풀면 추천 수준이 나와요.',
      recommendLead: '추천 수준은',
      recommendTail: '이에요.',
      recommendTag: '추천',
      pickHint: '추천은 참고예요. 다른 수준이 더 맞을 것 같으면 골라서 정해도 돼요.',
      confirm: '이 수준으로 정해요',
      confirmed: '수준을 정했어요. 아래에서 쓰는 AI를 고르면 시작할 수 있어요.',
      retry: '처음부터 다시 풀어요',
      needConfirm: '진단을 마치고 수준을 정하면 시작할 수 있어요.',
    },
    /** AI 선택지 표시 이름. 순서는 AI_IDS와 같아요. */
    ais: {
      chatgpt: 'ChatGPT',
      claude: 'Claude',
      gemini: 'Gemini',
      none: '안 써봄',
    },
  },
  /** 관리 화면(/admin, components/AdminView.ts). 관리자만 보지만 같은 해요체로 써요. */
  admin: {
    title: '관리',
    lede: '가입한 사람과 보내 준 의견을 여기서 살펴봐요.',
    viewerTail: '님으로 보고 있어요.',
    tabsLabel: '관리 화면 탭',
    tabs: {
      users: '가입자',
      feedback: '피드백',
    },
    users: {
      heading: '가입자',
      empty: '아직 가입한 사람이 없어요.',
      note: '가입일이 최신인 사람부터 보여요. 이름을 누르면 레슨별 진도를 볼 수 있어요.',
      count: (n: number) => `모두 ${n}명이에요.`,
      cols: {
        name: '이름',
        loginId: '아이디',
        createdAt: '가입일',
        level: '수준',
        lastSeen: '마지막 본 레슨',
        done: '완료',
      },
      doneUnit: (n: number) => `${n}개`,
      noLevel: '아직 안 골랐어요',
    },
    /** 가입자 진도 상세(/admin/users/[id]). 읽기만 해요. */
    user: {
      back: '가입자 목록으로 돌아가기',
      heading: (name: string) => `${name} 님의 진도`,
      summaryLabel: '진도 요약',
      rows: {
        loginId: '아이디',
        createdAt: '가입일',
        level: '수준',
        lastSeen: '마지막 본 레슨',
        done: '완료한 레슨',
        quiz: '퀴즈 정답률',
        stalled: '멈춘 레슨',
      },
      doneText: (done: number, seen: number) => `${done}개 (본 레슨 ${seen}개)`,
      quizText: (rate: string, attempts: number) => `${rate} · 시도 ${attempts}번`,
      stalledText: (lesson: string, seenAt: string) => `${lesson} (${seenAt}에 보고 아직 안 끝냈어요)`,
      lessonsHeading: '레슨별 기록',
      lessonsEmpty: '아직 본 레슨도, 푼 퀴즈도 없어요.',
      cols: {
        lesson: '레슨',
        seenAt: '마지막으로 본 때',
        doneAt: '끝낸 때',
        quiz: '퀴즈(최근 시도)',
        attempts: '시도',
      },
      attemptsUnit: (n: number) => `${n}번`,
      note: '시각은 한국 시간이에요. 퀴즈 정답률은 레슨마다 가장 최근 시도로 셈하고, 전체 정답률은 그 합이에요. 멈춘 레슨은 본 지 가장 오래됐는데 아직 안 끝낸 레슨이에요.',
      /** 비밀번호 초기화(상세 화면 아래 칸, components/AdminResetPassword.tsx). */
      reset: {
        heading: '비밀번호 초기화',
        lede: '이 사람이 비밀번호도 복구 코드도 잃어 스스로 되찾을 수 없을 때만 써요.',
        open: '비밀번호 초기화',
        confirmTitle: (name: string) => `${name} 님의 비밀번호를 초기화할까요?`,
        confirmNotes: [
          '지금 비밀번호로는 더 로그인할 수 없어요.',
          '로그인돼 있던 기기에서 모두 로그아웃돼요.',
          '복구 코드는 그대로 둬요. 본인이 찾으면 계속 쓸 수 있어요.',
        ],
        confirm: '네, 초기화할게요',
        busy: '초기화하는 중…',
        cancel: '취소',
        doneTitle: '임시 비밀번호예요',
        codeRegion: '임시 비밀번호',
        once: '지금 한 번만 보여요. 닫으면 다시 볼 수 없어요.',
        handOver: '복사해서 본인에게 직접 전해 주세요. 로그인한 뒤 내 정보(/me)에서 비밀번호를 바꾸도록 알려 주세요. 임시 비밀번호는 기한 없이 쓸 수 있어요.',
        copy: '복사',
        copied: '복사했어요',
        copyFail: '복사가 안 됐어요. 글자를 길게 눌러 선택해 복사해요.',
        close: '옮겨 적었어요, 닫기',
        closed: '임시 비밀번호 창을 닫았어요. 다시 보려면 새로 초기화해야 해요.',
        errNotFound: '이 사람을 찾을 수 없거나 로그인이 풀렸어요. 새로고침한 뒤 다시 해 주세요.',
        errFailed: '초기화하지 못했어요. 비밀번호는 그대로예요. 잠시 뒤 다시 해 주세요.',
        // 연결이 끊기거나 서버 오류로 결과를 못 받았을 때 — 초기화가 이미 됐을 수도 있어요.
        errUnknown:
          '결과를 받지 못했어요. 초기화가 이미 됐을 수도 있어요. 그랬다면 예전 비밀번호로는 로그인할 수 없고, 임시 비밀번호는 다시 볼 수 없어요. 본인에게 전할 비밀번호가 필요하면 한 번 더 초기화해 주세요.',
      },
    },
    feedback: {
      heading: '피드백',
      empty: '아직 보여 줄 의견이 없어요. 사람들이 보낸 의견은 곧 여기에 모여요.',
      /** 거르기 조건에 맞는 의견이 없을 때(조건이 기본값이 아닐 때). */
      emptyFiltered: '이 조건에 맞는 의견이 없어요. 거르기 조건을 바꿔 봐요.',
      note: '최신순이에요. 시각은 한국 시간이에요. 본문은 보낸 글자 그대로 보여요.',
      count: (total: number, page: number, pages: number) => `${total}개 중 ${page}/${pages}쪽이에요.`,
      filter: {
        label: '의견 거르기',
        kind: '종류',
        lesson: '레슨',
        status: '처리',
        allKinds: '모든 종류',
        allLessons: '모든 레슨',
        submit: '거르기',
        reset: '처음 조건으로',
      },
      status: { open: '미처리', handled: '처리됨', all: '전체' },
      listLabel: '의견 목록',
      meta: {
        page: '화면',
        lesson: '레슨',
        level: '수준',
        ai: 'AI',
        who: '보낸 사람',
        signedIn: '로그인함',
        anonymous: '로그인 안 함',
      },
      handledAt: (time: string) => `처리됨 · ${time}`,
      open: '미처리',
      mark: '처리 완료',
      busy: '표시하는 중…',
      marked: '처리 완료로 표시했어요.',
      errNotFound: '이 의견을 찾을 수 없거나 로그인이 풀렸어요. 새로고침한 뒤 다시 해 주세요.',
      errFailed: '표시하지 못했어요. 잠시 뒤 다시 해 주세요.',
      pager: { label: '쪽 넘기기', prev: '이전 쪽', next: '다음 쪽', at: (page: number, pages: number) => `${page} / ${pages}쪽` },
      /** 레슨별 '이해 안 돼요' 순위(월 점검용). */
      rank: {
        heading: "'이해 안 돼요'가 많은 레슨",
        note: '최근 30일 동안 아직 처리 안 한 의견만 세요. 매달 위에서부터 레슨을 고쳐요.',
        empty: "최근 30일 동안 처리 안 한 '이해 안 돼요'가 없어요.",
        count: (n: number) => `${n}개`,
        view: (lesson: string) => `${lesson}의 '이해 안 돼요' 보기`,
      },
    },
  },
} as const;

/** 장 번호를 화면 문구로 바꿔요. 예: 1 → '1장' */
export function chapterLabel(n: number): string {
  return `${n}장`;
}

/** 확인 문제 제목 옆 문제 수. 예: 2 → '2문제' */
export function quizCountText(count: number): string {
  return `${count}문제`;
}

/** 확인 문제 점수 문구. 예: (2, 3) → '3문제 중 2문제를 맞혔어요.' */
export function quizScoreText(correct: number, total: number): string {
  return `${total}문제 중 ${correct}문제를 맞혔어요.`;
}

/** 홈 '이어서 하기' 옆 안내. 본 적이 있으면 이어서, 없으면 처음부터. 예: '레슨 1.2 브라우저와 인터넷부터 이어서 봐요.' */
export function continueNote(number: string, title: string, seenBefore: boolean): string {
  return seenBefore ? `레슨 ${number} ${title}부터 이어서 봐요.` : `레슨 ${number} ${title}부터 차근차근 시작해요.`;
}

/** 레슨 실습 칸 위 한 줄. 예: 'ChatGPT Plus' → '지금 ChatGPT Plus 기준이에요' */
export function practiceBasisText(ai: string): string {
  return UI_TEXT.lesson.basis.replace('{ai}', ai);
}

/** 모듈 진도를 읽어 주는 글. 예: '1장 레슨 4개 중 2개를 봤어요' */
/** 홈 장 레슨 목록 펼치기 단추. 예: 9 → '나머지 9개 레슨' */
export function moreLessonsText(n: number): string {
  return `나머지 ${n}개 레슨`;
}

export function moduleCountLabel(chapter: string, seen: number, total: number): string {
  return `${chapter} 레슨 ${total}개 중 ${seen}개를 봤어요`;
}

/** 용어 화면 개수 문구. 예: (100, 100) → '용어 100개', (3, 100) → '용어 100개 중 3개' */
export function glossaryCountText(shown: number, total: number): string {
  return shown === total ? `용어 ${total}개` : `용어 ${total}개 중 ${shown}개`;
}

/** 객체 안의 모든 문자열 값을 모아요(테스트용). */
export function collectStrings(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') out.push(node);
  else if (Array.isArray(node)) node.forEach((v) => collectStrings(v, out));
  else if (node && typeof node === 'object') Object.values(node).forEach((v) => collectStrings(v, out));
  return out;
}
