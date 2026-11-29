# Yeni müşteriye kurulum

Kod dosyaları bütün müşterilerde aynıdır. Her müşteri için yalnızca **musteri.js** değişir, ayrıca her müşterinin kendi Firebase projesi olur. Böylece her müşterinin verisi ayrı ve kilitli kalır.

## 1. Firebase projesi (yaklaşık 15 dk)
1. console.firebase.google.com adresinden yeni proje aç, örneğin `yildiz-sitesi`.
2. **Authentication → E-posta/şifre**'yi aç ve teknisyen hesabını ekle.
3. **Firestore Database**'i oluştur (bölge: `europe-west`).
4. **Firestore → Kurallar**'a `firestore-kurallari.txt` dosyasının içeriğini yapıştır. Dosyadaki teknisyen e-postasını değiştirmeyi unutma.
5. **Proje ayarları → Web uygulaması ekle**. Çıkan `firebaseConfig` değerlerini kopyala.

## 2. musteri.js
- `firebase:` alanına kopyaladığın değerleri yapıştır.
- `teknisyenEpostalari:` alanına teknisyenin e-postasını yaz.
- `site:` içindeki ad, konum ve bloklar burada başlangıç değeri olarak durur. Kurulumdan sonra uygulamadan da değiştirilebilir.

## 3. Yayınlama
- Dosyaları müşterinin adresine yükle, örneğin `yildiz.markaadi.com`. Cloudflare Pages ya da GitHub Pages ücretsizdir.
- Müşteri kendi alan adını kullanmak isterse kendi DNS'ine bir CNAME kaydı ekler.

## 4. Bildirimler (isteğe bağlı)
- `bildirim-sunucu/worker.js` dosyasını müşterinin Cloudflare hesabına Worker olarak yükle.
- Şifreleri Cloudflare'in "secret" alanına gir, koda yazma: `SERVICE_ACCOUNT`, `TELEGRAM_TOKEN`, `TELEGRAM_CHAT`.
- Diğer değerler: `SITE` (sitenin adresi), `SITE_AD`, elektrik kesintisi uyarısı için `KESINTI_ILCE` (örn. AVCILAR) ve `KESINTI_MAHALLE` (örn. "Tahtakale,Begonya").
- Worker'ın adresini musteri.js içindeki `bildirimSunucu` alanına yaz.

## 5. Uygulama içinden kurulum
Teknisyen hesabıyla giriş yap ve **Ayarlar → Site kurulumu** ekranını aç. Burada şunlar ayarlanır:
- Site adı ve konum
- Bloklar, blok başına asansör sayısı, asansör firması
- Devriye noktaları ve güvenlik vardiyaları
- Kuşbakışı fotoğraf ve haritadaki konum

Sonra yapılacaklar:
- Blokları ve noktaları fotoğraf üzerindeki doğru yerlerine taşı: **Kontrol Merkezi → Yerleri düzenle**.
- QR kartlarını bastır: **Site kurulumu → QR kartlarını yazdır**.
- Personel kodlarını oluştur.

## Kontrol listesi
- [ ] Firebase kuralları yapıştırıldı, teknisyen e-postası doğru
- [ ] musteri.js dolduruldu
- [ ] Site kurulumu kaydedildi
- [ ] Haritadaki yerler düzenlendi
- [ ] QR kartları basıldı ve noktalara asıldı
- [ ] Personel kodları verildi
- [ ] Bildirim denemesi yapıldı
