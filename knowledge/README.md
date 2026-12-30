# Knowledge Base — Phase 0

Folder ini berisi kontrak data Knowledge Base Siparaloka. Katalog terstruktur AnimaSipar tetap berada di tempatnya dan tidak diubah oleh Phase 0.

## File schema

- `schemas/document.schema.json` — artikel, berita, penelitian, panduan, catatan sejarah, dan dokumen lain.
- `schemas/source.schema.json` — metadata serta hak/akses sumber.
- `schemas/claim.schema.json` — klaim atomik dan bukti spesifik yang mendukungnya.
- `schemas/quote.schema.json` — kutipan pendek dengan pembicara, konteks, dan sumber.
- `schemas/metric.schema.json` — snapshot popularitas/tren beserta platform dan waktu pengukuran.
- `schemas/topic.schema.json` — taksonomi topik.

Semua schema menggunakan JSON Schema Draft 2020-12 dan menolak properti yang tidak dikenal.

## Contoh

`examples/seed-data.json` berisi 18 tipe dokumen dan 14 domain pengetahuan. Semua record ditandai `is_example: true`, berstatus draft/belum ditinjau, dan memakai domain `example.org`. Jangan mengimpor contoh ini sebagai pengetahuan faktual.

## Validasi

Jalankan:

```bash
npm run validate:knowledge
npm test
```

Validator memeriksa struktur sesuai schema, relasi antar-ID, domain/topik, sumber bukti, dan aturan publikasi. Record hanya eligible untuk retrieval publik jika dokumen terverifikasi dan dipublikasikan; contoh dan klaim belum terverifikasi tetap dikecualikan.

## Batas Phase 0

Belum ada crawler, penyimpanan D1/R2, indexing, ataupun perubahan endpoint/chat runtime. Phase 0 hanya menetapkan format, tata kelola, contoh, dan pengujian.

## Phase 1 — manual Knowledge Base API

Phase 1 menyediakan intake JSON manual dan API baca publik. Semua dokumen baru **dipaksa menjadi** `needs_review + draft`. Payload tidak dapat mempublikasikan dokumen secara langsung.

### Siapkan secret admin

Worker harus sudah dibuat melalui deploy pertama. Setelah itu, buat token acak panjang di lingkungan lokal dan simpan sebagai Worker secret:

```bash
openssl rand -hex 32
npx wrangler@4 secret put KB_ADMIN_TOKEN --config wrangler.jsonc
```

Saat diminta, tempel token ke prompt terminal. Jangan masukkan token ke Git, spreadsheet publik, atau chat. Alternatifnya, buat secret bernama `KB_ADMIN_TOKEN` melalui Cloudflare Dashboard pada pengaturan Worker. Endpoint admin baru aktif setelah secret tersedia.

### Impor JSON manual

Endpoint:

`POST /api/v1/admin/knowledge/import`

Header wajib:

- `Content-Type: application/json`
- `Authorization: Bearer <KB_ADMIN_TOKEN>`

Contoh struktur minimal:

```json
{
  "sources": [
    {
      "source_id": "KBS-000101",
      "canonical_url": "https://contoh.id/artikel",
      "title": "Judul sumber",
      "publisher": "Nama penerbit",
      "source_type": "editorial_secondary",
      "publisher_domain": "contoh.id",
      "language": "id",
      "access_status": "public",
      "rights_status": "metadata_only",
      "allowed_usage": ["metadata", "internal_review"]
    }
  ],
  "topics": [
    {
      "topic_id": "KBT-000101",
      "slug": "sejarah-animasi",
      "label": "Sejarah Animasi",
      "description": "Sejarah dan kronologi animasi.",
      "domain": "history"
    }
  ],
  "documents": [
    {
      "document_id": "KBD-000101",
      "title": "Judul catatan riset",
      "document_type": "historical_article",
      "primary_domain": "history",
      "language": "id",
      "topics": ["sejarah-animasi"],
      "summary": "Ringkasan netral yang ditulis kurator.",
      "curated_content": "Sintesis asli yang ditulis kurator, bukan salinan artikel sumber.",
      "canonical_source_id": "KBS-000101",
      "source_ids": ["KBS-000101"],
      "related_entities": [],
      "content_rights": "metadata_and_summary_only"
    }
  ],
  "claims": [],
  "quotes": [],
  "metrics": []
}
```

Simpan struktur tersebut sebagai file JSON, lalu kirim dengan:

```bash
curl -X POST "https://siparaloka-ai.augies270.workers.dev/api/v1/admin/knowledge/import" \
  -H "Authorization: Bearer $KB_ADMIN_TOKEN" \
  -H "Content-Type: application/json" \
  --data-binary @knowledge-import.json
```

ID di atas hanya contoh. Gunakan ID permanen yang unik untuk setiap record; respons impor mengembalikan `created_ids` untuk membantu mencatat ID yang dibuat otomatis. Sumber harus berupa URL HTTPS. Hubungan sumber, topik, dokumen, dan klaim divalidasi di database. Jika satu item gagal, seluruh batch dibatalkan.

Batas awal satu batch: maksimal 40 sumber, 30 dokumen, 60 klaim, 30 kutipan, 30 metrik, 40 topik, dan 90 operasi database. Impor yang lebih besar perlu dibagi ke beberapa batch.

Draft can be dikoreksi sebelum review melalui:

`PATCH /api/v1/admin/knowledge/documents/KBD-000101`

```json
{
  "title": "Judul yang sudah diperbaiki",
  "summary": "Ringkasan revisi."
}
```

Editor ini hanya menerima dokumen berstatus `draft`; dokumen terpublikasi harus melewati proses penarikan/review terlebih dahulu. Setiap perubahan menaikkan versi dan dicatat pada audit log.

### Review dan publikasi

Admin dapat melihat antrean draft:

`GET /api/v1/admin/knowledge/documents?status=draft`

Verifikasi dokumen (wajib nama reviewer dan alasan):

`POST /api/v1/admin/knowledge/documents/KBD-000101/review`

```json
{
  "action": "verify",
  "reviewer": "Nama Kurator",
  "reason": "Sumber asli dibuka dan ringkasan diperiksa."
}
```

Publikasikan secara terpisah setelah verifikasi berhasil:

```json
{
  "action": "publish",
  "reviewer": "Nama Kurator",
  "reason": "Dokumen siap diakses publik."
}
```

Klaim ditinjau terpisah melalui:

`POST /api/v1/admin/knowledge/claims/KBC-000101/review`

Gunakan `action` bernilai `verify`, `dispute`, `reject`, atau `send_back`. Klaim hanya dapat diverifikasi jika memiliki setidaknya satu sumber bukti. Semua keputusan dicatat pada review history dan audit log.

### Baca dan pencarian publik

- `GET /api/v1/knowledge?domain=history&type=historical_article&q=kata-kunci&limit=20`
- `GET /api/v1/knowledge/KBD-000101`

Endpoint publik hanya mengembalikan dokumen yang berstatus `verified + published`, bukan contoh. Klaim hanya ditampilkan bila status klaimnya juga `verified`.

### Penyimpanan dan hak sumber

D1 menyimpan metadata, ringkasan, klaim, tautan bukti, status review, dan audit. `curated_content` hanya untuk sintesis asli kurator atau konten yang penggunaan ulangnya memang diizinkan. Jangan menempel salinan penuh artikel, PDF, transkrip, atau karya berhak cipta tanpa hak/izin. Penyimpanan file yang diizinkan di R2 akan ditambahkan pada tahap berikutnya.


### Koneksi Admin AnimaSipar

UI Admin tidak memanggil Siparaloka secara langsung. Browser mengirim permintaan ke AnimaSipar API menggunakan sesi admin yang sudah ada; API Worker meneruskan permintaan memakai secret server-to-server. Secret ini tidak boleh dimasukkan ke HTML, JavaScript publik, atau localStorage.

Sesudah deploy pertama Siparaloka AI Worker dan setelah D1 berhasil dibuat:

1. Buat satu token acak panjang di komputer lokal: `openssl rand -hex 32`.
2. Simpan nilai token yang sama sebagai secret `KB_ADMIN_TOKEN` pada Worker Siparaloka:

   ```bash
   npx wrangler@4 secret put KB_ADMIN_TOKEN --config wrangler.jsonc
   ```

3. Simpan nilai token yang sama sebagai secret `SIPARALOKA_KB_ADMIN_TOKEN` pada Worker API AnimaSipar:

   ```bash
   cd api
   npx wrangler@4 secret put SIPARALOKA_KB_ADMIN_TOKEN --config wrangler.jsonc
   ```

Jalankan perintah kedua dari repositori `animadia/animadia`. Jangan menaruh token pada file konfigurasi atau commit. Workflow Deploy AnimaSipar API akan menerbitkan proxy setelah file API berubah; secret tetap tersimpan di Cloudflare.

GitHub Actions secret `CLOUDFLARE_API_TOKEN` untuk workflow deploy Siparaloka harus memiliki izin Cloudflare Workers Scripts: Edit serta D1: Read dan D1: Edit pada account yang digunakan. Workflow mencari database bernama `siparaloka-knowledge`, membuatnya hanya bila belum ada, mengisi `database_id` di konfigurasi sementara job, deploy Worker, lalu menjalankan migrasi D1.

Setelah kedua secret tersedia dan kedua Worker sudah terdeploy, buka Admin AnimaSipar → **Knowledge Center**. Bila proxy belum dikonfigurasi, Admin menampilkan pesan 503 tanpa mengekspos token.

### Aktivasi Cloudflare

`wrangler.jsonc` sudah mendeklarasikan D1 binding `KB_DB` dengan database `siparaloka-knowledge`. Resource D1 dibuat saat workflow deploy produksi yang dijalankan secara manual. Workflow deploy menerapkan file migrasi setelah deployment dan sebelum pemeriksaan akhir. Tes push reguler tidak melakukan deploy atau migrasi database.
