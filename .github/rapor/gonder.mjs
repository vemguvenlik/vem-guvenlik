// Her akşam 21:00'da (GitHub Actions) çalışır: günün taşeron giriş-çıkış kayıtlarını Firebase'den okur,
// FORM.01496 (taşeron), 01495 (malzeme giriş) ve 01494 (malzeme çıkış) formlarını uygulamadaki çizimle aynı şekilde
// doldurur (A Kapı ve B Kapı ayrı PDF; boş olanlar gönderilmez), A Kapı için FORM.01510 Kartını Unutan Personel formunu ekler ve mail atar.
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
const BUGUN=bugunAnahtar();
// GitHub zamanlayıcısı saatlerce gecikebiliyor (30 ve 31.12.2026'da 02:00'de çalışıp yeni günün boş mailini attı).
// Zamanlayıcı 21:00'den önce çalıştıysa bu, bir önceki akşamın mailidir.
const SAAT=21;
const dunAnahtar=()=>{const d=new Date();d.setHours(12,0,0,0);d.setDate(d.getDate()-1);return d.getFullYear()+'-'+iki(d.getMonth()+1)+'-'+iki(d.getDate())};
const GUN=/^\d{4}-\d{2}-\d{2}$/.test(E.GUN||'')?E.GUN:E.GITHUB_EVENT_NAME==='schedule'&&new Date().getHours()<SAAT?dunAnahtar():BUGUN;
// O gün saat 21:00'den (18:00 UTC) önce atılan mail günün maili sayılmaz: gün bitmeden gönderilmiştir
const gonderildiMi=(im,gun)=>{const [y,m,d]=gun.split('-').map(Number);return !!(im&&Number(im.t)>=Date.UTC(y,m-1,d,SAAT-3))};
const ZORLA=E.ZORLA==='true';
const ORNEK=E.ORNEK==='true'; // elle deneme: malzeme kısmına uydurma örnek kayıtlar koyar (sadece görünüm için)
const ornekMalzeme=()=>{
 const F=['Özgür Lojistik','ABC Kimya San.','Mavi Ambalaj Ltd.','Ege Nakliyat','Kuzey Etiket A.Ş.','Trakya Palet'],M=['Karton koli','Etanol (IBC tank)','Etiket rulosu','Boş palet','Ambalaj filmi','Hammadde çuvalı'];
 const l=[];let n=0;const ek=(kapi,tur,adet,bas)=>{for(let i=0;i<adet;i++){n++;const g=bas+i*37,c=g+25+(i%4)*20;l.push({id:'o'+n,kapi,tur,plaka:'59 '+['AB','KC','TR','EG'][i%4]+' '+(100+n*7),dorse:i%3===0?'59 DR '+(200+n):'',firma:F[(n+i)%F.length],malzeme:M[(n*2+i)%M.length],irsaliye:'IRS-'+(24000+n*13),giris:String(Math.floor(g/60)).padStart(2,'0')+':'+String(g%60).padStart(2,'0'),cikis:i%5===4?'':String(Math.floor(c/60)).padStart(2,'0')+':'+String(c%60).padStart(2,'0')})}};
 ek('b','giris',12,7*60+40);ek('a','giris',3,9*60+5);ek('b','cikis',5,8*60+15);ek('a','cikis',2,13*60+10);
 return l;
};
const ALICI=(E.ALICI||'').trim()||'bosbguvenlik.amir@vemilac.com';
const KOPYA=E.KOPYA===undefined||E.KOPYA===''?'vemguvenlik.yonetim@gmail.com':E.KOPYA.trim();
const GONDEREN=E.MAIL_KULLANICI||'vemguvenlik.yonetim@gmail.com';
const log=(...a)=>console.log('['+new Date().toISOString().slice(11,19)+']',...a);
const dur=m=>{console.error('HATA: '+m);process.exit(1)};

// Uygulama dosyasından form çizim bloğunu ve Firebase ayarını al (önce canlı, yoksa test sürümü; deneme kayıtlarında önce test sürümü)
const kaynakBul=()=>{
 for(const d of DENEME?['test','']:['','test']){
  const h=path.join(KOK,d,'index.html');
  if(!fs.existsSync(h))continue;
  const s=fs.readFileSync(h,'utf8'),m=s.match(/\/\*F496-BASLA\*\/([\s\S]*?)\/\*F496-BITIS\*\//),k=s.match(/apiKey:"([^"]+)"/);
  if(!m||!k)continue;
  const resim={};for(const kod of ['01496','01495','01494','01510']){const r=path.join(KOK,d,'form-'+kod+'.jpg');if(fs.existsSync(r))resim[kod]=fs.readFileSync(r).toString('base64')}
  if(!resim['01496'])continue;
  return {blok:m[1],apiKey:k[1],resim,yer:d||'canlı'};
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
const pdfUret=async(kay,mal,src)=>{
 let chromium;
 try{({chromium}=await import(E.PW_MODUL||'playwright-core'))}catch(e){dur('playwright-core yüklenemedi')}
 const b=await chromium.launch({executablePath:E.CHROME||'/usr/bin/google-chrome',args:['--no-sandbox']});
 try{
  const p=await b.newPage();
  await p.setContent('<!doctype html><html><head><meta charset="utf-8"></head><body></body></html>');
  await p.addScriptTag({content:src.blok+';window.F496=F496;'});
  return await p.evaluate(async([kay,mal,gun,bugun,resim])=>{
   const imler={};for(const [kod,b] of Object.entries(resim)){const im=new Image();im.src='data:image/jpeg;base64,'+b;await im.decode();imler[kod]=im}
   const b64=pdf=>{let s='';for(let i=0;i<pdf.length;i+=8192)s+=String.fromCharCode.apply(null,pdf.subarray(i,i+8192));return btoa(s)};
   const out={};
   for(const k of ['b','a']){
    const sat=F496.satirlar(kay,gun,bugun,k);if(!sat.length)continue;
    const sf=await F496.uret(imler['01496'],sat);const pdf=F496.pdf(sf,'Taseron Giris-Cikis '+(k==='a'?'A':'B')+' Kapi '+F496.tarih(gun));
    out['t'+k]={ad:F496.dosyaAdi(k,gun),kisi:sat.length,ic:sat.filter(r=>!r[7]).length,sayfa:sf.length,b64:b64(pdf)};
   }
   if(F496.malzemeSatirlar)for(const tur of ['giris','cikis'])for(const k of ['b','a']){
    const M=F496.MALZEME[tur];if(!imler[M.kod])continue;
    const sat=F496.malzemeSatirlar(mal,gun,bugun,k,tur);if(!sat.length)continue;
    const sf=await F496.uret(imler[M.kod],sat,undefined,M.kod);const pdf=F496.pdf(sf,M.dosya.replace('_',' ')+' '+k.toUpperCase()+' Kapi '+F496.tarih(gun));
    out[tur[0]+k]={ad:F496.malzemeDosyaAdi(tur,k,gun),kisi:sat.length,ic:sat.filter(r=>!r[3]).length,sayfa:sf.length,b64:b64(pdf)};
   }
   if(F496.kuSatirlar&&imler['01510']){
    const sat=F496.kuSatirlar(kay,gun,bugun);
    if(sat.length){const sf=await F496.uret(imler['01510'],sat,undefined,'01510');const pdf=F496.pdf(sf,'Kartini Unutan Personel A Kapi '+F496.tarih(gun));
     out.ka={ad:F496.kuDosyaAdi(gun),kisi:sat.length,ic:sat.filter(r=>!r[6]).length,sayfa:sf.length,b64:b64(pdf)}}
   }
   return out;
  },[kay,mal,GUN,BUGUN,src.resim]);
 }finally{await b.close()}
};

const ayAdi=['Ocak','Şubat','Mart','Nisan','Mayıs','Haziran','Temmuz','Ağustos','Eylül','Ekim','Kasım','Aralık'];
const gunAdi=['Pazar','Pazartesi','Salı','Çarşamba','Perşembe','Cuma','Cumartesi'];
const uzunTarih=g=>{const [y,m,d]=g.split('-').map(Number);return d+' '+ayAdi[m-1]+' '+y+' '+gunAdi[new Date(y,m-1,d).getDay()]};
const noktali=g=>{const [y,m,d]=g.split('-');return d+'.'+m+'.'+y};

const main=async()=>{
 const src=kaynakBul();
 log('Gün:',GUN,'· kaynak:',DENEME?'deneme':'canlı','· form kodu:',src.yer);
 let kay=[],mal=[],tok=null;
 if(KURU){kay=JSON.parse(fs.readFileSync(E.KAYIT_DOSYA,'utf8'));if(E.MALZEME_DOSYA)mal=JSON.parse(fs.readFileSync(E.MALZEME_DOSYA,'utf8'))}
 else{
  tok=await girisYap(src.apiKey);
  if(!ZORLA){const im=await belgeOku(tok,PRE+'raporMail/'+GUN);if(gonderildiMi(im,GUN)){log('Bu günün maili zaten gönderilmiş, çıkılıyor.');return}}
  const d=await belgeOku(tok,PRE+'giris/'+GUN);
  kay=d&&Array.isArray(d.kayitlar)?d.kayitlar:[];
  const dm=await belgeOku(tok,PRE+'malzeme/'+GUN);
  mal=dm&&Array.isArray(dm.kayitlar)?dm.kayitlar:[];
 }
 if(ORNEK){mal=ornekMalzeme();log('ÖRNEK: malzeme kısmına uydurma kayıtlar konuldu')}
 const pdf=await pdfUret(kay,mal,src);
 const ek=Object.values(pdf);
 log('Hazırlanan formlar:',ek.length?ek.map(x=>x.ad.replace(/^Taseron_Giris_Cikis_/,'Taseron_').replace(/^Kartini_Unutan_Personel_/,'KU_')+' ('+x.kisi+' kayıt, '+x.sayfa+' sayfa)').join(', '):'yok (bugün kayıt yok)');
 const T=uzunTarih(GUN),N=noktali(GUN);
 const KP=k=>k==='a'?'A':'B';
 const satir=(an,k,birim,bos)=>pdf[an]?'• '+KP(k)+' Kapı: '+pdf[an].kisi+' '+birim+' ('+pdf[an].sayfa+' sayfa)'+(pdf[an].ic&&GUN===BUGUN?' – '+pdf[an].ic+' '+(birim==='kişi'?'kişinin':'aracın')+' çıkış saati henüz yok':''):'• '+KP(k)+' Kapı: '+bos;
 const govde=(DENEME?'[DENEME KAYITLARI – gerçek değil]\n\n':'')+(ORNEK?'[ÖRNEK – Malzeme Giriş ve Çıkış formlarındaki kayıtlar görünüm için uydurulmuştur, gerçek değildir.]\n\n':'')+'Merhaba,\n\n'+T+' tarihli takip formları ektedir.\n\n'+
  'Taşeron Giriş-Çıkış Takip Formu (FORM.01496)\n'+satir('tb','b','kişi','bugün taşeron girişi olmadı')+'\n'+satir('ta','a','kişi','bugün taşeron girişi olmadı')+'\n\n'+
  'Malzeme Giriş Takip Formu (FORM.01495)\n'+satir('gb','b','araç','bugün malzeme girişi olmadı')+'\n'+satir('ga','a','araç','bugün malzeme girişi olmadı')+'\n\n'+
  'Malzeme Çıkış Takip Formu (FORM.01494)\n'+satir('cb','b','araç','bugün malzeme çıkışı olmadı')+'\n'+satir('ca','a','araç','bugün malzeme çıkışı olmadı')+'\n\n'+
  'Kartını Unutan Personel Takip Formu (FORM.01510)\n'+satir('ka','a','kişi','bugün kartını unutan personel girişi olmadı')+'\n\nFormlar, saat '+new Date().toTimeString().slice(0,5)+' itibarıyla uygulamadaki kayıtlarla doldurulmuştur. Daha sonra yapılan düzeltmeler uygulamadaki "Çıktı Al" bölümünden güncel olarak alınabilir.\n\nVem İlaç Güvenlik uygulamasından otomatik gönderilmiştir.';
 const konu=(DENEME?'[DENEME] ':'')+(ORNEK?'[ÖRNEK] ':'')+'Taşeron ve Malzeme Giriş-Çıkış Takip Formları – '+N;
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
 if(!(E.ALICI||'').trim())await belgeYaz(tok,PRE+'raporMail/'+GUN,{t:Date.now(),ek:ek.length,b:pdf.tb?pdf.tb.kisi:0,a:pdf.ta?pdf.ta.kisi:0,k:pdf.ka?pdf.ka.kisi:0});
};
main().catch(e=>dur((e&&e.message)||String(e)));
