// Her akşam 21:00'da (GitHub Actions) çalışır: günün taşeron giriş-çıkış kayıtlarını Firebase'den okur,
// FORM.01496'yı uygulamadaki çizimle aynı şekilde doldurur (A Kapı ve B Kapı ayrı PDF) ve mail atar.
// Kişisel bilgi kayda (log) yazılmaz: depo herkese açık olduğu için sadece sayılar yazılır.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const E=process.env;
const KOK=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const PROJE='vem-guvenlik';
const DENEME=E.KAYNAK==='deneme';
const PRE=DENEME?'deneme/veri/':'';
const KURU=E.KURU==='1'; // yerel deneme: Firebase'e bağlanma, mail atma, PDF'leri klasöre yaz
const iki=n=>String(n).padStart(2,'0');
const bugunAnahtar=()=>{const d=new Date();return d.getFullYear()+'-'+iki(d.getMonth()+1)+'-'+iki(d.getDate())};
const GUN=/^\d{4}-\d{2}-\d{2}$/.test(E.GUN||'')?E.GUN:bugunAnahtar();
const BUGUN=bugunAnahtar();
const ZORLA=E.ZORLA==='true';
const ALICI=(E.ALICI||'').trim()||'bosbguvenlik.amir@vemilac.com';
const KOPYA=E.KOPYA===undefined||E.KOPYA===''?'vemguvenlik.yonetim@gmail.com':E.KOPYA.trim();
const GONDEREN=E.MAIL_KULLANICI||'vemguvenlik.yonetim@gmail.com';
const log=(...a)=>console.log('['+new Date().toISOString().slice(11,19)+']',...a);
const dur=m=>{console.error('HATA: '+m);process.exit(1)};

// Uygulama dosyasından form çizim bloğunu ve Firebase ayarını al (önce canlı, yoksa test sürümü)
const kaynakBul=()=>{
 for(const d of ['','test']){
  const h=path.join(KOK,d,'index.html'),r=path.join(KOK,d,'form-01496.jpg');
  if(!fs.existsSync(h)||!fs.existsSync(r))continue;
  const s=fs.readFileSync(h,'utf8'),m=s.match(/\/\*F496-BASLA\*\/([\s\S]*?)\/\*F496-BITIS\*\//),k=s.match(/apiKey:"([^"]+)"/);
  if(m&&k)return {blok:m[1],apiKey:k[1],resim:fs.readFileSync(r),yer:d||'canlı'};
 }
 dur('Form çizim kodu bulunamadı');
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
const BAS={Referer:'https://vemguvenlik.github.io/vem-guvenlik/'};
const girisYap=async apiKey=>{
 if(!E.RAPOR_SIFRE)dur('RAPOR_SIFRE tanımlı değil (GitHub > Settings > Secrets)');
 const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{...BAS,'Content-Type':'application/json'},body:JSON.stringify({email:E.RAPOR_EPOSTA||'vemguvenlik.yonetim+rapor@gmail.com',password:E.RAPOR_SIFRE,returnSecureToken:true})});
 const j=await r.json().catch(()=>({}));
 if(!r.ok||!j.idToken)dur('Firebase girişi olmadı: '+((j.error&&j.error.message)||r.status));
 return j.idToken;
};
const URLB='https://firestore.googleapis.com/v1/projects/'+PROJE+'/databases/(default)/documents/';
const belgeOku=async(tok,yol)=>{
 const r=await fetch(URLB+yol,{headers:{...BAS,Authorization:'Bearer '+tok}});
 if(r.status===404)return null;
 if(!r.ok)dur('Okunamadı ('+r.status+'): '+yol.replace(/\/\d{4}-.*/,'/…'));
 const j=await r.json();return nesne(j.fields||{});
};
const belgeYaz=async(tok,yol,veri)=>{
 const f={};for(const [k,v] of Object.entries(veri))f[k]=typeof v==='number'?{integerValue:String(v)}:{stringValue:String(v)};
 const r=await fetch(URLB+yol,{method:'PATCH',headers:{...BAS,Authorization:'Bearer '+tok,'Content-Type':'application/json'},body:JSON.stringify({fields:f})});
 if(!r.ok)log('Uyarı: gönderim işareti yazılamadı ('+r.status+')');
};

// Uygulamadaki çizim kodunu Chrome'da çalıştırıp PDF üret
const pdfUret=async(kay,src)=>{
 let chromium;
 try{({chromium}=await import(E.PW_MODUL||'playwright-core'))}catch(e){dur('playwright-core yüklenemedi')}
 const b=await chromium.launch({executablePath:E.CHROME||'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{
  const p=await b.newPage();
  await p.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  await p.addScriptTag({content:src.blok+';window.F496=F496;'});
  return await p.evaluate(async([kay,gun,bugun,resim])=>{
   const im=new Image();im.src='data:image/jpeg;base64,'+resim;await im.decode();
   const out={};
   for(const k of ['b','a']){
    const sat=F496.satirlar(kay,gun,bugun,k);if(!sat.length)continue;
    const sf=await F496.uret(im,sat);const pdf=F496.pdf(sf,'Taseron Giris-Cikis '+(k==='a'?'A':'B')+' Kapi '+F496.tarih(gun));
    let s='';for(let i=0;i<pdf.length;i+=8192)s+=String.fromCharCode.apply(null,pdf.subarray(i,i+8192));
    out[k]={ad:F496.dosyaAdi(k,gun),kisi:sat.length,ic:sat.filter(r=>!r[7]).length,sayfa:sf.length,b64:btoa(s)};
   }
   return out;
  },[kay,GUN,BUGUN,src.resim.toString('base64')]);
 }finally{await b.close()}
};

const ayAdi=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
const gunAdi=['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];
const uzunTarih=g=>{const [y,m,d]=g.split('-').map(Number);return d+' '+ayAdi[m-1]+' '+y+' '+gunAdi[new Date(y,m-1,d).getDay()]};
const noktali=g=>{const [y,m,d]=g.split('-');return d+'.'+m+'.'+y};

const main=async()=>{
 const src=kaynakBul();
 log('Gün:',GUN,'· kaynak:',DENEME?'deneme':'canlı','· form kodu:',src.yer);
 let kay=[],tok=null;
 if(KURU){kay=JSON.parse(fs.readFileSync(E.KAYIT_DOSYA,'utf8'))}
 else{
  tok=await girisYap(src.apiKey);
  if(!ZORLA){const im=await belgeOku(tok,PRE+'raporMail/'+GUN);if(im&&im.t){log('Bu günün maili zaten gönderilmiş, çıkılıyor.');return}}
  const d=await belgeOku(tok,PRE+'giris/'+GUN);
  kay=d&&Array.isArray(d.kayitlar)?d.kayitlar:[];
 }
 const pdf=await pdfUret(kay,src);
 const ek=Object.values(pdf);
 log('Hazırlanan formlar:',ek.length?ek.map(x=>x.ad.replace(/^Taseron_Giris_Cikis_/,'')+' ('+x.kisi+' kişi, '+x.sayfa+' sayfa)').join(', '):'yok (bugün taşeron girişi yok)');
 const T=uzunTarih(GUN),N=noktali(GUN);
 const satir=k=>pdf[k]?'• '+(k==='a'?'A':'B')+' Kapı: '+pdf[k].kisi+' kişi ('+pdf[k].sayfa+' sayfa)'+(pdf[k].ic&&GUN===BUGUN?' – '+pdf[k].ic+' kişinin çıkış saati henüz yok':''):'• '+(k==='a'?'A':'B')+' Kapı: bugün taşeron girişi olmadı';
 const govde=(DENEME?'[DENEME KAYITLARI – gerçek değil]\n\n':'')+'Merhaba,\n\n'+T+' tarihli Taşeron Giriş-Çıkış Takip Formları (FORM.01496) ektedir.\n\n'+satir('b')+'\n'+satir('a')+'\n\nForm, saat '+new Date().toTimeString().slice(0,5)+' itibarıyla uygulamadaki kayıtlarla doldurulmuştur. Daha sonra yapılan düzeltmeler uygulamadaki "Çıktı Al" bölümünden güncel olarak alınabilir.\n\nVem İlaç Güvenlik uygulamasından otomatik gönderilmiştir.';
 const konu=(DENEME?'[DENEME] ':'')+'Taşeron Giriş-Çıkış Takip Formu – '+N;
 if(KURU){
  const k=E.CIKTI||'cikti';fs.mkdirSync(k,{recursive:true});
  ek.forEach(x=>fs.writeFileSync(path.join(k,x.ad),Buffer.from(x.b64,'base64')));
  fs.writeFileSync(path.join(k,'mail.txt'),'Kime: '+ALICI+'\nBilgi: '+KOPYA+'\nKonu: '+konu+'\n\n'+govde);
  log('KURU: dosyalar',k,'klasörüne yazıldı');return;
 }
 if(!E.MAIL_SIFRE)dur('MAIL_SIFRE tanımlı değil (GitHub > Settings > Secrets)');
 let nodemailer;try{nodemailer=(await import('nodemailer')).default}catch(e){dur('nodemailer yüklenemedi')}
 const tr=nodemailer.createTransport({host:'smtp.gmail.com',port:465,secure:true,auth:{user:GONDEREN,pass:E.MAIL_SIFRE.replace(/\s+/g,'')}});
 await tr.sendMail({from:{name:'Vem İlaç Güvenlik',address:GONDEREN},to:ALICI,cc:KOPYA||undefined,subject:konu,text:govde,
  attachments:ek.map(x=>({filename:x.ad,content:Buffer.from(x.b64,'base64'),contentType:'application/pdf'}))})
  .catch(e=>dur('Mail gönderilemedi: '+((e&&e.code)||'')+' '+((e&&e.response)||e&&e.message||'').toString().slice(0,160)));
 log('Mail gönderildi ('+ek.length+' ek).');
 if(!(E.ALICI||'').trim())await belgeYaz(tok,PRE+'raporMail/'+GUN,{t:Date.now(),ek:ek.length,b:pdf.b?pdf.b.kisi:0,a:pdf.a?pdf.a.kisi:0});
};
main().catch(e=>dur((e&&e.message)||String(e)));
