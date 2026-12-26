// Geçici şifre istekleri (Kullanıcılar › "Geçici Şifre Ver"): yönetici ya da şifre yetkili amir sifreIstek/{uid} belgesine
// {sifre, durum:'sirada', isteyenUid, isteyen, hedef, t} yazar. Bu betik (GitHub Actions, 5 dakikada bir) isteği doğrular,
// şifreyi Firebase hesabına tanımlar, kişiden ilk girişte kendi şifresini belirlemesini ister ve düz şifreyi belgeden siler.
// KONTROL=1: sadece bekleyen istek sayısını yazar (rapor hesabıyla, paket kurmadan).
// SIFRE_DENEME=true: geçici bir test hesabı açıp şifre tanımlamayı ve girişi dener, sonra hesabı siler (kimsenin şifresine dokunmaz).
// Depo herkese açık: kayda (log) isim, kullanıcı adı ya da şifre yazılmaz, sadece sayılar.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const E=process.env;
const KOK=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const PROJE='vem-guvenlik';
const YONETICI_EPOSTALAR=['berkan@vemguvenlik.com','berkan@vemguvenlik.app'];
const RAPOR_EPOSTA=E.RAPOR_EPOSTA||'vemguvenlik.yonetim+rapor@gmail.com';
const log=(...a)=>console.log('['+new Date().toISOString().slice(11,19)+']',...a);
const dur=m=>{console.error('HATA: '+m);process.exit(1)};
const cikti=(k,v)=>{if(E.GITHUB_OUTPUT)fs.appendFileSync(E.GITHUB_OUTPUT,k+'='+v+'\n')};
const apiKeyBul=()=>{for(const d of ['','test']){const h=path.join(KOK,d,'index.html');if(!fs.existsSync(h))continue;const k=fs.readFileSync(h,'utf8').match(/apiKey:"([^"]+)"/);if(k)return k[1]}dur('apiKey bulunamadı')};
const BAS={Referer:'https://vemguvenlik.github.io/vem-guvenlik/'};
const sifreGiris=async(apiKey,email,password)=>{
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{...BAS,'Content-Type':'application/json'},body:JSON.stringify({email,password,returnSecureToken:true})});
 const j=await r.json().catch(()=>({}));return r.ok&&j.idToken?j.idToken:null;
};

// ---------- 1) Kontrol: bekleyen var mı (rapor hesabıyla REST) ----------
if(E.KONTROL==='1'){
 if(E.SIFRE_DENEME==='true'){log('Deneme isteniyor');cikti('sifre','deneme');process.exit(0)}
 if(/^[0-9a-f]{8,64}$/.test(E.TESHIS||'')){log('Hesap kontrolü isteniyor');cikti('sifre','teshis');process.exit(0)}
 if(!E.RAPOR_SIFRE){log('RAPOR_SIFRE yok, atlanıyor');cikti('sifre','0');process.exit(0)}
 const apiKey=apiKeyBul();
 const tok=await sifreGiris(apiKey,RAPOR_EPOSTA,E.RAPOR_SIFRE);
 if(!tok){log('Rapor hesabıyla girilemedi');cikti('sifre','0');process.exit(1)}
 const r=await fetch('https://firestore.googleapis.com/v1/projects/'+PROJE+'/databases/(default)/documents:runQuery',{method:'POST',headers:{...BAS,Authorization:'Bearer '+tok,'Content-Type':'application/json'},
  body:JSON.stringify({structuredQuery:{from:[{collectionId:'sifreIstek'}],where:{fieldFilter:{field:{fieldPath:'durum'},op:'IN',value:{arrayValue:{values:[{stringValue:'sirada'},{stringValue:'isleniyor'}]}}}},limit:20}})});
 if(!r.ok){log('Şifre istekleri okunamadı ('+r.status+')');cikti('sifre','0');process.exit(1)}
 const say=(await r.json()).filter(x=>x.document).length;
 log('Bekleyen şifre isteği: '+say);cikti('sifre',String(say));process.exit(0);
}

// ---------- 2) İşle: firebase-admin ile ----------
if(!E.FIREBASE_SA)dur('FIREBASE_SA tanımlı değil (GitHub > Settings > Secrets > Actions)');
let sa;try{sa=JSON.parse(E.FIREBASE_SA)}catch(e){dur('FIREBASE_SA geçerli bir JSON değil')}
if(sa.project_id!==PROJE)dur('Hizmet hesabı anahtarı bu projeye ait değil');
const {initializeApp,cert}=await import('firebase-admin/app');
const {getAuth}=await import('firebase-admin/auth');
const {getFirestore,FieldValue}=await import('firebase-admin/firestore');
initializeApp({credential:cert(sa)});
const auth=getAuth(),db=getFirestore();

if(E.SIFRE_DENEME==='true'){
 // Uçtan uca deneme: geçici hesap aç → şifre tanımla → o şifreyle gir → hesabı sil
 const apiKey=apiKeyBul(),email='vemguvenlik.yonetim+sifredeneme@gmail.com';
 const rast=()=>'t'+Math.random().toString(36).slice(2,10)+Date.now().toString(36);
 let u;try{u=await auth.getUserByEmail(email)}catch(e){u=await auth.createUser({email,password:rast(),disabled:false})}
 try{
  const yeni='vem'+String(1000+Math.floor(Math.random()*9000));
  await auth.updateUser(u.uid,{password:yeni});
  const giris=await sifreGiris(apiKey,email,yeni);
  log('Şifre tanımlama: '+(giris?'BAŞARILI (yeni şifreyle giriş yapıldı)':'BAŞARISIZ'));
  const q=await db.collection('sifreIstek').limit(1).get();log('Veritabanı erişimi: tamam ('+q.size+' örnek)');
  if(!giris)process.exitCode=1;
 }finally{await auth.deleteUser(u.uid).catch(()=>{});log('Deneme hesabı silindi')}
 process.exit(process.exitCode||0);
}

// Hesap kontrolü: kullanıcı adının sha256 özetiyle (ilk 8+ hane) eşleşen hesabın durumunu yazar; kayda isim/kullanıcı adı yazılmaz
if(/^[0-9a-f]{8,64}$/.test(E.TESHIS||'')){
 const {createHash}=await import('node:crypto');
 const q=await db.collection('kullanicilar').get();
 const zs=t=>t?new Date(t).toLocaleString('tr-TR',{timeZone:'Europe/Istanbul'}):'-';
 for(const d of q.docs){
  const h=d.data();if(!createHash('sha256').update(String(h.kad||'')).digest('hex').startsWith(E.TESHIS))continue;
  const u=await auth.getUser(d.id).catch(()=>null);
  const si=(await db.doc('sifreIstek/'+d.id).get()).data()||null;
  log('Hesap: aktif='+h.aktif+' · sifreDegismeli='+h.sifreDegismeli);
  log('Giriş: son giriş '+zs(u&&u.metadata.lastSignInTime)+' · son yenileme '+zs(u&&u.metadata.lastRefreshTime)+' · oturum geçerlilik başı '+zs(u&&u.tokensValidAfterTime)+' · kapalı='+(u&&u.disabled));
  log('Geçici şifre isteği: '+(si?('durum='+si.durum+' · istek '+zs(si.t)+' · tanımlandı '+zs(si.bitis)+(si.hata?' · hata='+si.hata:'')):'yok'));
 }
 process.exit(0);
}
const yonUid=new Set();
for(const e of YONETICI_EPOSTALAR){try{yonUid.add((await auth.getUserByEmail(e)).uid)}catch(x){}}
const q=await db.collection('sifreIstek').where('durum','in',['sirada','isleniyor']).limit(20).get();
log('Bekleyen: '+q.size);
let tamam=0,hata=0,atla=0;
const bitir=async(ref,veri)=>{await ref.update({...veri,sifre:FieldValue.delete(),bitis:Date.now()})};
for(const d of q.docs){
 const ref=d.ref,uid=d.id;
 // Talebi üstlen: başka bir çalışma aynı isteği işlemesin; bu arada yeni istek yazıldıysa ona dokunma
 let x;
 try{
  x=await db.runTransaction(async tr=>{
   const s=await tr.get(ref);if(!s.exists)return null;const v=s.data();
   if(v.durum==='isleniyor'&&Date.now()-(Number(v.islemT)||0)<10*60000)return null; // başka çalışma işliyor
   if(v.durum!=='sirada'&&v.durum!=='isleniyor')return null;
   tr.update(ref,{durum:'isleniyor',islemT:Date.now()});return v;
  });
 }catch(e){atla++;continue}
 if(!x){atla++;continue}
 const red=async m=>{hata++;await bitir(ref,{durum:'hata',hata:m}).catch(()=>{})};
 try{
  const sifre=String(x.sifre||'');
  if(sifre.length<6||sifre.length>64){await red('geçersiz şifre');continue}
  const [hedefS,isteyenS]=await Promise.all([db.doc('kullanicilar/'+uid).get(),x.isteyenUid?db.doc('kullanicilar/'+x.isteyenUid).get():null]);
  const hedef=hedefS.exists?hedefS.data():null;
  if(!hedef||hedef.aktif!==true||hedef.kad==='rapor'){await red('hesap bulunamadı ya da kapalı');continue}
  const yon=yonUid.has(x.isteyenUid);
  const isteyen=isteyenS&&isteyenS.exists?isteyenS.data():null;
  const amir=!!isteyen&&isteyen.aktif===true&&isteyen.sifreYetki===true;
  if(!yon&&!amir){await red('isteyenin yetkisi yok');continue}
  if(x.isteyenUid===uid){await red('kendi şifresi buradan değiştirilemez');continue}
  if(!yon&&hedef.sifreYetki===true){await red('bu hesabın şifresini sadece yönetici değiştirebilir');continue}
  await auth.updateUser(uid,{password:sifre});
  await db.doc('kullanicilar/'+uid).update({sifreDegismeli:true});
  // Bu arada yeni bir istek yazıldıysa (şifre değiştiyse) onu silme; sıradaki çalışma işler
  const son=await ref.get();
  if(son.exists&&son.data().sifre===sifre)await bitir(ref,{durum:'tamam',hata:FieldValue.delete()});
  tamam++;
 }catch(e){log('Hata: '+((e&&e.code)||'bilinmeyen'));await red('sunucu hatası, tekrar dene')}
}
log('Tanımlanan: '+tamam+' · hata: '+hata+' · atlanan: '+atla);
