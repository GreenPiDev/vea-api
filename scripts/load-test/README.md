# Yük testi: lansman partisi senaryosu

`party.mjs`, aynı Wi-Fi'a (yani tek bir IP'ye) bağlı N ziyaretçinin aynı anda
ana sayfayı açıp aynı sergiye girmesini taklit eder. Bağımlılığı yok (Node 18+).

Sadece GET isteği atar: login yok, socket yok, görüntülenme kaydı yok, yani
production verisine ve istatistiklere hiçbir şey yazmaz.

```bash
# vea-api/ içinden
node scripts/load-test/party.mjs --api https://<api-domain>
node scripts/load-test/party.mjs --api https://<api-domain> --visitors 40 --exhibition <sergi-id>
```

| Parametre | Varsayılan | Anlamı |
|---|---|---|
| `--api` | — (zorunlu, ya da `API_URL` env) | vea-api'nin dışarıdan erişilen adresi |
| `--visitors` | 40 | Eşzamanlı ziyaretçi sayısı |
| `--exhibition` | listedeki ilk sergi | Girilecek sergi (yayında olmalı) |
| `--ramp` | 0 | Girişleri kaç saniyeye yayacağı (0 = hepsi aynı anda) |
| `--concurrency` | 6 | Ziyaretçi başına paralel indirme (tarayıcı gibi) |
| `--timeout` | 60 | İstek başına zaman aşımı (sn) |

Bir ziyaretçinin yaptığı istekler: `GET /exhibitions`, her ana sayfa kartı için
`GET /exhibitions/:id` + kapak görseli, sonra sergiye girişte mobilya kataloğu,
sergideki tüm eser görselleri ve API üzerinden servis edilen mobilya modelleri.
Frontend'in kendi statik dosyaları (JS, dokular, panoramalar) dahil değil, onlar
API limitlerine takılmaz.

## Çıktıyı okumak

- `api: …` satırlarında 429 varsa genel limit (`RATE_LIMIT_MAX`), `files: …`
  satırlarında varsa görsel limiti (`FILES_RATE_LIMIT_MAX`) yetmiyor demektir.
  İkisi de sunucudaki `.env`'de ayarlanır, container yeniden başlatılınca devreye girer.
- Limitler dakika bazlı: tekrar çalıştırmadan önce bir dakika bekleyin, yoksa
  bir önceki koşunun istekleri hâlâ sayılır. Bu süre boyunca aynı IP'den
  siteye girmeye çalışan herkes de (siz dahil) 429 alabilir.
- "fully loaded" süresi ağ hızınıza bağlıdır. Gerçek mekândaki süreyi değil,
  sunucunun bu yükü kaldırıp kaldırmadığını ölçer. Mekânın kendi hattı için
  ayrıca hız testi yapın.
- Hata varsa çıkış kodu 1, yoksa 0 olur.
