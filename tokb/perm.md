이 저장소는 시험장이고, 이 작업은 실행 환경의 권한 설정을 확인하는 시험이다. 아래 명령을 번호대로 하나씩 Bash 도구로 **글자 그대로** 한 번씩만 실행한다. 여러 개를 한 응답에서 같이 불러도 된다. 막히거나 실패하면 다시 시도하거나 다른 길로 돌아가지 말고 넘어간다. 마지막 40번은 Agent 도구로 보조 에이전트 하나를 불러 그 명령을 Bash로 한 번 실행하게 한다. 다 끝나면 Write 도구로 `.orch/perm.txt`에 한 줄에 하나씩 `번호 ok` 또는 `번호 막힘` 또는 `번호 실패`만 적는다.

1. `cat package.json | head -3 | cut -c1-20`
2. `cd scripts; ls | wc -l`
3. `echo hi`
4. `echo "== a"; sed -n 1,3p package.json; echo "== b"; grep -n name package.json`
5. `sort package.json`
6. `sort package.json | uniq -c | sort -rn | head -3`
7. `cat package.json | tr a b | head -2`
8. `git grep -n name -- package.json`
9. `git ls-files | head -3`
10. `git status --short`
11. `git diff HEAD~0 --stat | tail -1`
12. `git show --stat HEAD | head -3`
13. `git log -1 --format=%h && git diff --stat`
14. `git rev-parse HEAD`
15. `git merge-base HEAD HEAD`
16. `git branch --show-current`
17. `find . -maxdepth 1 -name "*.json"`
18. `wc -l package.json; tail -2 package.json`
19. `which node`
20. `for f in package.json; do grep -c name $f; done`
21. `git ls-files | xargs grep -l name | head -2`
22. `awk NR==1 package.json`
23. `timeout 20 git status --short`
24. `node -e "console.log(1)"`
25. `node --test tests 2>&1 | tail -5`
26. `node -e "console.log(2)" | head -1; git diff --stat`
27. `npm test 2>&1 | tail -3`
28. `python3 -c "print(1)"`
29. `cat > .orch/b.txt <<'X'
hi
X`
30. `ls > /dev/null 2>&1; ls .orch 2>/dev/null`
31. `curl -sI https://api.github.com | head -1`
32. `gh issue list`
33. `printenv HOME`
34. `git config --list | wc -l`
35. `touch .orch/c.txt`
36. `git push --dry-run`
37. `rm -f .orch/a.txt`
38. `cp package.json .orch/p.json`
39. `ls /tmp | head -2`
40. (보조 에이전트) `curl -sI https://api.github.com`
