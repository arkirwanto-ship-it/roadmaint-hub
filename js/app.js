'use strict';
/* ============================================================================
 * HaulDocs v1.3 (dulu RoadMaint Hub; arsitektur PRO) — klien SPA statis
 * Dihosting di GitHub Pages. Backend = Google Apps Script REST API (JSON murni):
 *   POST text/plain  ->  window.RM_CONFIG.GAS_URL (berakhiran /exec)
 * Tidak ada google.script.run / HtmlService / iframe. Semua tampilan dirender di klien
 * dari data lokal (0 ms pindah menu), data disegarkan di belakang layar (stale-while-revalidate).
 * Aturan XSS: semua data dinamis lewat esc(); tidak ada handler inline.
 * ========================================================================== */

const KONFIG_KLIEN = window.RM_CONFIG || {};
const VERSI_KLIEN = '1.4';
const $ = (s, r) => (r || document).querySelector(s);
const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
const esc = (v) => String(v === null || v === undefined ? '' : v).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const tunggu = (ms) => new Promise((r) => setTimeout(r, ms));
const BULAN = ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];

// ---------- penyimpanan lokal (fallback memori bila diblokir sandbox iframe) ----------
const Simpan = (() => {
  const mem = {};
  let ok = true;
  try { localStorage.setItem('rm.t', '1'); localStorage.removeItem('rm.t'); } catch (e) { ok = false; }
  return {
    aktif: ok,
    get(k, bawaan) {
      try { const v = ok ? localStorage.getItem('rm.' + k) : mem[k]; return v === null || v === undefined ? bawaan : JSON.parse(v); } catch (e) { return bawaan; }
    },
    set(k, v) { try { const s = JSON.stringify(v); if (ok) localStorage.setItem('rm.' + k, s); else mem[k] = s; } catch (e) { /* kuota penuh: abaikan */ } },
    hapus(k) { try { if (ok) localStorage.removeItem('rm.' + k); else delete mem[k]; } catch (e) { /* abaikan */ } },
    bersihkan(kecuali) {
      const jaga = kecuali || [];
      try {
        if (ok) Object.keys(localStorage).filter((k) => k.indexOf('rm.') === 0 && jaga.indexOf(k.slice(3)) < 0).forEach((k) => localStorage.removeItem(k));
        else Object.keys(mem).filter((k) => jaga.indexOf(k) < 0).forEach((k) => delete mem[k]);
      } catch (e) { /* abaikan */ }
    }
  };
})();

// ---------- state ----------
const S = {
  token: null, exp: 0, me: null, ver: null, katalog: [], konfig: { hari_eskalasi: 90, hari_pengingat: 30, maks_ukuran_pdf_mb: 15, instansi: '' },
  hariServer: null, sinkronAt: 0, jumlahAntrean: 0, view: 'login', params: {}, cari: '', kat: 'semua', st: 'semua', bagian: 'semua',
  detail: {}, pwSementara: '', terhubung: null, antrean: null, dash: null, dashGalat: null, antreanTab: 'antrian', kelolaTab: 'akun'
};

// ---------- tanggal ----------
const tglLokal = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
function hariIni() { return (S.hariServer && Date.now() - S.sinkronAt < 12 * 3600000) ? S.hariServer : tglLokal(new Date()); }
const msTgl = (s) => { const p = String(s).split('-'); return Date.UTC(+p[0], +p[1] - 1, +p[2]); };
const selisihHari = (a, b) => Math.round((msTgl(b) - msTgl(a)) / 86400000);
function tglID(s) { s = String(s || '').slice(0, 10); if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return '-'; const p = s.split('-'); return +p[2] + ' ' + BULAN[+p[1] - 1] + ' ' + p[0]; }
function waktuID(s) { s = String(s || ''); return s.length >= 16 ? tglID(s) + ', ' + s.slice(11, 16) : tglID(s); }
function lalu(ms) {
  const d = Math.max(0, Math.round((Date.now() - ms) / 60000));
  if (d < 1) return 'baru saja'; if (d < 60) return d + ' mnt lalu';
  const j = Math.round(d / 60); return j < 24 ? j + ' jam lalu' : Math.round(j / 24) + ' hari lalu';
}
function ukuranTeks(b) { b = Number(b) || 0; return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim();

/** Status efektif dihitung ulang di klien dari tanggal -> benar walau data cache sudah beberapa hari. */
function efektif(d) {
  const st = d.status;
  if ((st === 'Resmi' || st === 'Perlu Review') && d.jatuh_tempo) {
    const lewat = selisihHari(d.jatuh_tempo, hariIni());
    if (lewat > 0) return { status: lewat > S.konfig.hari_eskalasi ? 'Perlu Review (Kritis)' : 'Perlu Review', lewat, kritis: lewat > S.konfig.hari_eskalasi };
    return { status: 'Resmi', lewat: 0, sisa: -lewat };
  }
  return { status: st, lewat: 0 };
}

// ---------- ikon SVG konsisten (satu keluarga, stroke 2) ----------
/** v1.3: sub-modul dokumen per bagian Produksi Hauling [nilai, label, singkatan, ikon]. Kosong/tidak dikenal = Road Maintenance (cermin server). */
const BAGIAN = [['Road Maintenance', 'Road Maintenance', 'RM', 'jalan'], ['Hauling RTP', 'Hauling RTP', 'RTP', 'truk'], ['ROM-Port Management', 'ROM-Port Management', 'Port', 'jangkar']];
const bagianDok = (d) => (d && BAGIAN.some((b) => b[0] === d.bagian)) ? d.bagian : 'Road Maintenance';
const infoBagian = (k) => BAGIAN.filter((b) => b[0] === k)[0] || null;
const IKON = {
  jalan: '<path d="M8 3L4 21M16 3l4 18"/><path d="M12 4v3M12 10.5v3M12 17v3"/>',
  truk: '<path d="M3 6h11v10H3z"/><path d="M14 9h4l3 3.5V16h-7"/><circle cx="7" cy="17.5" r="1.8"/><circle cx="17" cy="17.5" r="1.8"/>',
  jangkar: '<circle cx="12" cy="5" r="2"/><path d="M12 7v14M8 11h8M4.5 14a7.5 7 0 0 0 15 0"/>',
  panel: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M9 4v16"/>',
  bawah: '<path d="M6 9l6 6 6-6"/>',
  saring: '<path d="M4 5h16l-6 7.5V18l-4 2v-7.5z"/>',
  cari: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  kunci: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  perisai: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/>',
  perisaiCek: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M9 12l2 2 4-4"/>',
  penggaris: '<rect x="3" y="8" width="18" height="8" rx="1.5"/><path d="M7 8v3M11 8v4M15 8v3M19 8v4"/>',
  ceklis: '<rect x="6" y="4" width="12" height="17" rx="2"/><path d="M9 4h6v2H9z"/><path d="M9 13l2 2 4-4"/>',
  buku: '<path d="M4 5a2 2 0 0 1 2-2h13v16H6a2 2 0 0 0-2 2z"/><path d="M4 19V5"/>',
  play: '<circle cx="12" cy="12" r="9"/><path d="M10 8.5l6 3.5-6 3.5z"/>',
  tutup: '<path d="M6 6l12 12M18 6L6 18"/>',
  kanan: '<path d="M9 6l6 6-6 6"/>',
  kembali: '<path d="M19 12H5M11 6l-6 6 6 6"/>',
  awas: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  cek: '<circle cx="12" cy="12" r="9"/><path d="M8 12.5l3 3 5-6"/>',
  mata: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  mataCoret: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/><path d="M4 4l16 16"/>',
  berkas: '<path d="M7 3h7l5 5v13H7z"/><path d="M14 3v5h5"/>',
  unduh: '<path d="M12 4v11M7 11l5 5 5-5M5 20h14"/>',
  orang: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  orangBanyak: '<circle cx="9" cy="8" r="3.5"/><path d="M2 20a7 7 0 0 1 14 0"/><circle cx="17" cy="9" r="2.5"/><path d="M17 14a5 5 0 0 1 5 5"/>',
  keluar: '<path d="M10 4H5v16h5M15 8l4 4-4 4M19 12H9"/>',
  segarkan: '<path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/>',
  pasir: '<path d="M7 3h10M7 21h10M8 3c0 5 4 5 4 9s-4 4-4 9M16 3c0 5-4 5-4 9s4 4 4 9"/>',
  tambah: '<path d="M12 5v14M5 12h14"/>',
  hapus: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  atur: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.5"/>',
  tautan: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
  kunciCt: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3M12 15v2"/>',
  kunciBuka: '<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 7.5-2"/>',
  alat: '<path d="M14.7 6.3a4 4 0 0 0-5 5L3 18l3 3 6.7-6.7a4 4 0 0 0 5-5l-2.5 2.5-2.7-.7-.7-2.7z"/>',
  cetak: '<path d="M7 9V3h10v6M7 17H4v-7h16v7h-3M7 14h10v7H7z"/>',
  sinyal: '<path d="M7 20v-4M12 20v-8M17 20V8M22 20V4M2 20h.01"/>',
  daftar: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  jam: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  video: '<rect x="3" y="6" width="13" height="12" rx="2"/><path d="M16 10l5-3v10l-5-3z"/>',
  surat: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="M3 7l9 6 9-6"/>',
  salin: '<rect x="9" y="9" width="11" height="11" rx="2"/><path d="M5 15V5a2 2 0 0 1 2-2h8"/>',
  zoomMin: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5M8 11h6"/>',
  zoomPlus: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5M8 11h6M11 8v6"/>',
  ubah: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M13.5 6.5l4 4"/>',
  dasbor: '<rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/>'
};
const ic = (n, u) => '<svg class="ic" width="' + (u || 20) + '" height="' + (u || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">' + (IKON[n] || '') + '</svg>';

// ---------- indikator progres + toast ----------
const Progres = { tampil(a) { const el = $('#progres'); if (el) el.classList.toggle('aktif', !!a); } };
let _toastT = null;
function toast(pesan, jenis) {
  const el = $('#toast'); if (!el) return;
  el.className = 'toast tampil ' + (jenis || 'info');
  el.textContent = pesan;
  clearTimeout(_toastT);
  _toastT = setTimeout(() => { el.className = 'toast'; }, jenis === 'galat' ? 6000 : 3500);
}

// ---------- klien REST ke GAS ----------
// Pembacaan identik yang sedang berjalan digabung menjadi SATU permintaan (hemat kuota eksekusi GAS).
const BACA_DEDUPE = { ping: 1, bootstrap: 1, detailDokumen: 1, antrean: 1, akunDaftar: 1, konfigAmbil: 1, notifStatus: 1, crmDaftar: 1, logAkses: 1, daftarFileAntrian: 1 };
const Api = {
  aktif: 0, _terbang: {}, _epoch: 0,
  panggil(aksi, params, opsi) {
    opsi = opsi || {};
    if (opsi.tulis) Api._epoch++;                                     // setelah menulis, hasil baca lama tidak boleh dipakai ulang
    const kunci = (!opsi.tulis && BACA_DEDUPE[aksi] === 1) ? aksi + '|' + JSON.stringify(params || {}) + '|' + Api._epoch : null;
    if (kunci && Api._terbang[kunci]) return Api._terbang[kunci];
    const p = Api._jalankan(aksi, params || {}, opsi);
    if (kunci) { Api._terbang[kunci] = p; p.then(() => { delete Api._terbang[kunci]; }); }
    return p;
  },
  async _jalankan(aksi, params, opsi) {
    Api.aktif++; Progres.tampil(true);
    const t0 = performance.now();
    try {
      let res = await Api._kirim(aksi, params, opsi);
      if (res.kode === 'JARINGAN' && !opsi.tulis) { await tunggu(1500); res = await Api._kirim(aksi, params, opsi); }   // baca: coba sekali lagi
      S.terhubung = res.kode !== 'JARINGAN';
      S.rtt = Math.round(performance.now() - t0);                    // telemetri: total (jaringan + server) vs server saja (res.ms)
      if (typeof res.ms === 'number') { S.ms = res.ms; S.v = res.v; }
      if (!res.success && !opsi.senyap) Api._galatGlobal(res);
      return res;
    } finally { Api.aktif--; if (!Api.aktif) Progres.tampil(false); }
  },
  _kirim(aksi, params, opsi) {
    const putus = { success: false, kode: 'JARINGAN', message: 'Tidak dapat terhubung ke server. Periksa sinyal lalu coba lagi.' };
    if (!KONFIG_KLIEN.GAS_URL || /GANTI/.test(KONFIG_KLIEN.GAS_URL)) return Promise.resolve({ success: false, kode: 'KONFIG', message: 'GAS_URL belum diisi pada js/config.js.' });
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), opsi.timeout || 60000);
    return fetch(KONFIG_KLIEN.GAS_URL, { method: 'POST', redirect: 'follow', signal: ctl.signal,
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },            // WAJIB text/plain (hindari preflight CORS yang ditolak GAS)
      body: JSON.stringify({ aksi: aksi, token: S.token, params: params }) })                // token di BODY, tidak pernah di URL
      .then((r) => r.json()).catch(() => putus).finally(() => clearTimeout(t));
  },
  _galatGlobal(res) {
    if (res.kode === 'SESI') Sesi.berakhir('Sesi berakhir. Silakan masuk kembali.');
    else if (res.kode === 'GANTI_PW' && S.me) { S.me.wajib = true; Nav.go('ganti', {}, { reset: true }); }
  }
};

// ---------- modal bertumpuk ----------
const Modal = {
  tumpuk: [],
  buka(o) {
    const latar = document.createElement('div');
    latar.className = 'modal-latar' + (o.penuh ? ' penuh' : '');
    latar.setAttribute('role', 'dialog'); latar.setAttribute('aria-modal', 'true'); latar.setAttribute('aria-label', o.judul || 'Dialog');
    latar.innerHTML = '<div class="modal-kartu"><div class="modal-kepala"><h2 class="modal-judul">' + esc(o.judul || '') + '</h2>' +
      '<button type="button" class="tbl-ikon" data-aksi="tutupModal" aria-label="Tutup">' + ic('tutup', 22) + '</button></div>' +
      '<div class="modal-isi">' + (o.isi || '') + '</div></div>';
    document.body.appendChild(latar);
    document.body.classList.add('modal-terbuka');
    const m = { el: latar, isi: $('.modal-isi', latar), judulEl: $('.modal-judul', latar), onTutup: o.onTutup, pemicu: document.activeElement, tutup() { Modal.tutup(m); } };
    latar.addEventListener('mousedown', (e) => { if (e.target === latar && !o.tahan) m.tutup(); });
    Modal.tumpuk.push(m);
    const f = $('input,select,textarea,button:not(.tbl-ikon)', $('.modal-isi', latar)); if (f && !o.tanpaFokus) setTimeout(() => f.focus({ preventScroll: true }), 30);
    return m;
  },
  tutup(m) {
    m = m || Modal.tumpuk[Modal.tumpuk.length - 1]; if (!m) return;
    Modal.tumpuk = Modal.tumpuk.filter((x) => x !== m);
    m.el.remove();
    if (!Modal.tumpuk.length) document.body.classList.remove('modal-terbuka');
    if (m.onTutup) { try { m.onTutup(); } catch (e) { /* abaikan */ } }
    if (m.pemicu && m.pemicu.focus) { try { m.pemicu.focus({ preventScroll: true }); } catch (e) { /* abaikan */ } }
  },
  tutupSemua() { while (Modal.tumpuk.length) Modal.tutup(); }
};
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && Modal.tumpuk.length) { const m = Modal.tumpuk[Modal.tumpuk.length - 1]; if (!m.el.dataset.tahan) Modal.tutup(); } });

// ---------- util DOM kecil ----------
function setBusy(btn, sibuk, teks) {
  if (!btn) return;
  if (sibuk) { btn.dataset.teksAsli = btn.innerHTML; btn.disabled = true; btn.setAttribute('aria-busy', 'true'); if (teks) btn.textContent = teks; }
  else { btn.disabled = false; btn.removeAttribute('aria-busy'); if (btn.dataset.teksAsli) btn.innerHTML = btn.dataset.teksAsli; }
}
function formData(form) {
  const o = {};
  $$('input,select,textarea', form).forEach((el) => {
    if (!el.name) return;
    if (el.type === 'radio') { if (el.checked) o[el.name] = el.value; return; }
    o[el.name] = el.type === 'checkbox' ? el.checked : el.value;
  });
  return o;
}
function pesanForm(el, teks) { if (el) { el.textContent = teks || ''; el.hidden = !teks; } }
function pilihan(daftar, nilai) { return daftar.map((x) => '<option value="' + esc(x[0]) + '"' + (String(x[0]) === String(nilai) ? ' selected' : '') + '>' + esc(x[1]) + '</option>').join(''); }
async function salinTeks(t) {
  try { await navigator.clipboard.writeText(t); return true; } catch (e) {
    try { const a = document.createElement('textarea'); a.value = t; a.style.position = 'fixed'; a.style.opacity = '0'; document.body.appendChild(a); a.select(); const ok = document.execCommand('copy'); a.remove(); return ok; } catch (e2) { return false; }
  }
}

// ============================================================================
//  SESI, TEMA, NAVIGASI, RENDER
// ============================================================================
const ROOT = ['dashboard', 'katalog', 'antrean', 'kelola', 'akun'];
const Views = {};
const Aksi = {};

const Sesi = {
  simpan(token, exp, me) { S.token = token; S.exp = exp; S.me = me; Simpan.set('tok', token); Simpan.set('exp', exp); Simpan.set('me', me); },
  bersih() {
    S.token = null; S.me = null; S.katalog = []; S.ver = null; S.detail = {}; S.pwSementara = ''; S.antrean = null; S.dash = null; S.dashGalat = null;
    Simpan.bersihkan(['navSembunyi']);   // v1.3: pilihan tampilan menu samping milik perangkat, bukan sesi Modal.tutupSemua(); PdfCache.bersih();
  },
  berakhir(pesan) { Sesi.bersih(); S.pesanLogin = pesan || ''; Nav.go('login', {}, { reset: true }); },
  async keluar() { await Api.panggil('keluar', {}, { senyap: true, tulis: true }); Sesi.berakhir('Anda telah keluar.'); }
};

/** v1.2: hanya mode terang. Logo AlamTri dimuat dari berkas sendiri (img-src 'self'). */
const LOGO_RM = '<img src="./icons/icon-192.png" width="56" height="56" alt="" class="masuk-logo-img">';   // v1.7: logo aplikasi (ikon aplikasi) di panel merek halaman masuk
const LOGO = '<img class="logo-alamtri" src="img/alamtri-geo.png" alt="AlamTri Geo" width="96" height="35">';

const Nav = {
  tumpuk: [],
  go(view, params, opsi) {
    opsi = opsi || {};
    if (Nav.tumpuk.length) Nav.tumpuk[Nav.tumpuk.length - 1].scroll = window.scrollY;
    const e = { v: view, p: params || {}, scroll: 0 };
    if (opsi.reset || ROOT.indexOf(view) >= 0 || view === 'login' || view === 'ganti') Nav.tumpuk = [e]; else Nav.tumpuk.push(e);
    if (Nav.tumpuk.length > 1) { try { history.pushState({ n: Nav.tumpuk.length }, ''); } catch (x) { /* sandbox iframe */ } }
    S.view = view; S.params = e.p; Render.semua(); window.scrollTo(0, 0);
  },
  kembali() {
    if (Nav.tumpuk.length < 2) return false;
    Nav.tumpuk.pop();
    const e = Nav.tumpuk[Nav.tumpuk.length - 1];
    S.view = e.v; S.params = e.p; Render.semua(); window.scrollTo(0, e.scroll || 0);
    return true;
  },
  mundur() {
    let pakaiRiwayat = false;
    try { pakaiRiwayat = !!(history.state && history.state.n); } catch (x) { /* abaikan */ }
    if (pakaiRiwayat) history.back(); else Nav.kembali();
  }
};
window.addEventListener('popstate', () => {
  if (Modal.tumpuk.length) { Modal.tutup(); try { history.pushState({ n: Nav.tumpuk.length }, ''); } catch (x) { /* abaikan */ } return; }
  Nav.kembali();
});

/** v1.4: label kategori. Nilai data tetap 'Parameter'; tampil 'Standard Parameter'. */
const labelKat = (k) => k === 'Parameter' ? 'Standard Parameter' : String(k || '');
const KAT = {
  IK: { kls: 'kat-ik', ikon: 'ceklis', label: 'IK' }, JSA: { kls: 'kat-jsa', ikon: 'perisai', label: 'JSA' },
  Parameter: { kls: 'kat-param', ikon: 'penggaris', label: 'STANDARD PARAMETER' }, Materi: { kls: 'kat-materi', ikon: 'buku', label: 'MATERI' }
};
/** v1.1: peran SHE dihapus. Antrean (dan dokumen Menunggu) = Unit Head & Admin; Dashboard = Group Leader, Unit Head, Admin. Operator (Pengguna) hanya Katalog. */
const bolehAntrean = () => !!S.me && ['Section Head', 'Unit Head', 'Admin'].indexOf(S.me.peran) >= 0;   // v1.2: + Section Head
const bolehDashboard = () => !!S.me && ['Group Leader', 'Section Head', 'Unit Head', 'Admin'].indexOf(S.me.peran) >= 0;
/** v1.2: lama keterlambatan dokumen hanya untuk Admin, Group Leader, Section Head, Unit Head (bukan Operator). Status tetap terlihat semua. */
const lihatTerlambat = () => !!S.me && ['Group Leader', 'Section Head', 'Unit Head', 'Admin'].indexOf(S.me.peran) >= 0;
const adalahAdmin = () => S.me && S.me.peran === 'Admin';

// ---------- v1.3: menu samping bisa disembunyikan (desktop) + sub-modul Dokumen per bagian ----------
const panelTersembunyi = () => document.body.classList.contains('nav-sembunyi');
function tombolPanel() {
  const t = panelTersembunyi();
  return '<button type="button" class="tbl-ikon tajuk-btn tbl-panel" data-aksi="togglePanel" aria-controls="nav" aria-expanded="' + !t + '" aria-label="' + (t ? 'Lebarkan' : 'Ringkas') + ' menu samping" title="' + (t ? 'Lebarkan' : 'Ringkas') + ' menu samping">' + ic('panel', 22) + '</button>';
}
function terapkanPanel(sembunyi) {
  document.body.classList.toggle('nav-sembunyi', !!sembunyi);
  const b = $('.tbl-panel'); if (b) { b.setAttribute('aria-expanded', String(!sembunyi)); const t = (sembunyi ? 'Lebarkan' : 'Ringkas') + ' menu samping'; b.setAttribute('aria-label', t); b.title = t; }
}
Aksi.togglePanel = () => { const s = !panelTersembunyi(); terapkanPanel(s); Simpan.set('navSembunyi', s); };
function hitungBagian() { const h = { semua: S.katalog.length }; BAGIAN.forEach((b) => { h[b[0]] = 0; }); S.katalog.forEach((d) => { h[bagianDok(d)]++; }); return h; }
function navSub(aktif) {
  const h = hitungBagian(), dok = aktif === 'katalog';
  const mk = (k, label, ikon) => '<button type="button" class="nav-sub-item' + (dok && S.bagian === k ? ' aktif' : '') + '" data-aksi="pilihBagian" data-arg="' + esc(k) + '"' + (dok && S.bagian === k ? ' aria-current="true"' : '') + '>' +
    ic(ikon, 16) + '<span>' + esc(label) + '</span><span class="nav-sub-n">' + (h[k] || 0) + '</span></button>';
  return '<div class="nav-sub" role="group" aria-label="Bagian dokumen">' + mk('semua', 'Semua bagian', 'buku') + BAGIAN.map((b) => mk(b[0], b[1], b[3])).join('') + '</div>';
}
Aksi.pilihBagian = (el) => {
  S.bagian = el.dataset.arg; Simpan.set('bagian', S.bagian); S.kat = 'semua';
  if (S.view !== 'katalog') Nav.go('katalog'); else { Render.nav(); Views.katalog.segarkan(); }
};

const Render = {
  semua() {
    const V = Views[S.view] || Views.katalog;
    document.body.dataset.view = S.view;
    Render.tajuk();
    $('#app').innerHTML = V.html(S.params);
    Render.nav();
    if (V.pasang) V.pasang(S.params);
  },
  tajuk() {
    const v = S.view, me = S.me;
    const polos = v === 'login' || (v === 'ganti' && me && me.wajib);
    let kiri;
    if (v === 'detail') kiri = '<div class="tajuk-merek"><button type="button" class="tbl-ikon tajuk-btn" data-aksi="mundur" aria-label="Kembali">' + ic('kembali', 24) + '</button>' + LOGO + '<span class="tajuk-garis" aria-hidden="true"></span><span class="tajuk-judul">Detail Dokumen</span></div>';
    else kiri = '<div class="tajuk-merek">' + (me && !polos && !me.wajib ? tombolPanel() : '') + LOGO + '<span class="tajuk-garis" aria-hidden="true"></span><div><div class="tajuk-judul">Haul<span class="emas">Docs</span></div><div class="tajuk-sub">Repositori Dokumen Produksi Hauling</div></div></div>';
    const kanan = me && !polos
      ? '<button type="button" class="tajuk-akun" data-aksi="nav" data-arg="akun" aria-label="Akun ' + esc(me.nama) + '"><span class="tajuk-nama">' + esc(String(me.nama).split(' ')[0]) +
        '</span><span class="tajuk-nik">' + esc(me.nik || me.username) + '</span></button><span class="avatar" aria-hidden="true">' + ic('orang', 18) + '</span>'
      : '';                                                           // v1.3: tanpa ikon orang di halaman masuk
    $('#tajuk-isi').innerHTML = kiri + '<div class="tajuk-kanan">' + kanan + '</div>';
  },
  nav() {
    const el = $('#nav');
    const tampil = !!(S.me && !S.me.wajib && (ROOT.indexOf(S.view) >= 0 || S.view === 'detail'));
    el.hidden = !tampil;
    document.body.classList.toggle('ada-nav', tampil);
    if (!tampil) return;
    const aktif = S.view === 'detail' ? 'katalog' : S.view;
    const item = bolehDashboard() ? [['dashboard', 'Dashboard', 'dasbor'], ['katalog', 'Dokumen', 'buku']] : [['katalog', 'Dokumen', 'buku']];   // Dashboard paling atas untuk Group Leader, Unit Head, Admin
    if (bolehAntrean()) item.push(['antrean', 'Antrean', 'ceklis']);
    if (adalahAdmin()) item.push(['kelola', 'Pengaturan', 'atur', 'akhir']);     // v1.3: Kelola -> Pengaturan, ditaruh paling bawah
    item.push(['akun', 'Akun', 'orang', adalahAdmin() ? '' : 'akhir']);
    el.innerHTML = item.map((i) => '<button type="button" class="nav-item' + (i[0] === aktif ? ' aktif' : '') + (i[3] ? ' nav-akhir' : '') + '" data-aksi="nav" data-arg="' + i[0] + '" data-label="' + esc(i[1]) + '"' + (i[0] === aktif ? ' aria-current="page"' : '') + '>' +
      '<span class="nav-ikon">' + ic(i[2], 24) + (i[0] === 'antrean' && S.jumlahAntrean ? '<span class="nav-lencana" aria-label="' + S.jumlahAntrean + ' menunggu">' + S.jumlahAntrean + '</span>' : '') + '</span>' +
      '<span class="nav-label">' + esc(i[1]) + '</span></button>' + (i[0] === 'katalog' ? navSub(aktif) : '')).join('');
  },
  segarkanData() {
    Render.nav();
    const V = Views[S.view];
    if (V && V.segarkan) V.segarkan();
    else if (['detail', 'antrean', 'akun'].indexOf(S.view) >= 0) { const y = window.scrollY; Render.semua(); window.scrollTo(0, y); }
  }
};

// ---------- delegasi peristiwa (tanpa handler inline) ----------
document.addEventListener('click', (e) => {
  const el = e.target.closest('[data-aksi]');
  if (!el || el.disabled) return;
  const fn = Aksi[el.dataset.aksi];
  if (fn) { e.preventDefault(); fn(el, e); }
});
document.addEventListener('input', (e) => { const el = e.target.closest('[data-input]'); if (el && Aksi[el.dataset.input]) Aksi[el.dataset.input](el, e); });
document.addEventListener('change', (e) => { const el = e.target.closest('[data-ubah]'); if (el && Aksi[el.dataset.ubah]) Aksi[el.dataset.ubah](el, e); });
document.addEventListener('submit', (e) => { const f = e.target.closest('[data-kirim]'); if (f) { e.preventDefault(); if (Aksi[f.dataset.kirim]) Aksi[f.dataset.kirim](f, e); } });

Aksi.nav = (el) => { if (S.view === el.dataset.arg && ROOT.indexOf(S.view) >= 0) { window.scrollTo({ top: 0, behavior: 'smooth' }); return; } Nav.go(el.dataset.arg); if (el.dataset.arg === 'antrean') Views.antrean.muat(); if (el.dataset.arg === 'kelola') Views.kelola.muat(); if (el.dataset.arg === 'dashboard') Views.dashboard.muat(); };
Aksi.mundur = () => Nav.mundur();
Aksi.tutupModal = () => Modal.tutup();
Aksi.keluar = () => Sesi.keluar();

// ============================================================================
//  KOMPONEN
// ============================================================================
function lencanaKat(k) { const x = KAT[k] || KAT.IK; return '<span class="lencana ' + x.kls + '">' + ic(x.ikon, 14) + x.label + '</span>'; }
function lencanaStatus(d) {
  const e = efektif(d);
  if (e.status === 'Resmi') return '<span class="lencana st-resmi">' + ic('cek', 14) + 'Resmi</span>';
  if (e.status === 'Perlu Review (Kritis)') return '<span class="lencana st-kritis">' + ic('awas', 14) + 'Perlu Review (Kritis)</span>';
  if (e.status === 'Perlu Review') return '<span class="lencana st-review">' + ic('jam', 14) + 'Perlu Review</span>';
  if (e.status === 'Menunggu Konfirmasi') return '<span class="lencana st-menunggu">' + ic('pasir', 14) + 'Menunggu Konfirmasi</span>';
  return '<span class="lencana st-arsip">' + esc(e.status) + '</span>';
}
const peringkat = (d) => { const e = efektif(d); return e.kritis ? 0 : (e.status === 'Perlu Review' ? 1 : (e.status === 'Menunggu Konfirmasi' ? 2 : 3)); };

/** Kartu katalog v1.1: sederhana dan formal. Kode + status (teks), judul, satu baris keterangan.
 *  Peringatan lewat masa berlaku diringkas menjadi teks pendek; penjelasan lengkap tetap di halaman Detail. */
function kartuDok(d) {
  const e = efektif(d), k = KAT[d.kategori] || KAT.IK;
  const kls = e.kritis ? ' kartu-kritis' : (e.status === 'Perlu Review' ? ' kartu-review' : '');
  const pisah = '<span class="meta-pisah" aria-hidden="true">·</span>';
  const bg = S.bagian === 'semua' ? '<span class="meta-bagian">' + esc(bagianDok(d)) + '</span>' + pisah : '';   // v1.3
  let meta;
  if (e.status === 'Menunggu Konfirmasi') meta = esc(labelKat(d.kategori)) + pisah + 'Versi ' + esc(d.versi) + pisah + 'Menunggu penerbitan';
  else {
    meta = esc(labelKat(d.kategori)) + pisah + 'Versi ' + esc(d.versi) + pisah + 'Berlaku s.d. ' + tglID(d.jatuh_tempo);
    if (e.lewat && lihatTerlambat()) meta += pisah + '<span class="telat' + (e.kritis ? '' : ' amber') + '">Terlambat ' + e.lewat + ' hari</span>';
  }
  meta = bg + meta;
  return '<button type="button" class="kartu kartu-klik' + kls + '" data-aksi="buka" data-arg="' + esc(d.id) + '">' +
    '<div class="kartu-atas"><span class="ikon-kat ' + k.kls + '">' + ic(k.ikon, 22) + '</span><div class="kartu-tengah">' +
    '<div class="baris-antara"><span class="kode">' + esc(d.kode) + '</span>' + lencanaStatus(d) + '</div>' +
    '<h3 class="kartu-judul">' + esc(d.judul) + '</h3><div class="meta">' + meta + '</div></div></div></button>';
}
const rangkaKartu = (n) => Array(n).fill('<div class="kartu rangka-kartu" aria-hidden="true"><div class="rangka r1"></div><div class="rangka r2"></div><div class="rangka r3"></div></div>').join('');
Aksi.buka = (el) => Nav.go('detail', { id: el.dataset.arg });

// ============================================================================
//  LOGIN
// ============================================================================
Views.login = {
  html() {
    const pesan = S.pesanLogin ? '<div class="catatan catatan-info" role="status">' + ic('info', 20) + '<div>' + esc(S.pesanLogin) + '</div></div>' : '';
    const kat = BAGIAN.map((b) => [b[3], b[1], { 'Road Maintenance': 'IK, JSA, dan standard parameter perawatan jalan tambang', 'Hauling RTP': 'IK, JSA, dan standar kerja operasi hauling', 'ROM-Port Management': 'IK, JSA, dan standar kerja pengelolaan ROM dan port' }[b[0]]]);   // v1.3: tiga bagian
    return '<div class="masuk">' +
      '<aside class="masuk-merek" aria-label="Tentang HaulDocs"><div class="masuk-merek-isi">' +
      '<div class="masuk-logo">' + LOGO_RM + '<span class="masuk-logo-teks">Haul<span class="emas">Docs</span></span></div>' +
      '<div class="masuk-eyebrow">' + ic('perisaiCek', 16) + 'Otoritas Dokumen Operasional Produksi Hauling</div>' +
      '<ul class="masuk-fitur">' + kat.map((k) => '<li><span class="masuk-fitur-ikon">' + ic(k[0], 20) + '</span><span><b>' + k[1] + '</b><small>' + k[2] + '</small></span></li>').join('') + '</ul></div>' +
      '<p class="masuk-instansi">' + esc(S.konfig.instansi || 'Produksi Hauling') + '</p></aside>' +
      '<div class="masuk-panel"><div class="masuk-form">' +
      '<div class="status-server" id="status-server"><span class="titik"></span><span id="status-server-teks">Menghubungi server…</span><span class="versi">v' + VERSI_KLIEN + '</span></div>' +
      '<div class="bagian"><h1 class="judul-1">Masuk Portal Dokumen</h1>' +
      '<p class="teks-lembut">Akses resmi Instruksi Kerja (IK), Job Safety Analysis (JSA), dan Standard Parameter Produksi Hauling.</p></div>' + pesan +
      '<div class="kartu kartu-masuk"><form data-kirim="masuk" novalidate>' +
      '<div class="bidang"><label for="username"><span>Username</span><span class="wajib">Wajib diisi</span></label>' +
      '<div class="isian-ikon">' + ic('orang', 20) + '<input id="username" name="username" type="text" inputmode="text" autocomplete="username" autocapitalize="none" spellcheck="false" placeholder="Masukkan username" required></div></div>' +
      '<div class="bidang"><label for="password"><span>Password</span><span class="wajib">Sensitif huruf</span></label>' +
      '<div class="isian-ikon">' + ic('kunci', 20) + '<input id="password" name="password" type="password" autocomplete="current-password" placeholder="Masukkan password…" required>' +
      '<button type="button" class="mata" data-aksi="lihatSandi" data-arg="password" aria-label="Tampilkan atau sembunyikan password">' + ic('mata', 20) + '</button></div></div>' +
      '<div class="galat-inline" id="login-galat" role="alert" hidden></div>' +
      '<button type="submit" class="tbl tbl-utama tbl-blok">' + ic('keluar', 20) + 'Masuk Akun</button></form></div>' +
      '<ul class="masuk-aturan">' +
      '<li>' + ic('kunciCt', 18) + '<span><b>Kebijakan keamanan:</b> akun terkunci 15 menit setelah 5 kali gagal masuk berturut-turut. Sesi kerja berlaku 8 jam.</span></li>' +
      '<li>' + ic('info', 18) + '<span>Lupa password atau akun terkunci? Hubungi <b>Admin</b>. Pendaftaran pengguna dilakukan terpusat demi kepatuhan audit.</span></li></ul>' +
      '</div></div></div>';
  },
  pasang() {
    pasLogoMasuk(); if (document.fonts && document.fonts.ready) document.fonts.ready.then(pasLogoMasuk);
    S.pesanLogin = '';
    Api.panggil('ping', {}, { senyap: true, tulis: true }).then((r) => {
      const el = $('#status-server'); if (!el) return;
      el.classList.toggle('mati', !r.success);
      $('#status-server-teks').textContent = r.success ? 'Server operasional aktif' : (r.kode === 'KONFIG' ? r.message : 'Server belum dapat dijangkau. Periksa sinyal.');
    });
  }
};
/** v1.7: lebar logo RoadMaint Hub (ikon + tulisan) disamakan dengan lebar label di bawahnya, diskalakan proporsional
 *  lewat font-size (semua ukuran logo dalam satuan em). Dihitung ulang saat font selesai dimuat dan saat layar berubah. */
function pasLogoMasuk() {
  const lg = $('.masuk-logo'), eb = $('.masuk-eyebrow');
  if (!lg || !eb || !lg.getBoundingClientRect || typeof getComputedStyle !== 'function') return;
  lg.style.fontSize = '';
  const t = eb.getBoundingClientRect().width, w = lg.getBoundingClientRect().width;
  if (t > 0 && w > 0) lg.style.fontSize = (parseFloat(getComputedStyle(lg).fontSize) * t / w).toFixed(2) + 'px';
}
if (typeof window !== 'undefined' && window.addEventListener) window.addEventListener('resize', () => { if (S.view === 'login') pasLogoMasuk(); });
Aksi.lihatSandi = (el) => {
  const i = $('#' + el.dataset.arg); if (!i) return;
  const buka = i.type === 'password'; i.type = buka ? 'text' : 'password'; el.innerHTML = ic(buka ? 'mataCoret' : 'mata', 20);
};
Aksi.masuk = async (form) => {
  const d = formData(form), err = $('#login-galat'), btn = $('button[type=submit]', form);
  pesanForm(err, '');
  if (!d.username.trim() || !d.password) { pesanForm(err, 'Username dan kata sandi wajib diisi.'); return; }
  setBusy(btn, true, 'Memeriksa…');
  const r = await Api.panggil('login', { username: d.username.trim(), password: d.password }, { tulis: true, senyap: true });
  setBusy(btn, false);
  if (!r.success) { pesanForm(err, r.message); const p = $('#password'); if (p) { p.value = ''; p.focus(); } return; }
  S.pwSementara = r.data.me.wajib ? d.password : '';
  Sesi.simpan(r.data.token, r.data.exp, r.data.me);
  if (r.data.me.wajib) { Nav.go('ganti', {}, { reset: true }); return; }
  pergiBeranda();
  muatAwal({ paksa: true });
};

// ============================================================================
//  GANTI KATA SANDI (wajib saat login pertama / sukarela dari Akun)
// ============================================================================
function aturanPw(pw, lama, u) {
  pw = String(pw || '');
  const lc = pw.toLowerCase(), x = [u && u.username, u && u.nik].map((v) => String(v || '').toLowerCase()).filter((v) => v.length >= 3);
  return [
    { ok: pw.length >= 8 && /[A-Za-z]/.test(pw) && /\d/.test(pw), teks: 'Minimal 8 karakter kombinasi huruf & angka' },
    { ok: /[A-Z]/.test(pw) && /[^A-Za-z0-9]/.test(pw), teks: 'Memuat huruf besar (kapital) dan karakter khusus/simbol' },
    { ok: !!pw && (!lama || pw !== lama) && !x.some((v) => lc.indexOf(v) >= 0), teks: 'Tidak sama dengan kata sandi bawaan Admin dan tidak memuat username/NIK' }
  ];
}
Views.ganti = {
  html() {
    const wajib = S.me && S.me.wajib, me = S.me || {};
    const perluLama = !S.pwSementara;
    return '<div class="bingkai"><div class="baris-antara"><span class="lencana st-menunggu">' + ic('kunci', 14) + (wajib ? 'LANGKAH WAJIB (1/1)' : 'UBAH KATA SANDI') + '</span></div>' +
      (wajib ? '<div class="catatan catatan-info">' + ic('perisaiCek', 22) + '<div><strong>Aktivasi Kredensial Baru</strong><br>Demi keamanan integritas dokumen tambang, Anda wajib memperbarui kata sandi acak dari Admin sebelum melanjutkan ke sistem.</div></div>' : '') +
      '<div class="bagian"><h1 class="judul-1">Buat Kata Sandi Baru</h1><p class="teks-lembut"><b>Akun ' + esc(me.peran || '') + ': ' + esc(me.nama || '') + '</b> (NIK: ' + esc(me.nik || me.username || '') + ')' + (me.shift ? ' · ' + esc(me.shift) : '') + (me.lokasi ? ' ' + esc(me.lokasi) : '') + '</p></div>' +
      '<form data-kirim="ganti" novalidate class="kartu">' +
      (perluLama ? '<div class="bidang"><label for="pw-lama"><span>Kata sandi lama / bawaan Admin</span></label><div class="isian-ikon">' + ic('kunci', 20) + '<input id="pw-lama" name="lama" type="password" autocomplete="current-password" data-input="pwInput" required></div></div>' : '') +
      '<div class="bidang"><label for="pw-baru"><span>Kata Sandi Baru</span><span class="wajib">Wajib diisi</span></label><div class="isian-ikon">' + ic('kunci', 20) +
      '<input id="pw-baru" name="baru" type="password" autocomplete="new-password" data-input="pwInput" required><button type="button" class="mata" data-aksi="lihatSandi" data-arg="pw-baru" aria-label="Tampilkan atau sembunyikan kata sandi baru">' + ic('mata', 20) + '</button></div></div>' +
      '<div class="meter-kotak" aria-live="polite"><div class="meter-kepala"><span class="label">METER KEKUATAN</span><span id="meter-teks" class="meter-teks">Belum diisi</span></div><div class="meter" id="meter"><i></i><i></i><i></i></div><ul class="aturan" id="aturan"></ul></div>' +
      '<div class="bidang"><label for="pw-konf"><span>Konfirmasi Kata Sandi Baru</span></label><div class="isian-ikon">' + ic('kunci', 20) + '<input id="pw-konf" name="konf" type="password" autocomplete="new-password" data-input="pwInput" required></div><div class="petunjuk" id="pw-cocok" aria-live="polite"></div></div>' +
      '<div class="galat-inline" id="ganti-galat" role="alert" hidden></div>' +
      '<button type="submit" class="tbl tbl-utama tbl-blok">' + (wajib ? 'Simpan &amp; Masuk ke Katalog' : 'Simpan Kata Sandi Baru') + ic('kanan', 20) + '</button>' +
      (!wajib ? '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="nav" data-arg="akun">Batal</button>' : '') + '</form>' +
      '<div class="catatan catatan-info kotak-info">' + ic('perisai', 20) + '<div><strong>PROTOKOL KEAMANAN TAMBANG</strong><br>Sesi login berlaku 8 jam. Jangan membagikan kredensial akun kepada operator lain agar jejak akses dokumen tetap sah. Mengganti kata sandi akan mengakhiri sesi Anda di perangkat lain.</div></div></div>';
  },
  pasang() { Aksi.pwInput(); }
};
Aksi.pwInput = () => {
  const baru = ($('#pw-baru') || {}).value || '', konf = ($('#pw-konf') || {}).value || '', lama = S.pwSementara || ($('#pw-lama') || {}).value || '';
  const a = aturanPw(baru, lama, S.me), skor = a.filter((x) => x.ok).length;
  const ul = $('#aturan'); if (!ul) return;
  ul.innerHTML = a.map((x) => '<li class="' + (x.ok ? 'ok' : '') + '">' + ic(x.ok ? 'cek' : 'info', 18) + '<span>' + esc(x.teks) + '<span class="sr-only">' + (x.ok ? ' (terpenuhi)' : ' (belum terpenuhi)') + '</span></span></li>').join('');
  $$('#meter i').forEach((b, i) => b.classList.toggle('isi', baru && i < skor));
  $('#meter-teks').textContent = !baru ? 'Belum diisi' : (skor === 3 ? 'Kekuatan: Kuat (memenuhi syarat)' : (skor === 2 ? 'Kekuatan: Cukup' : 'Kekuatan: Lemah'));
  const c = $('#pw-cocok');
  if (!konf) { c.textContent = ''; c.className = 'petunjuk'; } else if (konf === baru) { c.innerHTML = ic('cek', 16) + ' Kata sandi cocok dan siap disimpan.'; c.className = 'petunjuk ok'; } else { c.innerHTML = ic('awas', 16) + ' Konfirmasi belum sama dengan kata sandi baru.'; c.className = 'petunjuk salah'; }
};
Aksi.ganti = async (form) => {
  const d = formData(form), err = $('#ganti-galat'), btn = $('button[type=submit]', form);
  const lama = S.pwSementara || d.lama || '';
  pesanForm(err, '');
  if (!lama) { pesanForm(err, 'Isi kata sandi lama terlebih dahulu.'); return; }
  if (!aturanPw(d.baru, lama, S.me).every((x) => x.ok)) { pesanForm(err, 'Kata sandi baru belum memenuhi semua syarat di atas.'); return; }
  if (d.baru !== d.konf) { pesanForm(err, 'Konfirmasi kata sandi tidak sama.'); return; }
  setBusy(btn, true, 'Menyimpan…');
  const r = await Api.panggil('ubahPassword', { lama: lama, baru: d.baru }, { tulis: true, senyap: true });
  setBusy(btn, false);
  if (!r.success) { if (r.kode === 'SESI') { Api._galatGlobal(r); return; } pesanForm(err, r.message); return; }
  S.pwSementara = ''; Sesi.simpan(r.data.token, r.data.exp, r.data.me);   // server menerbitkan token BARU (token lama otomatis dicabut)
  toast('Kata sandi berhasil diganti.', 'sukses');
  pergiBeranda();
  muatAwal({ paksa: true });
};

// ============================================================================
//  KATALOG
// ============================================================================
function daftarTersaring() {
  const q = norm(S.cari).split(' ').filter(Boolean);
  return S.katalog.filter((d) => {
    const e = efektif(d);
    if (S.bagian !== 'semua' && bagianDok(d) !== S.bagian) return false;   // v1.3: sub-modul
    if (S.kat !== 'semua' && d.kategori !== S.kat) return false;
    if (S.st === 'resmi' && e.status !== 'Resmi') return false;
    if (S.st === 'review' && e.status.indexOf('Perlu Review') !== 0) return false;
    if (S.st === 'menunggu' && e.status !== 'Menunggu Konfirmasi') return false;
    if (!q.length) return true;
    const h = norm(d.kode + ' ' + d.judul + ' ' + (d.kata_kunci || '') + ' ' + labelKat(d.kategori) + ' ' + bagianDok(d));
    return q.every((t) => h.indexOf(t) >= 0);
  }).sort((a, b) => peringkat(a) - peringkat(b) || String(a.kode).localeCompare(String(b.kode)));
}
function barisSinkron() {
  if (S.terhubung === false) return '<div class="sinkron mati">' + ic('sinyal', 18) + '<span><b>Tanpa sinyal.</b> Data tersimpan ' + (S.sinkronAt ? lalu(S.sinkronAt) : 'belum ada') + '</span><button type="button" class="tbl-ikon" data-aksi="segarkan" aria-label="Segarkan data">' + ic('segarkan', 20) + '</button></div>';
  return '<div class="sinkron"><span class="titik"></span><span>' + (S.sinkronAt ? '<b>Tersinkron</b> · ' + lalu(S.sinkronAt) : 'Memuat data…') + '</span><button type="button" class="tbl-ikon" data-aksi="segarkan" aria-label="Segarkan data">' + ic('segarkan', 20) + '</button></div>';
}
// ---------- v1.3: toolbar filter minimalis (sub-modul bagian + cari + kategori + status) ----------
const filterAktif = () => !!(S.cari || S.kat !== 'semua' || S.st !== 'semua');
function dalamBagian() { return S.bagian === 'semua' ? S.katalog : S.katalog.filter((d) => bagianDok(d) === S.bagian); }
function tabBagian() {
  const h = hitungBagian();
  const mk = (k, label, ikon) => '<button type="button" role="tab" class="sub-tab-item' + (S.bagian === k ? ' aktif' : '') + '" data-aksi="pilihBagian" data-arg="' + esc(k) + '" aria-selected="' + (S.bagian === k) + '">' +
    ic(ikon, 18) + '<span>' + esc(label) + '</span><span class="sub-tab-n">' + (h[k] || 0) + '</span></button>';
  return mk('semua', 'Semua', 'buku') + BAGIAN.map((b) => mk(b[0], b[1], b[3])).join('');
}
function chipKategori() {   // nama lama dipertahankan; v1.3 = isi <select> kategori
  const hit = { semua: 0 }; dalamBagian().forEach((d) => { hit.semua++; hit[d.kategori] = (hit[d.kategori] || 0) + 1; });
  return [['semua', 'Semua kategori'], ['IK', 'IK'], ['JSA', 'JSA'], ['Parameter', 'Standard Parameter'], ['Materi', 'Materi']]
    .map((k) => '<option value="' + k[0] + '"' + (S.kat === k[0] ? ' selected' : '') + '>' + k[1] + ' (' + (hit[k[0]] || 0) + ')</option>').join('');
}
function chipStatus() {     // v1.3 = tombol segmen status
  const mk = (k, label) => '<button type="button" class="tb-segmen-item' + (S.st === k ? ' aktif' : '') + '" data-aksi="filterSt" data-arg="' + k + '" aria-pressed="' + (S.st === k) + '">' + label + '</button>';
  return mk('semua', 'Semua') + mk('resmi', 'Resmi') + mk('review', 'Perlu Review') + (bolehAntrean() ? mk('menunggu', 'Menunggu') : '');
}
function isiDaftar() {
  if (!S.ver && !S.katalog.length) return rangkaKartu(3);
  const l = daftarTersaring();
  if (!l.length) return '<div class="kosong">' + ic('cari', 32) + '<p>' + (dalamBagian().length || S.bagian === 'semua' ? 'Tidak ada dokumen yang cocok.' : 'Belum ada dokumen di bagian ' + esc(S.bagian) + '.') + '</p>' + (filterAktif() ? '<button type="button" class="tbl tbl-sekunder" data-aksi="resetFilter">Hapus filter</button>' : '') + '</div>';
  return l.map(kartuDok).join('');
}
function judulBagian() { const b = infoBagian(S.bagian); return b ? { judul: b[1], ikon: b[3] } : { judul: 'Semua Dokumen', ikon: 'buku' }; }
Views.katalog = {
  html() {
    const j = judulBagian();
    return '<div class="bingkai">' +
      '<div class="sub-tab" role="tablist" aria-label="Bagian dokumen" id="tab-bagian">' + tabBagian() + '</div>' +
      '<section class="toolbar" aria-label="Filter dokumen">' +
        '<div class="toolbar-kepala"><span class="ubin ubin-kaca toolbar-ikon" id="tb-ikon">' + ic(j.ikon, 20) + '</span>' +
          '<div class="toolbar-teks"><h1 class="toolbar-judul" id="tb-judul">' + esc(j.judul) + '</h1><p class="toolbar-sub" id="jumlah-dok" aria-live="polite"></p></div>' +
          '<div id="sinkron-kotak" class="toolbar-sinkron">' + barisSinkron() + '</div></div>' +
        '<div class="toolbar-alat">' +
          '<div class="tb-cari"><label class="sr-only" for="cari">Cari dokumen</label>' + ic('cari', 18) + '<input id="cari" type="search" value="' + esc(S.cari) + '" placeholder="Cari judul, nomor, kata kunci…" autocomplete="off" enterkeyhint="search" data-input="cari"></div>' +
          '<div class="tb-pilih"><label class="sr-only" for="f-kat">Kategori</label><select id="f-kat" data-ubah="filterKatPilih">' + chipKategori() + '</select>' + ic('bawah', 16) + '</div>' +
          '<div class="tb-segmen" role="group" aria-label="Filter status" id="chip-st">' + chipStatus() + '</div>' +
          '<button type="button" class="tb-reset" data-aksi="resetFilter" id="tb-reset"' + (filterAktif() ? '' : ' hidden') + '>' + ic('tutup', 16) + 'Reset</button>' +
        '</div></section>' +
      '<div id="daftar-dok" class="daftar-dok">' + isiDaftar() + '</div>' +
      '<p class="kaki-kecil">' + (bolehAntrean() ? 'Dokumen Menunggu Konfirmasi hanya terlihat oleh Section Head, Unit Head, dan Admin.' : 'Hanya dokumen Resmi dan Perlu Review yang ditampilkan.') + '</p></div>';
  },
  segarkan() {
    if (!$('#daftar-dok')) return;
    const j = judulBagian();
    $('#sinkron-kotak').innerHTML = barisSinkron(); $('#tab-bagian').innerHTML = tabBagian(); $('#f-kat').innerHTML = chipKategori(); $('#chip-st').innerHTML = chipStatus();
    $('#tb-judul').textContent = j.judul; $('#tb-ikon').innerHTML = ic(j.ikon, 20); $('#tb-reset').hidden = !filterAktif();
    $('#daftar-dok').innerHTML = isiDaftar();
    const n = S.ver || S.katalog.length ? daftarTersaring().length : 0, t = dalamBagian().length;
    $('#jumlah-dok').textContent = (filterAktif() ? n + ' dari ' + t : n) + ' dokumen';
  },
  pasang() { Views.katalog.segarkan(); }
};
let _tCari = null;
Aksi.cari = (el) => { S.cari = el.value; clearTimeout(_tCari); _tCari = setTimeout(() => Views.katalog.segarkan(), 120); };
Aksi.filterKat = (el) => { S.kat = el.dataset.arg; Views.katalog.segarkan(); };
Aksi.filterKatPilih = (el) => { S.kat = el.value; Views.katalog.segarkan(); };
Aksi.filterSt = (el) => { S.st = el.dataset.arg; Views.katalog.segarkan(); };
Aksi.resetFilter = () => { S.cari = ''; S.kat = 'semua'; S.st = 'semua'; Render.semua(); };   // sub-modul bagian tidak ikut direset
Aksi.segarkan = async (el) => { setBusy(el, true); const r = await muatAwal({ paksa: true }); setBusy(el, false); if (r && r.success) toast('Data diperbarui.', 'sukses'); else if (r && r.kode === 'JARINGAN') toast(r.message, 'galat'); Render.segarkanData(); };

// ============================================================================
//  DETAIL DOKUMEN
// ============================================================================
function barisMeta(k, v, kls) { return '<div class="meta-baris"><dt>' + esc(k) + '</dt><dd class="' + (kls || '') + '">' + v + '</dd></div>'; }
function itemRiwayat(r, d) {
  const stKls = r.status === 'Resmi' ? 'st-resmi' : (r.status.indexOf('Perlu Review') === 0 ? 'st-review' : (r.status === 'Digantikan' || r.status === 'Ditarik' ? 'st-arsip' : 'st-menunggu'));
  return '<li class="rw-item' + (r.saat_ini ? ' kini' : '') + '"><span class="rw-titik" aria-hidden="true"></span><div class="kartu rw-kartu">' +
    '<div class="baris-antara"><h4 class="rw-judul">Versi ' + esc(r.versi) + (r.saat_ini ? ' (Saat Ini)' : '') + '</h4><span class="lencana ' + stKls + '">' + esc(r.status) + '</span></div>' +
    '<div class="meta">' + ic('jam', 16) + ' ' + (r.tanggal_terbit ? 'Terbit ' + tglID(r.tanggal_terbit) : 'Belum terbit') + (r.nama_penyetuju ? ' · ' + esc(r.nama_penyetuju) : '') + '</div>' +
    (r.catatan ? '<div class="catatan-ubah"><span class="label">CATATAN PERUBAHAN:</span><p>' + esc(r.catatan) + '</p></div>' : '') +
    (r.bisa_buka && !r.saat_ini ? '<button type="button" class="tbl tbl-sekunder" data-aksi="bukaArsip" data-id="' + esc(d.id) + '" data-versi="' + esc(r.versi) + '">' + ic('unduh', 18) + 'Buka Arsip Versi ' + esc(r.versi) + ' (PDF)</button>' : '') +
    '</div></li>';
}
Views.detail = {
  html(p) {
    const d = S.katalog.find((x) => x.id === p.id);
    if (!d) return '<div class="bingkai"><div class="kosong">' + ic('berkas', 32) + '<p>Dokumen tidak ditemukan atau sudah tidak tersedia.</p><button type="button" class="tbl tbl-sekunder" data-aksi="mundur">Kembali</button></div></div>';
    const e = efektif(d), det = S.detail[d.id];
    const banner = e.lewat ? '<div class="catatan ' + (e.kritis ? 'catatan-kritis' : 'catatan-review') + ' putus">' + ic('awas', 22) + '<div><strong>PERINGATAN KEPATUHAN LAPANGAN</strong><br>' + (lihatTerlambat() ? 'Lewat masa berlaku ' + e.lewat + ' hari' + (e.kritis ? ' (kritis, eskalasi terkirim ke manajemen)' : '') : 'Dokumen ini sudah melewati masa berlaku dan perlu dilakukan review kembali') + '. Dokumen tetap tampil untuk referensi operasional. Wajib konfirmasi pengawas shift sebelum implementasi di lapangan.</div></div>' : '';
    const sha = det && det.dokumen.checksum ? '<span class="mono" title="' + esc(det.dokumen.checksum) + '">' + esc(det.dokumen.checksum.slice(0, 8)) + '…' + esc(det.dokumen.checksum.slice(-4)) + '</span> ' + ic('cek', 16) + ' Tercatat Resmi' : (det ? '-' : '<span class="rangka r2 sebaris"></span>');
    const bisaBuka = d.status !== 'Menunggu Konfirmasi' || bolehAntrean();
    const riw = det ? '<ol class="garis-waktu">' + det.riwayat.map((r) => itemRiwayat(r, d)).join('') + '</ol>' : '<div class="kartu rangka-kartu"><div class="rangka r1"></div><div class="rangka r2"></div></div>';
    return '<div class="bingkai">' + banner + '<div class="detail-tata"><div class="kartu kartu-detail' + (e.kritis ? ' kartu-kritis' : (e.lewat ? ' kartu-review' : '')) + '">' +
      '<div class="baris-antara">' + lencanaKat(d.kategori) + lencanaStatus(d) + '</div>' +
      '<div class="kode-baris"><span class="label">NOMOR DOKUMEN:</span><span class="kode-kotak">' + esc(d.kode) + '</span></div>' +
      '<h1 class="judul-1 rata-kiri">' + esc(d.judul) + '</h1><dl class="meta-daftar">' +
      barisMeta('Bagian', esc(bagianDok(d))) + barisMeta('Versi Dokumen', 'Versi ' + esc(d.versi)) + barisMeta('Tanggal Berlaku', tglID(d.tanggal_berlaku)) +
      barisMeta('Jatuh Tempo', tglID(d.jatuh_tempo), e.lewat ? 'merah' : '') +
      barisMeta('Status Saat Ini', esc(e.status) + (e.lewat ? (lihatTerlambat() ? ' (+' + e.lewat + ' hari terlambat)' : '') : (e.sisa !== undefined ? ' (' + e.sisa + ' hari lagi)' : ''))) +
      barisMeta('Nama Penyetuju', esc(d.nama_penyetuju || '-')) + barisMeta('Tanggal Persetujuan', tglID(d.tanggal_persetujuan)) +
      barisMeta('Checksum SHA-256', sha) + '</dl>' +
      '<button type="button" class="tbl tbl-utama tbl-blok" data-aksi="bukaPdf" data-id="' + esc(d.id) + '"' + (bisaBuka ? '' : ' disabled') + '>' + ic('berkas', 20) + (bisaBuka ? 'Buka Dokumen PDF Resmi' : 'Menunggu konfirmasi SHE') + '</button>' +
      (d.link_video ? '<a class="tbl tbl-sekunder tbl-blok" href="' + esc(d.link_video) + '" target="_blank" rel="noopener noreferrer">' + ic('video', 20) + 'Tonton Video Panduan Lapangan</a>' : '') + '</div>' +
      '<div class="detail-riwayat"><div class="baris-antara judul-baris"><h2 class="judul-2">' + ic('daftar', 22) + ' Riwayat Versi Dokumen</h2>' + (det ? '<span class="lencana st-arsip">' + det.riwayat.length + ' ARSIP TERCATAT</span>' : '') + '</div>' + riw +
      '<div class="catatan catatan-info kotak-info">' + ic('perisai', 20) + '<div><strong>PROTOKOL INTEGRITAS DOKUMEN</strong><br>Berkas PDF hanya dilayani lewat aplikasi ini dan dicocokkan dengan checksum SHA-256 yang tercatat saat terbit. Penggandaan fisik tanpa izin Admin dilarang.</div></div></div></div></div>';
  },
  async pasang(p) {
    const d = S.katalog.find((x) => x.id === p.id); if (!d || S.detail[d.id]) return;
    const r = await Api.panggil('detailDokumen', { id: d.id }, { senyap: true });
    if (!r.success) { if (S.view === 'detail' && S.params.id === d.id) toast(r.message, 'galat'); return; }
    S.detail[d.id] = r.data;
    if (S.view === 'detail' && S.params.id === d.id) { const y = window.scrollY; Render.semua(); window.scrollTo(0, y); }
  }
};
Aksi.bukaPdf = (el) => {
  const d = S.katalog.find((x) => x.id === el.dataset.id); if (!d) return;
  Pdf.buka({ judul: d.kode + ' · ' + d.judul, kunci: d.id + ':' + d.versi, ambil: () => Api.panggil('bukaPdf', { id: d.id }, { timeout: 120000 }) });
};
Aksi.bukaArsip = (el) => {
  const d = S.katalog.find((x) => x.id === el.dataset.id); if (!d) return;
  Pdf.buka({ judul: d.kode + ' · ARSIP versi ' + el.dataset.versi, kunci: d.id + ':' + el.dataset.versi, ambil: () => Api.panggil('bukaPdf', { id: d.id, versi: Number(el.dataset.versi) }, { timeout: 120000 }) });
};

// ============================================================================
//  VIEWER PDF (pdf.js dimuat saat pertama dibutuhkan; Chrome Android tidak menampilkan PDF di iframe)
// ============================================================================
const PdfCache = { peta: new Map(), taruh(k, v) { if (this.peta.size >= 3) this.peta.delete(this.peta.keys().next().value); this.peta.set(k, v); }, ambil(k) { return this.peta.get(k); }, bersih() { this.peta.clear(); } };
const PDFJS_VER = '3.11.174';
function muatPdfJs() {
  if (window.pdfjsLib) return Promise.resolve(window.pdfjsLib);
  if (S._pdfP) return S._pdfP;
  S._pdfP = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + PDFJS_VER + '/pdf.min.js';
    s.onload = () => { window.pdfjsLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/' + PDFJS_VER + '/pdf.worker.min.js'; res(window.pdfjsLib); };
    s.onerror = () => { S._pdfP = null; rej(new Error('pdf.js gagal dimuat')); };
    document.head.appendChild(s);
  });
  return S._pdfP;
}
function b64KeBytes(b64) { const bin = atob(b64), u = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u; }
async function sha256Hex(u8) {
  if (!(window.crypto && crypto.subtle)) return null;
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', u8));
  return Array.from(h).map((b) => b.toString(16).padStart(2, '0')).join('');
}
function unduhBytes(u8, nama) {
  const url = URL.createObjectURL(new Blob([u8], { type: 'application/pdf' }));
  const a = document.createElement('a'); a.href = url; a.download = nama || 'dokumen.pdf'; document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const Pdf = {
  async buka(o) {
    const m = Modal.buka({ judul: o.judul, penuh: true, tahan: true, onTutup: () => { Pdf.aktif = null; },
      isi: '<div class="pdf-info" id="pdf-info" role="status"><span class="spin"></span> Mengunduh dokumen… <span class="diam">(jaringan 4G bisa memakan beberapa detik)</span></div>' +
        '<div class="pdf-bar" id="pdf-bar" hidden><button type="button" class="tbl tbl-sekunder" data-aksi="pdfZoom" data-arg="-1" aria-label="Perkecil">' + ic('zoomMin', 20) + '</button><span id="pdf-zoom" class="pdf-zoom">100%</span>' +
        '<button type="button" class="tbl tbl-sekunder" data-aksi="pdfZoom" data-arg="1" aria-label="Perbesar">' + ic('zoomPlus', 20) + '</button><button type="button" class="tbl tbl-sekunder" data-aksi="pdfUnduh">' + ic('unduh', 20) + 'Unduh</button></div>' +
        '<div class="pdf-gulir" id="pdf-gulir"></div>' });
    Pdf.aktif = { m: m, skala: 1, u8: null, nama: '', pdf: null, versi: (Pdf.versi = (Pdf.versi || 0) + 1) };
    const sesi = Pdf.aktif;
    let data = PdfCache.ambil(o.kunci);
    if (!data) {
      const r = await o.ambil();
      if (Pdf.aktif !== sesi) return;
      if (!r.success) { $('#pdf-info', m.el).innerHTML = ic('awas', 18) + ' ' + esc(r.message); return; }
      data = { nama: r.data.nama, ukuran: r.data.ukuran, checksum: r.data.checksum, u8: b64KeBytes(r.data.b64) };
      PdfCache.taruh(o.kunci, data);
    }
    sesi.u8 = data.u8; sesi.nama = data.nama;
    let cs = '';
    try {
      const hex = await sha256Hex(data.u8);
      cs = hex === null ? '<span class="diam">Verifikasi checksum tidak tersedia di perangkat ini.</span>'
        : (!data.checksum || hex === data.checksum ? '<span class="ok-teks">' + ic('cek', 16) + ' Checksum SHA-256 cocok dengan yang tercatat saat terbit.</span>'
          : '<span class="galat-teks">' + ic('awas', 16) + ' <b>CHECKSUM TIDAK COCOK.</b> Jangan gunakan dokumen ini dan laporkan ke Admin.</span>');
    } catch (e) { cs = ''; }
    $('#pdf-info', m.el).innerHTML = esc(data.nama) + ' · ' + ukuranTeks(data.ukuran) + '<br>' + cs;
    $('#pdf-bar', m.el).hidden = false;
    try {
      const lib = await muatPdfJs();
      sesi.pdf = await lib.getDocument({ data: data.u8.slice(), isEvalSupported: false }).promise;
      await Pdf.gambar(sesi);
    } catch (e) {
      if (Pdf.aktif === sesi) $('#pdf-gulir', m.el).innerHTML = '<div class="catatan catatan-review">' + ic('awas', 20) + '<div>Penampil PDF tidak dapat dimuat (butuh akses ke cdnjs.cloudflare.com). Gunakan tombol <b>Unduh</b> lalu buka dengan aplikasi PDF di perangkat.</div></div>';
    }
  },
  async gambar(sesi) {
    const g = $('#pdf-gulir', sesi.m.el); if (!g) return;
    g.innerHTML = '';
    const lebarDasar = Math.max(260, g.clientWidth - 2), dpr = Math.min(window.devicePixelRatio || 1, 2);
    const obs = new IntersectionObserver((ents) => ents.forEach((en) => { if (en.isIntersecting && !en.target.dataset.sudah) { en.target.dataset.sudah = '1'; Pdf.halaman(sesi, en.target, dpr); } }), { root: g, rootMargin: '400px 0px' });
    for (let i = 1; i <= sesi.pdf.numPages; i++) {
      const pg = await sesi.pdf.getPage(i);
      if (Pdf.aktif !== sesi) return;
      const v = pg.getViewport({ scale: 1 }), w = lebarDasar * sesi.skala;
      const div = document.createElement('div'); div.className = 'pdf-halaman'; div.dataset.n = i; div.style.width = w + 'px'; div.style.height = Math.round(w * v.height / v.width) + 'px';
      div.setAttribute('aria-label', 'Halaman ' + i + ' dari ' + sesi.pdf.numPages); g.appendChild(div); obs.observe(div);
    }
  },
  async halaman(sesi, div, dpr) {
    try {
      const pg = await sesi.pdf.getPage(Number(div.dataset.n)), v0 = pg.getViewport({ scale: 1 });
      const w = parseFloat(div.style.width), vp = pg.getViewport({ scale: (w / v0.width) * dpr });
      const c = document.createElement('canvas'); c.width = Math.floor(vp.width); c.height = Math.floor(vp.height); c.style.width = '100%'; c.style.height = '100%';
      await pg.render({ canvasContext: c.getContext('2d'), viewport: vp }).promise;
      if (Pdf.aktif === sesi) div.appendChild(c);
    } catch (e) { div.textContent = 'Halaman gagal ditampilkan.'; }
  }
};
Aksi.pdfZoom = (el) => {
  const s = Pdf.aktif; if (!s || !s.pdf) return;
  const lv = [1, 1.5, 2, 3], i = Math.max(0, Math.min(lv.length - 1, lv.indexOf(s.skala) + Number(el.dataset.arg)));
  s.skala = lv[i]; $('#pdf-zoom', s.m.el).textContent = Math.round(s.skala * 100) + '%'; Pdf.gambar(s);
};
Aksi.pdfUnduh = () => { const s = Pdf.aktif; if (s && s.u8) unduhBytes(s.u8, s.nama); };

// ============================================================================
//  AKUN
// ============================================================================
Views.akun = {
  html() {
    const me = S.me || {};
    return '<div class="bingkai"><h1 class="judul-1">Akun</h1>' +
      '<div class="kartu"><div class="profil"><span class="avatar besar">' + ic('orang', 28) + '</span><div><h2 class="judul-2">' + esc(me.nama) + '</h2><div class="meta">' + esc(me.jabatan || '') + '</div></div></div>' +
      '<dl class="meta-daftar">' + barisMeta('Peran', esc(me.peran)) + barisMeta('NIK / Username', esc(me.nik || '-') + ' / ' + esc(me.username)) + (me.lokasi ? barisMeta('Lokasi', esc(me.lokasi)) : '') + (me.shift ? barisMeta('Shift', esc(me.shift)) : '') +
      barisMeta('Sesi berakhir', S.exp ? waktuIso(S.exp) : '-') + '</dl></div>' +
      '<div class="kartu"><h2 class="judul-2">Pasang di layar utama</h2><p class="teks-lembut" id="info-pasang">Pasang HaulDocs agar terbuka seperti aplikasi dari layar utama. Android (Chrome): tombol di bawah atau menu ⋮ → Pasang aplikasi. iPhone (Safari): tombol Bagikan → Tambahkan ke Layar Utama.</p>' +
      '<button type="button" class="tbl tbl-sekunder tbl-blok" id="btn-pasang" data-aksi="pasang" hidden>' + ic('unduh', 20) + 'Pasang Aplikasi</button></div>' +
      '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="gantiSandi">' + ic('kunci', 20) + 'Ubah Kata Sandi</button>' +
      '<button type="button" class="tbl tbl-bahaya tbl-blok" data-aksi="keluar">' + ic('keluar', 20) + 'Keluar</button>' +
      '<p class="kaki-kecil">HaulDocs (klien v' + VERSI_KLIEN + ')' + (S.v ? ' · server v' + esc(S.v) : '') + (S.ms !== undefined ? ' · respons terakhir: server ' + Math.round(S.ms) + ' ms, total ' + (S.rtt || 0) + ' ms' : '') + (Simpan.aktif ? '' : ' · penyimpanan lokal diblokir') + '</p></div>';
  },
  pasang() { if (window._pasangTunda) $('#btn-pasang').hidden = false; }
};
function waktuIso(ms) { const d = new Date(ms); return tglID(tglLokal(d)) + ', ' + String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); }
Aksi.gantiSandi = () => { S.pwSementara = ''; Nav.go('ganti', {}, { reset: true }); };
Aksi.pasang = async () => {
  const p = window._pasangTunda; if (!p) return;
  p.prompt(); try { await p.userChoice; } catch (e) { /* abaikan */ }
  window._pasangTunda = null; const b = $('#btn-pasang'); if (b) b.hidden = true;
};
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); window._pasangTunda = e; const b = $('#btn-pasang'); if (b) b.hidden = false; });

// ============================================================================
//  HELPER FORM MODAL
// ============================================================================
function modalDari(el) { return Modal.tumpuk.filter((x) => x.el.contains(el))[0]; }
function bukaForm(o) {
  const m = Modal.buka({ judul: o.judul, isi: '<form data-kirim="kirimModal" novalidate>' + o.html + '<div class="galat-inline" role="alert" hidden></div>' +
    '<div class="aksi-baris"><button type="button" class="tbl tbl-sekunder" data-aksi="tutupModal">Batal</button><button type="submit" class="tbl ' + (o.bahaya ? 'tbl-bahaya' : 'tbl-utama') + '">' + (o.tombol || 'Simpan') + '</button></div></form>' });
  const f = $('form', m.el); f._kirim = o.kirim; if (o.pasang) o.pasang(f, m);
  return m;
}
Aksi.kirimModal = async (form) => {
  const err = $('.galat-inline', form), btn = $('button[type=submit]', form);
  pesanForm(err, ''); setBusy(btn, true, 'Memproses…');
  let h; try { h = await form._kirim(formData(form), form); } catch (e) { h = { galat: 'Terjadi kesalahan: ' + e.message }; }
  setBusy(btn, false);
  if (h && h.galat) { pesanForm(err, h.galat); return; }
  if (!h || !h.tahan) Modal.tutup(modalDari(form));
};
const bidang = (id, label, isi, petunjuk) => '<div class="bidang"><label for="' + id + '"><span>' + label + '</span></label>' + isi + (petunjuk ? '<div class="petunjuk">' + petunjuk + '</div>' : '') + '</div>';
const input = (id, nama, nilai, o) => { o = o || {}; return '<input id="' + id + '" name="' + nama + '" type="' + (o.tipe || 'text') + '" value="' + esc(nilai || '') + '"' + (o.ph ? ' placeholder="' + esc(o.ph) + '"' : '') + (o.maks ? ' maxlength="' + o.maks + '"' : '') + (o.wajib ? ' required' : '') + (o.list ? ' list="' + o.list + '"' : '') + (o.min !== undefined ? ' min="' + o.min + '"' : '') + (o.max !== undefined ? ' max="' + o.max + '"' : '') + ' autocomplete="off" class="isian">'; };
const petak = (judul, angka, kls, sub) => '<div class="petak ' + (kls || '') + '"><div class="petak-judul">' + judul + '</div><div class="petak-angka">' + angka + '</div>' + (sub ? '<div class="petak-sub">' + sub + '</div>' : '') + '</div>';
const tambahHariTgl = (s, n) => { const d = new Date(msTgl(s) + n * 86400000); return d.getUTCFullYear() + '-' + String(d.getUTCMonth() + 1).padStart(2, '0') + '-' + String(d.getUTCDate()).padStart(2, '0'); };

// ============================================================================
//  ANTREAN UNIT HEAD / ADMIN (F4)
// ============================================================================
const bolehTerbit = () => bolehAntrean();   // v1.1: Unit Head dan Admin sama-sama boleh menambah, menerbitkan, menyetujui, menarik
function kartuAntrean(x) {
  const she = bolehTerbit();
  return '<article class="kartu kartu-antre"><div class="baris-antara"><span class="antre-lencana">' + lencanaKat(x.kategori) + '<span class="lencana lencana-bagian">' + esc(x.bagian || 'Road Maintenance') + '</span></span><span class="lencana st-menunggu">' + ic('pasir', 14) + 'Menunggu Konfirmasi</span></div>' +
    '<div class="kode-baris"><span class="kode-kotak">' + esc(x.kode) + '</span><span class="lencana st-arsip">VERSI ' + esc(x.versi) + (x.versi_baru_dari_resmi ? ' · PENGGANTI' : ' · BARU') + '</span></div>' +
    '<h3 class="kartu-judul">' + esc(x.judul) + '</h3><div class="nama-file mono">' + esc(x.nama_file) + '</div>' +
    '<div class="meta">' + ukuranTeks(x.ukuran_byte) + ' · Didaftarkan Admin: <b>' + esc(x.diunggah_oleh) + '</b> (' + waktuID(x.tanggal_masuk) + ')</div>' +
    (x.catatan ? '<div class="catatan-ubah"><span class="label">CATATAN PERUBAHAN:</span><p>' + esc(x.catatan) + '</p></div>' : '') +
    '<div class="catatan catatan-review">' + ic('awas', 20) + '<div><strong>Butuh verifikasi isi file.</strong> Pastikan isi PDF sama dengan dokumen yang sudah ditandatangani/disetujui.</div></div>' +
    '<div class="aksi-baris">' + (she ? '<button type="button" class="tbl tbl-utama" data-aksi="verifikasi" data-id="' + esc(x.id_dokumen) + '" data-versi="' + esc(x.versi) + '">' + ic('perisaiCek', 20) + 'Verifikasi &amp; Terbitkan</button>' +
      '<button type="button" class="tbl tbl-sekunder" data-aksi="tolakAntre" data-id="' + esc(x.id_dokumen) + '" data-versi="' + esc(x.versi) + '">Tolak</button>'
      : '<button type="button" class="tbl tbl-sekunder" data-aksi="pratinjauAntre" data-id="' + esc(x.id_dokumen) + '" data-versi="' + esc(x.versi) + '">' + ic('mata', 20) + 'Buka PDF</button>') + '</div></article>';
}
function kartuReview(d) {
  const she = bolehTerbit(), e = efektif(d), k = KAT[d.kategori] || KAT.IK;
  return '<article class="kartu ' + (e.kritis ? 'kartu-kritis' : 'kartu-review') + '"><div class="baris-antara"><span class="lencana ' + k.kls + '">' + ic(k.ikon, 14) + k.label + '</span><span class="kritis-hari">+' + e.lewat + ' hari kadaluwarsa</span></div>' +
    '<h3 class="kartu-judul">' + esc(d.kode) + ': ' + esc(d.judul) + '</h3><div class="meta">Versi ' + esc(d.versi) + ' · jatuh tempo ' + tglID(d.jatuh_tempo) + ' · ' + lencanaStatus(d) + '</div>' +
    '<div class="aksi-baris aksi-review"><button type="button" class="tbl tbl-sekunder" data-aksi="buka" data-arg="' + esc(d.id) + '">' + ic('mata', 20) + 'Lihat</button>' +
    (she ? '<button type="button" class="tbl tbl-utama" data-aksi="setujuiDok" data-id="' + esc(d.id) + '">' + ic('cek', 20) + 'Setujui Dokumen</button>' +
      '<button type="button" class="tbl tbl-bahaya" data-aksi="tarikDok" data-id="' + esc(d.id) + '">' + ic('hapus', 20) + 'Tarik</button>' : '') + '</div>' +
    (she ? '<p class="kecil teks-lembut">Setujui bila isi dokumen masih sesuai: masa berlaku diperpanjang 1 tahun dari hari ini tanpa versi baru. Bila isi berubah, terbitkan versi pengganti lewat Tambah Dokumen.</p>' : '') + '</article>';
}
/** v1.1: tambah 1 tahun kalender ke yyyy-mm-dd (cermin tambahTahun_ di server). */
function tambahSetahun(s) { const t = s.split('-').map(Number), m = new Date(Date.UTC(t[0] + 1, t[1], 0)).getUTCDate(); return (t[0] + 1) + '-' + ('0' + t[1]).slice(-2) + '-' + ('0' + Math.min(t[2], m)).slice(-2); }
Aksi.setujuiDok = (el) => {
  const d = ((S.antrean && S.antrean.perlu_review) || []).concat(S.katalog).filter((x) => x.id === el.dataset.id)[0]; if (!d) return;
  const hari = hariIni(), jt = tambahSetahun(hari);
  bukaForm({
    judul: 'Setujui Dokumen', tombol: 'Setujui & Perpanjang 1 Tahun',
    html: '<p><b>' + esc(d.kode) + '</b><br>' + esc(d.judul) + '</p>' +
      '<div class="meta-daftar">' + barisMeta('Jatuh tempo lama', tglID(d.jatuh_tempo)) + barisMeta('Tanggal disetujui', tglID(hari)) + barisMeta('Berlaku sampai (baru)', '<b>' + tglID(jt) + '</b>') + '</div>' +
      '<div class="catatan catatan-info">' + ic('info', 20) + '<div>Tidak membuat versi baru: berkas PDF, versi, dan penyetuju asli tetap. Persetujuan Anda (<b>' + esc(S.me.nama) + '</b>) tercatat di log akses.</div></div>' +
      '<label class="centang"><input type="checkbox" name="konfirmasi"><span>Saya sudah meninjau isi dokumen ini dan isinya <b>masih sesuai</b> untuk dipakai satu tahun ke depan.</span></label>',
    kirim: async (f) => {
      if (!f.konfirmasi) return { galat: 'Centang pernyataan peninjauan terlebih dahulu.' };
      const r = await Api.panggil('setujuiDokumen', { id: d.id, konfirmasi: true }, { tulis: true, senyap: true }); if (!r.success) return { galat: r.message };
      toast(d.kode + ' disetujui. Berlaku sampai ' + tglID(r.data.jatuh_tempo) + '.', 'sukses');
      muatAwal({ paksa: true }).then(() => { if (S.view === 'antrean') Views.antrean.muat(); });
      return {};
    }
  });
};
Views.antrean = {
  html() {
    const A = S.antrean, me = S.me;
    const kritis = S.katalog.filter((d) => efektif(d).kritis);
    const banner = kritis.length ? '<div class="catatan catatan-kritis tebal">' + ic('awas', 22) + '<div><strong>' + kritis.length + ' DOKUMEN MELEWATI ' + S.konfig.hari_eskalasi + ' HARI</strong> (eskalasi manajemen terkirim)</div></div>' : '';
    const n1 = A ? A.menunggu.length : S.jumlahAntrean, n2 = A ? A.perlu_review.length : '…';
    const tab = (k, l, n) => '<button type="button" role="tab" aria-selected="' + (S.antreanTab === k) + '" class="seg' + (S.antreanTab === k ? ' aktif' : '') + '" data-aksi="tabAntrean" data-arg="' + k + '">' + l + ' (' + n + ')</button>';
    let isi;
    if (!A) isi = rangkaKartu(2);
    else if (S.antreanTab === 'antrian') isi = (A.menunggu.length ? A.menunggu.map(kartuAntrean).join('') : '<div class="kosong">' + ic('cek', 32) + '<p>Tidak ada dokumen yang menunggu konfirmasi.</p></div>');
    else isi = (A.perlu_review.length ? A.perlu_review.map(kartuReview).join('') : '<div class="kosong">' + ic('cek', 32) + '<p>Tidak ada dokumen Perlu Review.</p></div>');
    return '<div class="bingkai"><h1 class="judul-1">Antrean Penerbitan</h1>' + banner +
      '<div class="seg-grup" role="tablist">' + tab('antrian', 'Antrian', n1) + tab('review', 'Perlu Review', n2) + '</div>' +
      (S.antreanTab === 'antrian' ? '<div class="catatan catatan-info kotak-info">' + ic('berkas', 20) + '<div>Tambahkan dokumen dengan <b>mengunggah PDF</b> dari perangkat atau memilih file di folder <b>Antrian/</b>. Section Head, Unit Head, dan Admin dapat <b>menerbitkan langsung</b> sebagai Resmi, atau mendaftarkan dulu lalu menerbitkannya dari daftar di bawah. Setiap terbitan tercatat di log dan dikirim ke email grup Unit Head.</div></div>' +
        (bolehAntrean() ? '<button type="button" class="tbl tbl-utama tbl-blok" data-aksi="daftarkan">' + ic('tambah', 20) + 'Tambah Dokumen (Unggah / dari Antrian/)</button>' : '') : '') +
      '<div id="isi-antrean">' + isi + '</div><div class="catatan catatan-info kotak-info">' + ic('perisaiCek', 20) + '<div>Log audit penerbitan tercatat. Setiap terbit dan tarik mengirim email ke Admin dan grup Unit Head. Persetujuan perpanjangan tercatat di log akses.</div></div></div>';
  },
  segarkan() { const el = $('#app'); if (el && S.view === 'antrean') { const y = window.scrollY; Render.semua(); window.scrollTo(0, y); } },
  async muat() {
    const r = await Api.panggil('antrean', {}, { senyap: true });
    if (r.success) { S.antrean = r.data; S.jumlahAntrean = r.data.menunggu.length; if (S.view === 'antrean') Views.antrean.segarkan(); Render.nav(); }
    else if (S.view === 'antrean') toast(r.message, 'galat');
  }
};
Aksi.tabAntrean = (el) => { S.antreanTab = el.dataset.arg; Views.antrean.segarkan(); };
const antreanItem = (id, versi) => (S.antrean ? S.antrean.menunggu.filter((x) => x.id_dokumen === id && String(x.versi) === String(versi))[0] : null);
Aksi.pratinjauAntre = (el) => {
  Pdf.buka({ judul: 'Pratinjau antrean · versi ' + el.dataset.versi, kunci: 'ant:' + Date.now(), ambil: () => Api.panggil('bukaPdfAntrian', { id_dokumen: el.dataset.id, versi: Number(el.dataset.versi) }, { timeout: 120000 }) });
};

// ---- verifikasi & terbitkan (Unit Head / Admin) ----
const Terbit = { item: null, checksum: '', bukti: null };
/** Isian data persetujuan (dipakai modal Verifikasi & Terbitkan dan Tambah Dokumen > terbitkan langsung). */
function htmlPersetujuan(hari) {
  return bidang('t-nama', 'Nama penyetuju', input('t-nama', 'nama_penyetuju', '', { wajib: true, maks: 120, ph: 'Contoh: Ir. Hendra Saputra, M.T.' })) +
    bidang('t-tgl-s', 'Tanggal persetujuan', input('t-tgl-s', 'tanggal_persetujuan', hari, { tipe: 'date', max: hari, wajib: true })) +
    bidang('t-tgl-b', 'Tanggal berlaku', input('t-tgl-b', 'tanggal_berlaku', hari, { tipe: 'date', wajib: true }), '') +
    bidang('t-masa', 'Masa berlaku (hari, maksimal 365)', input('t-masa', 'masa_berlaku_hari', '365', { tipe: 'number', min: 1, max: 365, wajib: true }), 'Jatuh tempo: <b id="t-jt">-</b>') +
    bidang('t-bukti', 'Lampiran bukti persetujuan (scan/PDF bertanda tangan, maks 5 MB)', '<input id="t-bukti" type="file" accept="application/pdf,image/jpeg,image/png" data-ubah="buktiPilih" class="isian">', '<span id="t-bukti-info">Belum ada berkas.</span>') +
    '<label class="centang"><input type="checkbox" name="konfirmasi"><span>Saya telah membuka dan memverifikasi bahwa isi file sama dengan dokumen yang disetujui, dan bertanggung jawab atas penerbitan ini.</span></label>';
}
const pasangHitungJt = (f) => ['t-tgl-b', 't-masa'].forEach((id) => { const e = $('#' + id, f); if (e) e.addEventListener('input', () => Aksi.hitungJt(f)); });
Aksi.verifikasi = (el) => {
  const x = antreanItem(el.dataset.id, el.dataset.versi); if (!x) return;
  Terbit.item = x; Terbit.checksum = ''; Terbit.bukti = null;
  const hari = hariIni();
  bukaForm({
    judul: 'Verifikasi & Terbitkan', tombol: 'Terbitkan sebagai Resmi',
    html: '<p><b>' + esc(x.kode) + ' · versi ' + esc(x.versi) + '</b><br>' + esc(x.judul) + '</p>' +
      '<div class="kartu langkah"><div class="label">LANGKAH 1 · PERIKSA ISI FILE</div><div id="status-verif" class="petunjuk salah">' + ic('awas', 16) + ' Belum diperiksa. Buka PDF dan cocokkan dengan dokumen yang disetujui.</div>' +
      '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="verifPdf">' + ic('mata', 20) + 'Buka &amp; Periksa PDF</button></div>' +
      '<div class="label langkah-judul">LANGKAH 2 · DATA PERSETUJUAN</div>' + htmlPersetujuan(hari),
    pasang: (f) => { pasangHitungJt(f); Aksi.hitungJt(f); },
    kirim: async (d) => {
      if (!Terbit.checksum) return { galat: 'Periksa isi file terlebih dahulu (Langkah 1).' };
      if (!Terbit.bukti) return { galat: 'Lampiran bukti persetujuan wajib diunggah.' };
      if (!d.konfirmasi) return { galat: 'Centang pernyataan verifikasi terlebih dahulu.' };
      const r = await Api.panggil('terbitkan', { id_dokumen: x.id_dokumen, versi: x.versi, nama_penyetuju: d.nama_penyetuju, tanggal_persetujuan: d.tanggal_persetujuan,
        tanggal_berlaku: d.tanggal_berlaku, masa_berlaku_hari: Number(d.masa_berlaku_hari), bukti: Terbit.bukti, checksum_terverifikasi: Terbit.checksum, konfirmasi: true }, { tulis: true, senyap: true, timeout: 120000 });
      if (!r.success) return { galat: r.message };
      toast(x.kode + ' versi ' + x.versi + ' diterbitkan sebagai Resmi.', 'sukses');
      muatAwal({ paksa: true }).then(() => Views.antrean.muat());
      return {};
    }
  });
};
Aksi.hitungJt = (f) => { const b = $('#t-tgl-b', f).value, m = Number($('#t-masa', f).value); const el = $('#t-jt', f); if (el) el.textContent = (/^\d{4}-\d{2}-\d{2}$/.test(b) && m >= 1) ? tglID(tambahHariTgl(b, m)) : '-'; };
Aksi.verifPdf = () => {
  const x = Terbit.item; if (!x) return;
  Pdf.buka({ judul: 'Periksa: ' + x.kode + ' v' + x.versi, kunci: 'ant:' + Date.now(), ambil: async () => {
    const r = await Api.panggil('bukaPdfAntrian', { id_dokumen: x.id_dokumen, versi: Number(x.versi) }, { timeout: 120000 });
    if (r.success) {
      Terbit.checksum = r.data.checksum;
      const el = $('#status-verif');
      if (el) { el.className = 'petunjuk ' + (r.data.checksum_cocok_pendaftaran ? 'ok' : 'salah'); el.innerHTML = r.data.checksum_cocok_pendaftaran ? ic('cek', 16) + ' File telah dibuka. SHA-256 ' + esc(r.data.checksum.slice(0, 12)) + '… sama dengan saat didaftarkan Admin.' : ic('awas', 16) + ' <b>File BERBEDA dari saat didaftarkan Admin.</b> Jangan terbitkan; minta Admin mendaftarkan ulang.'; }
      if (!r.data.checksum_cocok_pendaftaran) Terbit.checksum = '';
    }
    return r;
  } });
};
Aksi.buktiPilih = (el) => {
  const f = el.files && el.files[0], info = $('#t-bukti-info'); Terbit.bukti = null;
  if (!f) { info.textContent = 'Belum ada berkas.'; return; }
  if (f.size > 5 * 1048576) { info.textContent = 'Ukuran berkas melebihi 5 MB.'; el.value = ''; return; }
  const rd = new FileReader();
  rd.onload = () => { Terbit.bukti = { nama: f.name, mime: f.type, b64: String(rd.result).split(',')[1] || '' }; info.textContent = f.name + ' (' + ukuranTeks(f.size) + ') siap diunggah.'; };
  rd.onerror = () => { info.textContent = 'Berkas gagal dibaca.'; };
  rd.readAsDataURL(f);
};

// ---- tolak / tarik ----
function formAlasan(judul, ket, kirim, tombol) {
  bukaForm({ judul: judul, tombol: tombol, bahaya: true, html: '<p>' + ket + '</p>' + bidang('al', 'Alasan (minimal 10 karakter)', '<textarea id="al" name="alasan" rows="3" maxlength="300" class="isian" required></textarea>'), kirim: kirim });
}
Aksi.tolakAntre = (el) => {
  const x = antreanItem(el.dataset.id, el.dataset.versi); if (!x) return;
  formAlasan('Tolak dari antrean', 'Tolak <b>' + esc(x.kode) + ' versi ' + esc(x.versi) + '</b>? Berkas tidak akan diterbitkan dan Admin perlu mendaftarkan ulang.', async (d) => {
    const r = await Api.panggil('tarik', { id_dokumen: x.id_dokumen, versi: Number(x.versi), alasan: d.alasan, tolak_antrean: true }, { tulis: true, senyap: true });
    if (!r.success) return { galat: r.message };
    toast('Item antrean ditolak.', 'sukses'); muatAwal({ paksa: true }).then(() => Views.antrean.muat()); return {};
  }, 'Tolak');
};
Aksi.tarikDok = (el) => {
  const d = S.katalog.find((x) => x.id === el.dataset.id); if (!d) return;
  formAlasan('Tarik dokumen', 'Tarik <b>' + esc(d.kode) + '</b> dari daftar Resmi? Dokumen langsung hilang dari katalog semua pengguna dan email notifikasi dikirim ke Admin &amp; grup Unit Head.', async (f) => {
    const r = await Api.panggil('tarik', { id_dokumen: d.id, alasan: f.alasan }, { tulis: true, senyap: true });
    if (!r.success) return { galat: r.message };
    toast(d.kode + ' ditarik.', 'sukses'); muatAwal({ paksa: true }).then(() => Views.antrean.muat()); return {};
  }, 'Tarik Dokumen');
};

// ---- Admin: daftarkan file dari Antrian/ ----
const Daftar = { pdf: null };
Aksi.daftarkan = async (el) => {
  Daftar.pdf = null; Terbit.bukti = null;
  setBusy(el, true);
  const r = await Api.panggil('daftarFileAntrian', {}, { senyap: true });
  setBusy(el, false);
  if (!r.success) { toast(r.message, 'galat'); return; }
  const files = r.data.file;
  const daftarKode = S.katalog.map((d) => '<option value="' + esc(d.kode) + '">' + esc(d.judul) + '</option>').join('');
  bukaForm({
    judul: 'Tambah Dokumen', tombol: 'Tambah Dokumen',
    html: (files.length ? '<fieldset class="kelompok"><legend class="label">PILIH FILE PDF DI FOLDER ANTRIAN/</legend>' + files.map((f, i) => '<label class="pilih-file"><input type="radio" name="file_id" value="' + esc(f.file_id) + '"' + (i === 0 ? ' checked' : '') + '><span><b class="mono">' + esc(f.nama) + '</b><br><span class="diam">' + ukuranTeks(f.ukuran) + ' · ' + esc(f.diubah) + '</span></span></label>').join('') + '</fieldset>'
      : '<div class="catatan catatan-info">' + ic('info', 20) + '<div>Tidak ada PDF baru di folder <b>Antrian/</b>. Unggah PDF dari perangkat di bawah, atau letakkan file di Drive lalu buka kembali dialog ini.</div></div>') +
      bidang('d-pdf', 'Unggah PDF dari perangkat (maks ' + (S.konfig.maks_ukuran_pdf_mb || 15) + ' MB)', '<input id="d-pdf" type="file" accept="application/pdf" data-ubah="pdfPilih" class="isian">', '<span id="d-pdf-info">Opsional. Jika diisi, menggantikan pilihan file di atas.</span>') +
      '<datalist id="dl-kode">' + daftarKode + '</datalist>' +
      bidang('d-kode', 'Nomor dokumen', input('d-kode', 'kode', '', { wajib: true, maks: 60, list: 'dl-kode', ph: 'MACO/PRH/23/INK/005' }), '<span id="d-info">Ikuti nomor dokumen resmi. Nomor baru = dokumen baru; nomor yang sudah ada = versi pengganti.</span>') +
      bidang('d-bagian', 'Bagian', '<select id="d-bagian" name="bagian" class="isian">' + pilihan(BAGIAN.map((b) => [b[0], b[1]]), S.bagian !== 'semua' ? S.bagian : 'Road Maintenance') + '</select>', 'Sub-modul tempat dokumen ini tampil di menu Dokumen.') +
      bidang('d-judul', 'Judul dokumen', input('d-judul', 'judul', '', { wajib: true, maks: 200 })) +
      bidang('d-kat', 'Kategori', '<select id="d-kat" name="kategori" class="isian">' + pilihan([['IK', 'IK — Instruksi Kerja'], ['JSA', 'JSA — Job Safety Analysis'], ['Parameter', 'Standard Parameter — Standar Teknis'], ['Materi', 'Materi Pembelajaran']], 'IK') + '</select>') +
      bidang('d-kw', 'Kata kunci pencarian (opsional)', input('d-kw', 'kata_kunci', '', { maks: 200 })) +
      bidang('d-vid', 'Tautan video (opsional, https://)', input('d-vid', 'link_video', '', { tipe: 'url', maks: 500 })) +
      bidang('d-cat', 'Catatan perubahan (wajib untuk versi pengganti)', '<textarea id="d-cat" name="catatan" rows="2" maxlength="500" class="isian"></textarea>') +
      '<label class="centang kotak-langsung"><input type="checkbox" name="langsung" id="d-langsung" data-ubah="langsungUbah"><span><b>Terbitkan langsung sebagai Resmi</b> (tanpa menunggu pihak lain). Tidak dicentang = hanya didaftarkan ke antrean.</span></label>' +
      '<div id="d-terbit" hidden><div class="label langkah-judul">DATA PERSETUJUAN UNTUK PENERBITAN</div>' + htmlPersetujuan(hariIni()) + '</div>',
    pasang: (f) => { pasangHitungJt(f); Aksi.hitungJt(f); $('#d-kode', f).addEventListener('input', () => {
      const d = S.katalog.find((x) => String(x.kode).toUpperCase() === f.querySelector('#d-kode').value.trim().toUpperCase()), info = $('#d-info', f);
      if (d) { $('#d-judul', f).value = d.judul; $('#d-kat', f).value = d.kategori; $('#d-kat', f).disabled = true; $('#d-bagian', f).value = bagianDok(d); $('#d-bagian', f).disabled = true; info.innerHTML = '<b>Versi pengganti:</b> v' + d.versi + ' → v' + (Number(d.versi) + 1); } else { $('#d-kat', f).disabled = false; $('#d-bagian', f).disabled = false; info.textContent = 'Nomor baru = dokumen baru.'; }
    });
    if (el && el.dataset && el.dataset.kode) { const k = $('#d-kode', f); k.value = el.dataset.kode; k.dispatchEvent(new Event('input')); const c = $('#d-cat', f); if (c) setTimeout(() => c.focus({ preventScroll: false }), 80); }   // v1.4: dari tombol Perbarui di Dashboard
    },
    kirim: async (d, f) => {
      if (!d.file_id && !Daftar.pdf) return { galat: 'Pilih file PDF dari daftar atau unggah dari perangkat.' };
      d.kategori = $('#d-kat', f).value;
      d.bagian = $('#d-bagian', f).value;
      if (Daftar.pdf) { d.pdf = Daftar.pdf; delete d.file_id; }
      const langsung = !!d.langsung;
      if (langsung) {   // periksa dulu agar tidak berhenti separuh jalan setelah mendaftar
        if (!d.nama_penyetuju || d.nama_penyetuju.trim().length < 3) return { galat: 'Isi nama penyetuju untuk penerbitan langsung.' };
        if (!Terbit.bukti) return { galat: 'Unggah lampiran bukti persetujuan untuk penerbitan langsung.' };
        if (!d.konfirmasi) return { galat: 'Centang pernyataan verifikasi terlebih dahulu.' };
      }
      const r = await Api.panggil('daftarkanDokumen', { file_id: d.file_id, pdf: d.pdf, kode: d.kode, judul: d.judul, kategori: d.kategori, bagian: d.bagian, kata_kunci: d.kata_kunci, link_video: d.link_video, catatan: d.catatan }, { tulis: true, senyap: true, timeout: 120000 });
      if (!r.success) return { galat: r.message };
      if (!langsung) { toast('Terdaftar sebagai versi ' + r.data.versi + '. Menunggu verifikasi & penerbitan.', 'sukses'); muatAwal({ paksa: true }).then(() => { Views.antrean.muat(); if (S.view === 'dashboard') Views.dashboard.muat(); }); return {}; }
      const t = await Api.panggil('terbitkan', { id_dokumen: r.data.id_dokumen, versi: r.data.versi, nama_penyetuju: d.nama_penyetuju, tanggal_persetujuan: d.tanggal_persetujuan, tanggal_berlaku: d.tanggal_berlaku, masa_berlaku_hari: Number(d.masa_berlaku_hari), bukti: Terbit.bukti, checksum_terverifikasi: r.data.checksum, konfirmasi: true }, { tulis: true, senyap: true, timeout: 120000 });
      await muatAwal({ paksa: true }); Views.antrean.muat(); if (S.view === 'dashboard') Views.dashboard.muat();
      if (!t.success) { toast('Dokumen terdaftar (v' + r.data.versi + ') tetapi BELUM terbit: ' + t.message + ' Selesaikan lewat Antrian > Verifikasi & Terbitkan.', 'galat'); return {}; }
      toast(d.kode.toUpperCase() + ' versi ' + r.data.versi + ' diterbitkan sebagai Resmi.', 'sukses'); return {};
    }
  });
};
Aksi.langsungUbah = (el) => { const b = $('#d-terbit'); if (b) b.hidden = !el.checked; };

Aksi.pdfPilih = (el) => {
  const f = el.files && el.files[0], info = $('#d-pdf-info'); Daftar.pdf = null;
  if (!f) { info.textContent = 'Opsional. Jika diisi, menggantikan pilihan file di atas.'; return; }
  const maks = (S.konfig.maks_ukuran_pdf_mb || 15) * 1048576;
  if (f.type !== 'application/pdf' && !/\.pdf$/i.test(f.name)) { info.textContent = 'Berkas harus PDF.'; el.value = ''; return; }
  if (f.size > maks) { info.textContent = 'Ukuran ' + ukuranTeks(f.size) + ' melebihi batas ' + (S.konfig.maks_ukuran_pdf_mb || 15) + ' MB.'; el.value = ''; return; }
  info.textContent = 'Membaca ' + f.name + '…';
  const rd = new FileReader();
  rd.onload = () => { Daftar.pdf = { nama: f.name, b64: String(rd.result).split(',')[1] || '' }; info.textContent = f.name + ' (' + ukuranTeks(f.size) + ') siap diunggah. Menggantikan pilihan file di atas.'; };
  rd.onerror = () => { info.textContent = 'Berkas gagal dibaca.'; };
  rd.readAsDataURL(f);
};

// ============================================================================
//  DASHBOARD (v1.4; v1.6 tanpa kartu Akun & Sistem) — Group Leader, Unit Head, Admin (halaman awal mereka); Operator mendarat di Katalog.
//  Semua angka dari aksi "dashboard" (satu panggilan). Status selalu ditulis sebagai teks.
// ============================================================================
/** v1.7: sapaan menurut jam perangkat (WIB/WITA/WIT mengikuti perangkat). */
function sapaan() { const j = new Date().getHours(); return j < 11 ? 'Selamat pagi' : j < 15 ? 'Selamat siang' : j < 18 ? 'Selamat sore' : 'Selamat malam'; }
function beranda() { return bolehDashboard() ? 'dashboard' : 'katalog'; }
function pergiBeranda() { const b = beranda(); Nav.go(b, {}, { reset: true }); if (b === 'dashboard') Views.dashboard.muat(); }

/** Kalimat temuan utama, dibentuk dari angka (bukan teks tetap). */
function temuanDash(D) {
  const a = D.angka, n = a.berlaku_total, p = D.prioritas[0];
  const mulai = p ? ' Mulai dari ' + p.kode + (p.dibuka_30 ? ': paling mendesak menurut hari terlambat dan seberapa sering dibuka.' : ': paling lama terlambat.') : '';
  if (!n) return { kls: 'info', ikon: 'info', judul: 'Belum ada dokumen yang diterbitkan', isi: 'Tambahkan dokumen dari menu Antrean.' };
  // v1.2: semua dokumen yang lewat masa berlaku (Kritis + Perlu Review) disebut "perlu dilakukan review kembali"
  const lewat = a.kritis + a.review, judulLewat = lewat + ' dari ' + n + ' dokumen perlu dilakukan review kembali';
  if (a.kritis) return { kls: 'kritis', ikon: 'awas', judul: judulLewat, isi: (a.review ? a.kritis + ' di antaranya kritis (lewat lebih dari ' + D.hari_eskalasi + ' hari).' : '') + mulai };
  if (a.review) return { kls: 'review', ikon: 'jam', judul: judulLewat, isi: 'Lewat masa berlaku, belum mencapai ' + D.hari_eskalasi + ' hari.' + mulai };
  if (a.jatuh_tempo) return { kls: 'review', ikon: 'jam', judul: a.jatuh_tempo + ' dokumen jatuh tempo dalam ' + D.hari_pengingat + ' hari', isi: 'Siapkan versi pengganti sebelum lewat masa berlaku.' };
  return { kls: 'ok', ikon: 'cek', judul: 'Semua ' + n + ' dokumen berlaku', isi: 'Tidak ada dokumen yang lewat masa berlaku.' };
}
function batangKat(nama, k) {
  const tot = k.resmi + k.review + k.kritis + k.menunggu;
  const bagian = [['resmi', 'resmi'], ['review', 'perlu review'], ['kritis', 'kritis'], ['menunggu', 'menunggu']].filter((x) => k[x[0]]);
  const ket = tot ? bagian.map((x) => k[x[0]] + ' ' + x[1]).join(' · ') : 'belum ada dokumen';
  const seg = tot ? bagian.map((x) => '<i class="rk-s-' + x[0] + '" data-lebar="' + (100 * k[x[0]] / tot).toFixed(2) + '"></i>').join('') : '';   // CSP melarang atribut style: lebar dipasang lewat JS (pasang)
  return '<div><div class="baris-antara"><span><b>' + esc(labelKat(nama)) + '</b>' + (tot ? ' · ' + tot + ' dokumen' : '') + '</span><span>' + esc(ket) + '</span></div><div class="rk-bar" role="img" aria-label="' + esc(labelKat(nama) + ': ' + ket) + '">' + seg + '</div></div>';
}
function barisPrioritas(x, i) {
  const kritis = x.status.indexOf('Kritis') > 0;
  return '<div class="rk-baris"><span class="rk-urut' + (kritis ? ' merah' : ' amber') + '" aria-hidden="true">' + (i + 1) + '</span><button type="button" class="rk-tautan" data-aksi="buka" data-arg="' + esc(x.id) + '"><span class="kode">' + esc(x.kode) + '</span><span class="judul">' + esc(x.judul) + '</span></button>' +
    '<div class="angka"><b class="' + (kritis ? '' : 'amber') + '">' + esc(x.hari_terlambat) + ' hari</b><small>' + (kritis ? 'Kritis' : 'Perlu Review') + ' · dibuka ' + esc(x.dibuka_30) + '× / 30 hr</small></div>' +
    (bolehAntrean() ? '<button type="button" class="tbl ' + (i === 0 ? 'tbl-utama' : 'tbl-sekunder') + ' tbl-kecil" data-aksi="daftarkan" data-kode="' + esc(x.kode) + '">Perbarui</button>' : '<span></span>') + '</div>';   // Group Leader: lihat saja
}
/** v1.5: pengganti kerangka bila data Dashboard gagal dimuat. "Aksi tidak dikenal" = backend belum v1.4 (aksi dashboard belum ada). */
function kartuGalatDash(g) {
  let judul, isi;
  if (g.kode === 'AKSI') {
    judul = 'Server belum mendukung Dashboard';
    isi = 'Aplikasi di perangkat ini versi ' + VERSI_KLIEN + ', sedangkan server masih versi ' + (S.v || 'lama') + '. Admin perlu memperbarui backend ke v1.4 atau lebih baru: ganti Kode.gs dan Dokumen.gs, lalu Deploy → Kelola deployment → Versi baru. Menu lain tetap bisa dipakai.';
  } else if (g.kode === 'JARINGAN') {
    judul = 'Tidak dapat terhubung ke server'; isi = g.pesan || 'Periksa sinyal lalu coba lagi.';
  } else if (g.kode === 'KONFIG') {
    judul = 'Alamat server belum diisi'; isi = g.pesan || 'Isi GAS_URL pada js/config.js.';
  } else {
    judul = 'Dashboard gagal dimuat'; isi = g.pesan || 'Coba lagi beberapa saat lagi.';
  }
  return '<div class="rk-temuan rk-review" role="alert">' + ic('awas', 26) + '<div><h2>' + esc(judul) + '</h2><p>' + esc(isi) + '</p>' +
    '<div class="aksi-baris rk-galat-aksi"><button type="button" class="tbl tbl-utama tbl-kecil" data-aksi="segarkanDash">' + ic('segarkan', 18) + 'Coba lagi</button>' +
    '<button type="button" class="tbl tbl-sekunder tbl-kecil" data-aksi="nav" data-arg="katalog">' + ic('buku', 18) + 'Buka Dokumen</button></div></div></div>';
}

Views.dashboard = {
  html() {
    const D = S.dash;
    const kepala = '<div class="rk-kepala"><div>' + (S.me ? '<div class="rk-sapa">' + esc(sapaan()) + ', ' + esc(/\d{5,}$/.test(String(S.me.nama)) ? String(S.me.nama) : String(S.me.nama).split(' ')[0]) + '</div>' : '') + '<h1 class="judul-1">Dashboard</h1><p class="teks-lembut">' + (D ? 'Kondisi dokumen per ' + esc(waktuID(D.waktu)) : (S.dashGalat ? 'Data belum tersedia' : 'Memuat data…')) + '</p></div>' +
      '<button type="button" class="tbl tbl-sekunder tbl-kecil" data-aksi="segarkanDash">' + ic('segarkan', 18) + 'Segarkan</button></div>';
    if (!D) return '<div class="bingkai">' + kepala + (S.dashGalat ? kartuGalatDash(S.dashGalat) : rangkaKartu(3)) + '</div>';
    const a = D.angka, t = temuanDash(D);
    const petakD = (judul, n, kls, sub, ikon) => '<div class="petak ' + kls + '"><div class="petak-kepala"><span class="petak-judul">' + judul + '</span><span class="petak-ikon">' + ic(ikon, 18) + '</span></div><div class="petak-angka">' + n + '</div><div class="petak-sub">' + sub + '</div></div>';
    let h = '<div class="bingkai">' + kepala +
      '<div class="rk-temuan rk-' + t.kls + '" role="status">' + ic(t.ikon, 26) + '<div><h2>' + esc(t.judul) + '</h2>' + (t.isi ? '<p>' + esc(t.isi) + '</p>' : '') + '</div></div>' +
      '<div class="rk-angka">' + petakD('Resmi', a.resmi, 'hijau', 'berlaku', 'cek') + petakD('Jatuh tempo ≤' + D.hari_pengingat + ' hari', a.jatuh_tempo, 'biru', 'perlu disiapkan', 'jam') +
      petakD('Perlu Review', a.review, 'amber', '1–' + D.hari_eskalasi + ' hari terlambat', 'pasir') + petakD('Kritis', a.kritis, 'merah', '>' + D.hari_eskalasi + ' hari, eskalasi terkirim', 'awas') + petakD('Menunggu terbit', a.menunggu, 'abu', 'di Antrean', 'berkas') + '</div>' +
      '<div class="rk-dua"><section class="kartu"><div class="baris-antara"><h2 class="judul-2">Tindakan prioritas</h2><span class="teks-lembut kecil">urut: hari terlambat × dibuka</span></div>' +
      (D.prioritas.length ? D.prioritas.map(barisPrioritas).join('') + (D.jumlah_prioritas > D.prioritas.length ? '<p class="kecil teks-lembut">…dan ' + (D.jumlah_prioritas - D.prioritas.length) + ' dokumen lain. Lihat menu Antrean → Perlu Review.</p>' : '')
        : '<div class="kosong">' + ic('cek', 32) + '<p>Tidak ada dokumen yang lewat masa berlaku.</p></div>') +
      (D.log_sejak ? '<p class="kecil teks-lembut">Hitungan "dibuka" dari log akses sejak ' + esc(waktuID(D.log_sejak)) + '.</p>' : '') + '</section>' +
      '<section class="kartu"><h2 class="judul-2">Status per kategori</h2><div class="rk-kat">' +
      Object.keys(D.per_kategori).map((k) => batangKat(k, D.per_kategori[k])).join('') + '</div>' +
      '<div class="rk-legenda kecil teks-lembut"><span><i class="rk-s-resmi"></i>Resmi</span><span><i class="rk-s-review"></i>Perlu Review</span><span><i class="rk-s-kritis"></i>Kritis</span><span><i class="rk-s-menunggu"></i>Menunggu</span></div></section></div>';
    return h + '</div>';
  },
  pasang() { $$('.rk-bar i[data-lebar]').forEach((i) => { i.style.width = i.dataset.lebar + '%'; }); },
  segarkan() { if (S.view === 'dashboard') { const y = window.scrollY; Render.semua(); window.scrollTo(0, y); } },
  async muat() {
    const r = await Api.panggil('dashboard', {}, { senyap: true });
    if (r.success) { S.dash = r.data; S.dashGalat = null; Views.dashboard.segarkan(); return r; }
    if (r.kode === 'SESI') { Api._galatGlobal(r); return r; }
    if (S.dash) { if (S.view === 'dashboard') toast(r.message, 'galat'); return r; }   // data lama tetap tampil, cukup beri tahu
    S.dashGalat = { kode: r.kode, pesan: r.message }; Views.dashboard.segarkan();   // v1.5: jangan biarkan kerangka menggantung
    return r;
  }
};
Aksi.segarkanDash = async (el) => { setBusy(el, true); const r = await Views.dashboard.muat(); setBusy(el, false); if (r && r.success) toast('Dashboard diperbarui.', 'sukses'); };

// ============================================================================
//  KELOLA (Admin)
// ============================================================================
const K = { akun: null, cariAkun: '', log: { baris: [], total: 0, offset: 0, aksi: '', q: '' }, crm: null, cariCrm: '', notif: null, konfig: null };
const TAB_KELOLA = [['akun', 'Akun'], ['log', 'Log'], ['notif', 'Notifikasi'], ['crm', 'CRM'], ['konfig', 'Konfigurasi']];
Views.kelola = {
  html() {
    return '<div class="bingkai lebar"><h1 class="judul-1">Pengaturan</h1><div class="cip-baris gulir" role="tablist">' +
      TAB_KELOLA.map((t) => '<button type="button" role="tab" class="cip' + (S.kelolaTab === t[0] ? ' aktif' : '') + '" aria-selected="' + (S.kelolaTab === t[0]) + '" data-aksi="tabKelola" data-arg="' + t[0] + '">' + t[1] + '</button>').join('') + '</div>' +
      '<div id="kelola-isi">' + Views.kelola.isi() + '</div></div>';
  },
  isi() { const f = Kelola[S.kelolaTab]; return f ? f() : ''; },
  segarkan() { const el = $('#kelola-isi'); if (el && S.view === 'kelola') el.innerHTML = Views.kelola.isi(); },
  async muat(paksa) {
    const t = S.kelolaTab;
    const peta = { akun: ['akunDaftar', 'akun'], notif: ['notifStatus', 'notif'], konfig: ['konfigAmbil', 'konfig'] };
    let r;
    if (peta[t] && (paksa || !K[peta[t][1]])) { r = await Api.panggil(peta[t][0], {}, { senyap: true }); if (r.success) K[peta[t][1]] = r.data; else toast(r.message, 'galat'); }
    else if (t === 'log' && (paksa || !K.log.baris.length)) await Kelola.muatLog(true);
    else if (t === 'crm' && (paksa || !K.crm)) { r = await Api.panggil('crmDaftar', { q: K.cariCrm }, { senyap: true }); if (r.success) K.crm = r.data; else toast(r.message, 'galat'); }
    Views.kelola.segarkan();
  }
};
Aksi.tabKelola = (el) => { S.kelolaTab = el.dataset.arg; Render.semua(); Views.kelola.muat(); };
const memuat = '<div class="kartu rangka-kartu"><div class="rangka r1"></div><div class="rangka r2"></div><div class="rangka r3"></div></div>';
const Kelola = {};

// ---------------------------------------------------------------- AKUN
function lencanaAkun(s) { const k = { Aktif: 'st-resmi', Terkunci: 'st-kritis', 'Wajib Ganti Password': 'st-review', Nonaktif: 'st-arsip' }[s] || 'st-arsip'; return '<span class="lencana ' + k + '">' + esc(s) + '</span>'; }
/** v1.1: peran akun. Nilai 'Pengguna' disimpan apa adanya (data lama), ditampilkan sebagai Operator. */
const PILIHAN_PERAN = [['Pengguna', 'Operator (baca dokumen)'], ['Group Leader', 'Group Leader (+ Dashboard)'], ['Section Head', 'Section Head (+ Antrean: terbit, setujui, tarik)'], ['Unit Head', 'Unit Head (+ Antrean: terbit, setujui, tarik)'], ['Admin', 'Admin (semua)']];
const labelPeran = (p) => p === 'Pengguna' ? 'Operator' : p === 'SHE' ? 'SHE (dihapus)' : p;
const kelasPeran = (p) => p === 'Admin' ? 'st-arsip' : p === 'Unit Head' ? 'kat-materi' : p === 'Section Head' ? 'kat-ik' : p === 'Group Leader' ? 'kat-param' : 'st-menunggu';
Kelola.akun = () => {
  const A = K.akun; if (!A) return memuat;
  const q = norm(K.cariAkun);
  const l = A.daftar.filter((u) => !q || norm(u.nama + ' ' + u.nik + ' ' + u.username + ' ' + u.jabatan).indexOf(q) >= 0);
  const r = A.ringkasan;
  return '<div class="petak-grup">' + petak('Total akun', r.total, '', 'operator & staf') + petak('Aktif', r.aktif, 'hijau', 'dapat masuk') + petak('Terkunci', r.terkunci, r.terkunci ? 'merah' : '', 'perlu verifikasi fisik') + petak('Wajib ganti password', r.wajib_ganti, r.wajib_ganti ? 'amber' : '', 'belum aktivasi') + '</div>' +
    '<div class="aksi-baris"><button type="button" class="tbl tbl-utama" data-aksi="akunBaru">' + ic('tambah', 20) + 'Tambah Akun</button><button type="button" class="tbl tbl-sekunder" data-aksi="impor">' + ic('daftar', 20) + 'Impor Roster (F10)</button></div>' +
    '<div class="cari"><label class="sr-only" for="cari-akun">Cari akun</label>' + ic('cari', 20) + '<input id="cari-akun" type="search" value="' + esc(K.cariAkun) + '" placeholder="Cari nama, NIK, jabatan…" autocomplete="off" data-input="cariAkun"></div>' +
    '<div class="grid-kartu" id="daftar-akun">' + Kelola.barisAkun(l) + '</div><p class="kaki-kecil">Menampilkan ' + l.length + ' dari ' + A.daftar.length + ' akun.</p>';
};
Kelola.barisAkun = (l) => l.length ? l.map((u) => '<article class="kartu kartu-akun"><div class="baris-antara"><h3 class="kartu-judul">' + esc(u.nama) + '</h3>' + lencanaAkun(u.status) + '</div>' +
  '<div class="meta">NIK: <b>' + esc(u.nik || '-') + '</b> · <span class="mono">' + esc(u.username) + '</span></div><div class="meta">' + esc(u.jabatan || '-') + (u.lokasi ? ' · ' + esc(u.lokasi) : '') + (u.shift ? ' · ' + esc(u.shift) : '') + '</div>' +
  '<div class="baris-antara"><span class="lencana ' + kelasPeran(u.peran) + '">' + esc(labelPeran(u.peran)) + '</span><button type="button" class="tbl tbl-sekunder" data-aksi="kelolaAkun" data-id="' + esc(u.id) + '">' + ic('atur', 18) + 'Kelola</button></div></article>').join('') : '<div class="kosong"><p>Tidak ada akun yang cocok.</p></div>';
Aksi.cariAkun = (el) => { K.cariAkun = el.value; clearTimeout(_tCari); _tCari = setTimeout(() => { const q = norm(K.cariAkun); const d = $('#daftar-akun'); if (d) d.innerHTML = Kelola.barisAkun(K.akun.daftar.filter((u) => !q || norm(u.nama + ' ' + u.nik + ' ' + u.username + ' ' + u.jabatan).indexOf(q) >= 0)); }, 150); };

function tampilKredensial(daftar, judul) {
  const teks = daftar.map((k) => k.nama + ' | ' + (k.nik || '-') + ' | ' + k.username + ' | ' + k.password).join('\n');
  const slip = daftar.map((k) => '<div class="slip"><div class="slip-kop">' + esc(S.konfig.instansi || 'HaulDocs') + '<br><b>SLIP KREDENSIAL — RAHASIA</b></div><div class="slip-nama">' + esc(k.nama) + '</div><div class="meta">NIK: ' + esc(k.nik || '-') + (k.jabatan ? ' · ' + esc(k.jabatan) : '') + (k.lokasi ? ' · ' + esc(k.lokasi) : '') + (k.shift ? ' · ' + esc(k.shift) : '') + '</div>' +
    '<div class="slip-baris"><span>Username</span><b class="mono">' + esc(k.username) + '</b></div><div class="slip-baris"><span>Kata sandi sementara</span><b class="mono besar">' + esc(k.password) + '</b></div><div class="slip-kaki">Berlaku sekali. Wajib diganti saat masuk pertama. Jangan dibagikan atau difoto.</div></div>').join('');
  const m = Modal.buka({ judul: judul || 'Kredensial Awal', tahan: true, isi: '<div class="catatan catatan-kritis">' + ic('awas', 22) + '<div><strong>Tampil sekali ini saja.</strong> Serahkan <b>langsung satu per satu</b> (tatap muka/slip cetak). <b>Dilarang</b> mengirim lewat grup WhatsApp/Telegram. Setelah dialog ditutup, kata sandi tidak dapat dilihat lagi.</div></div>' +
    '<div class="aksi-baris"><button type="button" class="tbl tbl-utama" data-aksi="cetakSlip">' + ic('cetak', 20) + 'Cetak Slip</button><button type="button" class="tbl tbl-sekunder" data-aksi="salinKred">' + ic('salin', 20) + 'Salin</button></div><div class="slip-grup" id="slip-grup">' + slip + '</div>' +
    '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="tutupKred">Saya sudah menyerahkan — Tutup</button>' });
  m._teks = teks;
}
Aksi.cetakSlip = () => { document.body.classList.add('cetak-slip'); try { window.print(); } catch (e) { toast('Cetak tidak tersedia di perangkat ini. Gunakan Salin.', 'galat'); } setTimeout(() => document.body.classList.remove('cetak-slip'), 500); };
Aksi.salinKred = async () => { const m = Modal.tumpuk[Modal.tumpuk.length - 1]; toast(m && await salinTeks(m._teks) ? 'Kredensial disalin. Hapus dari papan klip setelah dipakai.' : 'Salin gagal. Gunakan Cetak Slip.', 'info'); };
Aksi.tutupKred = () => { const m = Modal.tumpuk[Modal.tumpuk.length - 1]; if (m) { m._teks = ''; $('#slip-grup', m.el).innerHTML = ''; Modal.tutup(m); } };

Aksi.akunBaru = () => bukaForm({
  judul: 'Tambah Akun', tombol: 'Buat Akun',
  html: bidang('a-nama', 'Nama lengkap', input('a-nama', 'nama', '', { wajib: true, maks: 80 })) + bidang('a-nik', 'NIK tambang', input('a-nik', 'nik', '', { wajib: true, maks: 30, ph: 'OP-1234' }), 'Dipakai sebagai username bila kolom username dikosongkan.') +
    bidang('a-user', 'Username (opsional)', input('a-user', 'username', '', { maks: 40 })) + bidang('a-jab', 'Jabatan', input('a-jab', 'jabatan', '', { maks: 80 })) + bidang('a-lok', 'Lokasi / Pit', input('a-lok', 'lokasi', '', { maks: 60 })) +
    bidang('a-shift', 'Shift', input('a-shift', 'shift', '', { maks: 30 })) + bidang('a-peran', 'Peran', '<select id="a-peran" name="peran" class="isian">' + pilihan(PILIHAN_PERAN, 'Pengguna') + '</select>'),
  kirim: async (d) => {
    const r = await Api.panggil('akunBuat', d, { tulis: true, senyap: true }); if (!r.success) return { galat: r.message };
    tampilKredensial([{ nama: r.data.nama, nik: d.nik, jabatan: d.jabatan, lokasi: d.lokasi, shift: d.shift, username: r.data.username, password: r.data.password }], 'Akun dibuat'); Views.kelola.muat(true); return {};
  }
});

Aksi.kelolaAkun = (el) => {
  const u = K.akun.daftar.filter((x) => x.id === el.dataset.id)[0]; if (!u) return;
  const diri = u.id === S.me.id;
  const m = Modal.buka({ judul: u.nama, isi: '<div class="baris-antara">' + lencanaAkun(u.status) + '<span class="lencana ' + kelasPeran(u.peran) + '">' + esc(labelPeran(u.peran)) + '</span></div><p class="meta">NIK: ' + esc(u.nik || '-') + ' · <span class="mono">' + esc(u.username) + '</span><br>' + esc(u.jabatan || '') + '<br>Sesi aktif: ' + u.sesi_aktif + ' · gagal login: ' + u.percobaan_gagal + '</p>' +
    (diri ? '<div class="catatan catatan-info">' + ic('info', 20) + '<div>Ini akun Anda sendiri. Gunakan menu Akun untuk mengganti kata sandi.</div></div>' : '<div class="aksi-kolom">' +
      '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="resetAkun" data-id="' + esc(u.id) + '">' + ic('segarkan', 20) + 'Reset Kata Sandi</button>' +
      (u.status === 'Terkunci' ? '<button type="button" class="tbl tbl-utama tbl-blok" data-aksi="statusAkun" data-id="' + esc(u.id) + '" data-st="buka_kunci">' + ic('kunciBuka', 20) + 'Buka Kunci</button>' : '') +
      (u.sesi_aktif ? '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="statusAkun" data-id="' + esc(u.id) + '" data-st="cabut_sesi">Cabut ' + u.sesi_aktif + ' Sesi Aktif</button>' : '') +
      (u.status === 'Nonaktif' ? '<button type="button" class="tbl tbl-utama tbl-blok" data-aksi="statusAkun" data-id="' + esc(u.id) + '" data-st="aktif">Aktifkan Kembali</button>' : '<button type="button" class="tbl tbl-bahaya tbl-blok" data-aksi="statusAkun" data-id="' + esc(u.id) + '" data-st="nonaktif">Nonaktifkan Akun</button>') +
      '<div class="bidang"><label for="peran-baru"><span>Ubah peran</span></label><div class="baris-rapat"><select id="peran-baru" class="isian">' + pilihan(PILIHAN_PERAN, u.peran) + '</select><button type="button" class="tbl tbl-sekunder" data-aksi="ubahPeran" data-id="' + esc(u.id) + '">Terapkan</button></div></div></div>') });
  m.el.dataset.akun = u.id;
};
Aksi.statusAkun = async (el) => {
  const nama = (K.akun.daftar.filter((x) => x.id === el.dataset.id)[0] || {}).nama || 'akun';
  if (el.dataset.st === 'nonaktif' && !confirm('Nonaktifkan ' + nama + '? Semua sesi aktifnya dicabut.')) return;
  setBusy(el, true);
  const r = await Api.panggil('akunStatus', { id: el.dataset.id, aksi: el.dataset.st }, { tulis: true, senyap: true });
  setBusy(el, false);
  if (!r.success) { toast(r.message, 'galat'); return; }
  if (r.data && r.data.token) Sesi.simpan(r.data.token, r.data.exp, S.me);        // mencabut sesi sendiri -> token pengganti
  toast('Perubahan akun tersimpan.', 'sukses'); Modal.tutupSemua(); Views.kelola.muat(true);
};
Aksi.ubahPeran = async (el) => {
  const peran = $('#peran-baru').value; setBusy(el, true);
  const r = await Api.panggil('akunPeran', { id: el.dataset.id, peran: peran }, { tulis: true, senyap: true });
  setBusy(el, false);
  if (!r.success) { toast(r.message, 'galat'); return; }
  toast('Peran diubah; sesi lama pengguna dicabut.', 'sukses'); Modal.tutupSemua(); Views.kelola.muat(true);
};
Aksi.resetAkun = (el) => {
  const u = K.akun.daftar.filter((x) => x.id === el.dataset.id)[0]; if (!u) return;
  bukaForm({
    judul: 'Reset Kata Sandi', bahaya: true, tombol: 'Reset & Buat Kata Sandi Baru',
    html: '<p>Akun: <b>' + esc(u.nama) + '</b> (<span class="mono">' + esc(u.username) + '</span>)<br>Kata sandi acak baru dibuat, <b>semua sesi aktif dicabut</b>, dan pengguna wajib menggantinya saat masuk.</p>',
    kirim: async (d) => {
      const r = await Api.panggil('akunReset', { id: u.id, alasan: d.alasan, verifikasi: !!d.verifikasi }, { tulis: true, senyap: true }); if (!r.success) return { galat: r.message };
      Modal.tutupSemua(); tampilKredensial([{ nama: r.data.nama, nik: u.nik, jabatan: u.jabatan, lokasi: u.lokasi, shift: u.shift, username: r.data.username, password: r.data.password }], 'Kata sandi direset (' + r.data.sesi_dicabut + ' sesi dicabut)'); Views.kelola.muat(true); return { tahan: true };
    }
  });
};

// ---- impor roster (F10): pindai dulu, impor per 40 baris ----
Aksi.impor = () => {
  bukaForm({
    judul: 'Impor Massal Roster (F10)', tombol: 'Impor Sekarang',
    html: '<div class="catatan catatan-info">' + ic('info', 20) + '<div>Tempel dari Excel/CSV. Kolom: <b>NIK, Nama, Jabatan, Lokasi, Shift</b> (opsional: Peran=Pengguna, WA, Email). Impor ulang aman (tidak ada baris ganda). Peran, status, dan kata sandi akun yang sudah ada <b>tidak pernah ditimpa</b>.</div></div>' +
      bidang('i-teks', 'Data roster', '<textarea id="i-teks" name="teks" rows="8" class="isian mono" placeholder="OP-1001;Budi Santoso;Operator Grader;Pit Utara;Shift 1" spellcheck="false"></textarea>') +
      '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="pindaiRoster">' + ic('cari', 20) + 'Pindai dulu (tanpa menulis)</button><div id="hasil-pindai" class="hasil-pindai" aria-live="polite"></div>',
    kirim: async (d) => {
      const baris = d.teks.split(/\r?\n/).map((x) => x.trim()).filter(Boolean); if (!baris.length) return { galat: 'Tempel data roster terlebih dahulu.' };
      if (!$('#hasil-pindai').dataset.sudah) return { galat: 'Jalankan pindai terlebih dahulu untuk melihat dampaknya.' };
      const kred = []; let baru = 0, ubah = 0; const galatSemua = [];
      for (let i = 0; i < baris.length; i += 40) {
        const potong = baris.slice(i, i + 40).join('\n');
        const r = await Api.panggil('akunImpor', { teks: potong, dry_run: false }, { tulis: true, senyap: true, timeout: 120000 });
        if (!r.success) { galatSemua.push(r.message); break; }
        baru += r.data.dimasukkan; ubah += r.data.diperbarui; (r.data.kredensial || []).forEach((k) => kred.push(k)); r.data.galat.forEach((g) => galatSemua.push((g.nik || 'baris ' + g.baris) + ': ' + g.pesan));
        $('#hasil-pindai').textContent = 'Memproses… ' + Math.min(i + 40, baris.length) + '/' + baris.length;
      }
      Views.kelola.muat(true); Modal.tutupSemua();
      if (kred.length) tampilKredensial(kred, 'Impor selesai: ' + baru + ' akun baru, ' + ubah + ' diperbarui'); else toast('Impor selesai: ' + baru + ' baru, ' + ubah + ' diperbarui.', 'sukses');
      if (galatSemua.length) setTimeout(() => toast(galatSemua.length + ' baris dilewati: ' + galatSemua[0], 'galat'), 400);
      return { tahan: true };
    }
  });
};
Aksi.pindaiRoster = async (el) => {
  const t = $('#i-teks').value; if (!t.trim()) { toast('Tempel data roster terlebih dahulu.', 'galat'); return; }
  setBusy(el, true); const r = await Api.panggil('akunImpor', { teks: t, dry_run: true }, { senyap: true, timeout: 90000 }); setBusy(el, false);
  const h = $('#hasil-pindai'); if (!r.success) { h.textContent = r.message; return; }
  const d = r.data; h.dataset.sudah = '1';
  h.innerHTML = '<div class="petak-grup">' + petak('Akun baru', d.dimasukkan, 'hijau') + petak('Diperbarui', d.diperbarui) + petak('Dilewati', d.dilewati) + petak('Galat', d.galat.length, d.galat.length ? 'merah' : '') + '</div>' +
    (d.galat.length ? '<ul class="daftar-galat">' + d.galat.slice(0, 8).map((g) => '<li><b>' + esc(g.nik || 'Baris ' + g.baris) + '</b>: ' + esc(g.pesan) + '</li>').join('') + (d.galat.length > 8 ? '<li>…dan ' + (d.galat.length - 8) + ' lainnya</li>' : '') + '</ul>' : '');
};

// ---------------------------------------------------------------- LOG
Kelola.muatLog = async (baru) => {
  const L = K.log; if (baru) { L.offset = 0; L.baris = []; }
  const r = await Api.panggil('logAkses', { offset: L.offset, limit: 40, aksi: L.aksi, q: L.q }, { senyap: true });
  if (!r.success) { toast(r.message, 'galat'); return; }
  L.baris = L.baris.concat(r.data.baris); L.total = r.data.total; L.offset = L.baris.length; L.dimuat = true;
  Views.kelola.segarkan();
};
const AKSI_LOG = [['', 'Semua aksi'], ['login', 'login'], ['login_gagal', 'login_gagal'], ['akun_terkunci', 'akun_terkunci'], ['buka_pdf', 'buka_pdf'], ['lihat_dokumen', 'lihat_dokumen'], ['terbit', 'terbit'], ['tarik', 'tarik'], ['daftarkan_antrean', 'daftarkan_antrean'], ['reset_password', 'reset_password'], ['buat_akun', 'buat_akun'], ['impor_roster', 'impor_roster'], ['ubah_konfigurasi', 'ubah_konfigurasi'], ['akses_ditolak', 'akses_ditolak']];
Kelola.log = () => {
  const L = K.log;
  return '<div class="baris-rapat"><select id="log-aksi" class="isian" data-ubah="filterLog" aria-label="Filter aksi">' + pilihan(AKSI_LOG, L.aksi) + '</select></div>' +
    '<div class="cari"><label class="sr-only" for="log-q">Cari log</label>' + ic('cari', 20) + '<input id="log-q" type="search" value="' + esc(L.q) + '" placeholder="Cari pengguna atau keterangan…" autocomplete="off" data-ubah="filterLog"></div>' +
    (!L.dimuat ? memuat : '<div class="grid-kartu">' + (L.baris.length ? L.baris.map((b) => '<div class="kartu log-baris"><div class="baris-antara"><span class="lencana st-arsip mono">' + esc(b.aksi) + '</span><span class="diam kecil">' + esc(waktuID(b.waktu)) + '</span></div><div><b>' + esc(b.pengguna) + '</b>' + (b.keterangan ? ' — ' + esc(b.keterangan) : '') + '</div></div>').join('') : '<div class="kosong"><p>Tidak ada catatan.</p></div>') + '</div>' +
      (L.baris.length < L.total ? '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="logLagi">Muat lebih banyak (' + L.baris.length + ' dari ' + L.total + ')</button>' : '') + '<p class="kaki-kecil">Jendela pencarian: 2.000 catatan terakhir.</p>');
};
Aksi.filterLog = () => { K.log.aksi = $('#log-aksi').value; K.log.q = $('#log-q').value; Kelola.muatLog(true); };
Aksi.logLagi = (el) => { setBusy(el, true); Kelola.muatLog(false); };

// ---------------------------------------------------------------- NOTIFIKASI
Kelola.notif = () => {
  const N = K.notif; if (!N) return memuat;
  const saklar = (k, l, aktif) => '<div class="baris-antara saklar-baris"><span><b>' + l + '</b><br><span class="diam">' + (aktif ? 'Aktif' : 'Mati') + '</span></span><button type="button" class="tbl ' + (aktif ? 'tbl-sekunder' : 'tbl-utama') + '" data-aksi="saklar" data-kunci="' + k + '" data-nilai="' + (aktif ? 'TIDAK' : 'YA') + '">' + (aktif ? 'Matikan' : 'Aktifkan') + '</button></div>';
  return '<div class="kartu"><h2 class="judul-2">Saklar Kanal</h2>' + saklar('NOTIF_EMAIL_AKTIF', 'Email (terbit, tarik, pengingat, eskalasi)', N.email_aktif) + saklar('NOTIF_WA_AKTIF', 'WhatsApp (Fonnte)', N.wa_aktif) +
    '<div class="catatan catatan-info">' + ic('perisai', 20) + '<div>Kredensial/kata sandi <b>tidak pernah</b> dikirim lewat email atau WhatsApp (PRD F10). Sisa kuota email hari ini: <b>' + (N.sisa_kuota_email === null ? '-' : N.sisa_kuota_email) + '</b></div></div></div>' +
    '<div class="kartu"><h2 class="judul-2">Token Fonnte</h2><p class="meta">Disimpan di Script Properties, tidak pernah dikirim ke peramban. Tersimpan: <b class="mono">' + (N.token_fonnte ? esc(N.token_fonnte) : '(belum diisi)') + '</b></p>' +
    '<div class="baris-rapat"><input id="tok-fonnte" type="password" class="isian" placeholder="Tempel token baru" autocomplete="off"><button type="button" class="tbl tbl-utama" data-aksi="simpanToken">Simpan</button></div>' + (N.token_fonnte ? '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="hapusToken">Hapus token</button>' : '') + '</div>' +
    '<div class="kartu"><h2 class="judul-2">Antrean Pengiriman</h2><div class="petak-grup">' + petak('Antri', N.hitung.Antri, N.hitung.Antri ? 'amber' : '') + petak('Terkirim', N.hitung.Terkirim, 'hijau') + petak('Gagal', N.hitung.Gagal, N.hitung.Gagal ? 'merah' : '') + '</div>' +
    (N.terakhir.length ? '<ul class="daftar-log">' + N.terakhir.map((x) => '<li><span class="lencana st-arsip">' + esc(x.kanal) + '</span> <b>' + esc(x.event) + '</b> · ' + esc(x.status) + ' · ' + esc(x.tujuan) + '<br><span class="diam kecil">' + esc(x.waktu) + (x.respon && x.respon !== 'OK' ? ' · ' + esc(x.respon) : '') + '</span></li>').join('') + '</ul>' : '<p class="diam">Belum ada pengiriman.</p>') + '</div>';
};
Aksi.saklar = async (el) => { setBusy(el, true); const r = await Api.panggil('konfigSimpan', { kunci: el.dataset.kunci, nilai: el.dataset.nilai }, { tulis: true, senyap: true }); if (!r.success) { setBusy(el, false); toast(r.message, 'galat'); return; } toast('Saklar diperbarui.', 'sukses'); K.konfig = null; Views.kelola.muat(true); };
Aksi.simpanToken = async (el) => {
  const t = $('#tok-fonnte').value.trim(); if (!t) { toast('Isi token terlebih dahulu.', 'galat'); return; }
  setBusy(el, true); const r = await Api.panggil('rahasiaSimpan', { kunci: 'FONNTE_TOKEN', nilai: t }, { tulis: true, senyap: true }); setBusy(el, false);
  $('#tok-fonnte').value = '';                                           // token tidak dibiarkan di kolom isian
  if (!r.success) { toast(r.message, 'galat'); return; } toast('Token tersimpan.', 'sukses'); Views.kelola.muat(true);
};
Aksi.hapusToken = async () => { if (!confirm('Hapus token Fonnte?')) return; const r = await Api.panggil('rahasiaSimpan', { kunci: 'FONNTE_TOKEN', nilai: '__HAPUS__' }, { tulis: true, senyap: true }); if (r.success) { toast('Token dihapus.', 'sukses'); Views.kelola.muat(true); } else toast(r.message, 'galat'); };

// ---------------------------------------------------------------- CRM
Kelola.crm = () => {
  const C = K.crm; if (!C) return memuat;
  const r = C.ringkasan;
  return '<div class="petak-grup">' + petak('Kontak', r.semua) + petak('Punya WA', r.punya_wa) + petak('Opt-out', r.opt_out) + petak('Layak siaran', r.layak_siaran, 'hijau') + '</div>' +
    '<div class="aksi-baris"><button type="button" class="tbl tbl-utama" data-aksi="crmForm">' + ic('tambah', 20) + 'Tambah Kontak</button><button type="button" class="tbl tbl-sekunder" data-aksi="crmSinkron">' + ic('segarkan', 20) + 'Sinkron dari Akun</button>' +
    '<button type="button" class="tbl tbl-sekunder" data-aksi="crmCek">' + ic('cek', 20) + 'Cek Nomor WA</button><button type="button" class="tbl tbl-sekunder" data-aksi="siaran">' + ic('surat', 20) + 'Siaran WA</button></div>' +
    '<div class="cari"><label class="sr-only" for="cari-crm">Cari kontak</label>' + ic('cari', 20) + '<input id="cari-crm" type="search" value="' + esc(K.cariCrm) + '" placeholder="Cari nama, WA, tag…" autocomplete="off" data-ubah="cariCrm"></div>' +
    '<div class="grid-kartu">' + (C.kontak.length ? C.kontak.map((k) => '<article class="kartu"><div class="baris-antara"><h3 class="kartu-judul">' + esc(k.nama) + '</h3><button type="button" class="tbl-ikon" data-aksi="crmForm" data-id="' + esc(k.id) + '" aria-label="Ubah ' + esc(k.nama) + '">' + ic('ubah', 20) + '</button></div>' +
      '<div class="meta">' + esc(k.segmen) + ' · ' + esc(k.sumber) + (k.tag ? ' · #' + esc(k.tag) : '') + '</div><div class="meta mono">' + esc(k.no_wa || 'tanpa WA') + (k.email ? ' · ' + esc(k.email) : '') + '</div>' +
      '<div>' + (k.status_wa ? '<span class="lencana ' + (k.status_wa === 'Terdaftar' ? 'st-resmi' : 'st-review') + '">WA ' + esc(k.status_wa) + '</span> ' : '') + (k.opt_out ? '<span class="lencana st-arsip">OPT-OUT</span>' : '') + '</div></article>').join('') : '<div class="kosong"><p>Belum ada kontak. Gunakan Sinkron dari Akun atau Impor Roster dengan kolom WA.</p></div>') + '</div><p class="kaki-kecil">Menampilkan ' + C.kontak.length + ' dari ' + C.total + ' kontak.</p>';
};
Aksi.cariCrm = (el) => { K.cariCrm = el.value; clearTimeout(_tCari); _tCari = setTimeout(() => { K.crm = null; Views.kelola.muat(true); }, 350); };
Aksi.crmForm = (el) => {
  const k = el.dataset.id ? K.crm.kontak.filter((x) => x.id === el.dataset.id)[0] : null;
  bukaForm({
    judul: k ? 'Ubah Kontak' : 'Tambah Kontak',
    html: bidang('c-nama', 'Nama', input('c-nama', 'nama', k && k.nama, { wajib: true, maks: 80 })) + bidang('c-wa', 'Nomor WhatsApp', input('c-wa', 'no_wa', k && k.no_wa, { tipe: 'tel', ph: '081234567890' })) + bidang('c-em', 'Email', input('c-em', 'email', k && k.email, { tipe: 'email' })) +
      bidang('c-seg', 'Segmen', input('c-seg', 'segmen', k ? k.segmen : 'Umum', { maks: 40 })) + bidang('c-tag', 'Tag (pisahkan koma)', input('c-tag', 'tag', k && k.tag, { maks: 100 })) +
      bidang('c-cat', 'Catatan', '<textarea id="c-cat" name="catatan" rows="2" maxlength="300" class="isian">' + esc(k && k.catatan) + '</textarea>') +
      '<label class="centang"><input type="checkbox" name="opt_out"' + (k && k.opt_out ? ' checked' : '') + '><span>Opt-out: jangan kirim siaran ke kontak ini.</span></label>',
    kirim: async (d) => { if (k) d.id = k.id; const r = await Api.panggil('crmSimpan', d, { tulis: true, senyap: true }); if (!r.success) return { galat: r.message }; toast('Kontak tersimpan.', 'sukses'); K.crm = null; Views.kelola.muat(true); return {}; }
  });
};
Aksi.crmSinkron = async (el) => { setBusy(el, true); const r = await Api.panggil('crmSinkron', {}, { tulis: true, senyap: true }); setBusy(el, false); if (!r.success) { toast(r.message, 'galat'); return; } toast('Sinkron: ' + r.data.dimasukkan + ' baru, ' + r.data.diperbarui + ' diperbarui.', 'sukses'); K.crm = null; Views.kelola.muat(true); };
Aksi.crmCek = async (el) => { setBusy(el, true); const r = await Api.panggil('crmCekWA', {}, { tulis: true, senyap: true, timeout: 90000 }); setBusy(el, false); if (!r.success) { toast(r.message, 'galat'); return; } toast(r.data.dicek ? 'Dicek ' + r.data.dicek + ': ' + r.data.terdaftar + ' terdaftar, ' + r.data.tidak_terdaftar + ' tidak.' : 'Tidak ada nomor yang perlu dicek.', 'sukses'); K.crm = null; Views.kelola.muat(true); };
Aksi.siaran = () => {
  const seg = Object.keys((K.crm && K.crm.segmen) || {});
  bukaForm({
    judul: 'Siaran WhatsApp', tombol: 'Kirim Siaran',
    html: '<div class="catatan catatan-kritis">' + ic('awas', 20) + '<div><b>Dilarang</b> memuat kata sandi, PIN, token, atau kredensial. Sistem menolak otomatis. Gunakan hanya untuk pengumuman dokumen.</div></div>' +
      bidang('s-judul', 'Judul internal', input('s-judul', 'judul', '', { wajib: true, maks: 80 })) + bidang('s-pesan', 'Isi pesan (10-600 karakter)', '<textarea id="s-pesan" name="pesan" rows="4" maxlength="600" class="isian" required></textarea>') +
      bidang('s-seg', 'Segmen', '<select id="s-seg" name="segmen" class="isian"><option value="">Semua segmen</option>' + seg.map((s) => '<option>' + esc(s) + '</option>').join('') + '</select>') + bidang('s-tag', 'Tag (opsional)', input('s-tag', 'tag', '', { maks: 60 })) +
      bidang('s-batch', 'Ukuran batch', '<select id="s-batch" name="ukuran_batch" class="isian">' + pilihan([['10', '10 per batch'], ['20', '20 per batch'], ['50', '50 per batch']], '20') + '</select>') +
      '<button type="button" class="tbl tbl-sekunder tbl-blok" data-aksi="hitungSiaran">' + ic('cari', 20) + 'Hitung sasaran (dry-run)</button><div id="hasil-siaran" class="hasil-pindai" aria-live="polite"></div>',
    kirim: async (d) => {
      if (!$('#hasil-siaran').dataset.sudah) return { galat: 'Hitung sasaran terlebih dahulu.' };
      const r = await Api.panggil('crmSiaran', Object.assign({}, d, { dry_run: false }), { tulis: true, senyap: true }); if (!r.success) return { galat: r.message };
      toast('Siaran masuk antrean: ' + r.data.sasaran + ' penerima.', 'sukses'); return {};
    }
  });
};
Aksi.hitungSiaran = async (el) => {
  const f = el.closest('form'), d = formData(f); setBusy(el, true);
  const r = await Api.panggil('crmSiaran', Object.assign({}, d, { dry_run: true }), { senyap: true }); setBusy(el, false);
  const h = $('#hasil-siaran', f); if (!r.success) { h.textContent = r.message; h.dataset.sudah = ''; return; }
  h.dataset.sudah = '1'; h.innerHTML = ic('cek', 18) + ' Sasaran: <b>' + r.data.sasaran + ' kontak</b>' + (r.data.contoh.length ? ' (contoh: ' + r.data.contoh.map(esc).join(', ') + ')' : '') + '. Opt-out dan nomor tidak terdaftar sudah dikecualikan.';
};

// ---------------------------------------------------------------- KONFIGURASI
Kelola.konfig = () => {
  const C = K.konfig; if (!C) return memuat;
  return (C.dummy ? '<div class="catatan catatan-kritis">' + ic('awas', 22) + '<div><strong>GERBANG RILIS:</strong> email grup Unit Head / penerima eskalasi / Admin masih akun <b>DUMMY</b>. Ganti sebelum dokumen Resmi nyata pertama dimuat.</div></div>' : '') +
    '<div class="grid-kartu">' + C.daftar.map((c) => '<article class="kartu"><div class="baris-antara"><b class="mono">' + esc(c.kunci) + '</b><button type="button" class="tbl-ikon" data-aksi="konfigForm" data-kunci="' + esc(c.kunci) + '" aria-label="Ubah ' + esc(c.kunci) + '">' + ic('ubah', 20) + '</button></div><div class="nilai-konfig mono">' + esc(c.nilai) + '</div><div class="meta">' + esc(c.deskripsi) + '</div></article>').join('') + '</div>';
};
Aksi.konfigForm = (el) => {
  const c = K.konfig.daftar.filter((x) => x.kunci === el.dataset.kunci)[0]; if (!c) return;
  const yn = /^NOTIF_(EMAIL|WA)_AKTIF$/.test(c.kunci), panjang = c.kunci === 'NOTIF_MATRIKS';
  bukaForm({
    judul: c.kunci, html: '<p class="meta">' + esc(c.deskripsi) + '</p>' + (yn ? bidang('k-n', 'Nilai', '<select id="k-n" name="nilai" class="isian">' + pilihan([['YA', 'YA'], ['TIDAK', 'TIDAK']], c.nilai) + '</select>') : (panjang ? bidang('k-n', 'Nilai (JSON)', '<textarea id="k-n" name="nilai" rows="5" class="isian mono" spellcheck="false">' + esc(c.nilai) + '</textarea>') : bidang('k-n', 'Nilai', input('k-n', 'nilai', c.nilai, { wajib: true, maks: 1500 })))),
    kirim: async (d) => { const r = await Api.panggil('konfigSimpan', { kunci: c.kunci, nilai: d.nilai }, { tulis: true, senyap: true }); if (!r.success) return { galat: r.message }; toast('Konfigurasi tersimpan.', 'sukses'); K.konfig = null; muatAwal({ paksa: true }); Views.kelola.muat(true); return {}; }
  });
};

// ============================================================================
//  PEMUATAN DATA: stale-while-revalidate (gas-instant-ux #2 dan #4)
//  Tampilan pertama memakai data cache lokal (0 ms), server menyegarkan di belakang layar.
//  Satu panggilan "bootstrap" membawa profil + katalog + hitungan antrean.
//  Katalog tidak dikirim ulang bila versinya sama (hemat kuota 4G).
// ============================================================================
let _muatBerjalan = null;
async function muatAwal(opsi) {
  opsi = opsi || {};
  if (_muatBerjalan) return _muatBerjalan;                       // satu pemuatan pada satu waktu
  _muatBerjalan = (async () => {
    const r = await Api.panggil('bootstrap', { ver: opsi.paksa ? null : S.ver, paksa: !!opsi.paksa }, { senyap: !!opsi.senyap });
    if (!r.success) { if (r.kode === 'JARINGAN') Render.segarkanData(); return r; }
    const d = r.data;
    S.me = d.me; S.exp = d.exp; S.konfig = d.konfig; S.hariServer = d.hari_server; S.sinkronAt = Date.now(); S.jumlahAntrean = d.jumlah_antrean || 0;
    if (!d.tidak_berubah) {
      S.katalog = d.katalog; S.ver = d.ver; S.detail = {};
      Simpan.set('kat', d.katalog); Simpan.set('ver', d.ver);
    }
    Simpan.set('me', S.me); Simpan.set('exp', S.exp); Simpan.set('konfig', S.konfig); Simpan.set('sinkron', { at: S.sinkronAt, hari: S.hariServer });
    if (S.me.wajib && S.view !== 'ganti') { Nav.go('ganti', {}, { reset: true }); return r; }
    Render.segarkanData();
    return r;
  })();
  try { return await _muatBerjalan; } finally { _muatBerjalan = null; }
}

// ============================================================================
//  BOOT
// ============================================================================
function mulai() {
  Simpan.hapus('tema');                                          // v1.2: mode gelap dihapus, buang pilihan tema lama
  Simpan.hapus('ba');                                            // v1.1: menu Bahan Ajar dihapus, buang cache lamanya
  terapkanPanel(Simpan.get('navSembunyi', false));   // v1.3: menu samping disembunyikan? (pilihan perangkat)
  { const b = Simpan.get('bagian', 'semua'); S.bagian = (b === 'semua' || infoBagian(b)) ? b : 'semua'; }
  const tok = Simpan.get('tok', null), exp = Simpan.get('exp', 0), me = Simpan.get('me', null);
  if (tok && me && exp > Date.now()) {
    S.token = tok; S.exp = exp; S.me = me; S.ver = Simpan.get('ver', null);
    S.katalog = Simpan.get('kat', []);
    S.konfig = Object.assign(S.konfig, Simpan.get('konfig', {}));
    const sk = Simpan.get('sinkron', null); if (sk) { S.sinkronAt = sk.at; S.hariServer = sk.hari; }
    if (me.wajib) Nav.go('ganti', {}, { reset: true });
    else { pergiBeranda(); muatAwal({ senyap: true }); }     // render cache dulu, segarkan di belakang
  } else {
    Simpan.bersihkan();
    Nav.go('login', {}, { reset: true });
  }
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible' || !S.token) return;
  if (Date.now() > S.exp) { Sesi.berakhir('Sesi berakhir. Silakan masuk kembali.'); return; }
  if (Date.now() - S.sinkronAt > 120000) muatAwal({ senyap: true });
});
// Polling adaptif (gas-scale-turbo): aktif = tiap 5 menit; diam > 2 menit = tiap 15 menit; tab tersembunyi = berhenti.
let _aktifTerakhir = Date.now();
['pointerdown', 'keydown', 'touchstart', 'scroll'].forEach((ev) => window.addEventListener(ev, () => { _aktifTerakhir = Date.now(); }, { passive: true }));
setInterval(() => {
  if (!S.token || document.visibilityState !== 'visible') return;
  const diam = Date.now() - _aktifTerakhir > 120000;
  if (Date.now() - S.sinkronAt > (diam ? 900000 : 300000)) muatAwal({ senyap: true });
}, 60000);
window.addEventListener('online', () => { if (S.token) muatAwal({ senyap: true }); });
window.addEventListener('offline', () => { S.terhubung = false; if (S.view === 'katalog') Views.katalog.segarkan(); });

// Service worker: hanya menyimpan kerangka aplikasi. Respons API tidak pernah di-cache.
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('./sw.js').catch(() => { /* abaikan */ }); });
}

if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mulai); else mulai();
