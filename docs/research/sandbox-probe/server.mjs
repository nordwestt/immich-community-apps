import fs from 'node:fs';
import http from 'node:http';
const CSP = "sandbox allow-scripts allow-forms; default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' blob: data:; connect-src 'none'; form-action 'none'; base-uri 'none'";
http.createServer((req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/') { res.setHeader('content-type','text/html'); res.setHeader('set-cookie','sid=secret; SameSite=Lax; Path=/');
    return res.end(`<h1>host</h1><iframe id=f sandbox="allow-scripts allow-forms" src="/p/index.html"></iframe><pre id=o></pre>
<script>const ch=new MessageChannel();window.addEventListener('message',e=>{if(e.source===f.contentWindow&&e.data==='ready')f.contentWindow.postMessage({t:'hello'},'*',[ch.port2])});ch.port1.onmessage=e=>{console.error('HOSTGOT '+JSON.stringify(e.data));o.textContent+=JSON.stringify(e.data)+'\\n'};window.addEventListener('message',e=>{o.textContent+='win:'+e.origin+' '+JSON.stringify(e.data)+'\\n'})</script>`); }
  if (u.pathname === '/p/index.html') { res.setHeader('content-type','text/html'); res.setHeader('content-security-policy', CSP);
    return res.end(`<script type="module" src="/p/app.js"></script><img id=i src="/img"><img src="https://example.com/x.png">`); }
  if (u.pathname === '/p/app.js') { res.setHeader('content-type','text/javascript'); res.setHeader('access-control-allow-origin','*');
    return res.end(fs.readFileSync(new URL('./app.js', import.meta.url))); }
  if (u.pathname === '/img') { console.error('img cookie:', req.headers.cookie); res.setHeader('content-type','image/svg+xml'); return res.end('<svg xmlns="http://www.w3.org/2000/svg" width="5" height="5"/>'); }
  if (u.pathname === '/api') { console.error('api hit origin', req.headers.origin, 'cookie', req.headers.cookie); res.end('{}'); }
  res.statusCode=404; res.end();
}).listen(8931, () => console.error('up'));
