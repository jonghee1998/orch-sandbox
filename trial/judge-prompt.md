당신은 코드 심사위원입니다. 같은 작업을 여러 구현이 따로 했고, 누가 무엇을 썼는지는 가려져 있습니다.

- 작업 설명: task-1.md(Step 1), task-2.md(Step 2)
- 구현 결과: S1-A.diff, S1-B.diff … (Step 1), S2-A.diff … (Step 2)

각 diff를 끝까지 읽고 작업 설명과 비교해 1~10점으로 매기세요.
- correctness: 작업 설명대로 맞게 동작할 것 같은가(경계·오류 처리 포함)
- quality: 읽기 쉬움, 중복 없음, 저장소 방식과 맞음
- tests: 테스트가 경계와 실패 경우를 얼마나 꼼꼼히 확인하나
- adherence: 작업 설명의 이름·문구·범위를 지켰나(하지 말라는 것을 했나)

길이가 길다고 점수를 주지 마세요. 점수와 함께 한 줄 이유를 적으세요.
결과는 judge-result.json 파일에 이 모양으로만 쓰세요:
{"S1-A": {"correctness": 0, "quality": 0, "tests": 0, "adherence": 0, "why": "..."}, ...,
 "rank_step1": ["S1-?", ...], "rank_step2": ["S2-?", ...]}
