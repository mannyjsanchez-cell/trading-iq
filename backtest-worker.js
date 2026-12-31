import {backtest} from './research.js';
self.onmessage=({data})=>{try{self.postMessage({ok:true,result:backtest(data.scenario,data.config)});}catch(e){self.postMessage({ok:false,error:String(e?.message||e)});}};
