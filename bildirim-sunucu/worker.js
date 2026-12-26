/* =====================================================================
   Bizimevler 1 · Bildirim postacısı (Cloudflare Workers, ücretsiz plan)
   Firebase veritabanı aynen kalır. Bu küçük sunucu sadece "postacı"dır:
   uygulama yeni bir görev/arıza kaydettiğinde buraya "şu kayıt eklendi" der;
   postacı kaydı Firebase'den KENDİSİ okur, doğrular ve ilgili telefonlara
   Firebase Cloud Messaging ile bildirim gönderir.

   Güvenlik:
   - Anahtar (SERVICE_ACCOUNT) sadece Cloudflare'de gizli değişken olarak durur, sitede/GitHub'da yoktur.
   - Dışarıdan gelen istek sadece "tür + kayıt numarası" söyler; içerik hep Firebase'den okunur.
   - Kayıt son 15 dakikada oluşturulmamışsa ya da daha önce bildirildiyse hiçbir şey gönderilmez
     (bildirimLog/{tür_kayıt} belgesi bir kez yazılır) → kimse sahte ya da tekrar bildirim yollayamaz.
   - Site kayıtlarını değiştirmez; sadece okur, bildirimLog'a not düşer, geçersiz telefon kimliğini siler.
     Tek istisna: gece unutulan mesai çıkışına "çıkış unutuldu" işareti (mesai kaydı, unutuldu:true) ekler.

   Zamanlı kontrol (Cloudflare → Settings → Triggers → Cron: "0,15,30,45 * * * *"), her 15 dakikada:
   - Vardiyası başladığı halde 15 dk içinde QR ile giriş yapmayan personeli amire/müdüre bildirir
   - Mesai bitiminden 30 dk sonra çıkış okutmayan personele hatırlatma gönderir; 23:00'te "çıkış unutuldu" işareti koyar
   - Her sabah 09:00'da bakımı yaklaşan/geçen ekipmanları ve azalan stoğu teknisyen ve müdüre bildirir
   - KESİNTİ: her gün 07:00 ve 19:00'da BEDAŞ planlı kesintilerinde Avcılar'a bakar, varsa teknisyen ve müdüre haber verir.
   - TELEGRAM: sitenin Telegram mesajları buradan gider (bot şifresi sitede değil, burada gizli).
   - YEDEK: her gece 03:00'te son günün kayıtlarını, her ayın 1'inde (03:15–04:15) tam yedeği Telegram'a dosya olarak gönderir.
     Gerekli gizli değişkenler: TELEGRAM_TOKEN, TELEGRAM_CHAT. Fotoğraflar yedeğe girmez (yer kaplar).
   ===================================================================== */
const BAHCIVAN = "Bahçıvan / Peyzaj";
const GRUP = { "Güvenlik": "guvenlik", "Temizlik": "temizlik", [BAHCIVAN]: "bahce" };
const KAT = { p_isik: "Aydınlatma", p_kapi: "Kapı / kilit", p_asansor: "Asansör", p_kabin: "Asansör kabini", p_su: "Su / tesisat", p_hasar: "Kırık / hasar", p_bahce: "Bahçe / peyzaj",
  p_temiz: "Temizlik / koku", p_diyafon: "Diyafon / interkom", diyafon: "Diyafon / zil", p_diger: "Diğer", p_malzeme: "Malzeme talebi", elektrik: "Elektrik", su: "Su tesisatı", kombi: "Kombi / ısıtma", kapi: "Kapı / kilit", asansor: "Asansör", diger: "Diğer" };
const YONETICI = ["teknisyen", "yonetim", "tesis"];
const TAZE_MS = 15 * 60e3;
const sade = x => String(x || "").trim().toLocaleLowerCase("tr").replace(/\s+/g, " ");
const kisa = (s, n) => { s = String(s || "").replace(/\s+/g, " ").trim(); return s.length > n ? s.slice(0, n - 1) + "…" : s; };

/* ---------- Google erişim anahtarı (servis hesabıyla, 1 saat geçerli) ---------- */
const b64u = buf => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const b64uMetin = s => b64u(new TextEncoder().encode(s));
const KAPSAM_ANA = "https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging";
const KAPSAM_RT = "https://www.googleapis.com/auth/firebase.database https://www.googleapis.com/auth/userinfo.email";
const ERISIM_K = {};
async function erisim(sa, kapsam = KAPSAM_ANA) {
  const ERISIM = ERISIM_K[kapsam];
  if (ERISIM && ERISIM.son > Date.now() + 60e3) return ERISIM.anahtar;
  const simdi = Math.floor(Date.now() / 1000);
  const govde = b64uMetin(JSON.stringify({ alg: "RS256", typ: "JWT" })) + "." + b64uMetin(JSON.stringify({
    iss: sa.client_email, aud: "https://oauth2.googleapis.com/token", iat: simdi, exp: simdi + 3600,
    scope: kapsam
  }));
  const pem = sa.private_key.replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const der = Uint8Array.from(atob(pem), c => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const imza = await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, new TextEncoder().encode(govde));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" },
    body: "grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=" + govde + "." + b64u(imza) });
  const j = await r.json(); if (!j.access_token) throw new Error("Google anahtarı alınamadı: " + JSON.stringify(j));
  ERISIM_K[kapsam] = { anahtar: j.access_token, son: Date.now() + (j.expires_in || 3600) * 1000 };
  return ERISIM_K[kapsam].anahtar;
}

/* ---------- Firestore (REST) ---------- */
function deger(v) {
  if (!v) return null;
  if ("stringValue" in v) return v.stringValue;
  if ("integerValue" in v) return Number(v.integerValue);
  if ("doubleValue" in v) return v.doubleValue;
  if ("booleanValue" in v) return v.booleanValue;
  if ("nullValue" in v) return null;
  if ("timestampValue" in v) return Date.parse(v.timestampValue);
  if ("arrayValue" in v) return (v.arrayValue.values || []).map(deger);
  if ("mapValue" in v) return alanlar(v.mapValue.fields || {});
  return null;
}
const alanlar = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, deger(v)]));
const belgeId = ad => decodeURIComponent(ad.split("/").pop());
function fsKok(sa) { return `https://firestore.googleapis.com/v1/projects/${sa.project_id}/databases/(default)/documents`; }
async function fsOku(sa, yol) {
  const r = await fetch(`${fsKok(sa)}/${yol}`, { headers: { authorization: "Bearer " + await erisim(sa) } });
  if (r.status === 404) return null; if (!r.ok) throw new Error("okuma " + yol + " " + r.status);
  const j = await r.json(); return { id: belgeId(j.name), ...alanlar(j.fields) };
}
async function fsListe(sa, koleksiyon, maske) {
  const L = []; let sayfa = "";
  do {
    const q = `pageSize=300${maske ? maske.map(m => "&mask.fieldPaths=" + m).join("") : ""}${sayfa ? "&pageToken=" + encodeURIComponent(sayfa) : ""}`;
    const r = await fetch(`${fsKok(sa)}/${koleksiyon}?${q}`, { headers: { authorization: "Bearer " + await erisim(sa) } });
    if (!r.ok) throw new Error("liste " + koleksiyon + " " + r.status);
    const j = await r.json(); (j.documents || []).forEach(d => L.push({ id: belgeId(d.name), ...alanlar(d.fields) })); sayfa = j.nextPageToken || "";
  } while (sayfa);
  return L;
}
/* Bir kez: bildirimLog/{anahtar} oluşturulamazsa (zaten varsa) daha önce gönderilmiştir */
async function ilkKezMi(sa, anahtar) {
  const r = await fetch(`${fsKok(sa)}/bildirimLog?documentId=${encodeURIComponent(anahtar)}`, { method: "POST",
    headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" },
    body: JSON.stringify({ fields: { ts: { integerValue: String(Date.now()) } } }) });
  if (r.status === 409) return false; if (!r.ok) throw new Error("log " + r.status); return true;
}
/* Basit sorgu: [[alan, "EQUAL"|"GREATER_THAN_OR_EQUAL", değer], ...] */
function fsDeger(v) { return Array.isArray(v) ? { arrayValue: { values: v.map(fsDeger) } } : (v && typeof v === "object") ? { mapValue: { fields: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, fsDeger(x)])) } } : typeof v === "number" ? (Number.isInteger(v) ? { integerValue: String(v) } : { doubleValue: v }) : typeof v === "boolean" ? { booleanValue: v } : v === null ? { nullValue: null } : { stringValue: String(v) }; }
async function fsSorgu(sa, koleksiyon, kosullar, alanlar_, ust) {
  const filtre = kosullar.map(([f, op, v]) => ({ fieldFilter: { field: { fieldPath: f }, op, value: fsDeger(v) } }));
  const sorgu = { from: [{ collectionId: koleksiyon }], ...(filtre.length ? { where: filtre.length === 1 ? filtre[0] : { compositeFilter: { op: "AND", filters: filtre } } } : {}),
    ...(alanlar_ ? { select: { fields: alanlar_.map(f => ({ fieldPath: f })) } } : {}) };
  const r = await fetch(`${fsKok(sa)}${ust ? "/" + ust : ""}:runQuery`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ structuredQuery: sorgu }) });
  if (!r.ok) throw new Error("sorgu " + koleksiyon + " " + r.status);
  return (await r.json()).filter(x => x.document).map(x => ({ id: belgeId(x.document.name), ...alanlar(x.document.fields) }));
}
async function fsEkle(sa, koleksiyon, veri) {
  const fields = Object.fromEntries(Object.entries(veri).map(([k, v]) => [k, fsDeger(v)]));
  const r = await fetch(`${fsKok(sa)}/${koleksiyon}`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error("ekle " + koleksiyon + " " + r.status);
}
async function fsSil(sa, yol) { await fetch(`${fsKok(sa)}/${yol}`, { method: "DELETE", headers: { authorization: "Bearer " + await erisim(sa) } }).catch(() => {}); }

/* ---------- alıcılar ve gönderim ---------- */
/* 5.5.0: telefon listesi 10 dk önbellekte (her bildirimde tüm telefon + kod kayıtları yeniden okunuyordu).
   Site sakinlerinin telefonları (rol "sakin") toplu bildirimlere hiç girmez; sadece kendi arızası için sakinTelefon() ile bulunur. */
let TEL_ON = null;
async function telefonlar(sa) {
  if (TEL_ON && TEL_ON.son > Date.now()) return TEL_ON.L;
  const [b, k] = await Promise.all([fsSorgu(sa, "bildirim", [["rol", "IN", ["personel", "teknisyen", "yonetim", "tesis"]]]), fsListe(sa, "kod", ["aktif"])]);
  const aktif = new Set(k.filter(d => d.aktif === true).map(d => d.id));
  const L = b.filter(t => t.token && (t.rol !== "personel" || aktif.has(t.kod)));
  TEL_ON = { L, son: Date.now() + 10 * 6e4 }; return L;
}
async function sakinTelefon(sa, uid) {
  if (!uid) return [];
  return (await fsSorgu(sa, "bildirim", [["uid", "EQUAL", uid]])).filter(t => t.token && t.rol === "sakin");
}
function adres(site, t, sayfa) {
  if (sayfa) return site + sayfa;
  if (t.rol === "sakin") return site + "index.html#randevularim";
  if (t.rol === "personel") return site + (t.grup === "guvenlik" ? "devriye.html#devriye" : "personel.html#personel");
  return site + "teknik.html#panel";
}
const ikon = (site, t) => site + "icons/" + (t.rol === "sakin" ? "sakin" : t.rol === "personel" ? (t.grup === "guvenlik" ? "devriye" : "personel") : "teknik") + "-192.png";
async function gonder(env, sa, hedef, icerik, sayfa) {
  const goruldu = new Set(); hedef = hedef.filter(t => !goruldu.has(t.token) && goruldu.add(t.token)).slice(0, 40);   // ücretsiz plan: istek başına 50 dış çağrı
  const anahtar = await erisim(sa);
  const sonuc = await Promise.all(hedef.map(async t => {
    const r = await fetch(`https://fcm.googleapis.com/v1/projects/${sa.project_id}/messages:send`, { method: "POST",
      headers: { authorization: "Bearer " + anahtar, "content-type": "application/json" },
      body: JSON.stringify({ message: { token: t.token,
        data: { title: icerik.title, body: icerik.body, url: icerik.soru ? adres(env.SITE, t, sayfa).replace(/^([^#?]*)(\?[^#]*)?/, (x, a, b) => a + (b ? b + "&" : "?") + icerik.soru) : adres(env.SITE, t, sayfa), ikon: ikon(env.SITE, t), tag: icerik.tag || "", onemli: icerik.onemli ? "1" : "0" },
        webpush: { headers: { Urgency: "high", TTL: "86400" } } } }) });
    if (r.ok) return 1;
    const j = await r.json().catch(() => ({}));
    const kod = j.error && (j.error.status || (j.error.details || []).map(d => d.errorCode).join(","));
    if (/UNREGISTERED|NOT_FOUND|INVALID_ARGUMENT/.test(String(kod)) || r.status === 404) await fsSil(sa, "bildirim/" + encodeURIComponent(t.id));
    return 0;
  }));
  return { hedef: hedef.length, basarili: sonuc.reduce((a, b) => a + b, 0) };
}

/* ---------- olaylar ---------- */
async function isle(env, sa, tur, id) {
  const simdi = Date.now();
  if (tur === "gorev") {
    const g = await fsOku(sa, "gorev/" + encodeURIComponent(id));
    if (!g || !g.kime || g.durum === "iptal" || !(simdi - g.ts < TAZE_MS)) return { atla: "eski ya da yok" };
    if (!(await ilkKezMi(sa, "gorev_" + id))) return { atla: "zaten bildirildi" };
    const T = (await telefonlar(sa)).filter(t => t.rol === "personel");
    const hedef = g.kime.tip === "grup" ? T.filter(t => t.grup === GRUP[g.kime.rol]) : T.filter(t => sade(t.ad) === sade(g.kime.ad));
    const talimat = g.tur === "talimat";
    return gonder(env, sa, hedef, { title: talimat ? `📢 Talimat · ${g.byAd || "Yönetim"}` : `📌 Yeni görev · ${g.byAd || "Yönetim"}`,
      body: kisa((g.yer ? g.yer + " — " : "") + (g.metin || ""), 180), tag: "gorev-" + id, onemli: talimat });
  }
  if (tur === "yapildi") {
    const g = await fsOku(sa, "gorev/" + encodeURIComponent(id));
    if (!g || g.durum !== "yapildi" || !g.uid || !(simdi - (g.yapildiTs || 0) < TAZE_MS)) return { atla: "eski ya da yok" };
    if (!(await ilkKezMi(sa, "yapildi_" + id))) return { atla: "zaten bildirildi" };
    const hedef = (await telefonlar(sa)).filter(t => t.uid === g.uid && YONETICI.includes(t.rol));
    const kim = g.yapildiAd || (g.kime && (g.kime.ad || g.kime.rol)) || "Personel";
    return gonder(env, sa, hedef, { title: `✅ Görev yapıldı · ${kisa(kim, 40)}`, body: kisa(g.metin, 160), tag: "gorev-" + id }, "teknik.html#gorev");
  }
  if (tur === "ariza") {
    const a = await fsOku(sa, "appointments/" + encodeURIComponent(id));
    if (!a || a.sample || a.status === "iptal" || !(simdi - a.createdAt < TAZE_MS)) return { atla: "eski ya da yok" };
    if (!(await ilkKezMi(sa, "ariza_" + id))) return { atla: "zaten bildirildi" };
    const T = await telefonlar(sa);
    if (a.src === "personel") {
      if (a.cat === "p_gelemiyorum") return gonder(env, sa, T.filter(t => YONETICI.includes(t.rol)), { title: `🚫 İşe gelemiyor · ${kisa(a.name, 40)}`, body: kisa(a.desc || "Sebep belirtilmedi", 160), tag: "gel-" + id, onemli: true });
      if (a.cat === "p_tasinma") return { atla: "taşınma" };
      if (a.cat === "p_malzeme") return gonder(env, sa, T.filter(t => t.rol === "teknisyen" || t.rol === "tesis"), { title: `📦 Malzeme talebi · ${kisa(a.name, 40)}`, body: kisa(a.desc || (a.issues || []).join(", "), 160), tag: "mlz-" + id });
      const yer = a.alan || (a.block ? `${a.block} Blok${a.kat ? " · " + a.kat : ""}` : "Ortak alan");
      return gonder(env, sa, T.filter(t => (t.ariza !== false || (a.acil && YONETICI.includes(t.rol))) && t.uid !== a.uid), {
        title: `${a.acil ? "🚨 ACİL" : "🔴 Arıza"} · ${kisa(yer, 40)}`, onemli: !!a.acil,
        body: kisa(`${KAT[a.cat] || "Arıza"}${(a.issues || []).length ? " — " + a.issues.join(", ") : a.desc ? " — " + a.desc : ""} · ${a.name || ""}`, 180), tag: "ariza-" + id });
    }
    // Sakin (daire) arızası: kişisel bilgi içerir → sadece teknisyen, bildirimde isim/telefon yok
    return gonder(env, sa, T.filter(t => a.acil ? (t.rol === "teknisyen" || t.rol === "tesis") : (t.rol === "teknisyen" && t.ariza !== false)), { title: `${a.acil ? "🚨 ACİL daire arızası" : "🏠 Daire arızası"} · ${a.block || "?"}/${a.flat || "?"}`, onemli: !!a.acil,
      body: kisa(`${KAT[a.cat] || "Arıza"}${(a.issues || []).length ? " — " + a.issues.join(", ") : ""}`, 160), tag: "daire-" + id }, "teknik.html#panel");
  }
  // Sakin "hâlâ çözülmedi" dedi → teknisyene (ve müdüre) haber
  if (tur === "yeniden") {
    const a = await fsOku(sa, "appointments/" + encodeURIComponent(id));
    if (!a || a.status !== "bekliyor" || !(simdi - (a.yenidenTs || 0) < TAZE_MS)) return { atla: "eski ya da yok" };
    if (!(await ilkKezMi(sa, `yeniden_${id}_${a.yenidenTs}`))) return { atla: "zaten bildirildi" };
    const T = await telefonlar(sa);
    return gonder(env, sa, T.filter(t => t.rol === "teknisyen" || t.rol === "tesis"), { title: `🔁 Çözülmedi · ${a.block || "?"}/${a.flat || "?"}`, onemli: true,
      body: kisa(`${KAT[a.cat] || "Arıza"} yeniden açıldı${a.yenidenNot ? " — " + a.yenidenNot : ""}`, 180), tag: "yeniden-" + id }, "teknik.html#panel");
  }
  // Teknisyen not yazdı ya da durumu değiştirdi → arızayı bildiren kişiye haber
  if (tur === "arizaGuncel") {
    const a = await fsOku(sa, "appointments/" + encodeURIComponent(id));
    if (!a || a.status === "iptal" || !(simdi - (a.guncelTs || 0) < TAZE_MS)) return { atla: "eski ya da yok" };
    if (!(await ilkKezMi(sa, `guncel_${id}_${a.guncelTs}`))) return { atla: "zaten bildirildi" };
    // 5.5.0: site sakinine de kendi arızasının durumu gider (sadece bildirimi açtığı telefon)
    const hedef = a.src !== "personel" ? await sakinTelefon(sa, a.uid) : (await telefonlar(sa)).filter(t => (a.kod && t.kod === a.kod) || (a.uid && t.uid === a.uid));
    if (!hedef.length) return { atla: "bildirenin telefonu kayıtlı değil" };
    const yer = a.alan || (a.block ? `${a.block} Blok${a.kat ? " · " + a.kat : ""}` : "Ortak alan");
    const baslik = a.status === "tamamlandi" ? "✅ Bildirdiğiniz arıza çözüldü" : a.status === "onaylandi" ? "🔧 Arızanızla ilgileniliyor" : `💬 Arızanıza not · ${kisa(a.karan || "Teknisyen", 30)}`;
    return gonder(env, sa, hedef, { title: baslik, body: kisa(`${KAT[a.cat] || "Arıza"} · ${yer}${a.note ? " — " + (a.karan ? a.karan + ": " : "") + a.note : ""}`, 190), tag: "guncel-" + id });
  }
  if (tur === "vardiya" || tur === "vardiyaSonuc") {
    const v = await fsOku(sa, "vardiya/" + encodeURIComponent(id));
    if (!v) return { atla: "yok" };
    const T = await telefonlar(sa);
    const gun = x => { if (!x) return ""; const [y, m, g] = x.split("-"); return `${+g} ${AYAD[+m - 1]}`; };
    if (tur === "vardiya") {
      if (v.durum !== "bekliyor" || !(simdi - v.ts < TAZE_MS)) return { atla: "eski" };
      if (!(await ilkKezMi(sa, "vardiya_" + id))) return { atla: "zaten bildirildi" };
      return gonder(env, sa, T.filter(t => t.rol === "yonetim" || t.rol === "tesis"), { title: `🔁 Vardiya değişimi · ${kisa(v.ad, 40)}`,
        body: kisa(`${gun(v.tarih)} yerine ${v.karsi} çalışsın${v.karsiTarih ? ` · karşılığında ${gun(v.karsiTarih)} kendisi çalışacak` : ""}. Onayınız bekleniyor.`, 180), tag: "vardiya-" + id, onemli: true }, "teknik.html#ik");
    }
    if (!["onay", "red"].includes(v.durum) || !(simdi - (v.karar || 0) < TAZE_MS)) return { atla: "eski" };
    if (!(await ilkKezMi(sa, "vardiyaSonuc_" + id))) return { atla: "zaten bildirildi" };
    const kisiler = [sade(v.ad), sade(v.karsi)];
    return gonder(env, sa, T.filter(t => t.rol === "personel" && (t.kod === v.kod || kisiler.includes(sade(t.ad)))), {
      title: v.durum === "onay" ? "✅ Vardiya değişimi onaylandı" : "❌ Vardiya değişimi reddedildi",
      body: kisa(`${v.ad} ⇄ ${v.karsi} · ${gun(v.tarih)}${v.karsiTarih ? " / " + gun(v.karsiTarih) : ""}${v.kararNot ? " · " + v.kararNot : ""}`, 180), tag: "vardiya-" + id, onemli: true });
  }
  return { atla: "bilinmeyen tür" };
}

/* =====================================================================
   ZAMANLI KONTROL: mesai (gelmeyen, çıkış unutma) + sabah bakım/stok özeti
   Beklenen çalışma günü puantaj.html'deki otomatik kuralın aynısıdır:
   güvenlik vardiya düzeni (G gündüz / N gece / HT izin), temizlik hafta içi + hafta sonu çalışma listesi,
   diğerleri çalışma günleri; resmi tatil (güvenlik hariç) ve İzinler'deki izin günleri çalışılmaz.
   ===================================================================== */
const AYAD = ["Ocak", "Şubat", "Mart", "Nisan", "Mayıs", "Haziran", "Temmuz", "Ağustos", "Eylül", "Ekim", "Kasım", "Aralık"];
const TR = 3 * 36e5;   // Türkiye saati (UTC+3, yaz saati yok)
const p2 = n => String(n).padStart(2, "0");
const trGun = ts => { const d = new Date(ts + TR); return `${d.getUTCFullYear()}-${p2(d.getUTCMonth() + 1)}-${p2(d.getUTCDate())}`; };
const trSaat = ts => { const d = new Date(ts + TR); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
const tsOf = (gun, saat) => Date.parse(`${gun}T${saat || "00:00"}:00+03:00`);
const gunEkle = (gun, n) => trGun(tsOf(gun, "12:00") + n * 864e5);
const haftaGunu = gun => new Date(tsOf(gun, "12:00") + TR).getUTCDay();
const gunFarki = (a, b) => Math.round((tsOf(a, "12:00") - tsOf(b, "12:00")) / 864e5);
const tsGun = v => typeof v === "number" ? trGun(v) : String(v || "").slice(0, 10);
const anahtar = ad => String(ad || "").trim().toLocaleLowerCase("tr").replace(/[çğıöşü]/g, c => ({ ç: "c", ğ: "g", ı: "i", ö: "o", ş: "s", ü: "u" }[c])).replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
const adKok = x => String(x || "").trim().split(/\s+/)[0].toLocaleUpperCase("tr");

const SABIT_TATIL = { "01-01": 1, "04-23": 1, "05-01": 1, "05-19": 1, "07-15": 1, "08-30": 1, "10-29": 1 };
const DINI_TATIL = new Set(["2026-03-20", "2026-03-21", "2026-03-22", "2026-05-27", "2026-05-28", "2026-05-29", "2026-05-30",
  "2027-03-09", "2027-03-10", "2027-03-11", "2027-05-16", "2027-05-17", "2027-05-18", "2027-05-19"]);
const tatil = gun => DINI_TATIL.has(gun) || !!SABIT_TATIL[gun.slice(5)];
const VARDIYA_LISTE = [["1. Vardiya", ["Rüstem Eryüksel", "Ali Vesek", "Tayfun Özdemir", "Erkan Bavkir"]], ["2. Vardiya", ["Yakup Erol", "Cihan Yıldırım", "Serkan Çinibulak", "Mehmet Ünal"]],
  ["3. Vardiya", ["Nejdet Baydemir", "Yalçın Akyol", "Berke Dursun Tuncer", "Yusuf Nazlım"]], ["Joker", ["Eray Polat"]]];
const DESEN_VARSAYILAN = { "1. Vardiya": { seq: "G,G,N,N,HT,HT", baz: "2026-08-31" }, "2. Vardiya": { seq: "G,G,N,N,HT,HT", baz: "2026-09-04" }, "3. Vardiya": { seq: "G,G,N,N,HT,HT", baz: "2026-09-02" }, "Joker": { seq: "G,G,G,G,G,HT,HT", baz: "2026-11-02" } };
const SAAT_VARSAYILAN = { temizlik: { bas: "08:00", bit: "17:00" }, bahce: { bas: "08:00", bit: "17:00" }, diger: { bas: "08:00", bit: "17:00" }, G: { bas: "08:00", bit: "20:00" }, N: { bas: "20:00", bit: "08:00" }, A: { bas: "13:00", bit: "21:00" }, tolerans: 15, gelmeyen: true, cikis: true };
const saatAyar = a => { const s = (a && a.saat) || {}; return { ...SAAT_VARSAYILAN, ...s, temizlik: { ...SAAT_VARSAYILAN.temizlik, ...(s.temizlik || {}) }, bahce: { ...SAAT_VARSAYILAN.bahce, ...(s.bahce || {}) },
  diger: { ...SAAT_VARSAYILAN.diger, ...(s.diger || {}) }, G: { ...SAAT_VARSAYILAN.G, ...(s.G || {}) }, N: { ...SAAT_VARSAYILAN.N, ...(s.N || {}) } }; };

/* Temizlik hafta sonu listesi (duyuru/izin) */
const cift = L => (L || []).map(r => Array.isArray(r) ? r : [r.ad || "", r.blok || ""]);
function planCoz(v) {
  if (!v) return null;
  if (v.cmt && v.paz && v.baz) return { baz: tsGun(v.baz), cmt: cift(v.cmt), paz: cift(v.paz) };
  if (!v.gunler) return null; let baz = null, cmt = [], paz = [];
  v.gunler.forEach(g => { const m = String(g.baslik || "").match(/(\d{1,2})[./](\d{1,2})[./](\d{4})/); if (!m) return; const gun = `${m[3]}-${p2(m[2])}-${p2(m[1])}`;
    if (haftaGunu(gun) === 6) { cmt = cift(g.satir); baz = gun; } else if (haftaGunu(gun) === 0) { paz = cift(g.satir); if (!baz) baz = gunEkle(gun, -1); } });
  return baz ? { baz, cmt, paz } : null;
}
const cmtBul = gun => { const g = haftaGunu(gun); return g === 0 ? gunEkle(gun, -1) : gunEkle(gun, 6 - g); };
function haftaSonu(plan, gun) { const fark = Math.round(gunFarki(cmtBul(gun), cmtBul(plan.baz)) / 7); const tek = Math.abs(fark) % 2 === 1; return { cmtL: tek ? plan.paz : plan.cmt, pazL: tek ? plan.cmt : plan.paz }; }

function kisiListesi(ayar, plan) {
  const K = { ...((ayar && ayar.kisiler) || {}) };
  if (!Object.keys(K).length) {
    VARDIYA_LISTE.forEach(([v, L]) => L.forEach(ad => { K[anahtar(ad)] = { ad, grup: "guvenlik", vardiya: v, aktif: true }; }));
    const T = plan ? [...plan.cmt, ...plan.paz].map(r => r[0]).filter(Boolean) : [];
    [...new Set(T.map(adKok))].forEach(ad => { K[anahtar(ad)] = { ad, grup: "temizlik", duzen: "temizlik", aktif: true }; });
  }
  return Object.entries(K).filter(([, k]) => k.aktif !== false);
}
function izinli(izinler, k, gun) {
  return izinler.some(e => e.bas <= gun && (e.bit || e.bas) >= gun && (
    (k.grup === "guvenlik" && e.grup === "guvenlik" && anahtar(e.ad) === anahtar(k.ad)) ||
    (k.grup !== "guvenlik" && (e.grup || "temizlik") !== "guvenlik" && adKok(e.ad) === adKok(k.ad))));
}
/* O gün çalışıyor mu, hangi vardiyada? → null | "G" | "N" | "gunduz" (personel) */
function vardiyaTuru(ayar, plan, izinler, k, gun) {
  let tur = null;
  if (k.grup === "guvenlik") {
    const ds = ((ayar && ayar.desen) || {})[k.vardiya] || DESEN_VARSAYILAN[k.vardiya];
    if (ds) { const seq = ds.seq.split(","); const s = seq[((gunFarki(gun, tsGun(ds.baz)) % seq.length) + seq.length) % seq.length]; tur = s === "HT" ? null : s; }
    else tur = haftaGunu(gun) === 0 ? null : "G";
  } else if (k.duzen === "temizlik" || (k.grup === "temizlik" && !k.gunler)) {
    const g = haftaGunu(gun);
    if (g >= 1 && g <= 5) tur = "gunduz";
    else if (plan) { const h = haftaSonu(plan, gun), L = g === 6 ? h.cmtL : h.pazL; tur = L.some(([ad]) => adKok(ad) === adKok(k.ad)) ? "gunduz" : null; }
  } else tur = (k.gunler || [1, 2, 3, 4, 5, 6]).includes(haftaGunu(gun)) ? "gunduz" : null;
  if (tur && tatil(gun) && k.grup !== "guvenlik") tur = null;
  if (tur && izinli(izinler, k, gun)) tur = null;
  return tur;
}
/* Onaylı vardiya değişimleri: o gün kim kimin yerine */
function degisimUygula(degisim, k, gun, tur, turBul) {
  for (const v of degisim) {
    for (const [g, ben, o] of [[v.tarih, v.ad, v.karsi], [v.karsiTarih, v.karsi, v.ad]]) {
      if (!g || g !== gun) continue;
      if (anahtar(ben) === anahtar(k.ad)) return null;                              // izinli: yerine öteki çalışıyor
      if (anahtar(o) === anahtar(k.ad)) return turBul(ben) || "G";                     // ötekinin vardiyasını devralıyor
    }
  }
  return tur;
}
function vardiyaSaat(S, k, tur, gun) {
  const s = tur === "G" || tur === "N" || tur === "A" ? (S[tur] || SAAT_VARSAYILAN[tur]) : (S[k.grup] || S.temizlik);
  const bas = tsOf(gun, s.bas); let bit = tsOf(gun, s.bit); if (bit <= bas) bit += 864e5;
  return { bas, bit };
}
const kayitKisinin = (k, r) => k.grup === "guvenlik" ? anahtar(r.ad) === anahtar(k.ad) : (r.grup !== "guvenlik" && adKok(r.ad) === adKok(k.ad));

async function mesaiKontrol(env, sa, simdi) {
  const [ayar, izinDoc, planDoc] = await Promise.all([fsOku(sa, "puantaj/ayar"), fsOku(sa, "duyuru/izinler"), fsOku(sa, "duyuru/izin")]);
  const S = saatAyar(ayar); if (!S.gelmeyen && !S.cikis) return { atla: "kapalı" };
  const plan = planCoz(planDoc), izinler = (izinDoc && izinDoc.liste) || [];
  const bugun = trGun(simdi), dun = gunEkle(bugun, -1);
  const kisiler = kisiListesi(ayar, plan);
  /* 5.5.0 okuma tasarrufu: hiçbir vardiyanın giriş/çıkış kontrol penceresinde değilsek Firestore'a hiç sorgu atılmaz
     (eskiden 15 dakikada bir, gün boyu 3 günlük mesai + tüm vardiya değişimleri + tüm "gelemiyorum" kayıtları okunuyordu) */
  const tol0 = (+S.tolerans || 15) * 60e3; let pencere = false;
  for (const [, k] of kisiler) {
    for (const tur of (k.grup === "guvenlik" ? ["G", "N", "A"] : ["gunduz"])) for (const gun of [bugun, dun]) {
      const { bas, bit } = vardiyaSaat(S, k, tur, gun);
      const unutSaat = tur === "N" ? bit + 3 * 36e5 : Math.max(bit + 3 * 36e5, tsOf(gun, "23:00"));
      if ((S.gelmeyen && simdi >= bas + tol0 && simdi < bas + 4 * 36e5) || (simdi >= bit + 30 * 60e3 && simdi < unutSaat + 50 * 60e3)) { pencere = true; break; }
    }
    if (pencere) break;
  }
  if (!pencere) return { atla: "kontrol penceresi dışı" };
  const [mesai, degisim, gelemez] = await Promise.all([
    fsSorgu(sa, "mesai", [["ts", "GREATER_THAN_OR_EQUAL", simdi - 3 * 864e5]], ["ad", "grup", "kod", "tip", "ts", "uid", "unutuldu"]),
    // Sadece son 60 günde açılmış değişim talepleri (tarih bugün/dün olanlar işe yarar); onaylı olanlar burada süzülür
    fsSorgu(sa, "vardiya", [["ts", "GREATER_THAN_OR_EQUAL", simdi - 60 * 864e5]], ["ad", "karsi", "tarih", "karsiTarih", "durum"]).then(L => L.filter(v => v.durum === "onay")).catch(() => []),
    // Son 2 günde açılmış kayıtlar (gelemiyorum ±20 saat içinde aranıyor); tür burada süzülür
    fsSorgu(sa, "appointments", [["createdAt", "GREATER_THAN_OR_EQUAL", simdi - 2 * 864e5]], ["name", "rol", "createdAt", "status", "cat"]).then(L => L.filter(a => a.cat === "p_gelemiyorum")).catch(() => [])]);
  const turBugun = {}; const turBul = gun => ad => { const x = kisiler.find(([, k]) => anahtar(k.ad) === anahtar(ad)); return x ? vardiyaTuru(ayar, plan, izinler, x[1], gun) : null; };
  const tol = (+S.tolerans || 15) * 60e3;
  const gelmeyen = [], hatirlat = [], unut = [];
  for (const [key, k] of kisiler) {
    const R = mesai.filter(r => kayitKisinin(k, r)).sort((a, b) => a.ts - b.ts);
    if (!R.length) continue;                                         // son 3 günde QR kaydı olmayan (izinli / QR kullanmayan) kişi: uyarı yok
    // Not: 15 dakikada bir çalıştığı için okuma sayısı önemli (ücretsiz plan günde 50.000 okuma). 14 gün → 3 gün: günde ~55.000 yerine ~12.000 okuma.
    // 1) Gelmeyen: bugün (ve gece vardiyası için) başlangıç + tolerans geçti, giriş yok
    for (const gun of [bugun, dun]) {
      let tur = vardiyaTuru(ayar, plan, izinler, k, gun); tur = degisimUygula(degisim, k, gun, tur, turBul(gun));
      if (gun === bugun) turBugun[key] = tur;
      if (!tur) continue;
      const { bas } = vardiyaSaat(S, k, tur, gun);
      if (!(simdi >= bas + tol && simdi < bas + 4 * 36e5)) continue;
      if (R.some(r => r.tip === "giris" && r.ts >= bas - 3 * 36e5 && r.ts <= simdi)) continue;
      if (gelemez.some(a => a.status !== "iptal" && Math.abs(a.createdAt - bas) < 20 * 36e5 && (k.grup === "guvenlik" ? anahtar(a.name) === anahtar(k.ad) : adKok(a.name) === adKok(k.ad)))) continue;
      gelmeyen.push({ key, k, tur, bas, gun });
    }
    // 2) Çıkış unutma: son kayıt giriş, vardiya bitti
    const son = R[R.length - 1];
    if (son.tip === "giris" && simdi - son.ts < 30 * 36e5) {
      const gGun = trGun(son.ts), saat = trSaat(son.ts);
      let tur = k.grup === "guvenlik" ? (saat >= "16:00" || saat < "04:00" ? "N" : "G") : "gunduz";
      const gun = tur === "N" && saat < "04:00" ? gunEkle(gGun, -1) : gGun;
      const { bit } = vardiyaSaat(S, k, tur, gun);
      const unutSaat = tur === "N" ? bit + 3 * 36e5 : Math.max(bit + 3 * 36e5, tsOf(gun, "23:00"));
      if (S.cikis && simdi >= bit + 30 * 60e3 && simdi < unutSaat) hatirlat.push({ k, r: son, bit });
      if (simdi >= unutSaat) unut.push({ k, r: son, bit });
    }
  }
  const sonuc = { gelmeyen: gelmeyen.length, hatirlat: hatirlat.length, unut: unut.length };
  if (!gelmeyen.length && !hatirlat.length && !unut.length) return sonuc;
  const T = await telefonlar(sa);
  // Gelmeyenler: güvenlik → amirler + müdür; diğerleri → müdür + teknisyen. Kişi başına bir kez.
  const yeniG = [];
  if (S.gelmeyen) for (const x of gelmeyen) if (await ilkKezMi(sa, `gelmedi_${x.gun}_${x.tur}_${x.key}`.slice(0, 120))) yeniG.push(x);
  for (const [grupGuv, alici] of [[true, ["yonetim", "tesis"]], [false, ["tesis", "teknisyen"]]]) {
    const L = yeniG.filter(x => (x.k.grup === "guvenlik") === grupGuv); if (!L.length) continue;
    await gonder(env, sa, T.filter(t => alici.includes(t.rol)), { title: `⏰ İşe giriş yapılmadı · ${L.length} kişi`,
      body: kisa(L.map(x => `${x.k.ad} (${x.tur === "N" ? "gece " : x.tur === "G" ? "gündüz " : ""}${trSaat(x.bas)})`).join(", ") + " · QR ile giriş okutulmadı.", 180), tag: "gelmedi-" + bugun, onemli: true }, "puantaj.html");
  }
  for (const x of hatirlat) {
    if (!(await ilkKezMi(sa, "cikis_" + x.r.id))) continue;
    const hedef = T.filter(t => t.rol === "personel" && ((x.r.kod && t.kod === x.r.kod) || sade(t.ad) === sade(x.k.ad)));
    if (hedef.length) await gonder(env, sa, hedef, { title: "🏁 Çıkış okutmayı unuttunuz mu?", body: `Mesainiz ${trSaat(x.bit)}'de bitti. Çıkarken QR'ı okutun.`, tag: "cikis-" + x.r.id });
  }
  for (const x of unut) {
    if (!(await ilkKezMi(sa, "unutuldu_" + x.r.id))) continue;
    await fsEkle(sa, "mesai", { ad: x.r.ad || x.k.ad, grup: x.r.grup || x.k.grup, kod: x.r.kod || "", uid: x.r.uid || "", tip: "cikis", unutuldu: true, girisId: x.r.id, ts: simdi, nokta: "sistem" });
  }
  return sonuc;
}

/* =====================================================================
   YEDEK → Telegram (dosya). Firestore'dan gelen yanıt hiç çözümlenmeden (işlemci sınırı için) dosyaya eklenir.
   Sadece eklenen kayıtlar (mesai, devriye) günlük + aylık; değişebilenler son 60 gün günlük + ayda bir tümü.
   Geri yükleme: Teknisyen paneli → 💾 Yedek → "Yedekten geri yükle".
   ===================================================================== */
async function sorguHam(sa, koleksiyon, kosullar, ust) {
  const filtre = (kosullar || []).map(([f, op, v]) => ({ fieldFilter: { field: { fieldPath: f }, op, value: fsDeger(v) } }));
  const sorgu = { from: [{ collectionId: koleksiyon }], ...(filtre.length ? { where: filtre.length === 1 ? filtre[0] : { compositeFilter: { op: "AND", filters: filtre } } } : {}) };
  const r = await fetch(`${fsKok(sa)}${ust ? "/" + ust : ""}:runQuery`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ structuredQuery: sorgu }) });
  if (!r.ok) throw new Error("yedek " + koleksiyon + " " + r.status);
  return r.arrayBuffer();
}
async function yedekGonder(env, sa, ad, parcalar, aciklama, simdi) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT) throw new Error("TELEGRAM_TOKEN / TELEGRAM_CHAT eklenmemiş");
  const govde = ['{"bicim":"bz1-yedek-rest-1","proje":' + JSON.stringify(sa.project_id) + ',"tarih":' + simdi + ',"ad":' + JSON.stringify(ad) + ',"veri":{'];
  parcalar.forEach(([k, buf], i) => { govde.push((i ? "," : "") + JSON.stringify(k) + ":", buf); });
  govde.push("}}");
  const dosya = new Blob(govde, { type: "application/json" });
  const fd = new FormData();
  fd.append("chat_id", String(env.TELEGRAM_CHAT)); fd.append("disable_notification", "true");
  fd.append("caption", `💾 ${aciklama} · ${(dosya.size / 1024).toFixed(0)} KB\nGeri yüklemek için: Teknisyen paneli → 💾 Yedek → Yedekten geri yükle`);
  fd.append("document", dosya, `${ad}.json`);
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendDocument`, { method: "POST", body: fd });
  if (!r.ok) throw new Error("telegram " + r.status + " " + (await r.text()).slice(0, 120));
  return dosya.size;
}
async function yedekDurumYaz(sa, veri) {
  const fields = Object.fromEntries(Object.entries(veri).map(([k, v]) => [k, fsDeger(v)]));
  const maske = Object.keys(veri).map(k => "updateMask.fieldPaths=" + encodeURIComponent(k)).join("&");
  await fetch(`${fsKok(sa)}/ayar/yedek?${maske}`, { method: "PATCH", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields }) }).catch(() => {});
}
/* Değişebilen koleksiyonlar (tarih alanıyla) ve küçük koleksiyonlar (her seferinde tümü) */
const YEDEK_DEGISKEN = [["appointments", "createdAt"], ["tesis", "ts"], ["gorev", "ts"], ["tasinma", "ts"], ["vardiya", "ts"]];
// 6.1.1: muhasebe (aidat, daire borçları, telefonlar) Telegram yedeğine girmez; sadece teknisyen görür, yedeği muhasebe sayfasından indirilir
const YEDEK_KUCUK = [["puantaj"], ["kod"], ["ayar"], ["duyuru"]];
const YEDEK_EKLENEN = [["mesai", "ts"], ["devriye", "ts"]];
const kucukAd = ([k, ust]) => ust ? ust.replace(/\//g, "_") + "_" + k : k;
async function yedekCalis(env, sa, simdi) {
  const s = trSaat(simdi), bugun = trGun(simdi), ayBasi = bugun.endsWith("-01");
  const dilim = s >= "03:00" && s < "03:15" ? 0 : ayBasi && s >= "03:15" && s < "04:30" ? 1 + Math.floor((parseInt(s.slice(0, 2)) * 60 + parseInt(s.slice(3)) - 195) / 15) : -1;
  if (dilim < 0 || dilim > 5) return null;
  if (!(await ilkKezMi(sa, `yedek_${bugun}_${dilim}`))) return { atla: "alındı" };
  try {
    let ad, aciklama, parcalar = [];
    if (dilim === 0) {           // günlük: son 26 saatte eklenenler + son 60 günün değişebilen kayıtları + küçükler
      for (const [k, f] of YEDEK_EKLENEN) parcalar.push([k, await sorguHam(sa, k, [[f, "GREATER_THAN_OR_EQUAL", simdi - 26 * 36e5]])]);
      for (const [k, f] of YEDEK_DEGISKEN) parcalar.push([k, await sorguHam(sa, k, [[f, "GREATER_THAN_OR_EQUAL", simdi - 60 * 864e5]])]);
      for (const x of YEDEK_KUCUK) parcalar.push([kucukAd(x), await sorguHam(sa, x[0], [], x[1])]);
      ad = `yedek-gunluk-${bugun}`; aciklama = `Günlük yedek ${bugun}`;
    } else {                     // ayın 1'i: tam yedek, beş parça hâlinde
      const onceki = trGun(tsOf(bugun, "12:00") - 5 * 864e5).slice(0, 7), bas = tsOf(onceki + "-01", "00:00"), bit = tsOf(bugun, "00:00");
      if (dilim === 1) parcalar.push(["appointments", await sorguHam(sa, "appointments", [])]);
      if (dilim === 2) for (const [k] of YEDEK_DEGISKEN.slice(1)) parcalar.push([k, await sorguHam(sa, k, [])]);
      if (dilim === 3) parcalar.push(["mesai", await sorguHam(sa, "mesai", [["ts", "GREATER_THAN_OR_EQUAL", bas], ["ts", "LESS_THAN", bit]])]);
      if (dilim === 4) parcalar.push(["devriye", await sorguHam(sa, "devriye", [["ts", "GREATER_THAN_OR_EQUAL", bas], ["ts", "LESS_THAN", bit]])]);
      if (dilim === 5) for (const x of YEDEK_KUCUK) parcalar.push([kucukAd(x), await sorguHam(sa, x[0], [], x[1])]);
      const ne = ["", "arızalar (tümü)", "tesis, görev, taşınma, vardiya (tümü)", `mesai ${onceki}`, `devriye ${onceki}`, "puantaj, kodlar, ayarlar, muhasebe (tümü)"][dilim];
      ad = `yedek-aylik-${onceki}-${dilim}`; aciklama = `Aylık tam yedek ${dilim}/5 · ${ne}`;
    }
    const boyut = await yedekGonder(env, sa, ad, parcalar, aciklama, simdi);
    await yedekDurumYaz(sa, { son: simdi, sonAd: ad, sonBoyut: boyut, hata: "" });
    return { ad, boyut };
  } catch (e) {
    await yedekDurumYaz(sa, { hata: String(e.message || e).slice(0, 200), hataTs: simdi });
    throw e;
  }
}

/* Sabah 09:00: bakım takvimi (ayar/tesis.takvimOzet, uygulama hesaplar) + stok */
async function sabahOzet(env, sa, simdi) {
  const a = await fsOku(sa, "ayar/tesis"); if (!a) return { atla: "ayar yok" };
  const bugun = trGun(simdi);
  const L = ((a.takvimOzet && a.takvimOzet.liste) || []).map(x => ({ ...x, kalan: x.sonraki ? gunFarki(trGun(x.sonraki), bugun) : null }))
    .filter(x => x.sonraki && (x.kalan < 0 ? true : [30, 14, 7, 3, 1, 0].includes(x.kalan)));
  const S = Object.values(a.stok || {}).filter(x => x && x.ad && x.min != null && (+x.adet || 0) <= +x.min);
  if (!L.length && !S.length) return { atla: "yok" };
  if (!(await ilkKezMi(sa, "sabah_" + bugun))) return { atla: "zaten bildirildi" };
  const T = (await telefonlar(sa)).filter(t => t.rol === "teknisyen" || t.rol === "tesis");
  const gecen = L.filter(x => x.kalan < 0), yakin = L.filter(x => x.kalan >= 0).sort((x, y) => x.kalan - y.kalan);
  const parca = [];
  if (gecen.length) parca.push("Süresi geçti: " + gecen.map(x => x.ad).join(", "));
  if (yakin.length) parca.push(yakin.map(x => `${x.ad} ${x.kalan === 0 ? "bugün" : x.kalan + " gün"}`).join(", "));
  if (S.length) parca.push("Stok azaldı: " + S.map(x => `${x.ad} (${+x.adet || 0})`).join(", "));
  return gonder(env, sa, T, { title: gecen.length ? `🔧 Bakım zamanı geçti · ${gecen.length}` : L.length ? "📅 Yaklaşan bakımlar" : "📦 Stok azaldı", body: kisa(parca.join(" · "), 190), tag: "sabah-" + bugun }, "teknik.html#tesis");
}

/* =====================================================================
   PLANLI ELEKTRİK KESİNTİSİ (BEDAŞ) — her gün 07:00 ve 19:00'da Avcılar'daki planlı kesintilere bakar.
   Yeni bir kesinti varsa teknisyen, müdür, yönetim ve amirlere telefon bildirimi + Telegram + ana sayfalarında not (duyuru/kesinti).
   Sadece Tahtakale / Ispartakule / Begonya geçen kesintiler bildirilir. Değiştirmek için Cloudflare değişkeni KESINTI_MAHALLE: "Ad1,Ad2".
   Deneme: postacı adresi + "?kesinti=1" (bildirim göndermez, ne bulduğunu gösterir).
   ===================================================================== */
const trBuyuk = x => String(x || "").toLocaleUpperCase("tr").replace(/\s+/g, " ");
/* Karşılaştırma için Türkçe harfler sadeleşir (İSPARTAKULE = ISPARTAKULE) */
const esle = x => trBuyuk(x).replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ğ/g, "G").replace(/Ü/g, "U").replace(/Ö/g, "O").replace(/Ç/g, "C");
/* Bizimevler 1: Avcılar · Tahtakale Mahallesi · Ispartakule mevkii · Begonya Sokak */
const KESINTI_VARSAYILAN = "Tahtakale,Ispartakule,Begonya";
async function bedasListe() {
  const r = await fetch("https://www.bedas.com.tr/elektrik-getir", { method: "POST", body: "{}",
    headers: { "content-type": "application/json", "accept": "application/json, text/plain, */*", "origin": "https://www.bedas.com.tr", "referer": "https://www.bedas.com.tr/",
      "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36" } });
  const ham = await r.text();
  if (!r.ok) throw new Error("bedas " + r.status + " " + ham.slice(0, 80));
  let j; try { j = JSON.parse(ham); } catch (e) { throw new Error("bedas json değil: " + ham.slice(0, 80)); }
  const L = []; const gez = x => { if (Array.isArray(x)) x.forEach(gez); else if (x && typeof x === "object") { if (Object.values(x).some(v => typeof v === "string")) L.push(x); Object.values(x).forEach(v => { if (v && typeof v === "object") gez(v); }); } };
  gez(j); return L;
}
function kesintiYazi(x) {
  const k = Object.keys(x), bul = re => { const a = k.find(z => re.test(z)); return a ? x[a] : ""; };
  const bas = bul(/bas|start|begin/i), bit = bul(/bit|end|son/i), mah = bul(/mah|neigh|semt|adres|address|bolge|bölge/i), msj = bul(/mesaj|message|aciklama|açıklama|desc|detay/i);
  const parca = [bas && bit ? `${bas} – ${bit}` : "", mah, msj].filter(v => v && typeof v !== "object").map(String);
  return kisa(parca.length ? parca.join(" · ") : Object.values(x).filter(v => typeof v === "string" || typeof v === "number").join(" · "), 400);
}
async function kesintiBul(env) {
  const L = await bedasListe();
  const mah = String(env.KESINTI_MAHALLE || KESINTI_VARSAYILAN).split(",").map(esle).map(x => x.trim()).filter(Boolean);
  const avc = L.filter(x => esle(JSON.stringify(x)).includes("AVCILAR"));
  const bizim = mah.length ? avc.filter(x => { const t = esle(JSON.stringify(x)); return mah.some(m => t.includes(m)); }) : avc;
  return { toplam: L.length, avcilar: avc.length, bizim, mah, avcOrnek: avc.slice(0, 5).map(kesintiYazi), ornek: avc[0] || L[0] || null };
}
async function kesintiKontrol(env, sa, simdi) {
  const s = trSaat(simdi); if (!((s >= "07:00" && s < "07:15") || (s >= "19:00" && s < "19:15"))) return null;
  const { bizim } = await kesintiBul(env); if (!bizim.length) return { yok: true };
  const yeni = [];
  for (const x of bizim.slice(0, 10)) {
    const h = Array.from(new Uint8Array(await crypto.subtle.digest("SHA-1", new TextEncoder().encode(JSON.stringify(x))))).slice(0, 10).map(b => b.toString(16).padStart(2, "0")).join("");
    if (await ilkKezMi(sa, "kesinti_" + h)) yeni.push(kesintiYazi(x));
  }
  if (!yeni.length) return { atla: "zaten bildirildi" };
  // Ekranlara not: teknisyen, müdür, yönetim ve amirlerin ana sayfasında 36 saat görünür
  const notAlan = { metin: { stringValue: yeni.join("\n\n") }, sayi: { integerValue: String(yeni.length) }, ts: { integerValue: String(simdi) } };
  await fetch(`${fsKok(sa)}/duyuru/kesinti`, { method: "PATCH", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields: notAlan }) }).catch(() => {});
  const T = (await telefonlar(sa)).filter(t => YONETICI.includes(t.rol));
  const g = await gonder(env, sa, T, { title: `⚡ Planlı elektrik kesintisi · Avcılar${yeni.length > 1 ? " (" + yeni.length + ")" : ""}`, body: kisa(yeni.join(" | ") + " — Jeneratör yakıtını kontrol edin.", 220), tag: "kesinti-" + trGun(simdi), onemli: true }, "teknik.html#tesis");
  if (env.TELEGRAM_TOKEN && env.TELEGRAM_CHAT) await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, { method: "POST",
    body: new URLSearchParams({ chat_id: String(env.TELEGRAM_CHAT), text: "⚡ PLANLI ELEKTRİK KESİNTİSİ (BEDAŞ · Avcılar)\n\n" + yeni.map(y => "• " + y).join("\n\n") + "\n\n⛽ Jeneratör yakıtını ve çalışmasını kontrol edin.", disable_web_page_preview: "true" }) }).catch(() => {});
  return { bildirildi: yeni.length, ...g };
}

/* 🔐 6.9.0: Taşınma çıkışı kapanışı eksikse her sabah 09:00'da teknisyen, müdür ve yönetime tek bildirim.
   Çıkış günü geçmiş (dün ve öncesi, son 30 gün), iptal edilmemiş ve 4 adımdan biri işaretlenmemiş kayıtlar. Tamamlanınca kendiliğinden susar. */
const TAS_ADIM = [["yuz", "yüz tanıma/kart"], ["sayac", "sayaç"], ["bulut", "Bulut Pro"], ["arac", "araç"]];
async function tasKapanisKontrol(env, sa, simdi) {
  const bugun = trGun(simdi);
  const L = (await fsSorgu(sa, "tasinma", [["bit", "GREATER_THAN_OR_EQUAL", simdi - 30 * 864e5]], ["tur", "iptal", "bas", "blok", "daire", "cikisYap"]))
    .filter(k => k.tur === "cikis" && !k.iptal && +k.bas && trGun(+k.bas) < bugun)
    .map(k => ({ k, ek: TAS_ADIM.filter(([m]) => !(k.cikisYap && k.cikisYap[m])).map(([, ad]) => ad) }))
    .filter(x => x.ek.length).sort((a, b) => a.k.bas - b.k.bas);
  if (!L.length) return { atla: "eksik yok" };
  if (!(await ilkKezMi(sa, "tasKapanis_" + bugun))) return { atla: "zaten bildirildi" };
  const T = (await telefonlar(sa)).filter(t => t.rol === "teknisyen" || t.rol === "tesis" || t.rol === "yonetim");
  const govde = L.map(x => `${x.k.blok || ""}${x.k.daire ? "/" + x.k.daire : ""}: ${x.ek.join(", ")}`).join(" · ");
  return gonder(env, sa, T, { title: `🔐 Taşınma kapanışı eksik · ${L.length} daire`, body: kisa(govde, 190), tag: "taskapanis-" + bugun }, "teknik.html#tasinma");
}
async function zamanli(env, sa) {
  const simdi = Date.now(), s = trSaat(simdi), sonuc = {};
  try { sonuc.mesai = await mesaiKontrol(env, sa, simdi); } catch (e) { sonuc.mesai = { hata: String(e.message || e) }; }
  try { const y = await yedekCalis(env, sa, simdi); if (y) sonuc.yedek = y; } catch (e) { sonuc.yedek = { hata: String(e.message || e) }; }
  try { const k = await kesintiKontrol(env, sa, simdi); if (k) sonuc.kesinti = k; } catch (e) { sonuc.kesinti = { hata: String(e.message || e) }; }
  try { const y = await yanginNabizKontrol(env, sa, simdi); if (y) sonuc.yangin = y; } catch (e) { sonuc.yangin = { hata: String(e.message || e) }; }
  if (s >= "03:00" && s < "03:15") { try { sonuc.yetkiYedek = await yetkiYedekle(env, sa); } catch (e) { sonuc.yetkiYedek = { hata: String(e.message || e) }; } }
  if (s >= "09:00" && s < "09:30") { try { sonuc.sabah = await sabahOzet(env, sa, simdi); } catch (e) { sonuc.sabah = { hata: String(e.message || e) }; } }
  if (s >= "09:00" && s < "09:30") { try { sonuc.tasKapanis = await tasKapanisKontrol(env, sa, simdi); } catch (e) { sonuc.tasKapanis = { hata: String(e.message || e) }; } }
  return sonuc;
}

/* Hava: Atatürk Havalimanı (LTBA) gerçek ölçümü — METAR, NOAA aviationweather.gov. 10 dk önbellek.
   LTBA ölçümü yoksa İstanbul Havalimanı (LTFM). Sadece okunur, hiçbir kayıt tutulmaz. */
async function havaOlcum(ctx) {
  const anahtar = new Request("https://bizimevler-hava.local/metar-v1");
  const onbellek = caches.default;
  const eski = await onbellek.match(anahtar); if (eski) return eski.json();
  const r = await fetch("https://aviationweather.gov/api/data/metar?ids=LTBA,LTFM&format=json&hours=3", { headers: { "user-agent": "Bizimevler1-site/1.0" } });
  if (!r.ok) throw new Error("metar " + r.status);
  const L = await r.json();
  const sec = id => (Array.isArray(L) ? L : []).filter(x => x.icaoId === id && x.temp != null).sort((a, b) => (b.obsTime || 0) - (a.obsTime || 0))[0];
  const m = sec("LTBA") || sec("LTFM"); if (!m) throw new Error("ölçüm yok");
  const v = { icao: m.icaoId, obsTime: m.obsTime, reportTime: m.reportTime, temp: m.temp, dewp: m.dewp, wdir: m.wdir, wspd: m.wspd, wgst: m.wgst || null, wxString: m.wxString || "", clouds: (m.clouds || []).map(c => ({ cover: c.cover, base: c.base })), rawOb: m.rawOb };
  ctx.waitUntil(onbellek.put(anahtar, new Response(JSON.stringify(v), { headers: { "content-type": "application/json", "cache-control": "max-age=600" } })));
  return v;
}

/* =====================================================================
   TELEGRAM → site mesajları (arıza, asansör, elektrik, devriye…) artık buradan gider.
   Bot şifresi (TELEGRAM_TOKEN) sadece Cloudflare'de gizli durur; sitede yoktur.
   İstek, sitede oturum açmış birinin Firebase kimlik belgesini (ID token) taşımak zorundadır;
   imza Google'ın açık anahtarlarıyla doğrulanır. Kişi başına dakikada 15, toplam dakikada 60 mesaj sınırı.
   ===================================================================== */
let JWK = null;
async function googleAnahtarlar() {
  if (JWK && JWK.son > Date.now()) return JWK.k;
  const r = await fetch("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com");
  if (!r.ok) throw new Error("jwk " + r.status);
  const j = await r.json(); JWK = { k: j.keys || [], son: Date.now() + 3 * 36e5 }; return JWK.k;
}
const b64uCoz = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
async function kimlikDogrula(idToken, projeId) { const y = await kimlikYuk(idToken, projeId); return y ? y.sub : null; }
async function kimlikYuk(idToken, projeId) {
  const p = String(idToken || "").split("."); if (p.length !== 3) return null;
  let bas, yuk; try { bas = JSON.parse(new TextDecoder().decode(b64uCoz(p[0]))); yuk = JSON.parse(new TextDecoder().decode(b64uCoz(p[1]))); } catch (e) { return null; }
  const simdi = Math.floor(Date.now() / 1000);
  if (bas.alg !== "RS256" || yuk.aud !== projeId || yuk.iss !== "https://securetoken.google.com/" + projeId || !(yuk.exp > simdi) || !(yuk.iat <= simdi + 300) || !yuk.sub) return null;
  const jwk = (await googleAnahtarlar()).find(k => k.kid === bas.kid); if (!jwk) return null;
  const anahtar = await crypto.subtle.importKey("jwk", jwk, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", anahtar, b64uCoz(p[2]), new TextEncoder().encode(p[0] + "." + p[1]));
  return ok ? yuk : null;
}
const TG_SAY = new Map();
function tgSinir(uid) {
  const dk = Math.floor(Date.now() / 6e4);
  for (const k of TG_SAY.keys()) if (!k.endsWith("_" + dk)) TG_SAY.delete(k);
  const a = "u" + uid + "_" + dk, h = "hepsi_" + dk, na = (TG_SAY.get(a) || 0) + 1, nh = (TG_SAY.get(h) || 0) + 1;
  TG_SAY.set(a, na); TG_SAY.set(h, nh); return na <= 15 && nh <= 60;
}
async function tgSiteden(env, sa, g) {
  if (!env.TELEGRAM_TOKEN || !env.TELEGRAM_CHAT) return { hata: "TELEGRAM_TOKEN / TELEGRAM_CHAT eklenmemiş", kod: 500 };
  const uid = await kimlikDogrula(g.idToken, sa.project_id);
  if (!uid) return { hata: "kimlik", kod: 401 };
  if (!tgSinir(uid)) return { hata: "çok sık", kod: 429 };
  const temiz = (x, n) => String(x || "").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, n);
  if (g.tur === "tg") {
    const text = temiz(g.text, 3500); if (!text.trim()) return { hata: "boş", kod: 400 };
    const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendMessage`, { method: "POST", body: new URLSearchParams({ chat_id: String(env.TELEGRAM_CHAT), text, disable_web_page_preview: "true" }) });
    return r.ok ? { ok: true } : { hata: "telegram " + r.status, kod: 502 };
  }
  const m = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(String(g.foto || ""));
  if (!m || m[1].length > 700000) return { hata: "foto", kod: 400 };
  const fd = new FormData(); fd.append("chat_id", String(env.TELEGRAM_CHAT)); fd.append("caption", temiz(g.caption, 900));
  fd.append("photo", new Blob([b64uCoz(m[1].replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""))], { type: "image/jpeg" }), "foto.jpg");
  const r = await fetch(`https://api.telegram.org/bot${env.TELEGRAM_TOKEN}/sendPhoto`, { method: "POST", body: fd });
  return r.ok ? { ok: true } : { hata: "telegram " + r.status, kod: 502 };
}

/* =====================================================================
   BORSA İSTANBUL — sitenin piyasa şeridi için BIST 100 ve hisse fiyatları (Yahoo Finance, ~15 dk gecikmeli).
   GET ?borsa=XU100.IS,THYAO.IS  → [{sembol, ad, son, onceki, degisim, yuksek, dusuk, zaman, seri:[...]}]
   Aynı istek 60 sn önbellekte tutulur (Yahoo'ya yük bindirmemek için).
   ===================================================================== */
async function borsaTek(sembol) {
  let son;
  for (const h of ["query1", "query2"]) {
    try {
      const r = await fetch(`https://${h}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(sembol)}?interval=15m&range=1d`, { headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0 Safari/537.36", "accept": "application/json" } });
      if (!r.ok) { son = "yahoo " + r.status; continue; }
      const j = await r.json(), x = j && j.chart && j.chart.result && j.chart.result[0]; if (!x) { son = "veri yok"; continue; }
      const m = x.meta || {}, kap = ((x.indicators && x.indicators.quote && x.indicators.quote[0] && x.indicators.quote[0].close) || []).filter(v => v != null);
      const sonF = +m.regularMarketPrice, onc = +(m.chartPreviousClose || m.previousClose || 0);
      return { sembol, ad: m.shortName || m.longName || sembol, son: sonF, onceki: onc, degisim: onc ? (sonF - onc) / onc * 100 : 0,
        yuksek: +(m.regularMarketDayHigh || Math.max(...kap, sonF)), dusuk: +(m.regularMarketDayLow || Math.min(...kap, sonF)), zaman: (m.regularMarketTime || 0) * 1000, para: m.currency || "TRY", seri: kap.slice(-40) };
    } catch (e) { son = String(e.message || e); }
  }
  return { sembol, hata: son || "alınamadı" };
}
async function borsaYanit(req, url) {
  const L = [...new Set(String(url.searchParams.get("borsa") || "XU100.IS").toUpperCase().split(",").map(x => x.trim()).filter(x => /^[A-Z0-9.^=-]{1,15}$/.test(x)))].slice(0, 12);
  const anahtar = new Request("https://borsa.onbellek/" + L.join(","), { method: "GET" });
  const c = caches.default, eski = await c.match(anahtar); if (eski) return new Response(eski.body, { headers: { "content-type": "application/json; charset=utf-8", ...CORS } });
  const veri = await Promise.all(L.map(borsaTek));
  const yanit = JSON.stringify(veri);
  if (veri.some(v => !v.hata)) await c.put(anahtar, new Response(yanit, { headers: { "content-type": "application/json", "cache-control": "max-age=60" } }));
  return new Response(yanit, { headers: { "content-type": "application/json; charset=utf-8", ...CORS } });
}


/* ---------- SAHA IŞIKLARI: halı saha + tenis kortu (WT32-ETH01 kartları · Realtime Database) ----------
   Gerekli: RTDB_URL (Cloudflare değişkeni, ör. https://…firebasedatabase.app),
            CIHAZ_HALISAHA ve CIHAZ_TENIS (gizli, her kartın kendi anahtarı)
   5.6.0: istekler "saha" taşır (halisaha | tenis; yoksa halisaha). islem:"durum" + saha:"hepsi" iki sahayı tek yanıtta verir.
   Kart:  {tur:"cihazAnahtar", cihaz, anahtar} → yalnızca Realtime Database'e yetkili 1 saatlik erişim anahtarı
          (Firestore'a erişemez; kişisel veriler Firestore'da kalır)
   Site:  {tur:"halisaha", islem:"durum"|"ac"|"kapat"|"program", sure, ad, kod, idToken}
          Yetki: teknisyen, yönetim, müdür (e-postayla) · güvenlik (aktif güvenlik koduyla). Kim yaptıysa kayda yazılır. */
const TEKNISYEN_EPOSTA = ["teknisyenzeynel91@gmail.com"];
const CIHAZLAR = ["halisaha", "tenis"];
const SAHA_AD = { halisaha: "Halı saha", tenis: "Tenis kortu" };
const YETKI_ON = new Map();   // uid+kod → {kim, son}
let ROLLER_ON = null;   // ayar/roller 10 dk önbellek (Firestore okuma kotası)
/* Yetki yedeği (5.4.4): Firestore günlük okuma kotası dolunca (429) halı saha durmasın.
   Her başarılı okumada yetki bilgisi Realtime Database'e (cihaz/halisaha/yedek) kopyalanır; Firestore hata verirse oradan okunur.
   Kod numarası açık yazılmaz (SHA-256 özeti anahtar olur). */
const YEDEK_YAZ = new Map();   // aynı bilgiyi 6 saatte bir kez yaz
async function yedekAnahtar(x) { const h = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode("bz1|" + x))); return [...h.slice(0, 12)].map(b => b.toString(16).padStart(2, "0")).join(""); }
async function yedekYaz(env, sa, yol, v, zorla) {
  try { const j = JSON.stringify(v), o = YEDEK_YAZ.get(yol); if (!zorla && o && o.j === j && o.son > Date.now()) return;
    await rt(env, sa, "PUT", "cihaz/halisaha/yedek/" + yol, { ...v, ts: Date.now() }); YEDEK_YAZ.set(yol, { j, son: Date.now() + 6 * 36e5 }); } catch (e) {}
}
/* 5.6.1: yetki önce Realtime Database yedeğinden okunur (kota yok); yedek 6 saatten eskiyse Firestore'dan tazelenir.
   Firestore hata verirse (429 kota vb.) yedek kaç saatlik olursa olsun kullanılır. Gece 03:00'te amir/yönetim kodları
   ve roller topluca yedeğe yazılır; böylece amir o hafta hiç girmemiş olsa da kota dolduğu gün ışıkları açabilir. */
const YEDEK_TAZE = 6 * 36e5;
async function rollerOku(sa, env) {
  if (ROLLER_ON && ROLLER_ON.son > Date.now()) return ROLLER_ON.r;
  const y = env ? await rt(env, sa, "GET", "cihaz/halisaha/yedek/roller").catch(() => null) : null;
  if (y && y.ts && Date.now() - y.ts < YEDEK_TAZE) { ROLLER_ON = { r: y, son: Date.now() + 10 * 6e4 }; return y; }
  try { const r = await fsOku(sa, "ayar/roller"); ROLLER_ON = { r, son: Date.now() + 10 * 6e4 };
    if (env && r) await yedekYaz(env, sa, "roller", { tesis: r.tesis || [], yonetim: r.yonetim || [], eski: r.eski || [] }, true); return r; }
  catch (e) { if (ROLLER_ON) return ROLLER_ON.r;
    if (y) { ROLLER_ON = { r: y, son: Date.now() + 10 * 6e4 }; return y; }
    throw e; }
}
const kodYedekV = k => k ? { aktif: k.aktif === true, tip: k.tip || "", vardiya: k.vardiya || "", rol: k.rol || "", ad: k.ad || "", kamera: k.kamera === true } : { aktif: false };
async function kodOku(sa, env, kod) {
  const ya = "kod/" + await yedekAnahtar(kod);
  const y = await rt(env, sa, "GET", "cihaz/halisaha/yedek/" + ya).catch(() => null);
  if (y && y.ts && Date.now() - y.ts < YEDEK_TAZE) return y;
  try { const k = await fsOku(sa, "kod/" + kod); await yedekYaz(env, sa, ya, kodYedekV(k), true); return k; }
  catch (e) { if (y) return y; throw e; }
}
/* Gece toplu yedek: aktif kodlardan saha ışığı yetkisi olanlar (amir, müdür, yönetim, teknik) + roller */
async function yetkiYedekle(env, sa) {
  if (!env.RTDB_URL) return { atla: "RTDB_URL yok" };
  const YON = ["Güvenlik Amiri", "Site Müdürü", "Yönetim", "Teknik"];
  const L = await fsSorgu(sa, "kod", [["aktif", "EQUAL", true]], ["aktif", "tip", "vardiya", "rol", "ad", "kamera"]);
  let n = 0;
  for (const k of L) { const r = k.tip === "guvenlik" ? k.vardiya : k.rol; if (!YON.includes(r) && k.kamera !== true) continue;
    await yedekYaz(env, sa, "kod/" + await yedekAnahtar(k.id), kodYedekV(k), true); n++; }
  try { const r = await fsOku(sa, "ayar/roller"); if (r) await yedekYaz(env, sa, "roller", { tesis: r.tesis || [], yonetim: r.yonetim || [], eski: r.eski || [] }, true); } catch (e) {}
  return { kod: n };
}
const HS_SAY = new Map();
function hsSinir(anahtar, n) {
  const dk = Math.floor(Date.now() / 6e4);
  for (const k of HS_SAY.keys()) if (!k.endsWith("_" + dk)) HS_SAY.delete(k);
  const a = anahtar + "_" + dk, v = (HS_SAY.get(a) || 0) + 1; HS_SAY.set(a, v); return v <= n;
}
async function esitMi(a, b) {
  const h = async x => new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(String(x))));
  const [x, y] = await Promise.all([h(a), h(b)]); let f = 0; for (let i = 0; i < x.length; i++) f |= x[i] ^ y[i]; return f === 0 && String(a).length > 0;
}
async function rt(env, sa, yontem, yol, govde, ek = "") {
  if (!env.RTDB_URL) throw new Error("RTDB_URL eklenmemiş");
  const r = await fetch(`${String(env.RTDB_URL).replace(/\/$/, "")}/${yol}.json?access_token=${await erisim(sa, KAPSAM_RT)}${ek}`,
    { method: yontem, headers: { "content-type": "application/json" }, ...(govde !== undefined ? { body: JSON.stringify(govde) } : {}) });
  if (!r.ok) throw new Error("rtdb " + yol + " " + r.status);
  return r.json();
}
async function hsKim(env, sa, g) {
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk){ g._neden = "oturum doğrulanamadı, uygulamadan çıkış yapıp tekrar girin"; return null; }
  const kod = /^\d{6}$/.test(String(g.kod || "")) ? String(g.kod) : "";
  const anahtar = yuk.sub + "|" + kod, on = YETKI_ON.get(anahtar);
  if (on && on.son > Date.now()) return on.kim;
  try { return await hsKimBul(env, sa, g, yuk, kod, anahtar); }
  catch (e) { if (on && on.kim && on.son + 864e5 > Date.now()) return on.kim; throw e; }   // Firestore okuma kotası/hatası: son 24 saatteki yetki geçerli sayılır
}
async function hsKimBul(env, sa, g, yuk, kod, anahtar) {
  const anonim = (yuk.firebase && yuk.firebase.sign_in_provider) === "anonymous";
  // E-posta: teknisyen hesabı doğrulama olmadan da kabul edilir (Firebase'de aynı e-postayla ikinci hesap açılamaz);
  // müdür/yönetim için doğrulanmış e-posta ya da eski (doğrulama öncesi) listede olmak gerekir — Firestore kurallarıyla aynı
  const eposta = !anonim ? String(yuk.email || "").toLowerCase().trim() : "", dogru = yuk.email_verified === true;
  const adTemiz = x => String(x || "").replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, 40);
  let kim = null;
  if (eposta && TEKNISYEN_EPOSTA.includes(eposta)) kim = { ad: adTemiz(g.ad) || "Teknisyen", rol: "teknisyen", program: true };
  else if (eposta) {
    let r = null; try { r = await rollerOku(sa, env); } catch (e) { g._rhata = e; }   // 5.4.5: roller okunamazsa kodla girişi yine dene
    const low = L => (L || []).map(x => String(x).toLowerCase().trim());
    if (r && !dogru && !low(r.eski).includes(eposta)) g._neden = "e-posta doğrulanmamış (" + eposta + ")";
    else if (r && low(r.tesis).includes(eposta)) kim = { ad: adTemiz(g.ad) || "Müdür", rol: "mudur", program: true };
    else if (r && low(r.yonetim).includes(eposta)) kim = { ad: adTemiz(g.ad) || "Yönetim", rol: "yonetim", program: true };
  }
  // Kodla giriş: yalnızca güvenlik amirleri ve yönetim kodlu kişiler (Site Müdürü, Yönetim, Teknik); sıradan görevliler değil
  if (!kim && kod) {
    const k = await kodOku(sa, env, kod), YON = ["Güvenlik Amiri", "Site Müdürü", "Yönetim", "Teknik"];
    const r = k && k.aktif === true ? (k.tip === "guvenlik" ? k.vardiya : k.rol) : "";
    if (YON.includes(r)) kim = { ad: adTemiz(k.ad) || r, rol: r === "Güvenlik Amiri" ? "amir" : r === "Site Müdürü" ? "mudur" : "yonetim", program: r !== "Güvenlik Amiri" };
    else if (k && k.aktif === true && !g._neden) g._neden = "bu kodun saha ışıkları yetkisi yok (yalnızca amir ve yönetim)";
  }
  if (!kim && g._rhata) throw g._rhata;
  if (kim) YETKI_ON.set(anahtar, { kim, son: Date.now() + 5 * 6e4 });
  else if (!g._neden) g._neden = eposta ? eposta + " yetkili listesinde yok" : anonim ? "kodla girişte güvenlik kodu gerekli" : "hesapta e-posta yok";
  return kim;
}
async function hsDurum(env, sa, c) {
  const [durum, program, log] = await Promise.all([
    rt(env, sa, "GET", `cihaz/${c}/durum`), rt(env, sa, "GET", `cihaz/${c}/komut/program`),
    rt(env, sa, "GET", `cihaz/${c}/log`, undefined, `&orderBy=%22%24key%22&limitToLast=8`)]);
  const L = Object.entries(log || {}).sort((a, b) => a[0] < b[0] ? 1 : -1).map(([, v]) => v);
  return { durum: durum || {}, program: program || null, log: L, simdi: Date.now() };
}
async function halisaha(env, sa, g, ip) {
  const c = CIHAZLAR.includes(String(g.saha || "")) ? String(g.saha) : "halisaha";
  // aynı Wi-Fi'deki tüm telefonlar tek IP görünür: durum okuması için geniş, komut için kişi başı sınır (aşağıda)
  if (!hsSinir("ip" + ip, String(g.islem || "durum") === "durum" ? 150 : 40)) return { hata: "Çok sık istek, biraz sonra tekrar deneyin", kod: 429 };
  const kim = await hsKim(env, sa, g); if (!kim) return { hata: "Bu işlem için yetkiniz yok" + (g._neden ? " · " + g._neden : ""), kod: 403 };
  // Şimdilik yalnızca teknisyen. Güvenlik, müdür ve yönetime açmak için Cloudflare'de HALISAHA_HERKES = "1" ekleyin.
  // Yetkililer: teknisyen, müdür/yönetim e-posta girişi, güvenlik amirleri ve yönetim kodlu kişiler (hsKim)
  const islem = String(g.islem || "durum");
  if (islem === "durum" && g.saha === "hepsi") {
    const L = await Promise.all(CIHAZLAR.map(x => hsDurum(env, sa, x).catch(e => ({ hata: String(e.message || e), durum: {}, log: [], simdi: Date.now() }))));
    return { sahalar: Object.fromEntries(CIHAZLAR.map((x, i) => [x, { ...L[i], ad: SAHA_AD[x] }])), simdi: Date.now(), kim: { rol: kim.rol, program: kim.program } };
  }
  if (islem === "durum") return { ...(await hsDurum(env, sa, c)), saha: c, kim: { rol: kim.rol, program: kim.program } };
  if (!hsSinir("k" + kim.rol + kim.ad, 8)) return { hata: "Çok sık deneme, 1 dakika bekleyin", kod: 429 };
  if (islem === "ac" || islem === "kapat") {
    const acik = islem === "ac", sure = [1, 2, 3].includes(Number(g.sure)) ? Number(g.sure) : 0;
    const bitis = acik && sure ? Date.now() + sure * 36e5 : 0;
    await rt(env, sa, "PUT", `cihaz/${c}/komut/istek`, { acik, bitis, kim: kim.ad, rol: kim.rol, ts: { ".sv": "timestamp" } });
    await rt(env, sa, "POST", `cihaz/${c}/log`, { tur: "komut", acik, bitis, kim: kim.ad, rol: kim.rol, ts: { ".sv": "timestamp" } });
    return { ok: true, ...(await hsDurum(env, sa, c)), saha: c, kim: { rol: kim.rol, program: kim.program } };
  }
  if (islem === "program") {
    if (!kim.program) return { hata: "Programı teknisyen, müdür ya da yönetim değiştirir", kod: 403 };
    const p = g.program || {}, ok = x => /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(String(x));
    if (!ok(p.hi) || !ok(p.hs)) return { hata: "Saatler hatalı", kod: 400 };
    const v = { aktif: p.aktif !== false, hi: p.hi, hs: p.hs };
    await rt(env, sa, "PUT", `cihaz/${c}/komut/program`, v);
    await rt(env, sa, "POST", `cihaz/${c}/log`, { tur: "program", ...v, kim: kim.ad, rol: kim.rol, ts: { ".sv": "timestamp" } });
    return { ok: true, ...(await hsDurum(env, sa, c)), saha: c, kim: { rol: kim.rol, program: kim.program } };
  }
  return { hata: "bilinmeyen işlem", kod: 400 };
}
async function cihazAnahtar(env, sa, g, ip) {
  if (!hsSinir("cihaz" + ip, 6)) return { hata: "çok sık", kod: 429 };
  const c = String(g.cihaz || ""); if (!CIHAZLAR.includes(c)) return { hata: "cihaz", kod: 400 };
  const gizli = env["CIHAZ_" + c.toUpperCase()];
  if (!gizli || !(await esitMi(g.anahtar || "", gizli))) return { hata: "anahtar", kod: 401 };
  if (!env.RTDB_URL) return { hata: "RTDB_URL eklenmemiş", kod: 500 };
  return { token: await erisim(sa, KAPSAM_RT), db: String(env.RTDB_URL).replace(/^https:\/\//, "").replace(/\/$/, ""), sure: Math.floor(((ERISIM_K[KAPSAM_RT] || {}).son - Date.now()) / 1000) };
}


/* ===== 📹 5.8.0: Kamera sağlığı (güvenlik odası bilgisayarındaki köprü → RTDB "kamera/") =====
   Köprü (araclar/kamera-kopru) 5 dakikada bir kayıt cihazlarına (NVR) sorar, sonucu buraya gönderir.
   POST {tur:"kamera", anahtar, nabiz?, nvr?:[{ad, ok, hata, k:[[kanal, ad, 1|0], ...]}]}  · anahtar = gizli değişken CIHAZ_KAMERA
   POST {tur:"kameraOku", idToken, kod}  · yalnız amir / müdür / yönetim / teknik (saha ışıklarıyla aynı yetki)
   Değişiklik yoksa köprü yalnız "nabız" yollar; tam liste değişince ya da saatte bir yazılır. Firestore'a dokunmaz. */
const KAM_BELLEK = { durum: null, nabiz: null, ts: 0 };
const kmTemiz = (x, n) => String(x == null ? "" : x).replace(/[\u0000-\u001f<>]/g, "").trim().slice(0, n);
// Windows PowerShell 5.1 diziyi bazen {"value":[...],"Count":3} diye yollar; {n,a,o} biçimi de kabul edilir
function kmKanal(c) {
  if (c && !Array.isArray(c) && Array.isArray(c.value)) c = c.value;
  if (c && !Array.isArray(c) && typeof c === "object") c = [c.n, c.a, c.o];
  if (!Array.isArray(c)) return null;
  const no = parseInt(c[0]); if (!(no > 0)) return null;
  return [Math.min(999, no), kmTemiz(c[1], 48), c[2] === true || c[2] === 1 || c[2] === "1" ? 1 : 0];
}
/* 6.15.0: Saatlik kamera geçmişi. Her ping turunda (en sık 4 dk'da bir sayılır) o saatin kutusuna yazılır:
   kamera/saatlik/{gün}/{SS} = { n: tur sayısı, d: "kamera başına cevapsız tur sayısı, …", pv, ts }. 3 günden eskisi silinir. */
async function kamSaatlik(env, sa, p, pv, simdi) {
  const gun = trGun(simdi), sa2 = p2(new Date(simdi + TR).getUTCHours()), yol = `kamera/saatlik/${gun}/${sa2}`;
  const eski = await rt(env, sa, "GET", yol).catch(() => null);
  if (eski && eski.ts && simdi - eski.ts < 4 * 6e4) return;          // köprü sık yolladıysa aynı turu iki kez sayma
  const ayni = eski && eski.pv === pv, d = ayni ? String(eski.d || "").split(",").map(x => parseInt(x) || 0) : [];
  for (let i = 0; i < p.length; i++) d[i] = (d[i] || 0) + (p[i] === "0" ? 1 : 0);
  await rt(env, sa, "PUT", yol, { n: Math.min(999, (ayni ? +eski.n || 0 : 0) + 1), d: d.slice(0, 600).map(x => Math.min(999, x)).join(","), pv, ts: simdi });
  if (sa2 === "00" && !eski) await rt(env, sa, "DELETE", "kamera/saatlik/" + trGun(simdi - 3 * 864e5)).catch(() => {});
}
async function kameraYaz(env, sa, g, ip) {
  if (!hsSinir("kamera" + ip, 6)) return { hata: "çok sık", kod: 429 };
  if (!env.CIHAZ_KAMERA || !(await esitMi(g.anahtar || "", env.CIHAZ_KAMERA))) return { hata: "anahtar", kod: 401 };
  const simdi = Date.now(), nabiz = { ts: simdi, surum: kmTemiz(g.surum, 12), sure: Math.max(0, Math.min(600, +g.sure || 0)) };
  if (Array.isArray(g.nvr)) {
    const nvr = g.nvr.slice(0, 12).map(n => ({ ad: kmTemiz(n.ad, 40), ok: n.ok === true, hata: kmTemiz(n.hata, 120),
      k: (Array.isArray(n.k) ? n.k : []).slice(0, 128).map(kmKanal).filter(Boolean) }));
    const durum = kamIptalSuz({ ts: simdi, nvr }, await kamIptalOku(env, sa));
    await rt(env, sa, "PUT", "kamera/durum", durum); KAM_BELLEK.durum = durum;
  }
  await rt(env, sa, "PUT", "kamera/nabiz", nabiz); KAM_BELLEK.nabiz = nabiz; KAM_BELLEK.ts = simdi;
  // 6.5.0: köprü 2.x rehberdeki her IP'ye ping atar: p = "1101…" (rehber sırasıyla), pv = köprünün bildiği rehber sürümü
  const cevap = { ok: true };
  if (typeof g.p === "string" && /^[01]{1,600}$/.test(g.p) && +g.pv > 0) {
    const ping = { ts: simdi, pv: +g.pv, s: g.p }; await rt(env, sa, "PUT", "kamera/ping", ping); KAM_BELLEK.ping = ping;
    try { await kamSaatlik(env, sa, g.p, +g.pv, simdi); } catch (e) { cevap.saatlikHata = String(e.message || e).slice(0, 80); }
    const gn = g.gun || {};
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(gn.t || "")) && +gn.n > 0) {
      const sayi = x => String(x || "").split(",").slice(0, 600).map(v => Math.max(0, Math.min(999, parseInt(v) || 0))).join(",");
      await rt(env, sa, "PUT", "kamera/gecmis/" + gn.t, { n: Math.min(999, +gn.n), d: sayi(gn.d), f: sayi(gn.f), pv: +g.pv });
    }
  }
  try {   // rehber değiştiyse köprüye yenisini ver: [ip, grupKodu, kanal]
    if (!KAM_BELLEK.rehberTs || simdi - KAM_BELLEK.rehberTs > 10 * 6e4) { KAM_BELLEK.rehber = await rt(env, sa, "GET", "kamera/rehber").catch(() => null); KAM_BELLEK.rehberTs = simdi; }
    const rh = KAM_BELLEK.rehber;
    if (rh && rh.ts && +g.pv !== rh.ts && g.surum && /^2\./.test(String(g.surum))) cevap.rehber = { pv: rh.ts, L: (rh.liste || []).map(c => [c.ip, kamGrupKod(c.g), /^NVR/i.test(c.ch) ? 0 : parseInt(String(c.ch).replace(/\D/g, "")) || 0]) };
  } catch (e) {}
  if (typeof g.p === "string" && +g.pv > 0) { try { cevap.toplu = await kamTopluKontrol(env, sa, g.p, +g.pv, simdi); } catch (e) { cevap.topluHata = String(e.message || e).slice(0, 80); } }
  if (simdi - (KAM_BELLEK.kapatTs || 0) >= 14 * 6e4) { try {
    if (!KAM_BELLEK.durum) KAM_BELLEK.durum = await rt(env, sa, "GET", "kamera/durum").catch(() => null);
    cevap.kapanan = await kamOtoKapat(env, sa, KAM_BELLEK.durum, simdi); } catch (e) { cevap.kapatHata = String(e.message || e).slice(0, 80); } }
  return cevap;
}
/* 6.6.0: Toplu kamera düşüşü bildirimi. Bir blokta ≥4 kamera ve bloğun ≥%25'i aynı anda düşerse (tek tek arıza değil,
   switch / PoE / elektrik) teknisyene anında bildirim. Yanlış alarm olmasın diye iki ardışık raporda (≥3 dk) görülmeli.
   Aynı olay için tekrar gönderilmez; blok düzelince "geri geldi" bildirimi gider. Durum: kamera/toplu {B4:{ilk, n, top, gonderildi}} */
const kamBlokBul = ad => { const m = String(ad || "").toLocaleUpperCase("tr-TR").replace(/[İ]/g, "I").match(/(?:^|[^A-Z0-9])([A-F])\s*[-_.]?\s*0?([1-9])(?![0-9])/); return m ? m[1] + m[2] : ""; };
/* 6.10.0: Toplu kamera düşüşü → Arıza Listesi'ne tek kayıt (Kontrol Merkezi'nin "Arıza bildir" kaydıyla aynı yapı) */
async function kamTopluAriza(sa, b, L, top, K, simdi) {
  const nvAd = Object.keys(K).sort((a, c) => K[c].length - K[a].length)[0] || "";
  const iz = nvAd ? `[kam:${nvAd}:${K[nvAd].sort((a, c) => a - c).join(",")}]` : "";
  let desc = `⚡ ${b} bloğunda ${L.length} kamera birden ağdan düştü (${top} kameradan). Tek tek kamera arızası olma ihtimali düşük: ${b} switch'i, PoE adaptörü ve elektriği kontrol edilmeli. Düşenler: `;
  let liste = L.join(", "); const yer = 490 - desc.length - iz.length - 2; if (liste.length > yer) liste = liste.slice(0, Math.max(0, yer - 1)) + "…";
  desc = `${desc}${liste} ${iz}`.trim();
  const veri = { src: "personel", rol: "Kontrol Merkezi", cat: "p_diger", issues: ["Toplu kamera düşüşü"], desc, name: "Postacı (otomatik)",
    phone: "", block: /^[A-F]\d{1,2}$/.test(b) ? b : "", kat: "", alan: "", flat: "", fotoSayi: 0, uid: "postaci", status: "bekliyor", note: "", createdAt: simdi, kaynak: "kamera", otomatik: true };
  const fields = Object.fromEntries(Object.entries(veri).map(([a, v]) => [a, fsDeger(v)]));
  const r = await fetch(`${fsKok(sa)}/appointments`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error("ekle " + r.status);
  return belgeId((await r.json()).name);
}
/* 6.10.1: Kamera bildirimleri kime gider: teknisyen (Kamera Merkezi açılır) + yönetim/tesis girişi ve Yönetim grubundaki kodlu kişiler (Ali, Tuğrul…) (Canlı Kontrol açılır) */
function kamAlicilar(env, sa, yalnizTek) {
  return async (title, body, tag) => {
    const T = await telefonlar(sa);
    const tek = T.filter(t => t.rol === "teknisyen");
    const yon = T.filter(t => t.rol === "yonetim" || t.rol === "tesis" || (t.rol === "personel" && /y[öo]netim|m[üu]d[üu]r/i.test(String(t.grup || ""))));
    if (tek.length) await gonder(env, sa, tek, { title, body, tag }, "kamera.html");
    if (yon.length && !yalnizTek) await gonder(env, sa, yon, { title, body, tag }, "kontrol.html");
  };
}
async function kamTopluKontrol(env, sa, pS, pv, simdi) {
  const rh = KAM_BELLEK.rehber; if (!rh || !Array.isArray(rh.liste) || rh.ts !== pv) return null;
  const durum = KAM_BELLEK.durum && simdi - (KAM_BELLEK.durum.ts || 0) < 15 * 6e4 ? KAM_BELLEK.durum : null;
  const iptal = await kamIptalOku(env, sa), NV = (durum && durum.nvr) || [], top = {}, dus = {}, dusK = {}, ulas = {}, ulasNv = {};
  rh.liste.forEach((c, i) => {
    if (/^NVR/i.test(c.ch)) return;
    const gk = kamGrupKod(c.g), no = parseInt(String(c.ch || "").replace(/\D/g, "")) || 0;
    if (iptal[gk + "|" + no]) return;
    const b = kamBlokBul(c.ad); if (!b) return;
    const p = pS[i], nv = NV.find(x => kamGrupKod(x.ad) === gk), kanal = nv && nv.ok ? (nv.k || []).find(x => x[0] === no) : null;
    // 6.10.1: "düştü" sadece kayıt cihazı (NVR) kanalı kapalı derse. NVR okunamadıysa ping tek başına "erişilemiyor" sayılır (yanlış alarm olmasın)
    const asagi = kanal ? (!kanal[2] && p !== "1") : false, ulasmaz = !kanal && p === "0";
    if (ulasmaz) { (ulas[b] = ulas[b] || []).push(String(c.ad || c.ip).replace(/^\d+-\s*/, "").slice(0, 30)); if (nv) (ulasNv[b] = ulasNv[b] || new Set()).add(nv.ad); else (ulasNv[b] = ulasNv[b] || new Set()).add(String(c.g || "").slice(0, 20)); }
    top[b] = (top[b] || 0) + 1; if (asagi) { (dus[b] = dus[b] || []).push(String(c.ad || c.ip).replace(/^\d+-\s*/, "").slice(0, 30));
      if (nv && no) { const K = (dusK[b] = dusK[b] || {}); (K[nv.ad] = K[nv.ad] || []).push(no); } }
  });
  const eski = (await rt(env, sa, "GET", "kamera/toplu").catch(() => null)) || {}, yeni = {}, olay = [];
  const tel = () => kamAlicilar(env, sa);
  // a) Kayıt cihazının teyit ettiği toplu düşüş: art arda 2 rapor (≥4 dk)
  for (const [b, L] of Object.entries(dus)) {
    if (!(L.length >= 4 && L.length / top[b] >= 0.25)) continue;
    const e = eski[b] || {}, x = { ilk: e.ilk || simdi, say: (e.tur === "ulas" ? 0 : e.say || 0) + 1, tur: "dus", n: L.length, top: top[b], gonderildi: e.tur === "ulas" ? 0 : e.gonderildi || 0, ...(e.aid ? { aid: e.aid } : {}) };
    if (!x.gonderildi && x.say >= 2 && simdi - x.ilk >= 4 * 6e4) {
      try { await tel()(`⚡ ${b} bloğunda ${L.length} kamera birden düştü`, kisa(`Kayıt cihazı da doğruladı: ${top[b]} kameradan ${L.length}'i görüntü vermiyor. Tek tek arıza değil gibi: önce ${b} switch'ini, PoE adaptörünü ve elektriğini kontrol edin. (${L.slice(0, 5).join(", ")}${L.length > 5 ? "…" : ""})`, 230), "kamtoplu-" + b); x.gonderildi = simdi; olay.push(b); } catch (err) {}
      // 6.10.0: arıza kaydı da açılır (bir düşüşte bir kez). [kam:...] etiketi sayesinde kameralar 30 dk düzgün çalışınca kayıt kendiliğinden kapanır.
      if (x.gonderildi && !x.aid) { try { x.aid = await kamTopluAriza(sa, b, L, top[b], dusK[b] || {}, simdi); } catch (err) { x.aidHata = String(err.message || err).slice(0, 60); } }
    }
    yeni[b] = x;
  }
  // b) Kayıt cihazına da ulaşılamıyor, kameralar ping'e cevap vermiyor: yumuşak uyarı. 6.11.0: art arda 5 rapor (≥15 dk),
  //    aynı kayıt cihazına bağlı bloklar TEK bildirimde toplanır ve yalnız teknisyene gider (kameralar büyük ihtimalle kayıtta, sorun güvenlikle ağ arasında).
  const ulasHazir = {};
  for (const [b, L] of Object.entries(ulas)) {
    if (yeni[b] || !(L.length >= 4 && L.length / top[b] >= 0.25)) continue;
    const e = eski[b] || {}, x = { ilk: e.ilk || simdi, say: (e.tur === "ulas" ? e.say || 0 : 0) + 1, tur: "ulas", n: L.length, top: top[b], gonderildi: e.tur === "ulas" ? e.gonderildi || 0 : 0 };
    if (!x.gonderildi && x.say >= 5 && simdi - x.ilk >= 15 * 6e4) { const nvL = [...(ulasNv[b] || [])].filter(Boolean).join(", ") || "?"; (ulasHazir[nvL] = ulasHazir[nvL] || []).push([b, x]); }
    yeni[b] = x;
  }
  for (const [nvL, G] of Object.entries(ulasHazir)) {
    const bl = G.map(z => z[0]).join(", "), dk = Math.round((simdi - Math.min(...G.map(z => z[1].ilk))) / 6e4);
    try { await kamAlicilar(env, sa, true)(`⚠️ ${bl}: kameralara güvenlikten ulaşılamıyor`, kisa(`${dk} dakikadır ${bl} kameralarına${nvL !== "?" ? " ve " + nvL + " kayıt cihazına" : ""} güvenlikteki bilgisayardan ulaşılamıyor. Kameralar büyük ihtimalle kayıtta; sorun güvenlik ile o bölge arasındaki ağda ya da elektrikte olabilir.`, 230), "kamulas-" + nvL);
      G.forEach(z => { z[1].gonderildi = simdi; olay.push(z[0] + "?"); }); } catch (err) {}
  }
  const geriUlas = [];
  for (const [b, e] of Object.entries(eski)) {
    if (yeni[b] || !e || !e.gonderildi) continue;
    if (e.tur === "ulas") { geriUlas.push(b); olay.push(b + "+"); continue; }
    const kalan = (dus[b] || []).length;
    try { await tel()(`✅ ${b} bloğunun kameraları geri geldi`, kalan ? `Toplu sorun bitti; ${kalan} kamera hâlâ görüntü vermiyor, Kamera Merkezi'nden bakın.` : `Hepsi tekrar çalışıyor (${Math.round((simdi - (e.ilk || simdi)) / 6e4)} dk sürdü).`, "kamtoplu-" + b); olay.push(b + "+"); } catch (err) {}
  }
  if (geriUlas.length) { try { await kamAlicilar(env, sa, true)(`✅ ${geriUlas.join(", ")} kameralarına tekrar ulaşılıyor`, "Güvenlikteki bilgisayar o bölgeye yeniden bağlandı.", "kamulas-geri"); } catch (err) {} }
  if (JSON.stringify(eski) !== JSON.stringify(yeni)) await rt(env, sa, "PUT", "kamera/toplu", Object.keys(yeni).length ? yeni : null).catch(() => {});
  return olay.length ? olay : undefined;
}
/* 6.11.0: Plaka tanıma kamerası (ANPR) → Giriş Kontrol "Kapıda". Köprü kameranın okuduğu plakayı gönderir:
   POST {tur:"plaka", anahtar (CIHAZ_KAMERA), plaka, kamera?, yon?: "giris"|"cikis", guven?: 0-100, ts?}
   Son 12 okuma tek belgede tutulur (girisKapida/son); asıl giriş kaydını güvenlik yapar. Aynı plaka aynı kamerada 60 sn içinde tekrar yazılmaz. */
async function plakaYaz(env, sa, g, ip) {
  if (!hsSinir("plaka" + ip, 120)) return { hata: "çok sık", kod: 429 };
  if (!env.CIHAZ_KAMERA || !(await esitMi(g.anahtar || "", env.CIHAZ_KAMERA))) return { hata: "anahtar", kod: 401 };
  const p = String(g.plaka || "").toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/[^A-Z0-9]/g, "").slice(0, 10);
  if (p.length < 4 || /^0+$/.test(p) || /UNKNOWN|NOPLATE/.test(p)) return { ok: true, atla: "okunamadı" };
  const simdi = Date.now(), ts = Math.abs((+g.ts || 0) - simdi) < 10 * 6e4 ? +g.ts : simdi;
  const x = { p, tr: /^(0[1-9]|[1-7]\d|8[01])[A-Z]{1,3}\d{2,5}$/.test(p), ts, k: kmTemiz(g.kamera, 30) || "misafir", y: g.yon === "cikis" ? "cikis" : g.yon === "giris" ? "giris" : "", g: Math.max(0, Math.min(100, Math.round(+g.guven || 0))) };
  const B = KAM_BELLEK.kapida || (KAM_BELLEK.kapida = { liste: null });
  const url = `${fsKok(sa)}/girisKapida/son`, H = { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" };
  if (!B.liste) { try { const r = await fetch(url, { headers: H }); const d = r.ok ? await r.json() : null;
    B.liste = ((d && d.fields && d.fields.liste && d.fields.liste.arrayValue && d.fields.liste.arrayValue.values) || []).map(v => { const f = (v.mapValue || {}).fields || {}; return { p: (f.p || {}).stringValue || "", tr: !!(f.tr || {}).booleanValue, ts: +((f.ts || {}).integerValue || 0), k: (f.k || {}).stringValue || "", y: (f.y || {}).stringValue || "", g: +((f.g || {}).integerValue || 0) }; }).filter(v => v.p);
  } catch (e) { B.liste = []; } }
  if (B.liste.some(v => v.p === x.p && v.k === x.k && Math.abs(ts - v.ts) < 60e3)) return { ok: true, atla: "tekrar" };
  B.liste = [x, ...B.liste.filter(v => simdi - v.ts < 6 * 36e5)].slice(0, 12);
  const r = await fetch(url, { method: "PATCH", headers: H, body: JSON.stringify({ fields: { liste: fsDeger(B.liste), ts: fsDeger(simdi) } }) });
  if (!r.ok) { B.liste = null; return { hata: "yaz " + r.status, kod: 502 }; }
  return { ok: true, plaka: p };
}
/* 6.12.0: Misafir ön bildirimi (sakin uygulaması → güvenlik "Beklenen")
   Yalnızca yönetimin doğruladığı sakin oturumu (aktivasyon kodu ya da onaylı başvuru) bildirebilir; daire bilgisi istemciden değil oturumdan alınır.
   Sadece Malik ve Kiracı bildirebilir; dairede kiracı oturuyorsa yalnız kiracı. Kayıt: girisBeklenen/{id}
   POST {tur:"misafir", idToken, token, islem:"bildir"|"liste"|"iptal", ad, plaka?, bas, sure (saat), not?, id?} */
const MB_ROL = ["Malik", "Kiracı"];
async function misafirIslem(env, sa, g, ip) {
  const x = await sakinIzin(env, sa, g, ip); if (x.hata) return x;
  const token = String(g.token || ""); if (!/^[a-z0-9]{32}$/.test(token)) return { hata: "Oturumunuz bulunamadı, tekrar giriş yapın", kod: 401 };
  const o = await fsOku(sa, "muhasebe/veri/sakinOturum/" + token);
  if (!o || o.iptal) return { hata: "Oturumunuz kapatılmış. Yönetimden yeni kod isteyin.", kod: 401 };
  const hane = String(o.blok || ""), daire = String(o.no || ""), did = adDaireId(hane, daire), simdi = Date.now();
  const L = (await fsSorgu(sa, "girisBeklenen", [["daireId", "EQUAL", did]])).filter(b => (+b.bit || 0) > simdi - 7 * 864e5).sort((a, c) => (+c.bas || 0) - (+a.bas || 0));
  const disari = b => ({ id: b.id, ad: b.ad, plaka: b.plaka || "", bas: +b.bas || 0, bit: +b.bit || 0, durum: b.durum || "bekliyor", gelis: +b.gelis || 0, kim: b.kim || "", not: b.not || "" });
  if (g.islem === "liste") return { ok: true, liste: L.slice(0, 30).map(disari), yetki: MB_ROL.includes(o.rol) };
  if (!MB_ROL.includes(o.rol)) return { hata: "Misafir bildirimi daire sahibi ya da kiracı içindir. Hane üyesiyseniz sahibinden ya da kiracıdan isteyin.", kod: 403 };
  const d = await fsOku(sa, "muhasebe/veri/daireler/" + encodeURIComponent(did));
  if (!d) return { hata: "Daire kaydınız bulunamadı, yönetime başvurun", kod: 404 };
  if (d.kiraci && o.rol === "Malik") return { hata: "Dairenizde kiracı oturduğu için misafir bildirimini kiracı yapar.", kod: 403 };
  if (g.islem === "iptal") {
    const b = L.find(z => z.id === String(g.id || "")); if (!b) return { hata: "Kayıt bulunamadı", kod: 404 };
    if (b.durum !== "bekliyor") return { hata: "Misafir gelmiş, iptal edilemez", kod: 409 };
    await fsYama(sa, "girisBeklenen/" + b.id, { durum: "iptal", iptalTs: simdi }, true); return { ok: true };
  }
  if (g.islem !== "bildir") return { hata: "geçersiz istek", kod: 400 };
  if (!hsSinir("mb" + did, 6)) return { hata: "Çok sık bildirim yapıldı, bir dakika sonra tekrar deneyin", kod: 429 };
  const ad = kmTemiz(g.ad, 50).replace(/\s+/g, " ").trim(), notu = kmTemiz(g.not, 120), pl = arPlaka(g.plaka);
  if (ad.length < 3) return { hata: "Misafirin adını yazın", kod: 400 };
  if (pl && !/^(0[1-9]|[1-7]\d|8[01])[A-Z]{1,3}\d{2,5}$/.test(pl)) return { hata: "Plaka geçersiz görünüyor (örn. 34 ABC 123)", kod: 400 };
  const bas = Math.max(simdi - 30 * 6e4, Math.min(+g.bas || simdi, simdi + 7 * 864e5)), sure = Math.max(1, Math.min(12, +g.sure || 4)), bit = bas + sure * 36e5;
  if (L.filter(b => b.durum === "bekliyor" && (+b.bit || 0) > simdi).length >= 10) return { hata: "Aynı anda en fazla 10 beklenen misafir olabilir", kod: 429 };
  const plaka = pl ? pl.replace(/^(\d{2})([A-Z]{1,3})(\d+)$/, "$1 $2 $3") : "";
  const id = "B" + skRast(12);
  await fsYama(sa, "girisBeklenen/" + id, { daireId: did, hane, daire, ad, plaka, not: notu, bas, bit, kim: kmTemiz(o.ad, 40), rol: o.rol, durum: "bekliyor", ts: simdi }, false);
  return { ok: true, id };
}
/* 6.5.1: İptal edilen (sökülmüş / kullanılmayan) kameralar: kamera/iptal {"D1|25": {ad, ts, kim}}.
   Kayıt cihazında kanal dursa bile durumdan çıkarılır → sayılara, arızaya, haritaya girmez. */
async function kamIptalOku(env, sa) {
  if (!KAM_BELLEK.iptalTs || Date.now() - KAM_BELLEK.iptalTs > 5 * 6e4) { KAM_BELLEK.iptal = (await rt(env, sa, "GET", "kamera/iptal").catch(() => null)) || {}; KAM_BELLEK.iptalTs = Date.now(); }
  return KAM_BELLEK.iptal || {};
}
function kamIptalSuz(durum, iptal) {
  if (!durum || !Array.isArray(durum.nvr) || !iptal || !Object.keys(iptal).length) return durum;
  return { ...durum, nvr: durum.nvr.map(n => { const gk = kamGrupKod(n.ad); return { ...n, k: (n.k || []).filter(c => !iptal[gk + "|" + c[0]]) }; }) };
}
async function kameraIptal(env, sa, g, ip) {
  if (!hsSinir("kamIptal" + ip, 30)) return { hata: "çok sık", kod: 429 };
  const kim = await hsKim(env, sa, g); if (!kim || kim.rol !== "teknisyen") return { hata: "Sadece teknisyen", kod: 403 };
  const L = (Array.isArray(g.liste) ? g.liste : [g]).slice(0, 60), yama = {};
  for (const x of L) { const k = String(x.anahtarK || ""); if (!/^[A-F][1-9]\|\d{1,3}$/.test(k)) continue;
    yama[k.replace("|", "_")] = x.kaldir ? null : { ad: kmTemiz(x.ad, 60), ip: kmTemiz(x.ip, 15), ts: Date.now(), kim: kmTemiz(kim.ad || "Teknisyen", 40) }; }
  if (!Object.keys(yama).length) return { hata: "Geçersiz kamera", kod: 400 };
  await rt(env, sa, "PATCH", "kamera/iptalK", yama);
  const ham = (await rt(env, sa, "GET", "kamera/iptalK").catch(() => null)) || {}, iptal = {};
  Object.entries(ham).forEach(([k, v]) => { if (v) iptal[k.replace("_", "|")] = v; });
  await rt(env, sa, "PUT", "kamera/iptal", iptal); KAM_BELLEK.iptal = iptal; KAM_BELLEK.iptalTs = Date.now();
  if (!KAM_BELLEK.durum) KAM_BELLEK.durum = await rt(env, sa, "GET", "kamera/durum").catch(() => null);
  if (KAM_BELLEK.durum) { KAM_BELLEK.durum = kamIptalSuz(KAM_BELLEK.durum, iptal); await rt(env, sa, "PUT", "kamera/durum", KAM_BELLEK.durum); }
  return { ok: true, iptal };
}
const kamGrupKod = s => { const m = String(s || "").toUpperCase().match(/([A-F])\s*0?([1-9])/); return m ? m[1] + m[2] : ""; };
/* 6.5.0: Kamera geri geldiyse arızayı kendisi kapatır. Arıza açıklamasındaki [kam:NVR:kanal,kanal] etiketine bakar;
   etiketteki tüm kanallar 30 dakikadır çalışıyorsa kaydı "tamamlandi" yapar, yazışmaya not düşer, teknisyene haber verir. */
async function kamOtoKapat(env, sa, durum, simdi) {
  if (!durum || !Array.isArray(durum.nvr) || simdi - (KAM_BELLEK.kapatTs || 0) < 14 * 6e4) return 0;
  KAM_BELLEK.kapatTs = simdi;
  const L = (await fsSorgu(sa, "appointments", [["kaynak", "EQUAL", "kamera"]], ["status", "desc", "createdAt"])).filter(a => a.status === "bekliyor" || a.status === "onaylandi");
  const izler = (await rt(env, sa, "GET", "kamera/geri").catch(() => null)) || {}, yeni = {};
  let kapanan = 0;
  for (const a of L) {
    const m = String(a.desc || "").match(/\[kam:([^:\]]+):([\d,]+)\]/); if (!m) continue;
    const nv = durum.nvr.find(x => x.ad === m[1]); if (!nv || !nv.ok) continue;
    const kanallar = m[2].split(",").map(Number).filter(Boolean);
    const hepsi = kanallar.length && kanallar.every(no => { const c = nv.k.find(x => x[0] === no); return c && c[2]; });
    if (!hepsi) continue;
    const ilk = izler[a.id] || simdi; yeni[a.id] = ilk;
    if (simdi - ilk < 30 * 6e4 || simdi - (a.createdAt || 0) < 30 * 6e4) continue;
    const metin = `✅ ${kanallar.length > 1 ? kanallar.length + " kamera" : "Kamera"} 30 dakikadır çalışıyor; arıza kendiliğinden kapatıldı (kamera izleme).`;
    const mm = { i: crypto.randomUUID().slice(0, 8), t: simdi, m: metin, a: "Kamera izleme", r: "Sistem", s: "ekip", u: "sistem", d: "tamamlandi" };
    const alan = { status: "tamamlandi", completedAt: simdi, guncelTs: simdi, karan: "Kamera izleme", note: metin.slice(0, 160), sonMesajTs: simdi, sonMesajKim: "ekip", sonMesaj: kisa(metin, 120), sonMesajAd: "Kamera izleme", otoKapandi: true };
    const ad0 = `projects/${sa.project_id}/databases/(default)/documents/appointments/${a.id}`;
    const r = await fetch(`${fsKok(sa)}:commit`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" },
      body: JSON.stringify({ writes: [{ update: { name: ad0, fields: Object.fromEntries(Object.entries(alan).map(([k, v]) => [k, fsDeger(v)])) }, updateMask: { fieldPaths: Object.keys(alan) },
        updateTransforms: [{ fieldPath: "mesajlar", appendMissingElements: { values: [fsDeger(mm)] } }], currentDocument: { exists: true } }] }) });
    if (!r.ok) continue;
    kapanan++; delete yeni[a.id];
    try { const ad = String(a.desc || "").replace(/\[kam:[^\]]*\]/, "").replace(/^📹\s*/, "").trim();
      await kamAlicilar(env, sa)("✅ Kamera geri geldi · arıza kapandı", kisa(ad, 170), "kamkapat-" + a.id); } catch (e) {}
  }
  await rt(env, sa, "PUT", "kamera/geri", yeni).catch(() => {});
  return kapanan;
}
/* 6.5.0: Sahada "Test et": teknisyen ister → kamera/test/{anahtar}; güvenlik bilgisayarındaki nöbetçi (köprü 2.x) birkaç saniyede bir sorar,
   ping + kayıt cihazı kontrolü yapar, sonucu yazar. Sayfa açıkken (kamera/aktif) nöbetçi daha sık sorar. */
async function kameraTest(env, sa, g, ip) {
  if (!hsSinir("kamTest" + ip, 30)) return { hata: "çok sık", kod: 429 };
  const kim = await hsKim(env, sa, g); if (!kim || kim.rol !== "teknisyen") return { hata: "Sadece teknisyen", kod: 403 };
  if (g.anahtarNo) { const v = await rt(env, sa, "GET", "kamera/test/" + String(g.anahtarNo).replace(/[^\w-]/g, "")).catch(() => null); return { ok: true, test: v }; }
  const cip = /^\d{1,3}(\.\d{1,3}){3}$/.test(String(g.ip || "")) ? String(g.ip) : ""; if (!cip) return { hata: "IP geçersiz", kod: 400 };
  const no = "T" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6), simdi = Date.now();
  await rt(env, sa, "PUT", "kamera/test/" + no, { ip: cip, ad: kmTemiz(g.ad, 60), gk: kmTemiz(g.gk, 4), ch: Math.max(0, Math.min(999, +g.ch || 0)), ts: simdi, durum: "bekliyor", kim: kmTemiz(kim.ad || "Teknisyen", 40) });
  await rt(env, sa, "PUT", "kamera/aktif", simdi).catch(() => {});
  return { ok: true, anahtarNo: no };
}
async function kameraIs(env, sa, g, ip) {   // nöbetçi soruyor: bekleyen test var mı?
  if (!hsSinir("kamIs" + ip, 40)) return { hata: "çok sık", kod: 429 };
  if (!env.CIHAZ_KAMERA || !(await esitMi(g.anahtar || "", env.CIHAZ_KAMERA))) return { hata: "anahtar", kod: 401 };
  const simdi = Date.now();
  if (g.sonuc && g.sonuc.no) {
    const x = g.sonuc, no = String(x.no).replace(/[^\w-]/g, "");
    await rt(env, sa, "PATCH", "kamera/test/" + no, { durum: "bitti", bitti: simdi, ping: Math.max(0, Math.min(9, +x.ping || 0)), ms: Math.max(0, Math.min(9999, +x.ms || 0)),
      nvr: x.nvr === 1 ? 1 : x.nvr === 0 ? 0 : -1, port: x.port === 1 ? 1 : 0, not: kmTemiz(x.not, 120) });
  }
  const [T, aktif] = await Promise.all([rt(env, sa, "GET", "kamera/test").catch(() => null), rt(env, sa, "GET", "kamera/aktif").catch(() => 0)]);
  const bekleyen = [], eski = {};
  Object.entries(T || {}).forEach(([no, v]) => { if (!v) return; if (simdi - (v.ts || 0) > 36e5) eski[no] = null; else if (v.durum === "bekliyor" && simdi - v.ts < 3 * 6e4) bekleyen.push({ no, ip: v.ip, gk: v.gk || "", ch: v.ch || 0 }); });
  if (Object.keys(eski).length) await rt(env, sa, "PATCH", "kamera/test", eski).catch(() => {});
  return { ok: true, testler: bekleyen.slice(0, 5), aktif: simdi - (+aktif || 0) < 10 * 6e4 };
}
/* 6.13.0: Kamera Merkezi izleyicisi. Teknisyen, kod kaydında "kamera" iznini açtığı kişiye (Ayarlar → kodlar → 📹)
   Kamera Merkezi'ni yalnız GÖRMEK için açar. IP, port, telefon IP'si gönderilmez; test / rehber / iptal / arıza yetkisi yoktur. */
async function kamIzleyici(env, sa, g) {
  const kod = /^\d{6}$/.test(String(g.kod || "")) ? String(g.kod) : ""; if (!kod) return null;
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return null;
  const k = await kodOku(sa, env, kod).catch(() => null);
  return k && k.aktif === true && k.kamera === true ? { ad: String(k.ad || "").replace(/[\u0000-\u001f<>]/g, "").slice(0, 40), rol: "izleyici" } : null;
}
async function kameraOku(env, sa, g) {
  let kim = await hsKim(env, sa, g).catch(() => null);
  if (!kim || kim.rol !== "teknisyen") { const iz = await kamIzleyici(env, sa, g); if (iz) kim = iz; }
  if (!kim) return { hata: g._neden || "yetki", kod: 403 };
  await kamEskiTasi(sa);
  if (!KAM_BELLEK.ts || Date.now() - KAM_BELLEK.ts > 60e3) {
    const [d, n] = await Promise.all([rt(env, sa, "GET", "kamera/durum").catch(() => null), rt(env, sa, "GET", "kamera/nabiz").catch(() => null)]);
    KAM_BELLEK.durum = d; KAM_BELLEK.nabiz = n; KAM_BELLEK.ts = Date.now();
  }
  if (!KAM_BELLEK.pingTs || Date.now() - KAM_BELLEK.pingTs > 60e3) { KAM_BELLEK.ping = await rt(env, sa, "GET", "kamera/ping").catch(() => null); KAM_BELLEK.pingTs = Date.now(); }
  const cevap = { durum: kamIptalSuz(KAM_BELLEK.durum, await kamIptalOku(env, sa)), nabiz: KAM_BELLEK.nabiz, simdi: Date.now() };
  if (kim.rol === "teknisyen") {   // IP rehberi, ping ve geçmiş yalnız teknisyene gider (iç ağ bilgisi)
    if (!KAM_BELLEK.rehberTs || Date.now() - KAM_BELLEK.rehberTs > 10 * 6e4) { KAM_BELLEK.rehber = await rt(env, sa, "GET", "kamera/rehber").catch(() => null); KAM_BELLEK.rehberTs = Date.now(); }
    cevap.rehber = KAM_BELLEK.rehber || null; cevap.ping = KAM_BELLEK.ping || null; cevap.iptal = await kamIptalOku(env, sa);
    if (g.gecmis) cevap.gecmis = await rt(env, sa, "GET", "kamera/gecmis", undefined, '&orderBy="$key"&limitToLast=' + Math.max(1, Math.min(62, +g.gecmis || 31))).catch(() => null);
    if (g.saatlik) cevap.saatlik = await rt(env, sa, "GET", "kamera/saatlik", undefined, '&orderBy="$key"&limitToLast=2').catch(() => null);
    if (g.aktif && Date.now() - (KAM_BELLEK.aktifYaz || 0) > 60e3) { KAM_BELLEK.aktifYaz = Date.now(); await rt(env, sa, "PUT", "kamera/aktif", Date.now()).catch(() => {}); }
  } else if (kim.rol === "izleyici") {   // yalnız görme: kamera adları ve durum, IP yok
    if (!KAM_BELLEK.rehberTs || Date.now() - KAM_BELLEK.rehberTs > 10 * 6e4) { KAM_BELLEK.rehber = await rt(env, sa, "GET", "kamera/rehber").catch(() => null); KAM_BELLEK.rehberTs = Date.now(); }
    const r = KAM_BELLEK.rehber;
    cevap.rehber = r && Array.isArray(r.liste) ? { ts: r.ts, onceki: r.onceki || [], liste: r.liste.map(c => ({ g: c.g, ch: c.ch, ad: c.ad, st: c.st })) } : null;
    cevap.ping = KAM_BELLEK.ping || null; cevap.iptal = await kamIptalOku(env, sa); cevap.izleyici = kim.ad || true;
    if (g.gecmis) cevap.gecmis = await rt(env, sa, "GET", "kamera/gecmis", undefined, '&orderBy="$key"&limitToLast=' + Math.max(1, Math.min(62, +g.gecmis || 31))).catch(() => null);
    if (g.saatlik) cevap.saatlik = await rt(env, sa, "GET", "kamera/saatlik", undefined, '&orderBy="$key"&limitToLast=2').catch(() => null);
  }
  return cevap;
}
/* 6.4.1: Kamera IP rehberi (teknisyenin hazırladığı liste) → RTDB kamera/rehber. GitHub'a (herkese açık) konmaz.
   POST {tur:"kameraRehber", idToken, kod, liste:[{g, ch, ad, ip, port, proto, tel, st}]}  · yalnız teknisyen */
async function kameraRehber(env, sa, g, ip) {
  if (!hsSinir("kamRehber" + ip, 4)) return { hata: "çok sık", kod: 429 };
  const kim = await hsKim(env, sa, g); if (!kim || kim.rol !== "teknisyen") return { hata: "Sadece teknisyen", kod: 403 };
  const ipT = x => /^\d{1,3}(\.\d{1,3}){3}$/.test(String(x || "").trim()) ? String(x).trim() : "";
  const liste = (Array.isArray(g.liste) ? g.liste : []).slice(0, 600).map(c => ({ g: kmTemiz(c.g, 40), ch: kmTemiz(c.ch, 12), ad: kmTemiz(c.ad, 60), ip: ipT(c.ip),
    port: kmTemiz(c.port, 6), proto: kmTemiz(c.proto, 12), tel: ipT(c.tel), st: c.st === "offline" ? "offline" : "online" })).filter(c => c.ip && c.ad);
  if (!liste.length) return { hata: "Listede geçerli kayıt yok", kod: 400 };
  /* 6.7.1: tek kamera ekle / düzenle / sil (sıra korunur) → eski rehber sürümleri "uyumlu" sayılır, 30 günlük geçmiş sıfırlanmaz */
  let onceki = [];
  if (g.uyumlu === true) { const e = (await rt(env, sa, "GET", "kamera/rehber").catch(() => null)) || KAM_BELLEK.rehber;
    if (e && e.ts && Array.isArray(e.liste) && liste.length >= e.liste.length) onceki = [...(Array.isArray(e.onceki) ? e.onceki : []), e.ts].slice(-40); }
  const v = { ts: Date.now(), ad: kmTemiz(kim.ad || "Teknisyen", 40), liste, ...(onceki.length ? { onceki } : {}) };
  await rt(env, sa, "PUT", "kamera/rehber", v); KAM_BELLEK.rehber = v; KAM_BELLEK.rehberTs = Date.now();
  return { ok: true, sayi: liste.length };
}

/* Kamera arızasını arıza listesine yaz (5.8.2): Kontrol Merkezi'ndeki "Arızaya bildir" düğmesi.
   Müdür/yönetim e-postasıyla girenlerin kodu olmadığı için Firestore kuralı personel kaydına izin vermez;
   postacı yetkiyi (amir/müdür/yönetim/teknik) doğrulayıp kaydı kendisi açar ve bildirimi yollar.
   POST {tur:"kameraAriza", idToken, kod, ad, kayitlar:[{desc, block}]} (en çok 6 kayıt) */
async function kameraAriza(env, sa, g, ip) {
  if (!hsSinir("kamAriza" + ip, 4)) return { hata: "çok sık", kod: 429 };
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return { hata: "kimlik", kod: 401 };
  const kim = await hsKim(env, sa, g); if (!kim) return { hata: g._neden || "yetki", kod: 403 };
  const L = (Array.isArray(g.kayitlar) ? g.kayitlar : []).slice(0, 6), idler = [], simdi = Date.now();
  for (const k of L) {
    const desc = kmTemiz(k.desc, 490); if (!desc) continue;
    const blok = /^[A-D]\d{1,2}$/.test(String(k.block || "")) ? String(k.block) : "";
    const veri = { src: "personel", rol: "Kontrol Merkezi", cat: "p_diger", issues: ["Kamera arızası"], desc, name: kmTemiz(g.ad || kim.ad, 60) || "Kontrol Merkezi",
      phone: "", block: blok, kat: "", alan: blok ? "" : "Kamera", flat: "", fotoSayi: 0, uid: yuk.sub, status: "bekliyor", note: "", createdAt: simdi, kaynak: "kamera" };
    const fields = Object.fromEntries(Object.entries(veri).map(([a, v]) => [a, fsDeger(v)]));
    const r = await fetch(`${fsKok(sa)}/appointments`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields }) });
    if (!r.ok) throw new Error("ekle " + r.status);
    const id = belgeId((await r.json()).name); idler.push(id);
    try { await isle(env, sa, "ariza", id); } catch (e) {}
  }
  await kamEskiTasi(sa);
  return { ok: true, idler };
}
// İlk sürümde src:"kontrol" yazılan kamera arızalarını Arıza bölümüne taşı (bir kez / örnek başına)
let KAM_TASINDI = false;
async function kamEskiTasi(sa) {
  if (KAM_TASINDI) return; KAM_TASINDI = true;
  try { for (const a of await fsSorgu(sa, "appointments", [["src", "EQUAL", "kontrol"]], ["issues"]))
    if ((a.issues || []).includes("Kamera arızası")) await fetch(`${fsKok(sa)}/appointments/${a.id}?updateMask.fieldPaths=src`, { method: "PATCH", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields: { src: { stringValue: "personel" } } }) }); } catch (e) {}
}

/* ❄️ Buzlanma nöbetçisi 6.5.2 ile kaldırıldı (yönetim isteği). */

/* ===== 💬 6.0.0: Arıza ve malzeme talebinin altında yazışma =====
   Yazışma arıza belgesinin içinde "mesajlar" dizisinde durur (en çok 80 mesaj); Firestore kuralı değişmez,
   çünkü arızayı görebilen herkes yazışmayı da görür. Yazmak postacı üzerinden: yetkiyi postacı doğrular.
   Yazabilenler: arızayı açan kişi (aynı oturum ya da aynı personel kodu) ve ekip (teknisyen, müdür, yönetim, amir).
   Ekip durumu da değiştirebilir: teknisyen her arızada, müdür malzeme/temizlik/bahçe/asansörde.
   POST {tur:"arizaMesaj", idToken, kod, ad, id, metin, durum?} */
const YZS_ROL = { teknisyen: "Teknik Servis", mudur: "Tesis Müdürü", yonetim: "Yönetim", amir: "Güvenlik Amiri" };
const YZS_MUDUR_KAT = ["p_malzeme", "p_temiz", "p_bahce", "p_asansor"];
async function arizaMesaj(env, sa, g, ip) {
  if (!hsSinir("yzs" + ip, 12)) return { hata: "çok sık, biraz bekleyin", kod: 429 };
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return { hata: "oturum doğrulanamadı", kod: 401 };
  const id = String(g.id || ""); if (!/^[A-Za-z0-9_-]{4,64}$/.test(id)) return { hata: "kayıt", kod: 400 };
  const a = await fsOku(sa, "appointments/" + id); if (!a) return { hata: "kayıt bulunamadı", kod: 404 };
  if ((a.mesajlar || []).length >= 80) return { hata: "Bu yazışma doldu, yeni bildirim açın", kod: 409 };
  let kim = null; try { kim = await hsKim(env, sa, g); } catch (e) {}
  const kod = /^\d{6}$/.test(String(g.kod || "")) ? String(g.kod) : "";
  let kodBelge = null; if (kod && a.kod === kod) { kodBelge = await kodOku(sa, env, kod).catch(() => null); if (!kodBelge || kodBelge.aktif !== true) kodBelge = null; }
  if (kim && kim.rol === "yonetim" && kod) { const kb = await kodOku(sa, env, kod).catch(() => null); if (kb && kb.aktif === true && kb.rol === "Teknik") kim = { ...kim, rol: "teknisyen" }; }
  const sahip = a.uid === yuk.sub || !!kodBelge;
  if (!kim && !sahip) return { hata: "Bu yazışmaya yazma yetkiniz yok", kod: 403 };
  const ekip = !!kim && !(sahip && !kim.program && kim.rol === "amir" && a.uid === yuk.sub);
  const metin = kmTemiz(g.metin, 500);
  let durum = ["bekliyor", "onaylandi", "tamamlandi"].includes(g.durum) ? g.durum : "";
  if (durum && !(ekip && (kim.rol === "teknisyen" || (kim.rol === "mudur" && a.src === "personel" && YZS_MUDUR_KAT.includes(a.cat))))) durum = "";
  if (durum === a.status) durum = "";
  if (!metin && !durum) return { hata: "boş mesaj", kod: 400 };
  const rol = ekip ? (YZS_ROL[kim.rol] || "Ekip") : (a.src === "personel" ? kmTemiz(a.rol || "Personel", 30) : "Sakin");
  const ad = ekip ? (kmTemiz(g.ad || kim.ad, 40) || rol) : (kmTemiz((kodBelge && kodBelge.ad) || a.name, 40) || rol);
  const simdi = Date.now(), m = { i: crypto.randomUUID().slice(0, 8), t: simdi, m: metin, a: ad, r: rol, s: ekip ? "ekip" : "sahip", u: yuk.sub, ...(durum ? { d: durum } : {}) };
  const alan = { sonMesajTs: simdi, sonMesajKim: m.s, sonMesaj: kisa((metin || "Durum güncellendi"), 120), sonMesajAd: ad };
  if (ekip) { alan.guncelTs = simdi; alan.karan = ad; if (metin) alan.note = metin.slice(0, 160); }
  if (durum) { alan.status = durum; if (durum === "tamamlandi") alan.completedAt = simdi; if (durum === "onaylandi" && !a.onayTs) alan.onayTs = simdi; }
  const ad0 = `projects/${sa.project_id}/databases/(default)/documents/appointments/${id}`;
  const r = await fetch(`${fsKok(sa)}:commit`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" },
    body: JSON.stringify({ writes: [{ update: { name: ad0, fields: Object.fromEntries(Object.entries(alan).map(([k, v]) => [k, fsDeger(v)])) },
      updateMask: { fieldPaths: Object.keys(alan) }, updateTransforms: [{ fieldPath: "mesajlar", appendMissingElements: { values: [fsDeger(m)] } }], currentDocument: { exists: true } }] }) });
  if (!r.ok) throw new Error("yazılamadı " + r.status);
  // bildirim: ekip yazdıysa arızayı açana, açan yazdıysa ekibe (yazan hariç)
  const yer = a.alan || (a.block ? `${a.block} Blok${a.kat ? " · " + a.kat : ""}${a.flat ? "/" + a.flat : ""}` : "Ortak alan");
  const govde = kisa(`${durum ? ({ onaylandi: "🔧 İşleme alındı. ", tamamlandi: "✅ Çözüldü. ", bekliyor: "↩ Yeniden açıldı. " })[durum] : ""}${metin}`, 180);
  let gitti = null;
  try {
    if (ekip) {
      const hedef = a.src !== "personel" ? await sakinTelefon(sa, a.uid) : (await telefonlar(sa)).filter(t => (a.kod && t.kod === a.kod) || (a.uid && t.uid === a.uid));
      gitti = await gonder(env, sa, hedef.filter(t => t.uid !== yuk.sub), { title: `💬 ${rol}: ${kisa(KAT[a.cat] || "Arıza", 30)} · ${kisa(yer, 30)}`, body: govde, tag: "yzs-" + id, soru: "yzs=" + id });
    } else {
      const T = await telefonlar(sa), mud = a.src === "personel" && (YZS_MUDUR_KAT.includes(a.cat) || a.cat === "p_malzeme");
      const hedef = T.filter(t => t.uid !== yuk.sub && (t.rol === "teknisyen" || (mud && t.rol === "tesis")));
      gitti = await gonder(env, sa, hedef, { title: `💬 ${kisa(ad, 30)}: ${kisa(KAT[a.cat] || "Arıza", 30)} · ${kisa(yer, 30)}`, body: govde, tag: "yzs-" + id, soru: "yzs=" + id }, "teknik.html#panel");
    }
  } catch (e) {}
  return { ok: true, mesaj: m, bildirim: gitti };
}




/* ===== 🔥 6.3.0: Yangın santrali izleme (ESP32) =====
   Santralin "Yangın R" ve "Hata R" kuru kontak çıkışları ESP32'ye bağlı; ESP32 durum değişince hemen, değişmezse dakikada bir yazar.
   POST {tur:"yangin", anahtar, yangin:0|1, hata:0|1, rssi, surum, sure}   · anahtar = gizli değişken CIHAZ_YANGIN
   Durum: Firestore ayar/yangin (Kontrol Merkezi canlı dinler). Geçmiş: yanginOlay/{id}.
   kurulum:true iken (varsayılan) bildirim yalnızca teknisyene gider, arıza açılmaz; teknisyen Kontrol Merkezi'nden canlıya alır.
   POST {tur:"yanginIslem", idToken, kod, ad, islem:"onay"|"sonuc"|"kurulum", sonuc?, kurulum?} */
const YG = { son: null, yazTs: 0 };
async function yanginAlicilar(sa, hepsi) {
  const T = await telefonlar(sa);
  if (!hepsi) return T.filter(k => k.rol === "teknisyen");
  let kodRol = {}; try { (await fsListe(sa, "kod", ["rol"])).forEach(k => kodRol[k.id] = String(k.rol || "")); } catch (e) {}
  return T.filter(k => ["teknisyen", "yonetim", "tesis"].includes(k.rol) || (k.rol === "personel" && /güvenlik/i.test(kodRol[k.kod] || "")));
}
async function yanginYaz(env, sa, g, ip) {
  if (!hsSinir("yangin" + ip, 30)) return { hata: "çok sık", kod: 429 };
  if (!env.CIHAZ_YANGIN || !(await esitMi(g.anahtar || "", env.CIHAZ_YANGIN))) return { hata: "anahtar", kod: 401 };
  return yanginUygula(env, sa, { y: (g.yangin === 1 || g.yangin === true) ? 1 : 0, h: (g.hata === 1 || g.hata === true) ? 1 : 0, ek: { rssi: Math.round(+g.rssi || 0), surum: kmTemiz(g.surum, 12), kaynak: "role" } });
}
/* Ortak durum makinesi: hem ESP32 (röle) hem yazıcı köprüsü buradan geçer.
   ek: {surum, kaynak, yer, blok, hataYer, son, ...} → ayar/yangin'e yazılır */
async function yanginUygula(env, sa, { y, h, ek, once: once0 }) {
  const simdi = Date.now();
  const once = once0 || YG.son || (await fsOku(sa, "ayar/yangin").catch(() => null)) || { kurulum: true };
  const kurulum = once.kurulum !== false, degisti = once.yangin !== y || once.hata !== h;
  const v = { yangin: y, hata: h, nabiz: simdi, cevrimdisi: false, ...(ek || {}) };
  if (once.kurulum === undefined) v.kurulum = true;
  if (degisti) v.ts = simdi;
  const yer = v.yer || "";
  if (y && !once.yangin) {
    const id = "Y" + simdi; Object.assign(v, { olayId: id, olayBas: simdi, olayBitis: 0, onayAd: "", onayTs: 0, sonuc: "" });
    await fsYama(sa, "yanginOlay/" + id, { tur: "yangin", bas: simdi, bitis: 0, kurulum, durum: "aktif", yer, blok: v.blok || "", satir: v.satir || "" });
    try { await gonder(env, sa, await yanginAlicilar(sa, !kurulum), { title: kurulum ? "🔥 (Kurulum) Santral alarm verdi" : "🔥 YANGIN ALARMI" + (v.blok ? " · " + v.blok : ""), body: (yer ? "📍 " + yer + "\n" : "") + (kurulum ? "Kurulum modunda: Kontrol Merkezi'nden durumu doğrulayın." : "Yangın santrali alarmda! Hemen müdahale edin."), tag: "yangin" }, "kontrol.html"); } catch (e) {}
  } else if (y && once.yangin && yer && yer !== once.yer) {
    try { await gonder(env, sa, await yanginAlicilar(sa, !kurulum), { title: "🔥 Yeni alarm noktası" + (v.blok ? " · " + v.blok : ""), body: "📍 " + yer, tag: "yangin2" }, "kontrol.html"); } catch (e) {}
  }
  if (!y && once.yangin) {
    v.olayBitis = simdi; if (once.olayId) try { await fsYama(sa, "yanginOlay/" + once.olayId, { bitis: simdi, durum: "bitti" }, true); } catch (e) {}
    try { await gonder(env, sa, await yanginAlicilar(sa, !kurulum), { title: "✅ Yangın alarmı sona erdi", body: "Santral normale döndü." + (once.sonuc ? "" : " Sonucu Kontrol Merkezi'nden işaretleyin."), tag: "yangin" }, "kontrol.html"); } catch (e) {}
  }
  if (h && !once.hata && !kurulum && simdi - (once.hataArizaTs || 0) > 12 * 36e5) {
    v.hataArizaTs = simdi; const hy = v.hataYer || "";
    try { const veri = { src: "personel", rol: "Kontrol Merkezi", cat: "p_diger", issues: ["Yangın santrali hatası"], desc: "🔥 Yangın alarm santrali HATA veriyor." + (hy ? " Yer: " + hy + "." : "") + (v.hataSatir ? " Santral çıktısı: " + v.hataSatir : " Santral ekranındaki hata kayıtlarını kontrol edin (dedektör, hat, akü, siren)."), name: "Yangın izleme", phone: "", block: v.hataBlok || "", kat: "", alan: "Yangın santrali", flat: "", fotoSayi: 0, uid: "yangin-izleme", status: "bekliyor", note: "", createdAt: simdi, kaynak: "yangin" };
      const r = await fetch(`${fsKok(sa)}/appointments`, { method: "POST", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields: Object.fromEntries(Object.entries(veri).map(([a, x]) => [a, fsDeger(x)])) }) });
      if (r.ok) { const aid = belgeId((await r.json()).name); try { await isle(env, sa, "ariza", aid); } catch (e) {} } } catch (e) {}
  }
  if (degisti || ek && ek.son || simdi - YG.yazTs > 5 * 6e4 || once.cevrimdisi) { await fsYama(sa, "ayar/yangin", v); YG.yazTs = simdi; }
  YG.son = { ...once, ...v };
  return { ok: true, yangin: y, hata: h, kurulum };
}

/* ===== 🖨️ 6.4.0: Yangın santrali YAZICI köprüsü =====
   Güvenlik bilgisayarı santralin "Yazıcı" soketini RS-232 ile dinler, gelen satırları yollar.
   POST {tur:"yanginSatir", anahtar(CIHAZ_YANGIN), satirlar:[{s, ts}], nabiz?, surum, port?}
   Satırlar yanginSatir/{id} koleksiyonunda saklanır; son 8 satır ayar/yangin.son'da.
   Adres tablosu: ayar/yanginHarita {panel:{"4":"B4 Blok"}, adres:{"4-1-12":"15. kat koridor butonu"}} (Kontrol Merkezi'nden düzenlenir)
   Santral "Yazdırmayı başlat" ile geçmişi basınca: 6+ satırlık yığın ya da 15 dk'dan eski tarihli satır → GEÇMİŞ sayılır, alarm çalmaz. */
const YGH = { v: null, ts: 0 };
function ygNorm(s) { return String(s || "").toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/Ş/g, "S").replace(/Ğ/g, "G").replace(/Ü/g, "U").replace(/Ö/g, "O").replace(/Ç/g, "C"); }
function yanginCoz(s, har) {
  const n = ygNorm(s); let p = "", c = "", a = "", m;
  if ((m = n.match(/\bP(?:ANEL)?\s*[:.\-]?\s*(\d{1,3})\W{0,3}(?:C|\S)(?:EVRIM)?\s*[:.\-]?\s*(\d{1,2})\W{0,3}A(?:DRES)?\s*[:.\-]?\s*(\d{1,3})(?!\d)/))) [, p, c, a] = m;
  else if ((m = n.match(/\b(?:P|PANEL|SANTRAL)\s*[:.\-]?\s*(\d{1,3})(?!\d)/))) p = m[1];
  p = p ? String(+p) : ""; c = c ? String(+c) : ""; a = a ? String(+a) : "";
  const tip = /\bRESET|SIFIRLA/.test(n) ? "reset" : /IPTAL|SUSTUR|SILENCE/.test(n) ? "susturma"
    : /YANGIN|\bFIRE\b|\bALARM\b/.test(n) ? "yangin" : /DUZELDI|GIDERILDI|NORMALE|RESTORE/.test(n) ? "duzeldi"
    : /HATA|ARIZA|FAULT|ACIK DEVRE|KISA DEVRE|DEVRE DISI/.test(n) ? "hata" : "bilgi";
  const H = har || {}, pAd = p && H.panel && H.panel[p] || "", aAd = a && H.adres && H.adres[`${p}-${c}-${a}`] || "";
  const kod = p ? `P${p}${c ? " Ç" + c : ""}${a ? " A" + a : ""}` : "";
  const yer = [pAd || (p ? "Santral " + p : ""), aAd].filter(Boolean).join(" · ") + (kod && (pAd || aAd) ? ` (${kod})` : "");
  const bm = ygNorm(pAd).match(/(?:^|[^A-Z0-9])([A-F])\s*[-_.]?\s*0?([1-9])(?![0-9])/);
  let tarih = 0; if ((m = n.match(/(\d{1,2})[.\/-](\d{1,2})[.\/-](\d{2,4})\D{1,3}(\d{1,2}):(\d{2})/))) { const yil = +m[3] < 100 ? 2000 + +m[3] : +m[3]; tarih = Date.UTC(yil, +m[2] - 1, +m[1], +m[4] - 3, +m[5]); }
  return { tip, p, c, a, kod, yer, blok: bm ? bm[1] + bm[2] : "", tarih };
}
async function yanginSatir(env, sa, g, ip) {
  if (!hsSinir("ygs" + ip, 60)) return { hata: "çok sık", kod: 429 };
  if (!env.CIHAZ_YANGIN || !(await esitMi(g.anahtar || "", env.CIHAZ_YANGIN))) return { hata: "anahtar", kod: 401 };
  const simdi = Date.now();
  const once = YG.son || (await fsOku(sa, "ayar/yangin").catch(() => null)) || { kurulum: true };
  const ek = { surum: kmTemiz(g.surum, 12), kaynak: "yazici", port: kmTemiz(g.port, 60) };
  const L = (Array.isArray(g.satirlar) ? g.satirlar : []).slice(0, 30).map(x => ({ s: kmTemiz(typeof x === "string" ? x : x && x.s, 240), ts: Math.min(simdi, +(x && x.ts) || simdi) })).filter(x => x.s);
  if (!L.length) return yanginUygula(env, sa, { y: once.yangin ? 1 : 0, h: once.hata ? 1 : 0, ek, once });
  if (!YGH.v || simdi - YGH.ts > 5 * 6e4) { YGH.v = (await fsOku(sa, "ayar/yanginHarita").catch(() => null)) || {}; YGH.ts = simdi; }
  const yigin = L.length >= 6; let y = once.yangin ? 1 : 0, h = once.hata ? 1 : 0, canli = 0;
  for (let i = 0; i < L.length; i++) {
    const x = L[i], c = yanginCoz(x.s, YGH.v);
    const gecmis = yigin || (c.tarih && Math.abs(simdi - c.tarih) > 15 * 6e4) || simdi - x.ts > 6 * 36e5;
    try { await fsYama(sa, `yanginSatir/S${x.ts}_${i}`, { ts: x.ts, s: x.s, tip: c.tip, kod: c.kod, yer: c.yer, blok: c.blok, gecmis: !!gecmis }); } catch (e) {}
    if (gecmis) continue; canli++;
    if (c.tip === "yangin") { y = 1; Object.assign(ek, { yer: c.yer || ek.yer || once.yer || "", blok: c.blok || ek.blok || "", satir: x.s }); }
    else if (c.tip === "reset") { y = 0; h = 0; Object.assign(ek, { yer: "", blok: "", hataYer: "", hataBlok: "" }); }
    else if (c.tip === "hata") { h = 1; Object.assign(ek, { hataYer: c.yer, hataBlok: c.blok, hataSatir: x.s }); }
    else if (c.tip === "duzeldi" && !y) h = 0;
  }
  ek.son = [...L.slice(-8).reverse().map(x => ({ s: x.s, ts: x.ts })), ...(once.son || [])].slice(0, 8);
  ek.sonSatirTs = simdi;
  const r = await yanginUygula(env, sa, { y, h, ek, once });
  return { ...r, alindi: L.length, canli, gecmis: L.length - canli };
}
async function yanginIslem(env, sa, g, ip) {
  if (!hsSinir("ygi" + ip, 10)) return { hata: "çok sık", kod: 429 };
  const kim = await hsKim(env, sa, g); if (!kim) return { hata: g._neden || "yetki", kod: 403 };
  const d = (await fsOku(sa, "ayar/yangin").catch(() => null)) || {}, simdi = Date.now(), ad = kmTemiz(g.ad || kim.ad, 40) || "Kontrol Merkezi";
  if (g.islem === "onay") { if (!d.olayId) return { hata: "Aktif alarm yok", kod: 409 };
    await fsYama(sa, "ayar/yangin", { onayAd: ad, onayTs: simdi }); await fsYama(sa, "yanginOlay/" + d.olayId, { onayAd: ad, onayTs: simdi }, true);
    try { await gonder(env, sa, await yanginAlicilar(sa, d.kurulum === false), { title: "🧯 Yangın alarmına müdahale ediliyor", body: `${ad} gördü, olay yerine gidiyor.`, tag: "yangin" }, "kontrol.html"); } catch (e) {}
    YG.son = null; return { ok: true }; }
  if (g.islem === "sonuc") { const sonuc = ["yanlis", "gercek", "ariza", "test"].includes(g.sonuc) ? g.sonuc : ""; if (!sonuc || !d.olayId) return { hata: "sonuç", kod: 400 };
    await fsYama(sa, "ayar/yangin", { sonuc, sonucAd: ad, sonucTs: simdi }); await fsYama(sa, "yanginOlay/" + d.olayId, { sonuc, sonucAd: ad, sonucTs: simdi }, true); YG.son = null; return { ok: true }; }
  if (g.islem === "kurulum") { if (kim.rol !== "teknisyen") return { hata: "Sadece teknisyen", kod: 403 };
    await fsYama(sa, "ayar/yangin", { kurulum: g.kurulum !== false }); YG.son = null; return { ok: true }; }
  return { hata: "işlem", kod: 400 };
}
async function yanginNabizKontrol(env, sa, simdi) {
  const d = await fsOku(sa, "ayar/yangin").catch(() => null); if (!d || !d.nabiz || d.cevrimdisi) return null;
  if (simdi - d.nabiz < 10 * 6e4) return null;
  await fsYama(sa, "ayar/yangin", { cevrimdisi: true, cevrimdisiTs: simdi }); YG.son = null;
  try { await gonder(env, sa, await yanginAlicilar(sa, false), { title: "📡 Yangın izleme cihazı çevrimdışı", body: "İzleme 10 dakikadır haber vermiyor: güvenlik bilgisayarı, kablo ya da interneti kontrol edin. Santral kendi başına çalışmaya devam eder.", tag: "yangin-nabiz" }, "kontrol.html"); } catch (e) {}
  return { cevrimdisi: true };
}

/* ===== 🏠 6.2.0: Sakin girişi (SMS'siz) =====
   İki yol: 1) Yönetimin daireye verdiği aktivasyon kodu + telefon → anında giriş
            2) Başvuru → muhasebede teknisyen onaylar → sakinin telefonu "durum" sorunca oturumu alır
   Kayıtlar (yalnızca teknisyen ve bu postacı okur):
     muhasebe/veri/aktivasyon/{KOD}   { daire, blok, no, kalan, son, aktif, ts }
     muhasebe/veri/sakinTalep/{id}    { blok, no, daire, ad, rol, tel, gizli, durum, eslesme, ts, token? }
     muhasebe/veri/sakinOturum/{token}{ daire, blok, no, ad, rol, tel, ts, kaynak }
     muhasebe/veri/daireler/{id}.kisiler [{ ad, tel, rol, ts, kaynak }]
   muhasebe/ayar.sakinAcik === "acik" değilse yalnızca teknisyen kullanabilir (test).
   POST {tur:"sakinAktivasyon", idToken, kod, tel, ad} · {tur:"sakinTalep", idToken, blok, no, ad, rol, tel} · {tur:"sakinDurum", idToken, id, gizli} */
const SK_HATA = new Map();
const skTel = t => { const d = String(t || "").replace(/\D/g, ""); return d.length >= 10 ? d.slice(-10) : ""; };
const skRast = (n, harf = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789") => { const a = new Uint8Array(n); crypto.getRandomValues(a); return [...a].map(x => harf[x % harf.length]).join(""); };
async function fsYama(sa, yol, veri, varOlmali) {
  const fields = Object.fromEntries(Object.entries(veri).map(([k, v]) => [k, fsDeger(v)]));
  const maske = Object.keys(veri).map(k => "updateMask.fieldPaths=" + encodeURIComponent(k)).join("&") + (varOlmali ? "&currentDocument.exists=true" : "");
  const r = await fetch(`${fsKok(sa)}/${yol}?${maske}`, { method: "PATCH", headers: { authorization: "Bearer " + await erisim(sa), "content-type": "application/json" }, body: JSON.stringify({ fields }) });
  if (!r.ok) throw new Error("yazma " + yol + " " + r.status);
}
async function sakinIzin(env, sa, g, ip) {
  if (!hsSinir("sk" + ip, 40)) return { hata: "Çok sık deneme yapıldı, bir dakika sonra tekrar deneyin", kod: 429 };
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return { hata: "Oturum doğrulanamadı, sayfayı yenileyin", kod: 401 };
  const ayar = (await fsOku(sa, "muhasebe/ayar")) || {};
  let tek = false; try { const k = await hsKim(env, sa, g); tek = !!k && k.rol === "teknisyen"; } catch (e) {}
  if (ayar.sakinAcik !== "acik" && !tek) return { hata: "Sakin uygulaması henüz açılmadı", kod: 403 };
  return { yuk, tek, ayar };
}
async function sakinOturumAc(sa, d, k) {
  const token = skRast(32, "abcdefghijkmnopqrstuvwxyz23456789");
  await fsYama(sa, "muhasebe/veri/sakinOturum/" + token, { daire: d.id, blok: d.blok, no: d.no, ad: k.ad, rol: k.rol, tel: k.tel, ts: Date.now(), kaynak: k.kaynak });
  const kisiler = Array.isArray(d.kisiler) ? d.kisiler : [];
  if (!kisiler.some(x => skTel(x.tel) === k.tel)) await fsYama(sa, "muhasebe/veri/daireler/" + encodeURIComponent(d.id), { kisiler: [...kisiler, { ad: k.ad, tel: k.tel, rol: k.rol, ts: Date.now(), kaynak: k.kaynak }].slice(-12) }, true);
  return { token, blok: d.blok, daire: d.no, ad: k.ad, rol: k.rol, tel: k.tel };
}
async function sakinAktivasyon(env, sa, g, ip) {
  const x = await sakinIzin(env, sa, g, ip); if (x.hata) return x;
  const kod = String(g.kod || "").toUpperCase().replace(/[^A-Z0-9]/g, ""), tel = skTel(g.tel), ad = kmTemiz(g.ad, 40);
  if (!/^5\d{9}$/.test(tel)) return { hata: "Geçerli bir cep telefonu numarası yazın", kod: 400 };
  if (ad.length < 3) return { hata: "Adınızı ve soyadınızı yazın", kod: 400 };
  const saat = Math.floor(Date.now() / 36e5); for (const k of SK_HATA.keys()) if (!k.endsWith("_" + saat)) SK_HATA.delete(k);
  const hk = ip + "_" + saat; if ((SK_HATA.get(hk) || 0) >= 8 && !x.tek) return { hata: "Çok fazla hatalı kod denendi. Bir saat sonra tekrar deneyin.", kod: 429 };
  const a = /^[A-Z0-9]{8}$/.test(kod) ? await fsOku(sa, "muhasebe/veri/aktivasyon/" + kod) : null;
  if (!a || a.aktif === false || (a.kalan ?? 0) <= 0 || (a.son && a.son < Date.now())) { SK_HATA.set(hk, (SK_HATA.get(hk) || 0) + 1); return { hata: "Kod geçersiz, süresi dolmuş ya da kullanım hakkı bitmiş. Yönetimden yeni kod isteyin.", kod: 404 }; }
  const d = await fsOku(sa, "muhasebe/veri/daireler/" + encodeURIComponent(a.daire)); if (!d) return { hata: "Daire kaydı bulunamadı, yönetime başvurun", kod: 404 };
  const kayitli = [d.tel, ...(d.kisiler || []).map(k => k.tel)].map(skTel).includes(tel);
  const rol = kayitli ? ((d.kisiler || []).find(k => skTel(k.tel) === tel) || {}).rol || "Malik" : (["Malik", "Kiracı", "Hane üyesi"].includes(g.rol) ? g.rol : "Hane üyesi");
  const oturum = await sakinOturumAc(sa, d, { ad, rol, tel, kaynak: "aktivasyon" });
  await fsYama(sa, "muhasebe/veri/aktivasyon/" + kod, { kalan: (a.kalan || 1) - 1, sonKullanim: Date.now() }, true);
  return { ok: true, oturum };
}
async function sakinTalep(env, sa, g, ip) {
  const x = await sakinIzin(env, sa, g, ip); if (x.hata) return x;
  const blok = kmTemiz(g.blok, 6).toLocaleUpperCase("tr"), no = String(g.no || "").replace(/\D/g, "").slice(0, 4), tel = skTel(g.tel), ad = kmTemiz(g.ad, 40);
  const rol = ["Malik", "Kiracı", "Hane üyesi"].includes(g.rol) ? g.rol : "Hane üyesi";
  if (!blok || !no) return { hata: "Blok ve daire numarasını yazın", kod: 400 };
  if (!/^5\d{9}$/.test(tel)) return { hata: "Geçerli bir cep telefonu numarası yazın", kod: 400 };
  if (ad.length < 3) return { hata: "Adınızı ve soyadınızı yazın", kod: 400 };
  let bek = []; try { bek = await fsSorgu(sa, "sakinTalep", [["tel", "EQUAL", tel], ["durum", "EQUAL", "bekliyor"]], ["ts"], "muhasebe/veri"); } catch (e) {}
  if (bek.length >= 2) return { hata: "Bu numarayla onay bekleyen başvurunuz var. Yönetim kısa sürede dönecek.", kod: 409 };
  const daire = adDaireId(blok, no), d = await fsOku(sa, "muhasebe/veri/daireler/" + encodeURIComponent(daire));
  let eslesme = !d ? "daire-yok" : [d.tel, ...(d.kisiler || []).map(k => k.tel)].map(skTel).includes(tel) ? "telefon" : "yok";
  /* 6.14.0: Listeyle otomatik giriş. Yönetimin daire listesindeki (muhasebe) numara + soyadı + blok/daire birlikte tutarsa
     kod ve onay beklemeden oturum açılır; rol sakinin seçtiğinden değil listeden alınır. Aynı numara başka bir cihazda
     zaten açıksa otomatik açılmaz (birinin başkası adına girmesine karşı): başvuru yönetim onayına düşer. */
  const saat = Math.floor(Date.now() / 36e5), hk = "tg" + ip + "_" + saat;
  if ((SK_HATA.get(hk) || 0) >= 5 && !x.tek) return { hata: "Bilgiler çok kez eşleşmedi. Bir saat sonra tekrar deneyin ya da yönetime başvurun.", kod: 429 };
  if (d && eslesme === "telefon") {
    const sade = t => String(t || "").toLocaleLowerCase("tr").replace(/[^a-zçğıöşü\s]/g, " ").trim().split(/\s+/).filter(Boolean);
    const kisi = [{ ad: d.ad, tel: d.tel, rol: "Malik" }, ...(d.kisiler || [])].find(k => skTel(k.tel) === tel) || {};
    const yaz = sade(ad), lst = sade(kisi.ad), soyadTutar = yaz.length >= 2 && lst.length >= 1 && yaz[yaz.length - 1] === lst[lst.length - 1];
    const lRol = /kirac/i.test(kisi.rol || "") ? "Kiracı" : /malik/i.test(kisi.rol || "") || skTel(d.tel) === tel ? "Malik" : "Hane üyesi";
    if (soyadTutar) {
      let acik = [1]; try { acik = (await fsSorgu(sa, "sakinOturum", [["tel", "EQUAL", tel]], ["daire", "iptal"], "muhasebe/veri")).filter(o => !o.iptal && o.daire === d.id); } catch (e) {}   // sorgu olmazsa otomatik açma
      if (!acik.length) {
        const oturum = await sakinOturumAc(sa, d, { ad: kmTemiz(kisi.ad || ad, 40), rol: lRol, tel, kaynak: "liste" });
        return { ok: true, otomatik: true, oturum };
      }
      eslesme = "ikinci-cihaz";
    } else { eslesme = "soyad-tutmadi"; SK_HATA.set(hk, (SK_HATA.get(hk) || 0) + 1); }
  } else if (d) SK_HATA.set(hk, (SK_HATA.get(hk) || 0) + 1);
  const id = "T" + skRast(9), gizli = skRast(24, "abcdefghijkmnopqrstuvwxyz23456789"), ts = Date.now();
  await fsYama(sa, "muhasebe/veri/sakinTalep/" + id, { blok, no, daire, ad, rol, tel, gizli, durum: "bekliyor", eslesme, ts, uid: x.yuk.sub });
  try { const T = (await telefonlar(sa)).filter(k => k.rol === "teknisyen");
    await gonder(env, sa, T, { title: `🏠 Sakin başvurusu · ${blok}/${no}`, body: kisa(`${ad} · ${rol}${eslesme === "telefon" ? " · numara kayıtlı ✓" : eslesme === "ikinci-cihaz" ? " · ⚠️ numara başka telefonda zaten açık" : eslesme === "soyad-tutmadi" ? " · numara kayıtlı, soyad tutmadı" : eslesme === "daire-yok" ? " · daire muhasebede yok" : " · numara kayıtlı değil"}`, 160), tag: "sakin-" + id }, "muhasebe.html#daire"); } catch (e) {}
  return { ok: true, id, gizli, no: id.slice(1, 5) };
}
async function sakinDurum(env, sa, g, ip) {
  if (!hsSinir("skd" + ip, 30)) return { hata: "Çok sık soruldu", kod: 429 };
  const id = String(g.id || ""), gizli = String(g.gizli || "");
  if (!/^T[A-Z0-9]{9}$/.test(id) || gizli.length !== 24) return { hata: "Başvuru bulunamadı", kod: 404 };
  const t = await fsOku(sa, "muhasebe/veri/sakinTalep/" + id);
  if (!t || t.gizli !== gizli) return { hata: "Başvuru bulunamadı", kod: 404 };
  if (t.durum === "onay" && t.token) { const o = await fsOku(sa, "muhasebe/veri/sakinOturum/" + t.token); if (o && !o.iptal) return { ok: true, durum: "onay", oturum: { token: t.token, blok: o.blok, daire: o.no, ad: o.ad, rol: o.rol, tel: o.tel } }; }
  return { ok: true, durum: t.durum, neden: t.neden || "" };
}

/* ===== 🏠 6.8.0: Sakin uygulaması ek uçları =====
   sakinFoto    : sakin kendi arızasına fotoğraf ekler (anonim oturum; arıza bu oturumun olmalı, 30 dk içinde, en çok 3 foto, ≤ 500 KB)
   siteDurum    : herkese açık, kişisel bilgi içermeyen blok bazında asansör durumu + planlı elektrik kesintisi (2 dk önbellek)
   duyuruYayinla: teknisyen bir duyuruyu "duyuru bildirimi"ni açmış sakinlere gönderir (parça parça, 35'er kişi; tekrar göndermez) */
const SD_BELLEK = { ts: 0, v: null };
async function sakinFoto(env, sa, g, ip) {
  if (!hsSinir("sf" + ip, 12)) return { hata: "Çok sık deneme yapıldı", kod: 429 };
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return { hata: "Oturum doğrulanamadı, sayfayı yenileyin", kod: 401 };
  const aid = String(g.aid || ""), i = parseInt(g.i, 10), data = String(g.data || "");
  if (!/^[A-Za-z0-9_-]{8,60}$/.test(aid) || !(i >= 0 && i <= 2)) return { hata: "geçersiz istek", kod: 400 };
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data) || data.length > 500000) return { hata: "Fotoğraf geçersiz ya da çok büyük", kod: 400 };
  const a = await fsOku(sa, "appointments/" + aid);
  if (!a || a.uid !== yuk.sub || a.src === "personel") return { hata: "Bu arıza bulunamadı", kod: 404 };
  if (i >= (+a.fotoSayi || 0) || Date.now() - (+a.createdAt || 0) > 30 * 6e4) return { hata: "Fotoğraf ekleme süresi doldu", kod: 403 };
  await fsYama(sa, "foto/" + aid + "_" + i, { aid, i, data, uid: yuk.sub, ts: Date.now(), kaynak: "sakin" }, false);
  return { ok: true };
}
async function siteDurum(env, sa, ip) {
  return { hata: "Bu özellik kaldırıldı", kod: 410 };   // 6.9.0: asansör kartı iptal; Firestore okuma kotasını korumak için kapalı
  if (!hsSinir("sd" + ip, 30)) return { hata: "Çok sık", kod: 429 };
  if (SD_BELLEK.v && Date.now() - SD_BELLEK.ts < 120000) return SD_BELLEK.v;
  const simdi = Date.now(), B = {}, tani = { tesis: 0, appt: 0, hata: [] };
  const ekle = (blok, no, x) => { if (!/^[A-F]\d$|^E1$/.test(blok)) return; const k = (B[blok] = B[blok] || {}), n = no === "1" || no === "2" ? no : "?";
    const e = k[n]; if (!e || x.ts > e.ts) k[n] = { ts: x.ts, mahsur: !!x.mahsur || !!(e && e.mahsur), firma: !!x.firma }; };
  try { (await fsSorgu(sa, "tesis", [["tur", "EQUAL", "ariza"]], ["ekipman", "cozuldu", "ts", "mahsur", "bildirildi"]))
      .filter(k => !k.cozuldu && simdi - (+k.ts || 0) < 180 * 864e5)
      .forEach(k => { tani.tesis++; const [b, n] = String(k.ekipman || "").trim().toUpperCase().split("-"); ekle(b, n, { ts: +k.ts || 0, mahsur: k.mahsur, firma: !!k.bildirildi }); }); } catch (e) { tani.hata.push("tesis " + String(e.message || e).slice(0, 60)); }
  for (const cat of ["asansor", "p_asansor"]) for (const st of ["bekliyor", "onaylandi"]) {
    try { (await fsSorgu(sa, "appointments", [["cat", "EQUAL", cat], ["status", "EQUAL", st]], ["block", "asNo", "createdAt", "desc"]))
        .filter(a => simdi - (+a.createdAt || 0) < 30 * 864e5)
        .forEach(a => { tani.appt++; ekle(String(a.block || "").trim().toUpperCase(), String(a.asNo || ""), { ts: +a.createdAt || 0, mahsur: /mahsur/i.test(a.desc || "") }); }); } catch (e) { tani.hata.push(cat + "/" + st + " " + String(e.message || e).slice(0, 60)); }
  }
  let kesinti = null;
  try { const k = await fsOku(sa, "duyuru/kesinti"); if (k && k.metin && simdi - (+k.ts || 0) < 36 * 36e5) kesinti = { metin: String(k.metin).slice(0, 1500), ts: +k.ts || 0 }; } catch (e) {}
  SD_BELLEK.v = { ts: simdi, asansor: B, kesinti, tani }; SD_BELLEK.ts = simdi;
  return SD_BELLEK.v;
}
async function duyuruYayinla(env, sa, g) {
  const kim = await hsKim(env, sa, g); if (!kim || kim.rol !== "teknisyen") return { hata: "Sadece teknisyen", kod: 403 };
  const id = String(g.id || "").replace(/[^a-z0-9_-]/gi, "").slice(0, 60), baslik = kmTemiz(g.baslik, 80), govde = kmTemiz(g.govde, 160);
  if (!id || !baslik) return { hata: "Duyuru eksik", kod: 400 };
  const yol = "duyuruGonderim/" + id, d = (await rt(env, sa, "GET", yol).catch(() => null)) || { i: 0 };
  const T = (await fsSorgu(sa, "bildirim", [["rol", "EQUAL", "sakin"], ["duyuru", "EQUAL", true]], ["token"])).filter(t => t.token).sort((a, b) => a.token < b.token ? -1 : 1);
  if (g.sadeceSay) return { toplam: T.length, gonderilen: Math.min(d.i, T.length) };
  const dilim = T.slice(d.i, d.i + 35);
  let sonuc = {};
  if (dilim.length) sonuc = await gonder(env, sa, dilim.map(t => ({ ...t, rol: "sakin" })), { title: "📢 " + baslik, body: govde || "Yeni duyuruyu görmek için dokunun.", tag: "duyuru-" + id }, "index.html#duyurular");
  const yeni = { i: d.i + dilim.length, toplam: T.length, ts: Date.now(), by: kmTemiz(kim.ad || "Teknisyen", 40) };
  await rt(env, sa, "PUT", yol, yeni);
  return { ...sonuc, ok: true, bu: dilim.length, gonderilen: yeni.i, toplam: T.length, kalan: Math.max(0, T.length - yeni.i) };
}
/* ===== 🚗 6.7.0: Araç plaka başvurusu (sakin) =====
   Sahte başvuruya karşı: (1) sakin, dairenin yönetimde kayıtlı telefonunun son 4 hanesini bilmeli (aidat sorgusuyla aynı kontrol,
   daire başına saatte 5 yanlış deneme), (2) başvuru yalnızca "bekliyor" olarak düşer, araç listesine girmez; teknisyen daire kartındaki
   kayıtlı numarayı arayıp ruhsatla karşılaştırarak onaylar, (3) IP ve telefon başına sınır, daire başına araç sınırı, aynı plaka tekrar edemez.
   Ruhsat fotoğrafı karar verilince silinir (muhasebe.html). Plakalar Hikvision PTS'ye elle girilir.
   muhasebe/ayar.aracAcik: "acik" herkese, diğer durumlarda yalnızca teknisyen (test). muhasebe/ayar.aracLimit (varsayılan 2)
   POST {tur:"aracBasvuru", idToken, blok, no, tel4, ad, tel, rol, plaka, marka, renk, ruhsat(dataURL ≤ 500 KB)} */
const AR_HATA = new Map();
const arPlaka = p => String(p || "").toLocaleUpperCase("tr-TR").replace(/İ/g, "I").replace(/[^A-Z0-9]/g, "");
const AR_PLAKA_RE = /^(0[1-9]|[1-7]\d|8[01])[A-Z]{1,3}\d{2,4}$/;
async function aracBasvuru(env, sa, g, ip) {
  if (!hsSinir("ar" + ip, 8)) return { hata: "Çok sık deneme yapıldı, bir dakika sonra tekrar deneyin", kod: 429 };
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return { hata: "Oturum doğrulanamadı, sayfayı yenileyin", kod: 401 };
  const ayar = (await fsOku(sa, "muhasebe/ayar")) || {};
  let tek = false; try { const k = await hsKim(env, sa, g); tek = !!k && k.rol === "teknisyen"; } catch (e) {}
  if (ayar.aracAcik !== "acik" && !tek) return { hata: "Araç kaydı henüz açılmadı", kod: 403 };
  const blok = kmTemiz(g.blok, 6).toLocaleUpperCase("tr"), no = kmTemiz(g.no, 6), tel4 = String(g.tel4 || "").replace(/\D/g, "");
  const ad = kmTemiz(g.ad, 40), tel = skTel(g.tel), rol = ["Malik", "Kiracı", "Hane üyesi"].includes(g.rol) ? g.rol : "Hane üyesi";
  const plaka = arPlaka(g.plaka), marka = kmTemiz(g.marka, 30), renk = kmTemiz(g.renk, 20), ruhsat = String(g.ruhsat || "");
  if (!blok || !/^\d{1,4}$/.test(no)) return { hata: "Blok ve daire numarasını kontrol edin", kod: 400 };
  if (ad.length < 3) return { hata: "Adınızı ve soyadınızı yazın", kod: 400 };
  if (!/^5\d{9}$/.test(tel)) return { hata: "Geçerli bir cep telefonu numarası yazın", kod: 400 };
  if (!AR_PLAKA_RE.test(plaka)) return { hata: "Plaka geçersiz görünüyor (örn. 34 ABC 123)", kod: 400 };
  if (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(ruhsat) || ruhsat.length > 500000) return { hata: "Ruhsat fotoğrafı eksik ya da çok büyük", kod: 400 };
  const id = adDaireId(blok, no), saat = Math.floor(Date.now() / 36e5), hk = id + "_" + saat;
  for (const k of AR_HATA.keys()) if (!k.endsWith("_" + saat)) AR_HATA.delete(k);
  if ((AR_HATA.get(hk) || 0) >= 5 && !tek) return { hata: "Bu daire için çok fazla yanlış deneme yapıldı. Bir saat sonra tekrar deneyin ya da yönetime başvurun.", kod: 429 };
  const d = await fsOku(sa, "muhasebe/veri/daireler/" + encodeURIComponent(id));
  const telSon = d ? String(d.tel || "").replace(/\D/g, "").slice(-4) : "";
  if (!d || (!tek && (!telSon || telSon !== tel4))) {
    if (!tek) AR_HATA.set(hk, (AR_HATA.get(hk) || 0) + 1);
    return { hata: d && !telSon ? "Bu dairenin telefonu yönetimde kayıtlı değil. Önce yönetim ofisine telefonunuzu bildirin." : "Daire ya da telefon bilgisi eşleşmedi", kod: 404 };
  }
  let bek = [], kayit = [];
  try { bek = await fsSorgu(sa, "aracTalep", [["daire", "EQUAL", id], ["durum", "EQUAL", "bekliyor"]], ["plaka", "tel"], "muhasebe/veri"); } catch (e) {}
  try { kayit = await fsSorgu(sa, "araclar", [["daire", "EQUAL", id], ["aktif", "EQUAL", true]], ["plaka"], "muhasebe/veri"); } catch (e) {}
  if (bek.some(b => b.plaka === plaka) || kayit.some(k => k.plaka === plaka)) return { hata: "Bu plaka için zaten bir kayıt ya da bekleyen başvuru var", kod: 409 };
  if (bek.filter(b => b.tel === tel).length >= 2) return { hata: "Bu numarayla onay bekleyen başvurularınız var. Yönetim kısa sürede dönecek.", kod: 409 };
  const limit = Math.max(1, Math.min(6, +ayar.aracLimit || 2));
  if (kayit.length + bek.length >= limit) return { hata: `Bir daire en fazla ${limit} araç kaydedebilir. Değişiklik için yönetim ofisine başvurun.`, kod: 409 };
  const baska = await fsOku(sa, "muhasebe/veri/araclar/" + plaka).catch(() => null);
  const kayitliTel = [d.tel, ...(d.kisiler || []).map(k => k.tel)].map(skTel).includes(tel);
  await fsEkle(sa, "muhasebe/veri/aracTalep", { daire: id, blok: d.blok || blok, no: d.no || no, ad, tel, rol, plaka, marka, renk, ruhsat, kayitliTel,
    baskaDaire: baska && baska.aktif && baska.daire !== id ? baska.daire : "", durum: "bekliyor", ts: Date.now(), uid: yuk.sub });
  try { const T = (await telefonlar(sa)).filter(k => k.rol === "teknisyen");
    await gonder(env, sa, T, { title: `🚗 Araç başvurusu · ${d.blok || blok}/${d.no || no}`, body: kisa(`${plaka} · ${ad} (${rol})${kayitliTel ? " · numara kayıtlı ✓" : " · numara kayıtlı değil, arayıp doğrulayın"}`, 160), tag: "arac-" + id }, "muhasebe.html#arac"); } catch (e) {}
  return { ok: true };
}
/* ===== 💳 6.1.0: Aidat ödeme (sakin) =====
   Sakin blok + daire + kayıtlı telefonun son 4 hanesiyle kendi borcunu görür, havale/EFT yaptıktan sonra
   dekontuyla "ödedim" bildirir. Bildirim muhasebeye düşer, teknisyen onaylayınca daireye ödeme olarak işlenir.
   Muhasebe verisi sakinlere kapalı (Firestore kuralı): okuma/yazma yalnızca bu postacı üzerinden.
   muhasebe/ayar.odemeAcik: "acik" herkese, diğer durumlarda yalnızca teknisyen (test).
   POST {tur:"aidatSorgu", idToken, blok, no, tel4}
   POST {tur:"aidatBildir", idToken, blok, no, tel4, tutar, tarih, kanal, not, dekont(dataURL ≤ 600 KB)} */
const AD_HATA = new Map();   // daire → yanlış deneme sayısı (saatlik)
const adDaireId = (blok, no) => `${blok}-${no}`.replace(/[\/\s#?.]+/g, "").toLocaleUpperCase("tr");
const adMaske = ad => String(ad || "").trim().split(/\s+/).filter(Boolean).map(p => p[0] + "*".repeat(Math.min(4, Math.max(2, p.length - 1)))).join(" ");
async function aidatDaire(env, sa, g, ip) {
  if (!hsSinir("ad" + ip, 15)) return { hata: "Çok sık deneme yapıldı, bir dakika sonra tekrar deneyin", kod: 429 };
  const yuk = await kimlikYuk(g.idToken, sa.project_id); if (!yuk) return { hata: "Oturum doğrulanamadı, sayfayı yenileyin", kod: 401 };
  const ayar = (await fsOku(sa, "muhasebe/ayar")) || {};
  let tek = false; try { const k = await hsKim(env, sa, g); tek = !!k && k.rol === "teknisyen"; } catch (e) {}
  if ((ayar.odemeAcik || "test") !== "acik" && !tek) return { hata: "Aidat ödeme henüz açılmadı", kod: 403 };
  const blok = kmTemiz(g.blok, 6).toLocaleUpperCase("tr"), no = kmTemiz(g.no, 6), tel4 = String(g.tel4 || "").replace(/\D/g, "");
  if (!blok || !/^\d{1,4}$/.test(no)) return { hata: "Blok ve daire numarasını kontrol edin", kod: 400 };
  const id = adDaireId(blok, no), saat = Math.floor(Date.now() / 36e5), hk = id + "_" + saat;
  for (const k of AD_HATA.keys()) if (!k.endsWith("_" + saat)) AD_HATA.delete(k);
  if ((AD_HATA.get(hk) || 0) >= 5 && !tek) return { hata: "Bu daire için çok fazla yanlış deneme yapıldı. Bir saat sonra tekrar deneyin ya da yönetime başvurun.", kod: 429 };
  const d = await fsOku(sa, "muhasebe/veri/daireler/" + encodeURIComponent(id));
  const telSon = d ? String(d.tel || "").replace(/\D/g, "").slice(-4) : "";
  if (!d || (!tek && (!telSon || telSon !== tel4))) {
    if (!tek) AD_HATA.set(hk, (AD_HATA.get(hk) || 0) + 1);
    return { hata: d && !telSon ? "Bu dairenin telefonu yönetimde kayıtlı değil. Yönetime telefonunuzu bildirin." : "Daire ya da telefon bilgisi eşleşmedi", kod: 404 };
  }
  return { d, ayar, id, yuk, tek };
}
const adHar = L => (L || []).filter(h => !h.iptal).map(h => ({ id: h.id || "", tip: h.tip, tutar: Number(h.tutar) || 0, t: h.t || 0, ...(h.vade ? { vade: h.vade } : {}), ...(h.ay ? { ay: h.ay } : {}), ...(h.kanal ? { kanal: h.kanal } : {}), ...(h.acik ? { acik: kisa(h.acik, 60) } : {}) }));
async function aidatSorgu(env, sa, g, ip) {
  const x = await aidatDaire(env, sa, g, ip); if (x.hata) return x;
  const { d, ayar, id } = x;
  let bek = []; try { bek = (await fsSorgu(sa, "odemeBildirim", [["daire", "EQUAL", id]], ["tutar", "t", "ts", "durum", "neden", "kanal"], "muhasebe/veri")); } catch (e) {}
  bek = bek.filter(b => b.durum === "bekliyor" || (b.ts || 0) > Date.now() - 30 * 864e5).sort((a, b) => (b.ts || 0) - (a.ts || 0)).slice(0, 10);
  return { ok: true, daire: { id, blok: d.blok, no: d.no, ad: adMaske(d.ad), aidat: d.aidat || 0, har: adHar(d.har) },
    ayar: { siteAd: ayar.siteAd || "Site", iban: ayar.iban || "", banka: ayar.banka || "", vadeGun: ayar.vadeGun || 10, gecikme: ayar.gecikme ?? 5, kart: ayar.kartAcik === true },
    bildirimler: bek.map(b => ({ id: b.id, tutar: b.tutar, t: b.t, ts: b.ts, durum: b.durum, neden: b.neden || "", kanal: b.kanal || "" })) };
}
async function aidatBildir(env, sa, g, ip) {
  const x = await aidatDaire(env, sa, g, ip); if (x.hata) return x;
  const { d, id, yuk } = x;
  const tutar = Math.round(Number(String(g.tutar || "").replace(",", ".")) * 100) / 100;
  if (!(tutar >= 1 && tutar <= 500000)) return { hata: "Tutarı kontrol edin", kod: 400 };
  const t = Number(g.tarih) || Date.now(); if (t > Date.now() + 864e5 || t < Date.now() - 120 * 864e5) return { hata: "Ödeme tarihini kontrol edin", kod: 400 };
  const dekont = String(g.dekont || ""); if (dekont && (!/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(dekont) || dekont.length > 600000)) return { hata: "Dekont fotoğrafı çok büyük ya da geçersiz", kod: 400 };
  let onceki = []; try { onceki = await fsSorgu(sa, "odemeBildirim", [["daire", "EQUAL", id], ["durum", "EQUAL", "bekliyor"]], ["tutar"], "muhasebe/veri"); } catch (e) {}
  if (onceki.length >= 5) return { hata: "Onay bekleyen 5 bildiriminiz var. Yönetim onayladıktan sonra yeni bildirim yapabilirsiniz.", kod: 409 };
  const kanal = ["Havale/EFT", "FAST", "Otomatik ödeme", "Diğer"].includes(g.kanal) ? g.kanal : "Havale/EFT";
  const ts = Date.now();
  await fsEkle(sa, "muhasebe/veri/odemeBildirim", { daire: id, blok: d.blok, no: d.no, tutar, t, kanal, not: kmTemiz(g.not, 200), dekont, durum: "bekliyor", ts, uid: yuk.sub });
  let gitti = null;
  try { const T = (await telefonlar(sa)).filter(k => k.rol === "teknisyen");
    gitti = await gonder(env, sa, T, { title: `💳 Aidat ödeme bildirimi · ${d.blok}/${d.no}`, body: kisa(`${tutar.toLocaleString("tr-TR")} ₺ · ${kanal}${dekont ? " · dekont ekli" : ""}`, 160), tag: "aidat-" + id }, "muhasebe.html#kasa"); } catch (e) {}
  return { ok: true, bildirim: gitti };
}

/* ===== 🚌 5.7.0: Otobüs kapıda (İBB açık İETT servisi) =====
   GET ?otobus → Bizimevler 1 durağına gelen 146T (Yenikapı), MR54 (Halkalı), E-56 (Taksim) otobüsleri.
   İBB canlı konum servisi saatte 100 sorgu sınırlı: her hat en çok 2 dakikada bir sorulur (3 hat ≈ 90/saat),
   sonuç RTDB "otobus/" altında paylaşılır (Firestore'a hiç dokunmaz). Gece 00:00–06:00 sorgu yapılmaz. */
const OTB_HATLAR = [["146T", "YENİKAPI"], ["MR54", "HALKALI"], ["E-56", "TAKSİM"]];
const OTB_DURAK = "BİZİMEVLER 1", OTB_TAZE = 120e3, OTB_HIZ_KMS = 18, OTB_BELLEK = {};
const otbBuyuk = t => String(t || "").replace(/i/g, "İ").replace(/ı/g, "I").toUpperCase();
const otbNorm = t => otbBuyuk(t).replace(/İ/g, "I").replace(/Ğ/g, "G").replace(/Ü/g, "U").replace(/Ş/g, "S").replace(/Ö/g, "O").replace(/Ç/g, "C").replace(/[^A-Z0-9]/g, "");
const OTB_DURAK_N = "BIZIMEVLER1";
const xmlCoz = t => String(t).replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
async function iettSoap(url, metod, param) {
  const govde = `<?xml version="1.0" encoding="utf-8"?><soap:Envelope xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns:xsd="http://www.w3.org/2001/XMLSchema" xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><${metod} xmlns="http://tempuri.org/">${param}</${metod}></soap:Body></soap:Envelope>`;
  const r = await fetch(url, { method: "POST", headers: { "content-type": "text/xml; charset=utf-8", "SOAPAction": `"http://tempuri.org/${metod}"` }, body: govde });
  const t = await r.text();
  if (!r.ok) throw new Error(`İETT ${metod} ${r.status}: ${t.slice(0, 160)}`);
  return t;
}
async function otbKonum(hat) {
  const t = await iettSoap("https://api.ibb.gov.tr/iett/FiloDurum/SeferGerceklesme.asmx", "GetHatOtoKonum_json", `<HatNo>${hat}</HatNo>`);
  const m = t.match(/<GetHatOtoKonum_jsonResult>([\s\S]*?)<\/GetHatOtoKonum_jsonResult>/);
  if (!m) return [];
  try { const j = JSON.parse(xmlCoz(m[1])); return Array.isArray(j) ? j : []; } catch (e) { throw new Error("konum JSON okunamadı: " + xmlCoz(m[1]).slice(0, 120)); }
}
async function otbDuraklar(hat) {
  const t = await iettSoap("https://api.ibb.gov.tr/iett/ibb/ibb.asmx", "DurakDetay_GYY", `<hat_kodu>${hat}</hat_kodu>`);
  const tablo = [...xmlCoz(t).matchAll(/<Table[^>]*>([\s\S]*?)<\/Table>/g)].map(m => { const o = {}; for (const f of m[1].matchAll(/<(\w+)>([^<]*)<\/\1>/g)) o[f[1]] = f[2]; return o; });
  return tablo.map(d => ({ kod: String(d.DURAKKODU || ""), ad: String(d.DURAKADI || ""), x: +d.XKOORDINATI || 0, y: +d.YKOORDINATI || 0, yon: String(d.YON || ""), sira: +d.SIRANO || 0 })).filter(d => d.kod);
}
const otbMesafe = (a, b) => { const R = 6371, r = Math.PI / 180, dl = (b.y - a.y) * r, dg = (b.x - a.x) * r, q = Math.sin(dl / 2) ** 2 + Math.cos(a.y * r) * Math.cos(b.y * r) * Math.sin(dg / 2) ** 2; return 2 * R * Math.asin(Math.sqrt(q)); };
async function otbHat(env, sa, hat, hedef) {
  const anahtar = hat.replace(/[^A-Za-z0-9]/g, "_"), simdi = Date.now();
  let k = OTB_BELLEK[hat];
  if (!k || simdi - k.ts > OTB_TAZE) { try { const r = await rt(env, sa, "GET", "otobus/" + anahtar); if (r && r.ts) k = OTB_BELLEK[hat] = r; } catch (e) {} }
  let dur = k && k.duraklar && simdi - (k.durakTs || 0) < 864e5 ? k.duraklar : null;
  if (!k || simdi - k.ts > OTB_TAZE) {
    const yeni = { ts: simdi, konum: [], hata: "" };
    try { yeni.konum = (await otbKonum(hat)).map(o => ({ kapi: String(o.kapino || ""), x: +o.boylam || 0, y: +o.enlem || 0, yakin: String(o.yakinDurakKodu || ""), yon: String(o.yon || ""), son: String(o.son_konum_zamani || "") })); }
    catch (e) { yeni.hata = String(e.message || e).slice(0, 200); }
    if (!dur) { try { dur = await otbDuraklar(hat); yeni.durakTs = simdi; } catch (e) { yeni.hata = (yeni.hata ? yeni.hata + " · " : "") + String(e.message || e).slice(0, 160); dur = (k && k.duraklar) || []; yeni.durakTs = (k && k.durakTs) || 0; } }
    else yeni.durakTs = k.durakTs;
    yeni.duraklar = dur; k = OTB_BELLEK[hat] = yeni;
    try { await rt(env, sa, "PUT", "otobus/" + anahtar, yeni); } catch (e) {}
  }
  dur = k.duraklar || [];
  // yönler: hedef adıyla biten yön tercih edilir; o yönde bizim durak aranır
  const yonler = {}; dur.forEach(d => (yonler[d.yon] = yonler[d.yon] || []).push(d));
  Object.values(yonler).forEach(L => L.sort((a, b) => a.sira - b.sira));
  let sec = null;
  for (const [y, L] of Object.entries(yonler)) { const i = L.findIndex(d => { const n = otbNorm(d.ad); return n === OTB_DURAK_N || (n.startsWith(OTB_DURAK_N) && !/^BIZIMEVLER1\d/.test(n)); }); if (i < 0) continue; const son = otbBuyuk(L[L.length - 1].ad), uygun = son.includes(hedef) || otbBuyuk(L.slice(i).map(d => d.ad).join(" ")).includes(hedef); if (!sec || uygun) sec = { y, L, i, uygun }; if (uygun) break; }
  const sonuc = { hat, yon: hedef.charAt(0) + hedef.slice(1).toLocaleLowerCase("tr"), ts: k.ts, hata: k.hata || "", otobusler: [] };
  if (!sec) { sonuc.hata = sonuc.hata || (dur.length ? "Bizimevler 1 durağı bu hatta bulunamadı" : "durak listesi alınamadı"); sonuc.adaylar = [...new Set(dur.filter(d => otbNorm(d.ad).includes("BIZIM")).map(d => d.ad))].slice(0, 8); return sonuc; }
  const sira = {}; sec.L.forEach((d, i) => sira[d.kod] = i);
  for (const o of k.konum || []) {
    const j = sira[o.yakin]; if (j === undefined || j > sec.i) continue;
    let km = 0; for (let q = j; q < sec.i; q++) km += otbMesafe(sec.L[q], sec.L[q + 1]);
    if (o.x && o.y && sec.L[j]) km += 0; // yakın durağa uzaklık küçük kabul edilir
    sonuc.otobusler.push({ kapi: o.kapi, kalanDurak: sec.i - j, km: Math.round(km * 10) / 10, dk: Math.max(0, Math.round(km / OTB_HIZ_KMS * 60 + (sec.i - j) * 0.3)), son: o.son });
  }
  sonuc.otobusler.sort((a, b) => a.kalanDurak - b.kalanDurak); sonuc.otobusler = sonuc.otobusler.slice(0, 3);
  sonuc.durak = sec.L[sec.i] ? { kod: sec.L[sec.i].kod, ad: sec.L[sec.i].ad, x: sec.L[sec.i].x, y: sec.L[sec.i].y } : null;
  return sonuc;
}
async function otobusYanit(env) {
  const saat = new Date(Date.now() + 3 * 36e5).getUTCHours();
  if (saat < 6) return { gece: true, mesaj: "00:00–06:00 arası otobüs sorgusu yapılmaz", hatlar: [] };
  let sa; try { sa = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return { hata: "SERVICE_ACCOUNT", hatlar: [] }; }
  const hatlar = await Promise.all(OTB_HATLAR.map(([h, y]) => otbHat(env, sa, h, y).catch(e => ({ hat: h, hata: String(e.message || e).slice(0, 200), otobusler: [] }))));
  return { ts: Date.now(), durak: "Bizimevler 1", hatlar };
}

const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
function hazirla(env) {
  const sa = JSON.parse(env.SERVICE_ACCOUNT);
  if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
  return { sa, env };
}
export default {
  // Cloudflare Cron Trigger (her 15 dakikada bir)
  async scheduled(olay, env, ctx) {
    let h; try { h = hazirla(env); } catch (e) { console.error("SERVICE_ACCOUNT eksik"); return; }
    ctx.waitUntil(zamanli(h.env, h.sa).then(s => console.log(JSON.stringify(s))));
  },
  async fetch(req, env, ctx) {
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (req.method === "GET" && new URL(req.url).searchParams.has("hava")) {
      try { return new Response(JSON.stringify(await havaOlcum(ctx)), { headers: { "content-type": "application/json", "cache-control": "max-age=300", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 502, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (req.method === "GET" && new URL(req.url).searchParams.has("borsa")) {
      try { return await borsaYanit(req, new URL(req.url)); } catch (e) { return new Response(JSON.stringify([{ hata: String(e.message || e) }]), { status: 502, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
    }
    if (req.method === "GET" && new URL(req.url).searchParams.has("otobus")) {
      try { return new Response(JSON.stringify(await otobusYanit(env)), { headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e), hatlar: [] }), { status: 502, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
    }
    if (req.method === "GET" && new URL(req.url).searchParams.has("kesinti")) {
      try { const k = await kesintiBul(env); return new Response(JSON.stringify({ kaynak: "BEDAŞ", toplamKayit: k.toplam, avcilarKayit: k.avcilar, mahalleFiltresi: k.mah, bizimIcin: k.bizim.map(kesintiYazi), avcilarOrnek: k.avcOrnek, ornekHam: k.bizim[0] || k.ornek || null }, null, 2), { headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 502, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
    }
    if (req.method === "GET") return new Response("Bizimevler 1 bildirim postacısı çalışıyor ✓ (sürüm 6.15.0: mesai, bakım, arıza notu, yedek, telegram, kesinti, borsa, halı saha + tenis, otobüs, kamera sağlığı, buzlanma, arıza yazışması, aidat ödeme, sakin girişi, yangın santrali izleme + yazıcı köprüsü, kamera merkezi: ping, test, geçmiş, oto-kapatma, toplu düşüş bildirimi, araç plaka başvurusu, tek kamera ekle/düzenle/sil, sakin foto, duyuru bildirimi, taşınma kapanış hatırlatması, toplu kamera düşüşünde otomatik arıza kaydı, plaka kamerası → giriş kontrol, sakinden misafir ön bildirimi, kamera merkezi izleyici kodu, sakin listeyle otomatik giriş, kamera saatlik geçmişi)", { headers: { "content-type": "text/plain; charset=utf-8", ...CORS } });
    if (req.method !== "POST") return new Response("", { status: 405, headers: CORS });
    let g; try { g = JSON.parse(await req.text()); } catch (e) { return new Response("{}", { status: 400, headers: CORS }); }
    const tur = String(g.tur || ""), id = String(g.id || "");
    if (tur === "yedekDene") {
      let sa2; try { sa2 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      const simdi = Date.now();
      if (!(await ilkKezMi(sa2, "yedekDene_" + Math.floor(simdi / 36e5)))) return new Response(JSON.stringify({ atla: "Son 1 saatte denendi" }), { headers: { "content-type": "application/json", ...CORS } });
      try {
        const parcalar = [];
        for (const [k, f] of YEDEK_EKLENEN) parcalar.push([k, await sorguHam(sa2, k, [[f, "GREATER_THAN_OR_EQUAL", simdi - 26 * 36e5]])]);
        for (const x of YEDEK_KUCUK) parcalar.push([kucukAd(x), await sorguHam(sa2, x[0], [], x[1])]);
        const ad = `yedek-deneme-${trGun(simdi)}`, boyut = await yedekGonder(env, sa2, ad, parcalar, "Deneme yedeği (son 26 saat + ayarlar)", simdi);
        await yedekDurumYaz(sa2, { son: simdi, sonAd: ad, sonBoyut: boyut, hata: "" });
        return new Response(JSON.stringify({ ok: true, boyut }), { headers: { "content-type": "application/json", ...CORS } });
      } catch (e) { await yedekDurumYaz(sa2, { hata: String(e.message || e).slice(0, 200), hataTs: simdi }); return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "halisaha" || tur === "cihazAnahtar") {
      let sa4; try { sa4 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const s = tur === "halisaha" ? await halisaha(env, sa4, g, ip) : await cihazAnahtar(env, sa4, g, ip); return new Response(JSON.stringify(s), { status: s.kod || 200, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "arizaMesaj") {
      let sa7; try { sa7 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      try { const r = await arizaMesaj(env, sa7, g, req.headers.get("cf-connecting-ip") || "?"); return new Response(JSON.stringify(r), { status: r.kod || 200, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "yangin" || tur === "yanginIslem" || tur === "yanginSatir") {
      let sa10; try { sa10 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const r = tur === "yangin" ? await yanginYaz(env, sa10, g, ip) : tur === "yanginSatir" ? await yanginSatir(env, sa10, g, ip) : await yanginIslem(env, sa10, g, ip);
        return new Response(JSON.stringify(r), { status: r.kod || 200, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "sakinAktivasyon" || tur === "sakinTalep" || tur === "sakinDurum") {
      let sa9; try { sa9 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const r = tur === "sakinAktivasyon" ? await sakinAktivasyon(env, sa9, g, ip) : tur === "sakinTalep" ? await sakinTalep(env, sa9, g, ip) : await sakinDurum(env, sa9, g, ip);
        return new Response(JSON.stringify(r), { status: r.kod || 200, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "sakinFoto" || tur === "siteDurum" || tur === "duyuruYayinla" || tur === "misafir") {
      let saS; try { saS = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const r = tur === "misafir" ? await misafirIslem(env, saS, g, ip) : tur === "sakinFoto" ? await sakinFoto(env, saS, g, ip) : tur === "siteDurum" ? await siteDurum(env, saS, ip) : await duyuruYayinla(env, saS, g);
        return new Response(JSON.stringify(r), { status: r.kod || 200, headers: { "content-type": "application/json", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "aracBasvuru") {
      let saA; try { saA = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const r = await aracBasvuru(env, saA, g, ip); return new Response(JSON.stringify(r), { status: r.kod || 200, headers: { "content-type": "application/json", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "aidatSorgu" || tur === "aidatBildir") {
      let sa8; try { sa8 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const r = tur === "aidatSorgu" ? await aidatSorgu(env, sa8, g, ip) : await aidatBildir(env, sa8, g, ip); return new Response(JSON.stringify(r), { status: r.kod || 200, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "kamera" || tur === "kameraOku" || tur === "kameraAriza" || tur === "kameraRehber" || tur === "kameraTest" || tur === "kameraIs" || tur === "kameraIptal" || tur === "plaka") {
      let sa5; try { sa5 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      const ip = req.headers.get("cf-connecting-ip") || "?";
      try { const s = tur === "kamera" ? await kameraYaz(env, sa5, g, ip) : tur === "kameraAriza" ? await kameraAriza(env, sa5, g, ip) : tur === "kameraRehber" ? await kameraRehber(env, sa5, g, ip) : tur === "kameraTest" ? await kameraTest(env, sa5, g, ip) : tur === "kameraIs" ? await kameraIs(env, sa5, g, ip) : tur === "kameraIptal" ? await kameraIptal(env, sa5, g, ip) : tur === "plaka" ? await plakaYaz(env, sa5, g, ip) : await kameraOku(env, sa5, g); return new Response(JSON.stringify(s), { status: s.kod || 200, headers: { "content-type": "application/json; charset=utf-8", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (tur === "tg" || tur === "tgFoto") {
      let sa3; try { sa3 = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT" }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
      try { const s = await tgSiteden(env, sa3, g); return new Response(JSON.stringify(s), { status: s.kod || 200, headers: { "content-type": "application/json", ...CORS } }); }
      catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
    }
    if (!/^(gorev|yapildi|ariza|arizaGuncel|yeniden|vardiya|vardiyaSonuc)$/.test(tur) || !/^[A-Za-z0-9_-]{4,64}$/.test(id)) return new Response("{}", { status: 400, headers: CORS });
    let sa; try { sa = JSON.parse(env.SERVICE_ACCOUNT); } catch (e) { return new Response(JSON.stringify({ hata: "SERVICE_ACCOUNT gizli değişkeni eksik" }), { status: 500, headers: CORS }); }
    if (!env.SITE) env = { ...env, SITE: "https://bizimevlerteknikservis.github.io/" };
    try { const s = await isle(env, sa, tur, id); return new Response(JSON.stringify(s), { headers: { "content-type": "application/json", ...CORS } }); }
    catch (e) { return new Response(JSON.stringify({ hata: String(e.message || e) }), { status: 500, headers: { "content-type": "application/json", ...CORS } }); }
  }
};
