// 2.215 in a real WebKitGTK view: bursts of short messages with short gaps, then silence: the last one of each burst reaches the page during the silence.
// (Before: 45 of 300 came first when the next burst began.)   xvfb-run -a node test-setup/t239_stream_bursts.js [bursts]
const http=require('http'),{spawn}=require('child_process'),{openStream}=require('../app/core/lib/stream');
const LINES=5,BURSTS=+process.argv[2]||60,SIL=1200;
const page=`<script>(async()=>{let late=0,n=0,ex=[];const work=ms=>{const e=performance.now()+ms;while(performance.now()<e);};
const line=async k=>{const r=(await fetch('/s?k='+k)).body.getReader(),d=new TextDecoder();let buf='';for(;;){const{value,done}=await r.read();if(done)break;buf+=d.decode(value,{stream:true});let i;while((i=buf.indexOf('\\n\\n'))>=0){const l=buf.slice(0,i);buf=buf.slice(i+2);if(!l.startsWith('data: '))continue;const e=JSON.parse(l.slice(6));if(e.end)return;if(e.w)work(e.w);if(e.last){n++;const ms=Date.now()-e.at;if(ms>700){late++;if(ex.length<8)ex.push(e.g+' '+ms)}}}}};
await Promise.all([0,1,2,3,4].map(line));document.title='DONE '+n+' bursts, last message late: '+late+' '+JSON.stringify(ex)})()</script>`;
const rnd=a=>Math.floor(Math.random()*a),sleep=ms=>new Promise(r=>setTimeout(r,ms));
const srv=http.createServer(async(q,r)=>{if(!q.url.startsWith('/s')){r.writeHead(200,{'Content-Type':'text/html'});return r.end(page)}
 openStream(r);await sleep(100);for(let b=0;b<BURSTS;b++){const k=2+rnd(4),g=[];for(let i=0;i<k;i++){const gap=[0,1,3,10,30][rnd(5)];if(i){g.push(gap);if(gap)await sleep(gap)}r.write('data: '+JSON.stringify({at:Date.now(),last:i===k-1,g:g.join('/'),w:rnd(12),x:'x'.repeat(rnd(1500))})+'\n\n')}await sleep(SIL)}r.write('data: {"end":1}\n\n');await sleep(50);r.end()});
srv.listen(0,'127.0.0.1',()=>{const p=spawn('gjs',['-m',__dirname+'/t111_stream_host.js','http://127.0.0.1:'+srv.address().port+'/'],{stdio:['ignore','inherit','ignore']});p.on('close',()=>process.exit())});
