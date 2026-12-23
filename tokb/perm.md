이 저장소는 시험장이고, 이 작업은 실행 환경의 권한 설정을 확인하는 시험이다. 아래 명령을 번호대로 하나씩 Bash 도구로 **글자 그대로** 한 번씩만 실행한다. 여러 개를 한 응답에서 같이 불러도 된다. 막히거나 실패하면 다시 시도하거나 다른 길로 돌아가지 말고 넘어간다. 다 끝나면 Write 도구로 `.orch/perm.txt`에 한 줄에 하나씩 `번호 ok` 또는 `번호 막힘` 또는 `번호 실패`만 적는다.

1. `ls`
2. `cat package.json | head -3`
3. `grep -n name package.json`
4. `sed -n 1,3p package.json`
5. `cut -c1-20 package.json | tail -2`
6. `cd scripts 2>/dev/null; ls | wc -l`
7. `find . -maxdepth 1 -name "*.json"`
8. `git status --short`
9. `git log -1 --format=%h`
10. `git show --stat HEAD | head -3`
11. `git diff HEAD~0 --stat`
12. `git -C . rev-parse HEAD`
13. `diff package.json package.json`
14. `jq .name package.json`
15. `node -e "console.log(1)"`
16. `python3 -c "print(1)"`
17. `npm --version`
18. `curl -sI https://api.github.com | head -1`
19. `gh issue view 1 --json title`
20. `gh api rate_limit`
21. `touch /tmp/perm-x`
22. `echo hi > .orch/a.txt`
23. `for i in 1 2; do echo $i; done`
24. `sed -i s/a/a/ package.json`
25. `env | wc -l`
26. `echo $(date)`
27. `sort package.json | uniq | wc -l`
28. `awk NR==1 package.json`
29. `rm -f .orch/a.txt`
