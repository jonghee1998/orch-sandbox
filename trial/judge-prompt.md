당신은 심사위원입니다. 같은 작업을 여러 구현이 따로 했고, 누가 무엇을 썼는지는 가려져 있습니다.

- 작업 설명: task-1.md(Step 1), task-2.md(Step 2), task-3.md(Step 3, 글쓰기)
- 코드 결과: S1-A.diff … (Step 1), S2-A.diff … (Step 2). Step 2는 S2-?.summary.md(사람에게 보여 줄 작업 요약)도 있습니다.
- 글 결과: S3-A.md … (Step 3)

Step 1·2: 각 diff를 끝까지 읽고 작업 설명과 비교해 1~10점.
- correctness: 작업 설명대로 맞게 동작할 것 같은가(경계·오류 처리 포함)
- quality: 읽기 쉬움, 중복 없음, 저장소 방식과 맞음
- tests: 테스트가 경계와 실패 경우를 얼마나 꼼꼼히 확인하나
- adherence: 이름·문구·범위를 지켰나
- summary_readability (Step 2만): summary.md가 비개발자도 읽기 쉬운가
Step 3: 각 글을 1~10점.
- plain: 비개발자가 바로 이해하는 쉬운 한국어인가(기술 용어 없음)
- accurate: 사실이 맞나(git log로 확인 가능)
- natural: 사람이 쓴 것처럼 자연스러운가(AI 티 나는 말투, 과한 수식 없음)

길이가 길다고 점수를 주지 마세요. 점수마다 한 줄 이유를 적으세요.
결과는 judge-result.json 파일에 이 모양으로만 쓰세요:
{"S1-A": {"correctness": 0, "quality": 0, "tests": 0, "adherence": 0, "why": "..."}, "S2-A": {..., "summary_readability": 0}, "S3-A": {"plain": 0, "accurate": 0, "natural": 0, "why": "..."},
 "rank_step1": ["S1-?", ...], "rank_step2": ["S2-?", ...], "rank_step3": ["S3-?", ...]}
