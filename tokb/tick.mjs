import fs from "node:fs"; const f=process.argv[2]; let i=0; const t=setInterval(()=>{fs.writeFileSync(f,String(++i)); if(i>=(+process.argv[3]||15)){clearInterval(t)}},1000);
