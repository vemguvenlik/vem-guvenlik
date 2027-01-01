// 21:00 maili güvencesi: 5 dakikalık çalışmada (vardiya-mail.yml) bakar. Türkiye saatiyle 21:00'i geçtiyse ve bugünün
// maili gönderilmediyse (raporMail/<gün> yoksa ya da 21:00'den önce yazılmışsa) 'gunluk=1' yazar; iş akışı taseron-mail.yml'i çalıştırır.
// GitHub'ın kendi 21:00 zamanlayıcısı gecikirse mail böylece en geç birkaç dakika içinde gider. Kayda isim yazılmaz.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const E=process.env;
const KOK=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'..','..');
const PROJE='vem-guvenlik';
const BAS={Referer:'https://vemguvenlik.github.io/vem-guvenlik/'};
const SAAT=21;
const log=(...a)=>console.log('['+new Date().toISOString().slice(11,19)+']',...a);
const cikti=v=>{if(E.GITHUB_OUTPUT)fs.appendFileSync(E.GITHUB_OUTPUT,'gunluk='+v+'\n')};
const iki=n=>String(n).padStart(2,'0');

// Türkiye saati (sabit UTC+3)
const tr=new Date(Date.now()+3*3600e3);
const saat=E.DENEME_SAAT!==undefined&&E.DENEME_SAAT!==''?Number(E.DENEME_SAAT):tr.getUTCHours();
const gun=tr.getUTCFullYear()+'-'+iki(tr.getUTCMonth()+1)+'-'+iki(tr.getUTCDate());
if(saat<SAAT){log('Saat '+SAAT+':00 olmadı, bakılmıyor');cikti('0');process.exit(0)}
if(!E.RAPOR_SIFRE){log('RAPOR_SIFRE yok');cikti('0');process.exit(0)}

let apiKey='';
for(const d of ['','test']){const h=path.join(KOK,d,'index.html');if(!fs.existsSync(h))continue;const k=fs.readFileSync(h,'utf8').match(/apiKey:"([^"]+)"/);if(k){apiKey=k[1];break}}
if(!apiKey){log('apiKey bulunamadı');cikti('0');process.exit(1)}
const r=await fetch('https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key='+apiKey,{method:'POST',headers:{...BAS,'Content-Type':'application/json'},body:JSON.stringify({email:E.RAPOR_EPOSTA||'vemguvenlik.yonetim+rapor@gmail.com',password:E.RAPOR_SIFRE,returnSecureToken:true})});
const j=await r.json().catch(()=>({}));
if(!r.ok||!j.idToken){log('Rapor hesabıyla girilemedi');cikti('0');process.exit(1)}
const b=await fetch('https://firestore.googleapis.com/v1/projects/'+PROJE+'/databases/(default)/documents/raporMail/'+gun,{headers:{...BAS,Authorization:'Bearer '+j.idToken}});
if(b.status===404){log(gun+' maili henüz gönderilmemiş');cikti('1');process.exit(0)}
if(!b.ok){log('Kontrol okunamadı ('+b.status+')');cikti('0');process.exit(1)}
// Saat 21:00'den önce atılmış mail (geciken zamanlayıcı, gündüz elle deneme) günün maili sayılmaz
const im=await b.json().catch(()=>({})),t=Number(((im.fields||{}).t||{}).integerValue||0);
if(t<Date.UTC(tr.getUTCFullYear(),tr.getUTCMonth(),tr.getUTCDate(),SAAT-3)){log(gun+' için yalnızca 21:00 öncesi mail var, günün maili gönderilecek');cikti('1');process.exit(0)}
log(gun+' maili gönderilmiş');cikti('0');
