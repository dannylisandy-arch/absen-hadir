// Pemantau backup (Pasir Putih + Absensi Hadir) -> notif Telegram HANYA kalau ada masalah. Credit to Danny Lisandy
// Cek tiap hari 07:30 WIB (backup malam Pasir Putih + Absensi) dan 14:30 WIB (backup siang Pasir Putih).
// Binding: PP (R2 bukti-spbu), AB (R2 absensi-backup), TG_TOKEN (secret). Chat ID diambil otomatis dari pesan pertama ke bot, disimpan di PP: monitor/chat.json
const WIB = 7 * 3600e3, p = n => String(n).padStart(2, "0");
const tglKey = (ms) => { const d = new Date(ms + WIB); return d.getUTCFullYear() + p(d.getUTCMonth() + 1) + p(d.getUTCDate()); };
const fmtMB = b => (b / 1048576).toFixed(1) + " MB";

async function tg(env, method, body){
  const r = await fetch(`https://api.telegram.org/bot${env.TG_TOKEN}/${method}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body || {}) });
  return r.json();
}
async function chatId(env){
  const c = await env.PP.get("monitor/chat.json"); if (c) return (await c.json()).id;
  const u = await tg(env, "getUpdates", {});
  const m = (u.result || []).map(x => x.message || x.my_chat_member).filter(Boolean).reverse().find(x => x.chat && x.chat.type === "private");
  if (!m) return null;
  await env.PP.put("monitor/chat.json", JSON.stringify({ id: m.chat.id, nama: m.chat.first_name || "" }));
  return m.chat.id;
}
async function kirim(env, teks){
  const id = await chatId(env);
  if (!id){ await env.PP.put("monitor/status.json", JSON.stringify({ waktu: new Date().toISOString(), err: "chat id belum ada (kirim 'halo' ke bot)" })); return false; }
  const r = await tg(env, "sendMessage", { chat_id: id, text: teks, parse_mode: "HTML", disable_web_page_preview: true });
  await env.PP.put("monitor/status.json", JSON.stringify({ waktu: new Date().toISOString(), ok: !!r.ok, err: r.description || "" }));
  return !!r.ok;
}
// cek satu file backup: ada? ukuran wajar dibanding pembanding (hari sebelumnya)?
async function cekFile(bucket, key, keyLalu, label){
  const o = await bucket.head(key);
  if (!o) return `❌ <b>${label}</b>: backup <code>${key}</code> TIDAK ADA.`;
  if (o.size < 50 * 1024) return `❌ <b>${label}</b>: backup ${key} terlalu kecil (${fmtMB(o.size)}).`;
  if (keyLalu){ const l = await bucket.head(keyLalu);
    if (l && o.size < l.size * 0.7) return `⚠️ <b>${label}</b>: backup ${key} ${fmtMB(o.size)}, jauh lebih kecil dari sebelumnya (${fmtMB(l.size)}). Kemungkinan ada data yang tidak ikut.`;
    const rec = +(o.customMetadata?.records || 0), recL = +(l?.customMetadata?.records || 0);
    if (rec && recL && rec < recL * 0.8) return `⚠️ <b>${label}</b>: jumlah data ${rec.toLocaleString("id-ID")} turun dari ${recL.toLocaleString("id-ID")}.`; }
  return "";
}
async function cekAbsensi(env, now){
  // ada salinan *_otomatis.json.gz dari backup 23:00 semalam (tanggal kemarin WIB) untuk tiap perusahaan yang sebelumnya punya salinan
  const kemarin = tglKey(now - 864e5), y = kemarin.slice(0, 4) + "-" + kemarin.slice(4, 6) + "-" + kemarin.slice(6);
  const l = await env.AB.list({ prefix: "backup/", limit: 1000 }); const cids = new Map();
  for (const o of l.objects){ if (!/_otomatis\.json\.gz$/.test(o.key)) continue; const c = o.key.split("/")[1];
    const x = cids.get(c) || { ada: false }; if (o.key.includes("/" + y + "_")) x.ada = true; cids.set(c, x); }
  const hilang = [...cids.entries()].filter(([, x]) => !x.ada).map(([c]) => c);
  return hilang.length ? `❌ <b>Absensi Hadir</b>: salinan Auto BackUp semalam (${y}) tidak masuk ke R2 untuk ${hilang.length} perusahaan.` : "";
}
async function jalankan(env, mode, now){
  const hariIni = tglKey(now), kemarin = tglKey(now - 864e5), lusa = tglKey(now - 2 * 864e5), masalah = [];
  if (mode === "pagi"){
    const a = await cekFile(env.PP, `backup/${kemarin}.json.gz`, `backup/${lusa}.json.gz`, "Pasir Putih (23:00)"); if (a) masalah.push(a);
    const b = await cekAbsensi(env, now); if (b) masalah.push(b);
  } else {
    const a = await cekFile(env.PP, `siang/${hariIni}.json.gz`, `backup/${kemarin}.json.gz`, "Pasir Putih (14:00)"); if (a) masalah.push(a);
  }
  if (masalah.length) await kirim(env, "🔔 <b>Peringatan backup</b>\n\n" + masalah.join("\n\n") + "\n\nCek Cloudflare › R2. Data asli di aplikasi tidak terpengaruh; yang bermasalah salinan backupnya.");
  return masalah;
}
export default {
  async scheduled(ev, env, ctx){
    const jam = new Date(ev.scheduledTime + WIB).getUTCHours();
    if (ev.cron === "* * * * *"){   // sekali tes saat pemasangan
      if (await env.PP.head("monitor/tes-terkirim")) return;
      const ok = await kirim(env, "✅ <b>Pemantau backup aktif</b>\nPasir Putih (14:00 dan 23:00) dan Absensi Hadir (23:00) dicek setiap hari. Notif hanya dikirim kalau ada masalah.");
      if (ok) await env.PP.put("monitor/tes-terkirim", new Date().toISOString());
      return;
    }
    ctx.waitUntil(jalankan(env, jam < 12 ? "pagi" : "siang", ev.scheduledTime).catch(e => kirim(env, "❌ Pemantau backup error: " + e.message)));
  },
  async fetch(){ return new Response("Not found", { status: 404 }); }
};
