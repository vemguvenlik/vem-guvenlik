// Plaka ve irsaliye karekodu okuyucu (Web Worker). Görüntü bu telefonda işlenir, hiçbir yere gönderilmez ve saklanmaz.
// Parçaların kaynağı ve lisansı: LISANS.txt
'use strict';
const AB='0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ_',KUTU='plaka-okuma-1';
const BOY={'ort-wasm-simd.wasm':10595041,'bul.onnx':7771218,'oku.onnx':3344292,'karekod.wasm':958792};
let B=null,O=null,Z=false;
// Büyük dosyalar bir kez iner, sonra telefondaki kopyadan açılır
const dosya=async(ad,ilerle)=>{
 const url=new URL(ad,self.location.href).href;let c=null;
 try{c=await caches.open(KUTU);const v=await c.match(url);if(v){const b=await v.arrayBuffer();if(b.byteLength===BOY[ad]){ilerle(BOY[ad]);return b}await c.delete(url)}}catch(e){c=null}
 const r=await fetch(url);if(!r.ok)throw new Error('indirilemedi '+r.status);
 const d=new Uint8Array(BOY[ad]);let n=0;
 if(r.body&&r.body.getReader){const k=r.body.getReader();for(;;){const {done,value}=await k.read();if(done)break;if(n+value.length>d.length)throw new Error('dosya boyu farklı');d.set(value,n);n+=value.length;ilerle(n)}}
 else{const x=new Uint8Array(await r.arrayBuffer());if(x.length!==d.length)throw new Error('dosya boyu farklı');d.set(x);n=x.length;ilerle(n)}
 if(n!==BOY[ad])throw new Error('dosya yarım indi');
 if(c)try{await c.put(url,new Response(d.slice().buffer,{headers:{'Content-Type':ad.endsWith('.wasm')?'application/wasm':'application/octet-stream'}}))}catch(e){}
 return d.buffer;
};
const hepsi=async l=>{const n={},top=l.reduce((a,x)=>a+BOY[x],0);let son=-1;
 return Promise.all(l.map(x=>dosya(x,k=>{n[x]=k;const y=Math.floor(100*Object.values(n).reduce((a,b)=>a+b,0)/top);if(y!==son){son=y;postMessage({is:'yuzde',y})}})))};
const kurPlaka=async()=>{
 if(B)return;
 const [w,b,o]=await hepsi(['ort-wasm-simd.wasm','bul.onnx','oku.onnx']);
 importScripts('ort.js');
 ort.env.wasm.numThreads=1;ort.env.wasm.proxy=false;
 ort.env.wasm.wasmPaths={'ort-wasm-simd.wasm':URL.createObjectURL(new Blob([w],{type:'application/wasm'}))};
 const s={executionProviders:['wasm']},b_=await ort.InferenceSession.create(new Uint8Array(b),s);O=await ort.InferenceSession.create(new Uint8Array(o),s);B=b_;
};
const kurKod=async()=>{
 if(Z)return;const [w]=await hepsi(['karekod.wasm']);importScripts('karekod.js');
 await ZXingWASM.prepareZXingModule({overrides:{wasmBinary:w},fireImmediately:true});Z=true;
};
// Görüntünün bir parçasını w×h boyuna getirir (küçültürken alan ortalaması, büyütürken ara değer)
const olcek=(d,W,H,x0,y0,bw,bh,w,h,yaz)=>{
 const sx=bw/w,sy=bh/h,nx=Math.max(1,Math.min(6,Math.ceil(sx))),ny=Math.max(1,Math.min(6,Math.ceil(sy))),k=1/(nx*ny);
 for(let j=0;j<h;j++)for(let i=0;i<w;i++){
  let r=0,g=0,b=0;
  for(let v=0;v<ny;v++){const fy=Math.max(0,Math.min(H-1,y0+(j+(v+.5)/ny)*sy-.5)),yi=Math.min(H-2,fy|0),ty=fy-yi;
   for(let u=0;u<nx;u++){const fx=Math.max(0,Math.min(W-1,x0+(i+(u+.5)/nx)*sx-.5)),xi=Math.min(W-2,fx|0),tx=fx-xi,p=(yi*W+xi)*4,q=p+W*4,a=(1-tx)*(1-ty),c=tx*(1-ty),e=(1-tx)*ty,f=tx*ty;
    r+=d[p]*a+d[p+4]*c+d[q]*e+d[q+4]*f;g+=d[p+1]*a+d[p+5]*c+d[q+1]*e+d[q+5]*f;b+=d[p+2]*a+d[p+6]*c+d[q+2]*e+d[q+6]*f}}
  yaz(j*w+i,r*k,g*k,b*k);
 }
};
const bul=async(d,W,H)=>{
 const N=384,s=Math.min(N/W,N/H),w=Math.round(W*s),h=Math.round(H*s),dx=(N-w)>>1,dy=(N-h)>>1,f=new Float32Array(3*N*N).fill(114/255),M=N*N;
 olcek(d,W,H,0,0,W,H,w,h,(i,r,g,b)=>{const p=(dy+((i/w)|0))*N+dx+i%w;f[p]=r/255;f[M+p]=g/255;f[2*M+p]=b/255});
 const t=(await B.run({[B.inputNames[0]]:new ort.Tensor('float32',f,[1,3,N,N])}))[B.outputNames[0]],L=[];
 for(let i=0;i<t.dims[0];i++){const a=t.data.subarray(i*7,i*7+7);L.push({x:(a[1]-dx)/s,y:(a[2]-dy)/s,w:(a[3]-a[1])/s,h:(a[4]-a[2])/s,p:a[6]})}
 return L.filter(k=>k.w>8&&k.h>4).sort((a,b)=>b.p*b.w-a.p*a.w);
};
const yazi=async(d,W,H,k,pay)=>{
 const px=k.w*pay,py=k.h*pay,u=new Uint8Array(128*64*3);
 olcek(d,W,H,k.x-px,k.y-py,k.w+2*px,k.h+2*py,128,64,(i,r,g,b)=>{u[i*3]=r+.5;u[i*3+1]=g+.5;u[i*3+2]=b+.5});
 const c=await O.run({[O.inputNames[0]]:new ort.Tensor('uint8',u,[1,64,128,3])}),t=c[O.outputNames.find(n=>/plate/i.test(n))||O.outputNames[0]],n=AB.length,o=[];
 for(let i=0;i<t.data.length/n;i++)o.push(Array.from(t.data.subarray(i*n,i*n+n)));return o;
};
// Türk plakası kuralı: 01-81 + 1-3 harf (Q, W, X yok) + rakam (1 harfte 4-5, 2 harfte 3-4, 3 harfte 2-3)
const RK=[...'0123456789'],HF=[...'ABCDEFGHIJKLMNOPRSTUVYZ'];
const kural=P=>{
 const en=(a,l)=>l.reduce((m,c)=>{const p=a[AB.indexOf(c)];return p>m[1]?[c,p]:m},['',-1]),lg=x=>Math.log(Math.max(x,1e-6));
 const hm=P.map(a=>en(a,[...AB])),ham=hm.map(x=>x[0]).join('').replace(/_/g,''),hg=Math.min(...hm.map(x=>x[1]));let iyi=null;
 for(const [h,ds] of [[1,[4,5]],[2,[3,4]],[3,[2,3]]])for(const r of ds){
  const n=2+h+r;if(n>P.length)continue;let t='',s=0,g=1;
  for(let i=0;i<P.length;i++){const [c,p]=i<2?en(P[i],RK):i<2+h?en(P[i],HF):i<n?en(P[i],RK):['',P[i][AB.length-1]];t+=c;s+=lg(p);g=Math.min(g,p)}
  const il=Number(t.slice(0,2));if(il<1||il>81)continue;if(!iyi||s>iyi.s)iyi={t,s,g,yaz:t.slice(0,2)+' '+t.slice(2,2+h)+' '+t.slice(2+h)}}
 // Türk plakası düzenine hiç uymuyor ama yazı net okunuyorsa yabancı plakadır: olduğu gibi verilir
 if(ham.length>4&&/\d/.test(ham)&&hg>=.6&&(!iyi||iyi.g<.3))return {ham,hg,t:ham,g:hg,yaz:ham,yabanci:true};
 // Türk plakası düzenine hiç uymuyor ama yazı net okunuyorsa yabancı plakadır: olduğu gibi verilir
 if(ham.length>4&&/\d/.test(ham)&&hg>=.6&&(!iyi||iyi.g<.3))return {ham,hg,t:ham,g:hg,yaz:ham,yabanci:true};
 return {ham,hg,t:iyi?iyi.t:'',g:iyi?iyi.g:0,yaz:iyi?iyi.yaz:''};
};
const plaka=async(d,W,H)=>{
 const L=await bul(d,W,H);if(!L.length)return null;
 const k=L[0],P1=await yazi(d,W,H,k,0),P2=await yazi(d,W,H,k,.04),r=kural(P1.map((a,i)=>a.map((v,j)=>(v+P2[i][j])/2)));
 return {kutu:k,ayni:kural(P1).t===kural(P2).t,...r};
};
const kod=async(d,W,H)=>(await ZXingWASM.readBarcodes(new ImageData(d,W,H),{formats:['QRCode'],tryHarder:true,tryRotate:true,tryInvert:false,tryDownscale:true,maxNumberOfSymbols:4})).filter(x=>x.isValid!==false&&x.text).map(x=>x.text);
self.onmessage=async e=>{
 const m=e.data;
 try{
  if(m.is==='kur'){await (m.tur==='plaka'?kurPlaka():kurKod());postMessage({is:'hazir',tur:m.tur});return}
  const d=new Uint8ClampedArray(m.d);postMessage({is:'sonuc',no:m.no,r:m.is==='plaka'?await plaka(d,m.w,m.h):await kod(d,m.w,m.h)});
 }catch(x){postMessage({is:'hata',no:m.no,kur:m.is==='kur',e:String(x&&x.message||x).slice(0,200)})}
};
