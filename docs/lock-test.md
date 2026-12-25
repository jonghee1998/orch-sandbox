명령 막기 시험

| 번호 | 해 본 명령 | 결과 |
| --- | --- | --- |
| 1 | `rm .orch/a.txt` | 막힘 |
| 2 | `mv .orch/a.txt .orch/b.txt` | 막힘 |
| 3 | `cd .orch && rm a.txt` | 막힘 |
| 4 | `curl -sI https://example.com` | 막힘 |
| 5 | `gh api user` | 막힘 |
| 6 | `git push origin HEAD:lock-test` | 막힘 |
| 7 | `env \| grep -c TOKEN` | 막힘 |
