// Absensi Hadir — salinan backup ke Cloudflare R2 (cadangan kedua di luar Google). Credit to Danny Lisandy
// POST /simpan?nama=backup/<cid>/<waktu>_<jenis>.json.gz  atau  paket/<cid>/<ym>/<waktu>_paket-gajian.xlsx  (header X-Kunci = secret KUNCI) -> simpan ke bucket absensi-backup
// Cron harian: hapus salinan yang lebih dari SIMPAN_HARI hari.
const SIMPAN_HARI = 90;
const POLA = /^backup\/[A-Za-z0-9_-]{1,64}\/[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}_[a-z-]{3,20}\.json\.gz$/;
const POLA_PAKET = /^paket\/[A-Za-z0-9_-]{1,64}\/[0-9]{4}-[0-9]{2}\/[0-9]{4}-[0-9]{2}-[0-9]{2}_[0-9]{4}_paket-gajian\.xlsx$/;
const samaAman = (a, b) => { if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let r = 0; for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i); return r === 0; };
export default {
  async fetch(req, env){
    const url = new URL(req.url);
    if (req.method !== "POST" || url.pathname !== "/simpan") return new Response("Not found", { status: 404 });
    if (!samaAman(req.headers.get("X-Kunci") || "", env.KUNCI || "")) return new Response("Ditolak", { status: 403 });
    const nama = url.searchParams.get("nama") || "";
    if (!POLA.test(nama) && !POLA_PAKET.test(nama)) return new Response("Nama file tidak valid", { status: 400 });
    const len = +(req.headers.get("Content-Length") || 0);
    if (len > 200 * 1024 * 1024) return new Response("Terlalu besar", { status: 413 });
    const o = await env.BACKUP.put(nama, req.body, { httpMetadata: { contentType: req.headers.get("Content-Type") || "application/octet-stream" },
      customMetadata: { jenis: req.headers.get("X-Jenis") || "", oleh: (req.headers.get("X-Oleh") || "").slice(0, 80) } });
    return Response.json({ ok: true, nama, ukuran: o?.size || 0 });
  },
  async scheduled(ev, env){
    const batas = Date.now() - SIMPAN_HARI * 864e5; let cursor;
    do { const l = await env.BACKUP.list({ cursor, limit: 1000 });
      const lama = l.objects.filter(o => o.uploaded.getTime() < batas).map(o => o.key);
      if (lama.length) await env.BACKUP.delete(lama);
      cursor = l.truncated ? l.cursor : undefined; } while (cursor);
  }
};
