import json,re
S='/mnt/project-files/handoff/review-bench/cases/'
for c in ['950','967','917','938']:
    a=json.load(open(S+c+'/ask.json')); m=json.load(open(S+c+'/meta.json'))
    steps=a['steps'] if isinstance(a['steps'],list) else [a['steps']]
    st=[(x if isinstance(x,str) else ' '.join(str(v) for v in x.values() if isinstance(v,(str,int)))) for x in steps]
    body=f"""### 무엇을
{a['plain']}
{a['goal']}
{a.get('context') or ''}

### 지금 → 바뀐 뒤
"""+'\n'.join(f"- 아직 안 됨 → {re.sub(r'\\s+',' ',x)[:1500]}" for x in st)+"""

### 네 답
- 보이는 것: 아니오
- 하는 일: 예
- 저장된 것: 아니오
- 되돌리기 어려운 것: 아니오

### 바꿀 곳
- `scripts/orch/`

### 그대로 둘 것
- 부탁에 없는 것
"""
    json.dump({'title':'[카드] '+a['plain'][:60],'body':body,**m},open(f'cases/{c}.json','w'),ensure_ascii=False,indent=1)
    print(c,len(body),len(st))
