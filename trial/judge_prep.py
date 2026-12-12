"""심사 준비: 이름을 가리고(무작위 글자) 패치를 모은다. 사용: judge_prep.py ARTDIR JUDGEDIR"""
import json, os, random, sys, glob, shutil
art, jd = sys.argv[1], sys.argv[2]
os.makedirs(jd, exist_ok=True)
rng = random.Random(20261212)
mapping = {}
for step in ("1", "2", "3", "4"):
    need = "write.md" if step == "3" else "patch.diff"
    arms = sorted(d for d in glob.glob(f"{art}/trial-{step}-*") if os.path.exists(f"{d}/{need}"))
    rng.shuffle(arms)
    for i, d in enumerate(arms):
        lab = f"S{step}-{'ABCDEFGH'[i]}"
        if step == "3": shutil.copy(f"{d}/write.md", f"{jd}/{lab}.md")
        else: shutil.copy(f"{d}/patch.diff", f"{jd}/{lab}.diff")
        if step in ("2", "4") and os.path.exists(f"{d}/summary.md"): shutil.copy(f"{d}/summary.md", f"{jd}/{lab}.summary.md")
        mapping[lab] = os.path.basename(d).split("-", 2)[2]
json.dump(mapping, open(f"{art}/mapping.json", "w"))
print("MAPPING " + json.dumps(mapping))
