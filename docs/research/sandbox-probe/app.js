const L=(k,v)=>console.error('STEP '+k+'='+v);
L('origin',location.origin);
try{localStorage.x=1;L('ls','ok')}catch(e){L('ls','blocked')}
try{L('cookie',JSON.stringify(document.cookie))}catch(e){L('cookie','err '+e.name)}
try{L('parentDoc',!!parent.document)}catch(e){L('parentDoc','blocked')}
window.addEventListener('message',e=>{L('gotport',e.ports.length);e.ports[0].postMessage({ok:1})});
parent.postMessage('ready','*');L('sentReady',1);
fetch('/api').then(()=>L('fetchSelf','ok'),()=>L('fetchSelf','blocked'));
