// Vardiya Seçimi'nde "Amire Mail Gönder"e basılan görevlendirme formlarını gönderir (GitHub Actions, 5 dakikada bir).
// Uygulama isteği vardiyaPlan/<gün> belgesine yazar (mail.sXX.durum='sirada', mailBekliyor=true); bu betik formu
// uygulamadaki çizim koduyla (F496 + GF blokları) PDF yapar, uygulamanın mailinden amire gönderir ve durumu 'gonderildi' yapar.
// Deneme sürümünün istekleri (deneme/veri/...) sadece yönetim adresine gider.
// Kişisel bilgi kayda (log) yazılmaz: depo herkese açık olduğu için sadece sayılar yazılır.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const E=process.env;
const KOK=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const PROJE='vem-guvenlik';
const KONTROL=E.KONTROL==='1'; // sadece bekleyen var mı bak (paket kurmadan)
const KURU=E.KURU==='1';       // yerel deneme: Firebase'e bağlanma, mail atma; PLAN_DOSYA'daki planı PDF yap
const AMIR='bosbguvenlik.amir@vemilac.com';
const YONETIM='vemguvenlik.yonetim@gmail.com';
const GONDEREN=E.MAIL_KULLANICI||YONETIM;
const ALICI_ELLE=(E.ALICI||'').trim();
const KAYNAKLAR=E.KAYNAK==='canli'?['']:E.KAYNAK==='deneme'?['deneme/veri/']:['','deneme/veri/'];
const iki=n=>String(n).padStart(2,'0');
const log=(...a)=>console.log('['+new Date().toISOString().slice(11,19)+']',...a);
const dur=m=>{console.error('HATA: '+m);process.exit(1)};
const SAAT={'08':[8,16],'16':[16,0],'00':[0,8]};
const NOKTA=[['AM','Vardiya Amiri'],['A','A Kapı'],['B','B Kapı'],['C','C Kapı'],['D','D Kapı'],['G1','Gözcü-1'],['G2','Gözcü-2']];

const kaynakBul=()=>{
 for(const d of ['','test']){
  const h=path.join(KOK,d,'index.html');
  if(!fs.existsSync(h))continue;
  const s=fs.readFileSync(h,'utf8');
  const f=s.match(/\/\*F496-BASLA\*\/([\s\S]*?)\/\*F496-BITIS\*\//),g=s.match(/\/\*GF-BASLA\*\/([\s\S]*?)\/\*GF-BITIS\*\//),k=s.match(/apiKey:"([^"]+)"/);
  const ru=path.join(KOK,d,'form-gorev-ust.png'),ra=path.join(KOK,d,'form-gorev-alt.png');
  if(!f||!g||!k||!fs.existsSync(ru)||!fs.existsSync(ra))continue;
  return {blok:f[1]+'\n'+g[1],apiKey:k[1],ust:fs.readFileSync(ru).toString('base64'),alt:fs.readFileSync(ra).toString('base64'),yer:d||'canlı'};
 }
 dur('Görevlendirme formu çizim kodu bulunamadı');
};

// Firestore REST
const cevir=v=>{
 if(!v||typeof v!=='object')return null;
 if('stringValue' in v)return v.stringValue;
 if('integerValue' in v)return Number(v.integerValue);
 if('doubleValue' in v)return v.doubleValue;
 if('booleanValue' in v)return v.booleanValue;
 if('nullValue' in v)return null;
 if('timestampValue' in v)return v.timestampValue;
 if('arrayValue' in v)return (v.arrayValue.values||[]).map(cevir);
 if('mapValue' in v)return nesne(v.mapValue.fields||{});
 return null;
};
const nesne=f=>Object.fromEntries(Object.entries(f).map(([k,v])=>[k,cevir(v)]));
const deger=v=>typeof v==='number'?{integerValue:String(Math.round(v))}:typeof v==='boolean'?{booleanValue:v}:v&&typeof v==='object'?{mapValue:{fields:Object.fromEntries(Object.entries(v).map(([k,x])=>[k,deger(x)]))}}:{stringValue:String(v??'')};
const BAS={Referer:'https://vemguvenlik.github.io/vem-guvenlik/'};
const girisYap=async apiKey=>{
 if(!E.RAPOR_SIFRE)dur('RAPOR_SIFRE tanımlı değil (GitHub > Settings > Secrets)');
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{...BAS,'Content-Type':'application/json'},body:JSON.stringify({email:E.RAPOR_EPOSTA||'vemguvenlik.yonetim+rapor@gmail.com',password:E.RAPOR_SIFRE,returnSecureToken:true})});
 const j=await r.json().catch(()=>({}));
 if(!r.ok||!j.idToken)dur('Firebase girişi olmadı: '+((j.error&&j.error.message)||r.status));
 return j.idToken;
};
const KOKURL='https://firestore.googleapis.com/v1/projects/'+PROJE+'/databases/(default)/documents';
const bekleyenler=async(tok,pre)=>{
 const r=await fetch(KOKURL+(pre?'/'+pre.replace(/\/$/,''):'')+':runQuery',{method:'POST',headers:{...BAS,Authorization:'Bearer '+tok,'Content-Type':'application/json'},
  body:JSON.stringify({structuredQuery:{from:[{collectionId:'vardiyaPlan'}],where:{fieldFilter:{field:{fieldPath:'mailBekliyor'},op:'EQUAL',value:{booleanValue:true}}},limit:20}})});
 if(!r.ok)dur('Bekleyen istekler okunamadı ('+r.status+')');
 const j=await r.json();
 return j.filter(x=>x.document).map(x=>({ad:x.document.name,gun:x.document.name.split('/').pop(),guncel:x.document.updateTime,v:nesne(x.document.fields||{})}));
};
const belgeOku=async(tok,ad)=>{
 const r=await fetch('https://firestore.googleapis.com/v1/'+ad,{headers:{...BAS,Authorization:'Bearer '+tok}});
 if(!r.ok)return null;const j=await r.json();return {ad,gun:ad.split('/').pop(),guncel:j.updateTime,v:nesne(j.fields||{})};
};
// Sadece mail durumunu yazar. Belge bu arada değiştiyse (ön koşul tutmazsa) 'catisma', başka hata 'hata' döner.
const durumYaz=async(tok,b,mail,bekliyor)=>{
 const q=Object.keys(mail).map(k=>'updateMask.fieldPaths=mail.'+k).join('&')+'&updateMask.fieldPaths=mailBekliyor&currentDocument.updateTime='+encodeURIComponent(b.guncel);
 const r=await fetch('https://firestore.googleapis.com/v1/'+b.ad+'?'+q,{method:'PATCH',headers:{...BAS,Authorization:'Bearer '+tok,'Content-Type':'application/json'},
  body:JSON.stringify({fields:{mail:deger(mail),mailBekliyor:{booleanValue:bekliyor}}})});
 if(r.ok){const j=await r.json().catch(()=>({}));return {ok:true,guncel:j.updateTime}}
 if(r.status===400||r.status===409||r.status===412)return {catisma:true};
 log('Uyarı: durum yazılamadı ('+r.status+')');return {hata:true};
};
// Uygulamanın deneme sürümüne örnek bir istek koyar (uçtan uca deneme için; sadece deneme verisi)
const ornekIstek=async tok=>{
 const ad='projects/'+PROJE+'/databases/(default)/documents/deneme/veri/vardiyaPlan/2030-01-01';
 const v={s08:{AM:['Örnek Amir'],A:['Örnek Kişi 1','Örnek Kişi 2'],B:['Örnek Kişi 3'],C:[],D:[],G1:['Örnek Kişi 4'],G2:[]},mail:{s08:{durum:'sirada',t:Date.now(),isteyen:'Otomatik Deneme'}},mailBekliyor:true,t:Date.now()};
 const f=Object.fromEntries(Object.entries(v).map(([k,x])=>[k,k==='s08'?{mapValue:{fields:Object.fromEntries(Object.entries(x).map(([n,l])=>[n,{arrayValue:{values:l.map(a=>({stringValue:a}))}}]))}}:deger(x)]));
 const r=await fetch('https://firestore.googleapis.com/v1/'+ad,{method:'PATCH',headers:{...BAS,Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:JSON.stringify({fields:f})});
 log('Örnek deneme isteği:',r.ok?'kondu':'konamadı ('+r.status+')');
};

// Uygulamadaki çizim kodunu Chrome'da çalıştırıp PDF üret
let tarayici=null,sayfa=null;
const pdfUret=async(src,d,g,k)=>{
 if(!sayfa){
  let chromium;
  try{({chromium}=await import(E.PW_MODUL||'playwright-core'))}catch(e){dur('playwright-core yüklenemedi')}
  tarayici=await chromium.launch({executablePath:E.CHROME||'/usr/bin/google-chrome',args:['--no-sandbox']});
  sayfa=await tarayici.newPage();
  await sayfa.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  await sayfa.addScriptTag({content:src.blok+';window.F496=F496;window.GF=GF;'});
 }
 return await sayfa.evaluate(async([d,g,k,ust,alt])=>{
  const yuk=async b=>{const im=new Image();im.src='data:image/png;base64,'+b;await im.decode();return im};
  const sf=await GF.uret(d,g,k,{ust:await yuk(ust),alt:await yuk(alt)});
  const pdf=F496.pdf(sf,'Guvenlik Gunluk Gorevlendirme Formu '+F496.tarih(g));
  let s='';for(let i=0;i<pdf.length;i+=8192)s+=String.fromCharCode.apply(null,pdf.subarray(i,i+8192));
  return {ad:GF.dosyaAdi(g,k),b64:btoa(s)};
 },[d,g,k,src.ust,src.alt]);
};

const ayAdi=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
const gunAdi=['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];
const uzunTarih=g=>{const [y,m,d]=g.split('-').map(Number);return d+' '+ayAdi[m-1]+' '+y+' '+gunAdi[new Date(y,m-1,d).getDay()]};
const noktali=g=>{const [y,m,d]=g.split('-');return d+'.'+m+'.'+y};
const aralik=k=>iki(SAAT[k][0])+':00 – '+iki(SAAT[k][1])+':00';
const vardiya=(v,k)=>{const s=v['s'+k]&&typeof v['s'+k]==='object'?v['s'+k]:{};return Object.fromEntries(NOKTA.map(([n])=>[n,Array.isArray(s[n])?s[n].filter(Boolean):[]]))};

const main=async()=>{
 const src=kaynakBul();
 if(KURU){
  const plan=JSON.parse(fs.readFileSync(E.PLAN_DOSYA,'utf8'));const g=E.GUN,k=E.KOD||'08';
  const p=await pdfUret(src,vardiya(plan,k),g,k);const c=E.CIKTI||'cikti';fs.mkdirSync(c,{recursive:true});
  fs.writeFileSync(path.join(c,p.ad),Buffer.from(p.b64,'base64'));log('KURU:',p.ad,'yazıldı');await tarayici?.close();return;
 }
 const tok=await girisYap(src.apiKey);
 if(E.ORNEK_ISTEK==='true'&&KONTROL)await ornekIstek(tok);
 const liste=[];for(const pre of KAYNAKLAR)for(const b of await bekleyenler(tok,pre))liste.push({...b,pre});
 const say=liste.reduce((a,b)=>a+Object.values(b.v.mail||{}).filter(m=>m&&m.durum==='sirada').length,0);
 if(KONTROL){
  log('Bekleyen görevlendirme formu:',say);
  if(E.GITHUB_OUTPUT)fs.appendFileSync(E.GITHUB_OUTPUT,'bekleyen='+say+'\n');
  return;
 }
 log('Bekleyen görevlendirme formu:',say,'· form kodu:',src.yer);
 if(!say)return;
 if(!E.MAIL_SIFRE)dur('MAIL_SIFRE tanımlı değil (GitHub > Settings > Secrets)');
 let nodemailer;try{nodemailer=(await import('nodemailer')).default}catch(e){dur('nodemailer yüklenemedi')}
 const tr=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:GONDEREN,pass:E.MAIL_SIFRE.replace(/\s+/g,'')}});
 let giden=0,hata=0;
 try{
  for(const b0 of liste){
   const deneme=!!b0.pre;
   // 1) Önce istekleri "gonderiliyor" diye işaretle (sahiplen). İşaret yazılamazsa hiç gönderme: aynı mail tekrar tekrar gitmesin.
   let b=b0,al={},guncel=null;
   for(let tur=0;tur<3&&b;tur++){
    al={};for(const [an,m] of Object.entries(b.v.mail||{}))if(m&&m.durum==='sirada'&&/^s(08|16|00)$/.test(an))al[an]={...m,durum:'gonderiliyor'};
    if(!Object.keys(al).length)break;
    const r=await durumYaz(tok,b,al,false);
    if(r.ok){guncel=r.guncel;break}
    al={};if(r.hata)break;
    b=await belgeOku(tok,b0.ad);
   }
   if(!guncel||!Object.keys(al).length)continue;
   // 2) Formları hazırla ve gönder
   const sonuc={};
   for(const [an,m] of Object.entries(al)){
    const k=an.slice(1),g=b0.gun,d=vardiya(b.v,k);
    if(!Object.values(d).some(l=>l.length)){sonuc[an]={...m,durum:'hata',gt:Date.now()};hata++;continue}
    const p=await pdfUret(src,d,g,k);
    const satirlar=NOKTA.map(([n,ad])=>ad+': '+(d[n].length?d[n].join(', '):'—')).join('\n');
    const konu=(deneme?'[DENEME] ':'')+'Güvenlik Günlük Görevlendirme Formu – '+noktali(g)+' '+aralik(k).replace(' – ','-');
    const govde=(deneme?'[DENEME KAYITLARI – gerçek değil]\n\n':'')+'Merhaba,\n\n'+uzunTarih(g)+' '+aralik(k)+' vardiyasının Güvenlik Günlük Görevlendirme Formu ektedir.\n\n'+satirlar+'\n\n'+(m.isteyen?'Gönderen: '+m.isteyen+'\n':'')+'Vem İlaç Güvenlik uygulamasından gönderilmiştir.';
    const alici=ALICI_ELLE||(deneme?YONETIM:AMIR),kopya=(ALICI_ELLE||deneme)?undefined:YONETIM;
    try{
     await tr.sendMail({from:{name:'Vem İlaç Güvenlik',address:GONDEREN},to:alici,cc:kopya,subject:konu,text:govde,attachments:[{filename:p.ad,content:Buffer.from(p.b64,'base64'),contentType:'application/pdf'}]});
     sonuc[an]={...m,durum:'gonderildi',gt:Date.now()};giden++;
    }catch(e){log('Mail gönderilemedi: '+((e&&e.code)||''));sonuc[an]={...m,durum:'hata',gt:Date.now()};hata++}
   }
   // 3) Sonucu yaz. Bu arada yeni istek geldiyse (durum tekrar 'sirada') ona dokunma, sonraki turda gider.
   b={...b,guncel};
   for(let tur=0;tur<4&&b;tur++){
    const yaz={};for(const [an,r] of Object.entries(sonuc)){const s=b.v.mail&&b.v.mail[an];if(!s||(s.durum==='gonderiliyor'&&s.t===r.t)||tur===0)yaz[an]=r}
    if(!Object.keys(yaz).length)break;
    const kalan=Object.entries(b.v.mail||{}).some(([an,m])=>m&&m.durum==='sirada'&&!yaz[an]);
    const r=await durumYaz(tok,b,yaz,kalan);
    if(r.ok||r.hata)break;
    b=await belgeOku(tok,b0.ad);
   }
  }
 }finally{if(tarayici)await tarayici.close()}
 log('Gönderilen:',giden,'· hata:',hata);
};
main().catch(e=>dur((e&&e.message)||String(e)));
