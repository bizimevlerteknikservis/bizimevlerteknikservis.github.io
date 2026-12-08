/*
  Bizimevler 1 · Yangın santrali izleme (ESP32)                         sürüm 1.0.0
  ---------------------------------------------------------------------------------
  Santralin "Yangın R" ve "Hata R" kuru kontak (elektriksiz) röle çıkışlarını okur,
  durum değişince HEMEN, değişmezse dakikada bir postacıya bildirir.
  Santrale sadece okuma için bağlanır; santrale hiçbir şey göndermez.

  BAĞLANTI (her röleden 2 tel, santralin içinde başka hiçbir yere dokunmayın):
    Yangın R  "O"  (ortak)          ──►  ESP32 GND
    Yangın R  "NA" (normalde açık)  ──►  ESP32 GPIO 25
    Hata R    "O"  (ortak)          ──►  ESP32 GND
    Hata R    "NA" (normalde açık)  ──►  ESP32 GPIO 26
  ESP32'yi kendi 5 V USB adaptörüyle besleyin (santralin 24 V çıkışını kullanmayın).
  Teller kısa olsun (en fazla 2-3 m); ESP32'yi santralin yanına küçük bir kutuya koyun.

  KURULUM:
    1) Arduino IDE → Kart: "ESP32 Dev Module". Aşağıdaki 4 satırı doldurun.
    2) Yükleyin, Seri Monitör'ü 115200'de açın. Santral normaldeyken "yangin=0 hata=0" görmelisiniz.
       Santral normalken "hata=1" görüyorsanız HATA_TERS'i true yapın (bazı santrallerde hata rölesi ters çalışır).
    3) Kontrol Merkezi'nde "Yangın santrali" kartı çıkar. Doğru çalıştığını görünce kartta "Canlıya al".
*/
#include <WiFi.h>
#include <HTTPClient.h>
#include <WiFiClientSecure.h>

// ======== DOLDURUN ========
const char* WIFI_AD     = "WIFI-ADI";
const char* WIFI_SIFRE  = "WIFI-SIFRESI";
const char* ANAHTAR     = "CLOUDFLARE-CIHAZ_YANGIN-ile-AYNI";   // Cloudflare'deki CIHAZ_YANGIN gizli değişkeniyle birebir aynı
const char* SUNUCU      = "https://bizimevler1bildirim.teknisyenzeynel91.workers.dev";
// ==========================

const int  PIN_YANGIN = 25, PIN_HATA = 26, PIN_LED = 2;
const bool YANGIN_TERS = false;      // kontak KAPANINCA yangın (NA ucu) → false
const bool HATA_TERS   = false;      // santral normalken hata=1 görünüyorsa true yapın
const unsigned long KARARLI_MS = 1500, NABIZ_MS = 60000;
const char* SURUM = "1.0.0";

int durumY = -1, durumH = -1, adayY = -1, adayH = -1;
unsigned long adayYTs = 0, adayHTs = 0, sonGonderim = 0, sonDeneme = 0;
bool bekleyen = true;

int oku(int pin, bool ters){ bool kapali = digitalRead(pin) == LOW; return (kapali != ters) ? 1 : 0; }

void wifiBaglan(){
  if (WiFi.status() == WL_CONNECTED) return;
  WiFi.mode(WIFI_STA); WiFi.begin(WIFI_AD, WIFI_SIFRE);
  unsigned long t = millis(); while (WiFi.status() != WL_CONNECTED && millis() - t < 15000) { delay(250); }
  Serial.printf("Wi-Fi: %s\n", WiFi.status() == WL_CONNECTED ? WiFi.localIP().toString().c_str() : "bağlanamadı");
}

bool gonder(){
  wifiBaglan(); if (WiFi.status() != WL_CONNECTED) return false;
  WiFiClientSecure istemci; istemci.setInsecure();   // sertifika doğrulaması yok: anahtar yine de gizli kalır, sadece bu sunucuya gider
  HTTPClient h; h.setTimeout(10000);
  if (!h.begin(istemci, SUNUCU)) return false;
  h.addHeader("content-type", "application/json");
  char govde[256];
  snprintf(govde, sizeof govde, "{\"tur\":\"yangin\",\"anahtar\":\"%s\",\"yangin\":%d,\"hata\":%d,\"rssi\":%d,\"surum\":\"%s\",\"sure\":%lu}",
           ANAHTAR, durumY, durumH, WiFi.RSSI(), SURUM, millis() / 1000);
  int kod = h.POST((uint8_t*)govde, strlen(govde)); String cevap = h.getString(); h.end();
  Serial.printf("Gönderildi yangin=%d hata=%d → %d %s\n", durumY, durumH, kod, cevap.c_str());
  return kod == 200;
}

void setup(){
  Serial.begin(115200);
  pinMode(PIN_YANGIN, INPUT_PULLUP); pinMode(PIN_HATA, INPUT_PULLUP); pinMode(PIN_LED, OUTPUT);
  delay(300); durumY = adayY = oku(PIN_YANGIN, YANGIN_TERS); durumH = adayH = oku(PIN_HATA, HATA_TERS);
  Serial.printf("Bizimevler yangın izleme %s · başlangıç yangin=%d hata=%d\n", SURUM, durumY, durumH);
  wifiBaglan();
}

void loop(){
  unsigned long simdi = millis();
  int y = oku(PIN_YANGIN, YANGIN_TERS), hh = oku(PIN_HATA, HATA_TERS);
  if (y != adayY){ adayY = y; adayYTs = simdi; }
  if (hh != adayH){ adayH = hh; adayHTs = simdi; }
  if (adayY != durumY && simdi - adayYTs >= KARARLI_MS){ durumY = adayY; bekleyen = true; Serial.printf("YANGIN rölesi: %d\n", durumY); }
  if (adayH != durumH && simdi - adayHTs >= KARARLI_MS){ durumH = adayH; bekleyen = true; Serial.printf("HATA rölesi: %d\n", durumH); }

  digitalWrite(PIN_LED, durumY ? ((simdi / 200) % 2) : (WiFi.status() == WL_CONNECTED ? HIGH : (simdi / 1000) % 2));

  bool zamani = simdi - sonGonderim >= NABIZ_MS;
  if ((bekleyen || zamani) && simdi - sonDeneme >= (bekleyen ? 3000UL : 10000UL)){
    sonDeneme = simdi;
    if (gonder()){ bekleyen = false; sonGonderim = simdi; }
  }
  delay(20);
}
