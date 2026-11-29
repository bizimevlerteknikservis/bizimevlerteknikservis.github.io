/* =====================================================================
   MÜŞTERİ DOSYASI — her kurulumda (site, fabrika, plaza) yalnızca bu dosya değişir.
   Kod dosyaları (index.html, kontrol.html …) tüm müşterilerde aynıdır.
   Ad, bloklar, harita, devriye noktaları gibi bilgiler sonradan
   uygulamadaki "Ayarlar → Site kurulumu" ekranından da değiştirilebilir.
   ===================================================================== */
window.MUSTERI = {
  /* Firebase projesinin web ayarı (Firebase → Proje ayarları → Web uygulaması).
     null bırakılırsa sistem deneme modunda çalışır: kayıtlar yalnızca o telefonda tutulur. */
  firebase: null,
  teknisyenEpostalari: [],      // tam yetkili teknisyen hesabı (Firebase Authentication)
  bildirimSunucu: "",           // bildirim postacısı (Cloudflare Worker) adresi
  vapid: "",                    // telefon bildirimi anahtarı (Firebase → Cloud Messaging → Web Push)

  /* Kurulumun başlangıç bilgileri */
  site: {
    kisa: "Örnek Site",             // başlıklarda, mesajlarda
    tam: "Örnek Site Yönetimi",     // raporlarda, tutanaklarda
    konum: "İstanbul",              // ilçe / semt
    tur: "site",                    // site · fabrika · plaza · tesis
    bloklar: ["A1","A2","A3","B1","B2","B3"],
    asansorSayi: 2,                 // blok başına asansör
    hidroforCift: [],               // ortak hidrofor kullanan blok çiftleri, örn. [["A1","A2"]]
    asansorFirma: "Asansör firması",
    harita: "harita-hd.jpg",        // kuşbakışı fotoğraf
    haritaW: 1063, haritaH: 661,    // fotoğrafın en/boy (piksel)
    acilTelefon: "",
    teknisyenAd: "Teknisyen",
    mudurAd: "Müdür",
    market: "Site Market",
    kapilar: ["Ana kapı", "Arka kapı"],   // giriş kontrol kapıları
    ozelHane: ["YÖNETİM"],               // blok dışı giriş yerleri (market, depo …)
    /* Devriye kontrol noktaları: k = QR kartındaki kısa güvenlik kodu (değiştirilirse kart yeniden basılır) */
    noktalar: [
      {"id": "n01", "no": 1, "ad": "Ana giriş kapısı", "k": "ujzd"},
      {"id": "n02", "no": 2, "ad": "Otopark girişi", "k": "e8gx"},
      {"id": "n03", "no": 3, "ad": "A1 Blok arkası", "k": "d6nc"},
      {"id": "n04", "no": 4, "ad": "A2 – A3 arası", "k": "f10e"},
      {"id": "n05", "no": 5, "ad": "Çocuk parkı köşesi", "k": "pf91"},
      {"id": "n06", "no": 6, "ad": "Spor sahası", "k": "dhod"},
      {"id": "n07", "no": 7, "ad": "Sosyal tesis kapısı", "k": "zdoc"},
      {"id": "n08", "no": 8, "ad": "B1 Blok arkası", "k": "9is0"},
      {"id": "n09", "no": 9, "ad": "B2 – B3 arası", "k": "j8ht"},
      {"id": "n10", "no": 10, "ad": "Teknik bina / kazan dairesi", "k": "9lgm"},
      {"id": "n11", "no": 11, "ad": "Arka kapı", "k": "xg9e"},
      {"id": "n12", "no": 12, "ad": "Çöp toplama alanı", "k": "dn58"}
    ],
    /* Güvenlik vardiyaları: [ad, 1] = vardiya amiri */
    vardiya: [
      {ad:"1. Vardiya", kisiler:[["Güvenlik 1",1],["Güvenlik 2"]]},
      {ad:"2. Vardiya", kisiler:[["Güvenlik 3",1],["Güvenlik 4"]]},
      {ad:"3. Vardiya", kisiler:[["Güvenlik 5",1],["Güvenlik 6"]]}
    ]
  }
};
