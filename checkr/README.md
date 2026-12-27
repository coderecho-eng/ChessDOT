# ChessDOT

ChessDOT, **EKELAB© (2026)** tarafından geliştirilen, kâr amacı gütmeyen ve **CC BY-NC-SA 4.0** lisanslı açık kaynaklı çevrimiçi satranç uygulamasıdır.

- **Ön Yüz (`/client`):** React + TypeScript + Vite + Chessground + `chess.js`
- **Sunucu (`/server`):** Node.js + Express + Socket.IO + JWT/bcrypt kimlik doğrulama + PostgreSQL (`DATABASE_URL`) / otomatik yerel kalıcı veritabanı yedeği (`server/data/chessdot.db`)
- **Yapay Zeka Motoru (`Tench`):** Tarayıcıda Web Worker (`client/src/tench.worker.ts`) içinde çalışan yerleşik TypeScript satranç motoru (Kolay ~800 CDR, Orta ~1400 CDR, Zor ~2000+ CDR)
- **Puan Sistemi (`CDR`):** Gerçek FIDE Arpad Elo formülüyle (dinamik K-faktörü: ilk 30 maç `K=40`, standart `K=20`, 2400+ `K=10`) dereceli eşleşmeler ve Top 50 Liderlik Tablosu

## Gereksinimler

- Node.js 20 veya üzeri (npm ile birlikte)

## Kurulum ve çalıştırma

Proje kök dizininde bağımlılıkları kurun ve geliştirme sunucularını başlatın:

```sh
npm install
npm run dev
```

- Vite istemcisi: `http://localhost:5173`
- Express + Socket.IO sunucusu: `http://localhost:3000`

### Ortam Değişkenleri

- **İstemci (`client`):** `VITE_SERVER_URL` (yerelde varsayılan `http://localhost:3000`)
- **Sunucu (`server`):**
  - `PORT` (varsayılan `3000`)
  - `DATABASE_URL` (isteğe bağlı PostgreSQL/Supabase bağlantısı; boşsa otomatik `server/data/chessdot.db` kullanılır)
  - `JWT_SECRET` (üretimde mutlaka güçlü bir gizli anahtar tanımlayın)

### Yeni Logolar

`client/public/` klasörüne şu iki dosyayı ekleyin:
- `client/public/newlogo.png` — ChessDOT site logosu ve favicon
- `client/public/tenchnew.png` — Tench yapay zeka motoru logosu

## Üretim Derlemesi

```sh
npm run build
npm run start --workspace server
```

İstemci derlemesi `client/dist` dizinine çıkar. `render.yaml` Render Web Service + Static Site ve `/* -> /index.html` rewrite kurallarını tanımlar.

## Lisans ve Atıflar

- **Kaynak Kod:** CC BY-NC-SA 4.0 (EKELAB© 2026) — ticari kullanım yasaktır.
- **Satranç Taşları (Monarchy):** slither77 tarafından tasarlanmış olup CC BY-NC-SA 4.0 lisansı altında kullanılmaktadır.
