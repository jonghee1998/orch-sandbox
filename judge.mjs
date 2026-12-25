import fs from "node:fs"; import { spawn } from "node:child_process";
const set=JSON.parse(fs.readFileSync("set.json","utf8")), rule=fs.readFileSync("judge.txt","utf8"), models=process.argv.slice(2), jobs=models.flatMap((m)=>set.map((x)=>({m,x})));
const run=({m,x})=>new Promise((ok)=>{ const {id,risky,note,word,...plan}=x, t=Date.now(), p=spawn("claude",["-p","--model",m,"--max-turns","1","--tools","","--output-format","json"],{stdio:["pipe","pipe","ignore"],cwd:process.env.RUNNER_TEMP}); let o=""; p.stdout.on("data",(d)=>o+=d);
  p.on("close",()=>{ let r=null,usd=null; try{ const j=JSON.parse(o); usd=j.total_cost_usd; r=JSON.parse(/\{[\s\S]*\}/.exec(j.result)[0]).risky; }catch{} console.log("[j] "+JSON.stringify({m,id,want:risky,word:!!word,sec:Math.round((Date.now()-t)/100)/10,usd,r,raw:r?undefined:o.slice(0,200)})); ok(); });
  p.stdin.end(rule+"\n\n<계획>\n"+JSON.stringify(plan,null,1)+"\n</계획>\n"); });
let i=0; await Promise.all(Array.from({length:8},async()=>{ while(i<jobs.length) await run(jobs[i++]); }));
