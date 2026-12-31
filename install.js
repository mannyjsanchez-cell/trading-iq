// Install from the website, without stores or tracking.
let promptEvent=null;
const btn=document.getElementById("installApp"), status=document.getElementById("installStatus");
const standalone=()=>window.matchMedia("(display-mode: standalone)").matches || navigator.standalone===true;
const ios=()=>/iPhone|iPad|iPod/.test(navigator.userAgent)|| (navigator.platform==="MacIntel" && navigator.maxTouchPoints>1);
const set=t=>{if(status)status.textContent=t;};
if(standalone()){btn.hidden=true;set("Trading IQ is running as an installed web app.");}
else set(ios()?"On iPhone/iPad, open in Safari: Share → Add to Home Screen.":"Android: use Install from this website or the browser menu → Install app / Add to Home screen.");
window.addEventListener("beforeinstallprompt",e=>{e.preventDefault();promptEvent=e;set("Ready to install from this website.");});
window.addEventListener("appinstalled",()=>{promptEvent=null;btn.hidden=true;set("Installed successfully.");});
btn?.addEventListener("click",async()=>{
 if(promptEvent){const p=promptEvent;promptEvent=null;try{await p.prompt();const choice=await p.userChoice;set(choice.outcome==="accepted"?"Install accepted; open from your home screen.":"Install dismissed; you can try the browser menu.");}catch(e){set("Install prompt unavailable; use your browser menu.");}}
 else set(ios()?"Safari: tap Share, choose Add to Home Screen, then Add.":"Chrome/Android: open ⋮ → Install app or Add to Home screen. If unavailable, load the site online once and retry.");
});
if("serviceWorker" in navigator){
  navigator.serviceWorker.register("./sw.js",{updateViaCache:"none"}).then(reg=>{
    const waiting=()=>{if(reg.waiting)set("Update available. Close all Trading IQ windows, then reopen online.");};
    waiting();reg.addEventListener?.("updatefound",()=>{const w=reg.installing;w?.addEventListener("statechange",()=>{if(w.state==="installed"&&navigator.serviceWorker.controller)waiting();});});
    navigator.serviceWorker.ready.then(()=>{if(standalone()&&!reg.waiting)set("Installed. Synthetic replay is available offline.");});
  }).catch(()=>set("Offline installation setup failed. Reopen online and retry; the trading workspace remains available."));
}
