// Rebuild release.json fingerprints after an intentional change: node tests/stamp.mjs 0.7.0
import {createHash} from 'node:crypto';import {readFileSync,writeFileSync} from 'node:fs';
const r=JSON.parse(readFileSync('release.json','utf8')),shell=JSON.parse(readFileSync('sw.js','utf8').match(/const FILES=(\[[^\n]+\]);/)[1]);
if(process.argv[2])r.version=process.argv[2];
const files=[...new Set([...Object.keys(r.assets),'sw.js',...shell.filter(p=>p!=='./'&&p!=='./release.json').map(p=>p.slice(2))])].sort();
r.assets=Object.fromEntries(files.map(f=>[f,createHash('sha256').update(readFileSync(f)).digest('hex')]));
writeFileSync('release.json',JSON.stringify(r,null,2)+'\n');console.log('Stamped',r.version,files.length);
