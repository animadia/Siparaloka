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
