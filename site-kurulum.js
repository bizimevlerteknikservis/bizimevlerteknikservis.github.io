/* Site kurulumu: müşteri dosyasındaki başlangıç bilgileri + uygulamadan kaydedilen değişiklikler.
   Bu dosya tüm müşterilerde aynıdır; değiştirmeyin. Önce musteri.js yüklenmelidir. */
(function(){
  const M = window.MUSTERI || {site:{}};
  const kopya = o => JSON.parse(JSON.stringify(o || {}));
  const SITE = window.SITE = kopya(M.site);
  window.SITE_VARSAYILAN = kopya(M.site);
  const metin = ["kisa","tam","konum","tur","asansorFirma","harita","acilTelefon","teknisyenAd","mudurAd","market"];
  window.siteUygula = function(k){
    if (!k || typeof k !== "object") return;
    metin.forEach(a => { const v = typeof k[a] === "string" ? k[a].trim() : k[a]; if (v) SITE[a] = v; });
    if (Array.isArray(k.bloklar) && k.bloklar.filter(Boolean).length) SITE.bloklar = k.bloklar.map(b => String(b).trim().toUpperCase()).filter(Boolean);
    if (Array.isArray(k.hidroforCift)) SITE.hidroforCift = k.hidroforCift;
    if (+k.asansorSayi >= 0 && +k.asansorSayi <= 8 && k.asansorSayi !== "" && k.asansorSayi != null) SITE.asansorSayi = +k.asansorSayi;
    if (+k.lat && +k.lng){ SITE.lat = +k.lat; SITE.lng = +k.lng; }
    if (+k.haritaW > 0 && +k.haritaH > 0){ SITE.haritaW = +k.haritaW; SITE.haritaH = +k.haritaH; }
    if (Array.isArray(k.noktalar) && k.noktalar.length) SITE.noktalar = k.noktalar.filter(n => n && n.id && n.ad);
    if (Array.isArray(k.vardiya) && k.vardiya.length) SITE.vardiya = k.vardiya;
    if (SITE.harita && SITE.harita !== "harita-hd.jpg") try { document.documentElement.style.setProperty("--harita", `url("${String(SITE.harita).replace(/"/g, "")}")`); } catch(e){}
  };
  try { siteUygula(JSON.parse(localStorage.getItem("site-kurulum") || "null")); } catch(e){}
  window.BUYUK = t => String(t || "").toLocaleUpperCase("tr-TR");
  window.dosyaOnek = () => (SITE.kisa || "site").toLocaleLowerCase("tr-TR").replace(/[çğıöşü]/g, c => ({ç:"c",ğ:"g",ı:"i",ö:"o",ş:"s",ü:"u"})[c]).replace(/[^a-z0-9]+/g, "") || "site";
  /* Vardiya amirlerinin adları (puantaj onayı için) */
  window.siteAmirler = () => { const L = (SITE.vardiya || []).flatMap(v => (v.kisiler || []).filter(k => k[1]).map(k => String(k[0]))), ilk = L.map(x => x.split(" ")[0]); return new Set(ilk).size === ilk.length ? ilk : L; };
  /* Sayfa başlığındaki "ÖRNEK SİTE" gibi yerlere: data-site="kisa|tam|konum|KISA|KONUM" */
  window.siteYaz = (kok) => (kok || document).querySelectorAll("[data-site]").forEach(e => { const a = e.dataset.site, b = a === a.toUpperCase(); const v = SITE[a.toLowerCase()] || ""; e.textContent = b ? BUYUK(v) : v; });
  /* Kurulum veritabanında değiştiyse (başka telefondan kaydedildiyse) telefondaki kopyayı yenile */
  window.siteKurulumKontrol = function(k){
    if (!k) return false; const yeni = JSON.stringify(k);
    if (localStorage.getItem("site-kurulum") === yeni) return false;
    try { localStorage.setItem("site-kurulum", yeni); } catch(e){}
    if (!sessionStorage.getItem("site-kurulum-yenilendi")){ sessionStorage.setItem("site-kurulum-yenilendi", "1"); location.reload(); return true; }
    return false;
  };
})();
