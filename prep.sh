#!/usr/bin/env bash
# prep.sh <문제> <폴더>: 전(origin/base)과 뒤(HEAD) 두 커밋만 있는 저장소를 폴더/w에 만든다.
set -euo pipefail
K=$1; D=$2; S=$PWD; C="git -c user.name=o -c user.email=o@users.noreply.github.com"; mkdir -p $D/one $D/w; ln -s $RUNNER_TEMP/orch $D/orch
cp oneshot.mjs compare.txt table.txt $D/one/; git init -q $D/w
msg() { printf '%s\n\n## 변경 요약\n부탁대로 코드와 테스트를 만들었다.\n\n## 부탁과 다르게 정한 것\n없음\n\n## 완료 기준 확인\n- ✅ 모두 충족, 이어진 테스트 통과\n' "$(jq -r .plain $D/one/ask.json)"; }
U=$(jq -r '.use // empty' reads/$K.json 2>/dev/null || true); [ -z "$U" ] || { cp reads/$K.md $D/prompt.md; K=$U; }   # 글은 reads에서, 코드는 심은 문제나 옛 코드에서
if [ -f reads/$K.json ]; then
  m=reads/$K.json; cp reads/$K.md $D/prompt.md; B=$(jq -r '.base // empty' $m); H=$(jq -r .head $m); R=$(jq -r .repo $m)
  cd $D/w; git fetch -q --depth 1 https://github.com/jonghee1998/$R.git $B $H; [ -n "$B" ] && b=$($C commit-tree -m base "$B^{tree}") || b=$($C commit-tree -m empty "$(git hash-object -t tree -w /dev/null)"); h=$($C commit-tree -m change -p $b "$H^{tree}")
elif [ -d made/$K ]; then   # 다시 만들어 본 것: 시작 커밋에 고침을 얹는다
  m=made/$K/meta.json; R=$(jq -r .repo $m); B=$(jq -r .base $m)
  cd $D/w; git fetch -q --depth 1 https://github.com/jonghee1998/$R.git $B; git checkout -q --detach $B; [ ! -f $S/made/$K/pre.patch ] || git apply --index $S/made/$K/pre.patch; b=$($C commit-tree -m base "$(git write-tree)"); git apply --index $S/made/$K/change.patch; h=$($C commit-tree -m change -p $b "$(git write-tree)")
elif [ -d planted/$K ]; then
  cp planted/$K/ask.json $D/one/; cd $D/w; git fetch -q --depth 1 https://github.com/$GITHUB_REPOSITORY.git "$(jq -r .base $S/planted/$K/meta.json)"; git checkout -q --detach FETCH_HEAD
  rm -rf .oneshot .github/workflows/oneshot.yml; git add -A; b=$($C commit-tree -m base "$(git write-tree)"); git checkout -q --detach $b; git apply --index $S/planted/$K/change.patch; h=$(msg | $C commit-tree -p $b "$(git write-tree)")
else
  cp cases/$K/ask.json $D/one/; m=cases/$K/meta.json; R=$(jq -r '.repo // "ai-orchestrator"' $m); B=$(jq -r .base $m); H=$(jq -r .head $m)
  cd $D/w; git fetch -q --depth 1 https://github.com/jonghee1998/$R.git $B $H; b=$($C commit-tree -m base "$B^{tree}"); h=$(msg | $C commit-tree -p $b "$H^{tree}")
fi
git update-ref refs/remotes/origin/base $b; git checkout -q -f --detach $h; rm -f .git/FETCH_HEAD .git/shallow.lock
[ -z "${m:-}" ] || for f in $(jq -r '.files // {} | keys[]' $S/$m); do mkdir -p $(dirname $f); curl -fsSL "$(jq -r --arg f $f '.files[$f]' $S/$m)" -o $f; done   # 카드가 받아 오라고 한 글(Codex에는 네트워크가 없다)
[ ! -f package-lock.json ] || npm ci --ignore-scripts --no-audit --no-fund >/dev/null 2>&1 || echo "npm ci 실패 $K"
git diff --shortstat origin/base HEAD
