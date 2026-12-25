/* ═══════════════════════════════════════════════════════════════
   VidyaSagar — js/media.js
   File ke ANDAR ke audio (language) aur subtitle tracks.

   Chrome MKV ke doosre audio/subtitle tracks khud nahi dikhata. Isliye:
   • Video pehle jaisa hi chalta hai (stream pipeline me koi badlaav nahi).
   • Doosri language chunne par uska audio alag se padh kar <audio> (MediaSource)
     se video ke saath sync chalate hain, video mute.
   • Subtitle file ke andar se padh kar apne overlay me dikhate hain.
   Ye sab sirf tab hota hai jab user 🌐 ya CC menu kholta hai.
═══════════════════════════════════════════════════════════════ */
const VSMedia = (() => {
  const SEG = 2 * 1048576;   // 2MB: SW is size ko cache karta hai (dobara download nahi)

  /* ───────── bytes padhna: URL (Range) ya local File ───────── */
  class Source {
    constructor(input) {
      this.blob = typeof input === 'string' ? null : input;
      this.url = this.blob ? '' : input.split('#')[0];
      this.cache = new Map();
      this.ctl = new AbortController();
    }
    block(i) {
      if (this.cache.has(i)) return this.cache.get(i);
      const p = this.load(i);
      this.cache.set(i, p);
      if (this.cache.size > 6) this.cache.delete(this.cache.keys().next().value);
      p.catch(() => this.cache.delete(i));
      return p;
    }
    async load(i) {
      const a = i * SEG, b = a + SEG - 1;
      if (this.blob) return new Uint8Array(await this.blob.slice(a, b + 1).arrayBuffer());
      const r = await fetch(this.url, { headers: { Range: `bytes=${a}-${b}` }, signal: this.ctl.signal });
      if (r.status === 416) return new Uint8Array(0);
      if (r.status !== 206 && !(r.status === 200 && i === 0 && +r.headers.get('Content-Length') <= SEG)) {
        r.body?.cancel();
        throw new Error('Server Range support nahi de raha (' + r.status + ')');
      }
      return new Uint8Array(await r.arrayBuffer());
    }
    async read(off, len) {
      if (len <= 0) return new Uint8Array(0);
      let i = Math.floor(off / SEG), first = await this.block(i), at = off - i * SEG;
      if (at + len <= first.length) return first.subarray(at, at + len);
      const out = new Uint8Array(len);
      let w = 0, buf = first;
      for (;;) {
        const part = buf.subarray(at, at + (len - w));
        out.set(part, w); w += part.length;
        if (w >= len || buf.length < SEG) break;
        buf = await this.block(++i); at = 0;
      }
      return out.subarray(0, w);
    }
    close() { this.ctl.abort(); this.cache.clear(); }
  }

  const view = b => new DataView(b.buffer, b.byteOffset, b.byteLength);
  const uint = b => b.reduce((a, x) => a * 256 + x, 0);
  const text = b => new TextDecoder().decode(b).replace(/\0+$/, '');
  const real = b => (b.length === 4 ? view(b).getFloat32(0) : b.length === 8 ? view(b).getFloat64(0) : 0);
  const join = list => { const out = new Uint8Array(list.reduce((n, x) => n + x.length, 0)); let o = 0; for (const x of list) { out.set(x, o); o += x.length; } return out; };
  const inflate = async b => new Uint8Array(await new Response(new Blob([b]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());

  /* ══════════ Matroska / WebM ══════════ */
  function vint(b, o, keep) {
    const f = b[o];
    if (!f) return null;
    let len = 1, mask = 0x80;
    while (!(f & mask)) { mask >>= 1; len++; }
    if (len > 8 || o + len > b.length) return null;
    let v = keep ? f : f & (mask - 1), ones = !keep && (f & (mask - 1)) === mask - 1;
    for (let i = 1; i < len; i++) { v = v * 256 + b[o + i]; if (b[o + i] !== 0xff) ones = false; }
    return { v: ones ? -1 : v, len };
  }
  async function element(src, off) {
    const h = await src.read(off, 16);
    const id = h.length > 1 && vint(h, 0, true);
    const size = id && vint(h, id.len, false);
    return size ? { id: id.v, size: size.v, start: off, data: off + id.len + size.len } : null;
  }
  function kids(b) {
    const out = [];
    for (let o = 0; o < b.length;) {
      const id = vint(b, o, true), size = id && vint(b, o + id.len, false);
      if (!size) break;
      const d = o + id.len + size.len, n = size.v < 0 ? b.length - d : size.v;
      out.push({ id: id.v, data: b.subarray(d, d + n) });
      o = d + n;
    }
    return out;
  }

  function mkvTracks(buf) {
    return kids(buf).filter(x => x.id === 0xae).map(te => {
      const t = { num: 0, kind: 0, codec: '', lang: 'eng', name: '', priv: null, strip: null, zlib: false, locked: false, rate: 8000, channels: 1 };
      for (const f of kids(te.data)) {
        if (f.id === 0xd7) t.num = uint(f.data);
        else if (f.id === 0x83) t.kind = uint(f.data);          // 1 video, 2 audio, 17 subtitle
        else if (f.id === 0x86) t.codec = text(f.data);
        else if (f.id === 0x22b59c) t.lang = text(f.data);
        else if (f.id === 0x536e) t.name = text(f.data);
        else if (f.id === 0x63a2) t.priv = f.data.slice();
        else if (f.id === 0xe1) for (const a of kids(f.data)) { if (a.id === 0xb5) t.rate = real(a.data); if (a.id === 0x9f) t.channels = uint(a.data); }
        else if (f.id === 0x6d80) for (const ce of kids(f.data)) for (const c of kids(ce.data)) {
          if (c.id === 0x5035) t.locked = true;
          if (c.id !== 0x5034) continue;
          let algo = 0, set = null;
          for (const y of kids(c.data)) { if (y.id === 0x4254) algo = uint(y.data); if (y.id === 0x4255) set = y.data.slice(); }
          if (algo === 3) t.strip = set; else if (algo === 0) t.zlib = true; else t.locked = true;
        }
      }
      return t;
    });
  }

  async function mkvProbe(src) {
    const head = await element(src, 0);
    const seg = head && await element(src, head.data + head.size);
    if (!seg || seg.id !== 0x18538067) throw new Error('MKV header nahi mila');
    const info = { seg: seg.data, scale: 1e6, tracks: [], cuesAt: 0, tracksAt: 0, first: 0 };
    let o = seg.data;
    for (let n = 0; n < 60; n++) {
      const el = await element(src, o);
      if (!el) break;
      if (el.id === 0x1f43b675) { info.first = el.start; break; }
      if (el.id === 0x114d9b74) {
        for (const s of kids(await src.read(el.data, el.size))) {
          const c = kids(s.data), id = c.find(x => x.id === 0x53ab), pos = c.find(x => x.id === 0x53ac);
          if (id && pos) {
            if (uint(id.data) === 0x1c53bb6b) info.cuesAt = seg.data + uint(pos.data);
            if (uint(id.data) === 0x1654ae6b) info.tracksAt = seg.data + uint(pos.data);
          }
        }
      } else if (el.id === 0x1549a966) {
        const s = kids(await src.read(el.data, el.size)).find(x => x.id === 0x2ad7b1);
        if (s) info.scale = uint(s.data);
      } else if (el.id === 0x1654ae6b) info.tracks = mkvTracks(await src.read(el.data, el.size));
      else if (el.id === 0x1c53bb6b) info.cuesAt = el.start;
      if (el.size < 0) break;
      o = el.data + el.size;
    }
    if (!info.tracks.length && info.tracksAt) {
      const el = await element(src, info.tracksAt);
      info.tracks = mkvTracks(await src.read(el.data, el.size));
    }
    return info;
  }

  async function mkvCues(src, info) {
    if (info.cues) return info.cues;
    info.cues = [];
    const el = info.cuesAt && await element(src, info.cuesAt);
    if (el && el.id === 0x1c53bb6b) {
      for (const p of kids(await src.read(el.data, el.size))) {
        let t = 0, pos = -1;
        for (const f of kids(p.data)) {
          if (f.id === 0xb3) t = uint(f.data);
          if (f.id === 0xb7 && pos < 0) { const c = kids(f.data).find(x => x.id === 0xf1); if (c) pos = uint(c.data); }
        }
        if (pos >= 0) info.cues.push({ t: (t * info.scale) / 1e9, pos: info.seg + pos });
      }
      info.cues.sort((a, b) => a.t - b.t);
    }
    return info.cues;
  }

  function laced(b) {
    const tn = vint(b, 0, false);
    let o = tn.len;
    const rel = (((b[o] << 8) | b[o + 1]) << 16) >> 16;
    const mode = (b[o + 2] >> 1) & 3;
    o += 3;
    if (!mode) return { rel, frames: [b.subarray(o)] };
    const count = b[o++] + 1, sizes = [];
    if (mode === 1) {
      for (let i = 0; i < count - 1; i++) { let s = 0; while (b[o] === 255) { s += 255; o++; } sizes.push(s + b[o++]); }
    } else if (mode === 3) {
      const f = vint(b, o, false); o += f.len; sizes.push(f.v);
      for (let i = 1; i < count - 1; i++) { const d = vint(b, o, false); o += d.len; sizes.push(sizes[i - 1] + d.v - (2 ** (7 * d.len - 1) - 1)); }
    } else for (let i = 0; i < count - 1; i++) sizes.push(Math.floor((b.length - o) / count));
    const frames = sizes.map(s => { const x = b.subarray(o, o + s); o += s; return x; });
    frames.push(b.subarray(o));
    return { rel, frames };
  }

  /** Ek track ke frames cluster-dar-cluster */
  class MkvFeed {
    constructor(src, info, track) { this.src = src; this.info = info; this.track = track; this.pos = info.first; }
    async seek(t) {
      const cues = await mkvCues(this.src, this.info);
      let pos = this.info.first;
      for (const c of cues) { if (c.t > t) break; pos = c.pos; }
      this.pos = pos;
    }
    async next() {
      const { src, info, track } = this;
      let el;
      for (;;) {
        el = await element(src, this.pos);
        if (!el) return null;
        if (el.id === 0x1f43b675) break;
        if (el.size < 0) return null;
        this.pos = el.data + el.size;
      }
      const end = el.size < 0 ? Infinity : el.data + el.size, raw = [];
      let o = el.data, tc = 0;
      const block = async (c, dur) => {
        const h = await src.read(c.data, Math.min(10, c.size));
        const tn = vint(h, 0, false);
        if (tn && tn.v === track.num) raw.push({ b: (await src.read(c.data, c.size)).slice(), dur });
      };
      while (o < end) {
        const c = await element(src, o);
        if (!c || c.size < 0) { o = Infinity; break; }
        if (c.id === 0x1f43b675 || c.id === 0x1c53bb6b) break;    // agla cluster (unknown size)
        if (c.id === 0xe7) tc = uint(await src.read(c.data, c.size));
        else if (c.id === 0xa3) await block(c, 0);
        else if (c.id === 0xa0) {
          let blk = null, dur = 0;
          for (let p = c.data; p < c.data + c.size;) {
            const g = await element(src, p);
            if (!g) break;
            if (g.id === 0xa1) blk = g;
            if (g.id === 0x9b) dur = uint(await src.read(g.data, g.size));
            p = g.data + g.size;
          }
          if (blk) await block(blk, dur);
        }
        o = c.data + c.size;
      }
      this.pos = el.size < 0 ? o : end;
      const s = info.scale / 1e9, frames = [];
      for (const r of raw) {
        const { rel, frames: fs } = laced(r.b);
        for (let i = 0; i < fs.length; i++) {
          let data = fs[i];
          if (track.strip) data = join([track.strip, data]);
          else if (track.zlib) data = await inflate(data);
          frames.push({ time: (tc + rel) * s, i, dur: (r.dur * s) / fs.length, data });
        }
      }
      return { frames, upTo: tc * s };
    }
  }

  /* ══════════ MP4 / MOV ══════════ */
  const four = (b, o) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
  function boxes(b, from = 0) {
    const out = [];
    for (let o = from; o + 8 <= b.length;) {
      let size = view(b).getUint32(o), h = 8;
      if (size === 1) { size = Number(view(b).getBigUint64(o + 8)); h = 16; }
      if (size < h) break;
      out.push({ type: four(b, o + 4), data: b.subarray(o + h, o + size) });
      o += size;
    }
    return out;
  }
  const find = (b, ...path) => path.reduce((d, t) => d && boxes(d).find(x => x.type === t)?.data, b);

  function esds(b) {
    let o = 4, oti = 0, asc = null;
    const len = () => { let n = 0, c; do { c = b[o++]; n = (n << 7) | (c & 0x7f); } while (c & 0x80 && o < b.length); return n; };
    while (o < b.length) {
      const tag = b[o++], n = len();
      if (tag === 3) { o += 2; const f = b[o++]; if (f & 0x80) o += 2; if (f & 0x40) o += b[o] + 1; if (f & 0x20) o += 2; continue; }
      if (tag === 4) { oti = b[o]; o += 13; continue; }
      if (tag === 5) { asc = b.slice(o, o + n); break; }
      o += n;
    }
    return { oti, asc };
  }

  async function mp4Probe(src) {
    let off = 0, moov = null;
    for (let n = 0; n < 60 && !moov; n++) {
      const h = await src.read(off, 16);
      if (h.length < 8) break;
      let size = view(h).getUint32(0), hl = 8;
      if (size === 1) { size = Number(view(h).getBigUint64(8)); hl = 16; }
      if (four(h, 4) === 'moov') moov = (await src.read(off + hl, size - hl)).slice();
      if (size < hl) break;
      off += size;
    }
    if (!moov) throw new Error('MP4 index (moov) nahi mila');
    const tracks = [];
    for (const trak of boxes(moov).filter(x => x.type === 'trak')) {
      const mdia = find(trak.data, 'mdia'), mdhd = find(mdia, 'mdhd'), hdlr = find(mdia, 'hdlr'), stbl = find(mdia, 'minf', 'stbl');
      if (!mdhd || !hdlr || !stbl) continue;
      const v1 = mdhd[0] === 1, scale = view(mdhd).getUint32(v1 ? 20 : 12), lp = view(mdhd).getUint16(v1 ? 32 : 20);
      const lang = String.fromCharCode(((lp >> 10) & 31) + 96, ((lp >> 5) & 31) + 96, (lp & 31) + 96);
      const handler = four(hdlr, 8), entry = boxes(find(stbl, 'stsd') || new Uint8Array(8), 8)[0];
      const t = { kind: handler === 'soun' ? 2 : ['sbtl', 'subt', 'text'].includes(handler) ? 17 : 1, codec: entry?.type || '', lang, name: '', scale, stbl, channels: 2, rate: 44100 };
      const nm = find(trak.data, 'udta', 'name'); if (nm) t.name = text(nm);
      if (t.kind === 2 && entry) {
        const d = entry.data, ver = view(d).getUint16(8);
        t.channels = view(d).getUint16(16); t.rate = view(d).getUint16(24);
        const es = boxes(d, 28 + (ver === 1 ? 16 : ver === 2 ? 36 : 0)).find(x => x.type === 'esds');
        if (es) { const { oti, asc } = esds(es.data); t.priv = asc; if (oti === 0x69 || oti === 0x6b) t.codec = '.mp3'; }
      }
      tracks.push(t);
    }
    return { tracks };
  }

  function sampleTable(t) {
    const get = n => find(t.stbl, n);
    const sz = view(get('stsz')), co = get('stco'), co64 = get('co64'), sc = view(get('stsc')), tt = view(get('stts'));
    const cv = view(co || co64), n = sz.getUint32(8), uni = sz.getUint32(4);
    const size = new Uint32Array(n), off = new Float64Array(n), time = new Float64Array(n + 1);
    for (let i = 0; i < n; i++) size[i] = uni || sz.getUint32(12 + 4 * i);
    const chunks = cv.getUint32(4), entries = sc.getUint32(4);
    for (let e = 0, s = 0; e < entries; e++) {
      const first = sc.getUint32(8 + 12 * e) - 1, per = sc.getUint32(12 + 12 * e);
      const last = e + 1 < entries ? sc.getUint32(8 + 12 * (e + 1)) - 1 : chunks;
      for (let c = first; c < last && s < n; c++) {
        let at = co ? cv.getUint32(8 + 4 * c) : Number(cv.getBigUint64(8 + 8 * c));
        for (let k = 0; k < per && s < n; k++, s++) { off[s] = at; at += size[s]; }
      }
    }
    for (let e = 0, i = 0, acc = 0; e < tt.getUint32(4); e++) {
      const count = tt.getUint32(8 + 8 * e), delta = tt.getUint32(12 + 8 * e);
      for (let k = 0; k < count && i < n; k++, i++) { time[i] = acc / t.scale; acc += delta; time[i + 1] = acc / t.scale; }
    }
    return { n, size, off, time };
  }

  class Mp4Feed {
    constructor(src, info, track) { this.src = src; this.tab = sampleTable(track); this.i = 0; }
    async seek(t) {
      let lo = 0, hi = this.tab.n;
      while (lo < hi) { const m = (lo + hi) >> 1; if (this.tab.time[m + 1] <= t) lo = m + 1; else hi = m; }
      this.i = lo;
    }
    async next() {
      const { n, time, off, size } = this.tab;
      if (this.i >= n) return null;
      const start = time[this.i], frames = [];
      while (this.i < n && frames.length < 200 && time[this.i] - start < 10) {
        frames.push({ time: time[this.i], i: 0, dur: time[this.i + 1] - time[this.i], data: (await this.src.read(off[this.i], size[this.i])).slice() });
        this.i++;
      }
      return { frames, upTo: time[this.i] };
    }
  }

  /* ══════════ Track ki jaankari ══════════ */
  const LANG = { hin: 'हिंदी', hi: 'हिंदी', eng: 'English', en: 'English', tam: 'Tamil', tel: 'Telugu', mal: 'Malayalam', kan: 'Kannada',
    ben: 'Bengali', mar: 'Marathi', pan: 'Punjabi', guj: 'Gujarati', urd: 'Urdu', jpn: 'Japanese', kor: 'Korean', chi: 'Chinese', zho: 'Chinese',
    spa: 'Spanish', fre: 'French', fra: 'French', ger: 'German', deu: 'German', rus: 'Russian', ara: 'Arabic' };
  const label = (t, i) => [LANG[t.lang] || (t.lang && t.lang !== 'und' ? t.lang : ''), t.name].filter(Boolean).join(' · ') || `Track ${i + 1}`;
  function audioMime(t) {
    const c = t.codec, mime = /^A_AAC|^mp4a$/.test(c) ? 'audio/aac' : /^A_MPEG\/L3$|^\.mp3$/.test(c) ? 'audio/mpeg' : '';
    return mime && typeof MediaSource !== 'undefined' && MediaSource.isTypeSupported(mime) ? mime : '';
  }
  const codecName = c => (/AAC|mp4a/i.test(c) ? 'AAC' : /EAC3|ec-3/i.test(c) ? 'Dolby+' : /AC3|ac-3/i.test(c) ? 'Dolby' : /DTS|dts/i.test(c) ? 'DTS' : /OPUS|opus/i.test(c) ? 'Opus' : /MPEG|mp3/i.test(c) ? 'MP3' : c);
  const textSub = c => /^S_TEXT\/|^S_ASS|^S_SSA|^D_WEBVTT|^tx3g$/.test(c);

  async function probe(src) {
    const head = await src.read(0, 12);
    const type = head[0] === 0x1a && head[1] === 0x45 ? 'mkv' : four(head, 4) === 'ftyp' ? 'mp4' : '';
    if (!type) return { type, audio: [], subs: [], info: null };
    const info = type === 'mkv' ? await mkvProbe(src) : await mp4Probe(src);
    const audio = info.tracks.filter(t => t.kind === 2).map((t, i) => ({ id: i, t, label: label(t, i),
      hint: [t.channels > 2 ? `${t.channels - 1}.1` : '', codecName(t.codec)].filter(Boolean).join(' '), ok: i === 0 || (!t.locked && !!audioMime(t)) }));
    const subs = info.tracks.filter(t => t.kind === 17).map((t, i) => ({ id: i, t, label: label(t, i), ok: !t.locked && textSub(t.codec) }));
    return { type, info, audio, subs };
  }

  /* ══════════ Subtitle text ══════════ */
  const clean = s => s.replace(/\r\n?/g, '\n').replace(/<[^>]*>/g, '').replace(/\{[^}]*\}/g, '').replace(/\\N|\\n/g, '\n').replace(/\\h/g, ' ').trim();
  function cueText(codec, data) {
    if (codec === 'tx3g') return data.length > 2 ? text(data.subarray(2, 2 + view(data).getUint16(0))) : '';
    let s = text(data);
    if (/ASS|SSA/.test(codec)) {
      if (/\{[^}]*\\p[1-9]/.test(s)) return '';
      s = s.split(',').slice(8).join(',');
    }
    return clean(s);
  }
  const stamp = s => { const p = s.trim().replace(',', '.').split(':').map(Number); return p.reduce((a, x) => a * 60 + x, 0); };
  /** .srt / .vtt / .ass file -> cues */
  function parseSubtitles(raw) {
    const s = raw.replace(/^\uFEFF/, '').replace(/\r/g, ''), cues = [];
    if (/^\s*\[Script Info\]/i.test(s) || /^Dialogue:/m.test(s)) {
      for (const line of s.split('\n')) {
        if (!line.startsWith('Dialogue:')) continue;
        const p = line.slice(9).split(',');
        const body = p.slice(9).join(',');
        if (!/\{[^}]*\\p[1-9]/.test(body)) cues.push({ start: stamp(p[1]), end: stamp(p[2]), text: clean(body) });
      }
    } else {
      for (const block of s.split(/\n{2,}/)) {
        const lines = block.split('\n'), i = lines.findIndex(l => l.includes('-->'));
        if (i < 0) continue;
        const [a, b] = lines[i].split('-->');
        cues.push({ start: stamp(a), end: stamp(b.trim().split(/\s+/)[0]), text: clean(lines.slice(i + 1).join('\n')) });
      }
    }
    return cues.filter(c => c.text && c.end > c.start).sort((x, y) => x.start - y.start);
  }
  async function readSubtitleFile(file) {
    const b = new Uint8Array(await file.arrayBuffer());
    const enc = b[0] === 0xff && b[1] === 0xfe ? 'utf-16le' : b[0] === 0xfe && b[1] === 0xff ? 'utf-16be' : 'utf-8';
    return parseSubtitles(new TextDecoder(enc).decode(b));
  }

  /* ══════════ Doosri language ka audio, video ke saath sync ══════════ */
  function adts(t) {
    const rates = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000, 7350];
    let aot = 2, fi = rates.indexOf(Math.round(t.rate)), ch = t.channels || 2;
    const p = t.priv;
    if (p && p.length >= 2 && (p[0] >> 3) !== 31) {
      aot = p[0] >> 3;
      const f = ((p[0] & 7) << 1) | (p[1] >> 7);
      if (f < 13) { fi = f; ch = (p[1] >> 3) & 15 || ch; }
    }
    if (fi < 0) fi = 3;
    const profile = aot >= 1 && aot <= 4 ? aot - 1 : 1;
    return frame => {
      const n = frame.length + 7, out = new Uint8Array(n);
      out.set([0xff, 0xf1, (profile << 6) | (fi << 2) | ((ch >> 2) & 1), ((ch & 3) << 6) | ((n >> 11) & 3), (n >> 3) & 255, ((n & 7) << 5) | 31, 0xfc]);
      out.set(frame, 7);
      return out;
    };
  }

  class Sidecar {
    constructor(video, feed, track, mime, onError) {
      this.v = video; this.feed = feed; this.onError = onError; this.dead = false;
      this.wrap = mime === 'audio/aac' ? adts(track) : x => x;
      this.frameDur = mime === 'audio/aac' ? 1024 / (track.rate || 48000) : 0.026;
      this.el = new Audio();
      this.el.volume = video.volume;
      this.wasMuted = video.muted; this.el.muted = video.muted;
      this.ms = new MediaSource();
      this.el.src = URL.createObjectURL(this.ms);
      this.ms.addEventListener('sourceopen', () => {
        this.sb = this.ms.addSourceBuffer(mime);
        this.need = true;
        this.pump();
      }, { once: true });
      video.muted = true;
      this.el.play().catch(() => {});           // click ke andar hi "unlock"
      this.on = () => this.sync();
      this.events = ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'timeupdate', 'ratechange'];
      this.events.forEach(e => video.addEventListener(e, this.on));
    }
    idle() { return new Promise(r => (this.sb.updating ? this.sb.addEventListener('updateend', r, { once: true }) : r())); }
    async append(data) { await this.idle(); this.sb.appendBuffer(data); await this.idle(); }
    async drop(a, b) { await this.idle(); if (this.sb.buffered.length && b > a) { this.sb.remove(a, b); await this.idle(); } }
    async pump() {
      if (this.busy || this.dead || !this.sb) return;
      this.busy = true;
      try {
        while (!this.dead) {
          const t = this.v.currentTime;
          if (this.need || t < this.from - 0.5 || t > this.to + 8) {
            this.need = false; this.eof = false; this.fresh = true; this.from = this.to = t;
            await this.feed.seek(Math.max(0, t - 1));
            await this.idle(); this.sb.abort();
            await this.drop(0, Infinity);
            continue;
          }
          if (this.eof || this.to > t + 30) break;
          const r = await this.feed.next();
          if (this.dead || this.need) continue;
          if (!r) { this.eof = true; break; }
          const list = r.frames.map(f => ({ ...f, time: f.time + f.i * this.frameDur })).filter(f => f.time >= this.from - 0.03);
          if (!list.length) continue;
          if (this.fresh) { this.sb.timestampOffset = list[0].time; this.from = list[0].time; this.fresh = false; }
          await this.append(join(list.map(f => this.wrap(f.data))));
          this.to = list[list.length - 1].time + this.frameDur;
          if (t - this.from > 60) { await this.drop(this.from, t - 30); this.from = t - 30; }
          this.sync();
        }
      } catch (e) {
        if (!this.dead) { console.warn('[audio]', e); this.onError(e); }
      } finally { this.busy = false; }
    }
    has(t) { const b = this.el.buffered; for (let i = 0; i < b.length; i++) if (t >= b.start(i) - 0.1 && t < b.end(i)) return true; return false; }
    sync() {
      if (this.dead) return;
      const v = this.v, a = this.el;
      a.playbackRate = v.playbackRate;
      if (v.paused || v.seeking || v.readyState < 3) { if (!a.paused) a.pause(); }
      else if (a.paused) a.play().catch(() => {});
      if (this.has(v.currentTime) && Math.abs(a.currentTime - v.currentTime) > (v.paused ? 0.05 : 0.22)) a.currentTime = v.currentTime;
      this.pump();
    }
    destroy() {
      this.dead = true;
      this.events.forEach(e => this.v.removeEventListener(e, this.on));
      this.el.pause(); this.el.removeAttribute('src'); this.el.load();
      this.v.muted = this.el.muted || this.wasMuted;
    }
  }

  /* ══════════ Ek chal rahi video ke tracks ══════════ */
  class Session {
    constructor(video, input, overlay) {
      this.v = video; this.input = input; this.overlay = overlay;
      this.cues = []; this.offset = 0; this.audioId = 0; this.subId = null;
      this.tick = () => this.paint();
      video.addEventListener('timeupdate', this.tick);
      video.addEventListener('seeked', this.tick);
      this.timer = setInterval(() => { if (!video.paused) this.paint(); }, 200);
    }
    probe() {
      if (!this.probing) {
        this.src = new Source(this.input);
        this.probing = probe(this.src).catch(e => { this.probing = null; throw e; });
      }
      return this.probing;
    }
    nativeAudio() { const a = this.v.audioTracks; return a && a.length > 1 ? Array.from(a) : null; }
    async feedFor(track) {
      const p = await this.probe(), src = new Source(this.input);
      return p.type === 'mkv' ? new MkvFeed(src, p.info, track) : new Mp4Feed(src, p.info, track);
    }
    /** 0 = browser wala pehla audio; baaki sidecar se */
    async setAudio(id, onError) {
      const native = this.nativeAudio();
      if (native) { native.forEach((t, i) => { t.enabled = i === id; }); this.audioId = id; return; }
      const p = await this.probe();
      this.side?.destroy(); this.side = null;
      this.audioId = 0;
      if (!id) return;
      const a = p.audio[id];
      const feed = await this.feedFor(a.t);
      this.side = new Sidecar(this.v, feed, a.t, audioMime(a.t), e => { this.side?.destroy(); this.side = null; this.audioId = 0; onError?.(e); });
      this.audioId = id;
    }
    get muted() { return this.side ? this.side.el.muted : this.v.muted; }
    toggleMute() { if (this.side) this.side.el.muted = !this.side.el.muted; else this.v.muted = !this.v.muted; }
    /** id (file ke andar ka), {cues} (user ki file), ya null = band */
    async setSubtitle(choice) {
      this.subRun = (this.subRun || 0) + 1;
      const run = this.subRun;
      this.cues = []; this.subId = null; this.paint();
      if (choice === null || choice === undefined) return;
      if (typeof choice === 'object') { this.cues = choice.cues; this.subId = 'file'; this.paint(); return; }
      const p = await this.probe(), s = p.subs[choice];
      const feed = await this.feedFor(s.t);
      if (run !== this.subRun) return;
      this.subId = choice;
      const seen = new Set();
      let from = null, to = 0, eof = false;
      // chalte-chalte padho: hamesha ~60s aage tak
      while (run === this.subRun && !this.dead) {
        const t = this.v.currentTime;
        if (from === null || t < from - 1 || t > to + 30) { from = Math.max(0, t - 10); to = from; eof = false; await feed.seek(from); }
        if (eof || to > t + 60) { await new Promise(r => setTimeout(r, 700)); continue; }
        const r = await feed.next();
        if (run !== this.subRun) return;
        if (!r) { eof = true; continue; }
        to = Math.max(to, r.upTo);
        for (const f of r.frames) {
          const txt = cueText(s.t.codec, f.data), key = f.time.toFixed(2) + txt;
          if (!txt || seen.has(key)) continue;
          seen.add(key);
          this.cues.push({ start: f.time, end: f.dur > 0 ? f.time + f.dur : f.time + 5, text: txt, open: !(f.dur > 0) });
        }
        this.cues.sort((a, b) => a.start - b.start);
        this.cues.forEach((c, i) => { const n = this.cues[i + 1]; if (c.open && n && n.start < c.end) c.end = n.start; });
        this.paint();
      }
    }
    paint() {
      if (!this.overlay) return;
      const t = this.v.currentTime - this.offset;
      const now = this.cues.filter(c => c.start <= t && t < c.end).map(c => c.text).join('\n');
      if (this.overlay.dataset.text === now) return;
      this.overlay.dataset.text = now;
      this.overlay.textContent = '';
      if (now) { const span = document.createElement('span'); span.textContent = now; this.overlay.appendChild(span); }
    }
    destroy() {
      this.dead = true;
      this.subRun = (this.subRun || 0) + 1;
      clearInterval(this.timer);
      this.v.removeEventListener('timeupdate', this.tick);
      this.v.removeEventListener('seeked', this.tick);
      this.side?.destroy(); this.side = null;
      this.src?.close();
      this.cues = []; this.paint();
    }
  }

  return { Session, Source, probe, parseSubtitles, readSubtitleFile, _feeds: { MkvFeed, Mp4Feed }, _cueText: cueText, _adts: adts };
})();
if (typeof window !== 'undefined') window.VSMedia = VSMedia;
if (typeof module !== 'undefined') module.exports = VSMedia;
