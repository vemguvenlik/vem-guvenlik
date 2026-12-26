// 1 saat işlem yapmayan oturumları kapatır (herkes için).
// Uygulama, giriş yapmış kişinin son işlem zamanını vardiya/durum belgesinde {ad:{on,t,s}} olarak en fazla 5 dakikada bir yazar.
// Bu betik (GitHub Actions, her dakika) on:true olup son işlemi (s, yoksa t) 66 dakikadan eski olanları {on:false, neden:'bosta'} yapar;
// telefon açıldığında uygulama bunu görür ve hesabı kapatır. 66 dk = 60 dk kural + 5 dk yazma aralığı + 1 dk pay; telefonun kendisi tam 60 dk'da kapatır.
// Sadece s alanı olan kayıtlara dokunulur: henüz güncellenmemiş (eski sürüm) telefonlar s yazmadığı için yanlışlıkla çıkarılmaz.
// KONTROL=1: rapor hesabıyla (REST, paket kurmadan) kapatılacak oturum sayısını yazar.
// BOSTA_DENEME=true: deneme sürümünün verisine sahte, eski bir oturum koyup kapatmayı dener, sonra siler (gerçek kişilere dokunmaz).
// Depo herkese açık: kayda (log) isim yazılmaz, sadece sayılar.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const E=process.env;
const KOK=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const PROJE='vem-guvenlik';
const RAPOR_EPOSTA=E.RAPOR_EPOSTA||'vemguvenlik.yonetim+rapor@gmail.com';
const SURE=66*60e3;
const BELGELER=['vardiya/durum','deneme/veri/vardiya/durum'];
const DENEME_AD='Deneme Boşta Oturum';
const log=(...a)=>console.log('['+new Date().toISOString().slice(11,19)+']',...a);
const dur=m=>{console.error('HATA: '+m);process.exit(1)};
const cikti=(k,v)=>{if(E.GITHUB_OUTPUT)fs.appendFileSync(E.GITHUB_OUTPUT,k+'='+v+'\n')};
const apiKeyBul=()=>{for(const d of ['','test']){const h=path.join(KOK,d,'index.html');if(!fs.existsSync(h))continue;const k=fs.readFileSync(h,'utf8').match(/apiKey:"([^"]+)"/);if(k)return k[1]}dur('apiKey bulunamadı')};
const BAS={Referer:'https://vemguvenlik.github.io/vem-guvenlik/'};
const sifreGiris=async(apiKey,email,password)=>{
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{...BAS,'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
 const j=await r.json().catch(()=>({}));return r.ok&&j.idToken?j.idToken:null;
};
const sayi=v=>{const x=Number(v);return Number.isFinite(x)?x:0};
// {ad:{on,t,s}} → kapatılacak adlar
const bayatlar=(veri,simdi)=>Object.entries(veri||{}).filter(([,v])=>v&&v.on===true&&typeof v.s==='number'&&simdi-Math.max(sayi(v.t),sayi(v.s))>SURE).map(([a])=>a);

// ---------- 1) Kontrol (rapor hesabıyla REST) ----------
if(E.KONTROL==='1'){
 if(E.BOSTA_DENEME==='true'){log('Deneme isteniyor');cikti('bosta','deneme');process.exit(0)}
 if(!E.RAPOR_SIFRE){log('RAPOR_SIFRE yok, atlanıyor');cikti('bosta','0');process.exit(0)}
 const tok=await sifreGiris(apiKeyBul(),RAPOR_EPOSTA,E.RAPOR_SIFRE);
 if(!tok){log('Rapor hesabıyla girilemedi');cikti('bosta','0');process.exit(1)}
 const deger=f=>{if(!f)return undefined;if('booleanValue' in f)return f.booleanValue;if('integerValue' in f)return Number(f.integerValue);if('doubleValue' in f)return Number(f.doubleValue);if('stringValue' in f)return f.stringValue;if('mapValue' in f){const o={};for(const [k,v] of Object.entries(f.mapValue.fields||{}))o[k]=deger(v);return o}return undefined};
 let top=0;
 for(const b of BELGELER){
  const r=await fetch('https://firestore.googleapis.com/v1/projects/'+PROJE+'/databases/(default)/documents/'+b,{headers:{...BAS,Authorization:'Bearer '+tok}});
  if(r.status===404)continue;
  if(!r.ok){log('Vardiya durumu okunamadı ('+r.status+')');cikti('bosta','0');process.exit(1)}
  const j=await r.json(),v={};for(const [k,f] of Object.entries(j.fields||{}))v[k]=deger(f);
  top+=bayatlar(v,Date.now()).length;
 }
 log('Kapatılacak boşta oturum: '+top);cikti('bosta',String(top));process.exit(0);
}

// ---------- 2) Kapat (firebase-admin) ----------
if(!E.FIREBASE_SA)dur('FIREBASE_SA tanımlı değil');
let sa;try{sa=JSON.parse(E.FIREBASE_SA)}catch(e){dur('FIREBASE_SA geçerli bir JSON değil')}
if(sa.project_id!==PROJE)dur('Hizmet hesabı anahtarı bu projeye ait değil');
const {initializeApp,cert,getApps}=await import('firebase-admin/app');
const {getFirestore,FieldPath}=await import('firebase-admin/firestore');
if(!getApps().length)initializeApp({credential:cert(sa)});
const db=getFirestore();

const kapat=async yol=>{
 const ref=db.doc(yol);
 return db.runTransaction(async tx=>{
  const sn=await tx.get(ref);if(!sn.exists)return [];
  const simdi=Date.now(),l=bayatlar(sn.data(),simdi);
  if(!l.length)return [];
  const g=[];for(const a of l){g.push(new FieldPath(a,'on'),false,new FieldPath(a,'t'),simdi,new FieldPath(a,'neden'),'bosta')}
  tx.update(ref,...g);
  return l;
 });
};
const hareketYaz=async(yol,adlar)=>{
 const kok=yol.startsWith('deneme/')?'deneme/veri/':'';
 for(const a of adlar){try{await db.collection(kok+'hareketler').add({kim:a,kimPoz:'',metin:'1 saat işlem yapmadığı için sistem tarafından çıkış yapıldı',t:Date.now(),sistem:true})}catch(e){}}
};

if(E.BOSTA_DENEME==='true'){
 const yol='deneme/veri/vardiya/durum',ref=db.doc(yol),eski=Date.now()-2*36e5;
 await ref.set({[DENEME_AD]:{on:true,t:eski,s:eski+60e3}},{merge:true});
 const l=await kapat(yol);
 const v=((await ref.get()).data()||{})[DENEME_AD]||{};
 const ok=l.includes(DENEME_AD)&&v.on===false&&v.neden==='bosta';
 log('Boşta oturum kapatma denemesi: '+(ok?'BAŞARILI':'BAŞARISIZ')+' (kapatılan: '+l.length+')');
 // taze bir oturuma dokunulmamalı
 const taze=Date.now();await ref.set({[DENEME_AD]:{on:true,t:taze-3*36e5,s:taze-5*60e3,neden:''}},{merge:true});
 const l2=await kapat(yol);const v2=((await ref.get()).data()||{})[DENEME_AD]||{};
 const ok2=!l2.includes(DENEME_AD)&&v2.on===true;
 log('Aktif oturuma dokunulmadı: '+(ok2?'EVET':'HAYIR'));
 await ref.update(new FieldPath(DENEME_AD),(await import('firebase-admin/firestore')).FieldValue.delete());
 log('Deneme kaydı silindi');
 process.exit(ok&&ok2?0:1);
}

let top=0;
for(const yol of BELGELER){
 try{const l=await kapat(yol);if(l.length){top+=l.length;await hareketYaz(yol,l)}}catch(e){log('Hata: '+(e&&e.code||'bilinmiyor'))}
}
log('Kapatılan boşta oturum: '+top);
