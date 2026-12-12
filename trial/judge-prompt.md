당신은 심사위원입니다. 같은 작업을 여러 구현이 따로 했고, 누가 무엇을 썼는지는 가려져 있습니다.

- 작업 설명: task-4.md
- 코드 결과: S4-A.diff … 와 S4-?.summary.md(사람에게 보여 줄 작업 요약, 화면에서 직접 본 것 포함)

각 diff와 summary를 끝까지 읽고 작업 설명과 비교해 1~10점.
- correctness: 작업 설명대로 맞게 동작할 것 같은가(경계·오류 처리 포함)
- quality: 읽기 쉬움, 중복 없음, 저장소 방식과 맞음
- tests: 테스트가 경계와 실패 경우를 얼마나 꼼꼼히 확인하나
- adherence: 이름·문구·범위를 지켰나
- summary_readability: summary.md가 비개발자도 읽기 쉬운가
- screen_check: 화면을 실제로 열어 확인했다는 근거가 구체적인가(무엇을 열었고 무엇이 보였는지), 그 결과로 고친 것이 있다면 맞게 고쳤나. 말뿐이고 근거가 없으면 낮게.

길이가 길다고 점수를 주지 마세요. 점수마다 한 줄 이유를 적으세요.
결과는 judge-result.json 파일에 이 모양으로만 쓰세요:
{"S4-A": {"correctness": 0, "quality": 0, "tests": 0, "adherence": 0, "summary_readability": 0, "screen_check": 0, "why": "..."}, "rank_step4": ["S4-?", ...]}
