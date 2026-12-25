// docs/js/media.js (file ke andar ke audio/subtitle tracks) - ffmpeg se test files banakar.  Run: npm run test:tracks
const fs = require('fs'), http = require('http'), cp = require('child_process');
const M = require('../../docs/js/media.js');
const dir = fs.mkdtempSync(require('path').join(require('os').tmpdir(), 'vs-media-')) + '/';
const SRT = `1\n00:00:01,000 --> 00:00:03,500\nनमस्ते दोस्तों\n\n2\n00:00:05,000 --> 00:00:07,000\n<i>दूसरी लाइन</i>\nऔर तीसरी\n\n3\n00:00:31,200 --> 00:00:33,000\nआधे मिनट बाद\n\n4\n00:00:55,000 --> 00:00:57,500\nआख़िरी\n`;
const ASS = `[Script Info]\nScriptType: v4.00+\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Arial,20\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\nDialogue: 0,0:00:02.00,0:00:04.00,Default,,0,0,0,,{\\an8}Hello, friends\\Nsecond line, with comma\nDialogue: 0,0:00:40.00,0:00:42.00,Default,,0,0,0,,Forty seconds\n`;
fs.writeFileSync(dir + 'hi.srt', SRT);
fs.writeFileSync(dir + 'en.ass', ASS);
const ff = args => cp.execFileSync('ffmpeg', ['-y', '-loglevel', 'error', ...args], { cwd: dir });
const tone = (f, r) => ['-f', 'lavfi', '-i', `sine=frequency=${f}:sample_rate=${r}`];
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', ...tone(440, 48000), ...tone(880, 44100), '-i', 'hi.srt', '-i', 'en.ass',
  '-map', '0:v', '-map', '1:a', '-map', '2:a', '-map', '3', '-map', '4', '-t', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '400k', '-g', '50',
  '-c:a', 'aac', '-b:a', '96k', '-ac', '2', '-c:s:0', 'srt', '-c:s:1', 'ass', '-metadata:s:a:0', 'language=hin', '-metadata:s:a:1', 'language=eng',
  '-metadata:s:s:0', 'language=hin', '-metadata:s:s:1', 'language=eng', 'movie.mkv']);
ff(['-f', 'lavfi', '-i', 'testsrc2=size=320x180:rate=25', ...tone(440, 48000), ...tone(880, 48000), '-i', 'hi.srt', '-map', '0:v', '-map', '1:a', '-map', '2:a',
  '-map', '3', '-t', '60', '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '400k', '-g', '50', '-c:a:0', 'aac', '-c:a:1', 'libmp3lame', '-c:s', 'mov_text',
  '-metadata:s:a:0', 'language=hin', '-metadata:s:a:1', 'language=eng', '-metadata:s:s:0', 'language=hin', 'movie.mp4']);
ff([...tone(880, 48000), '-t', '5', '-c:a', 'ac3', 'ac3.mka']);
http.createServer((req, res) => {
  const f = dir + req.url.slice(1).split('?')[0];
  const size = fs.statSync(f).size;
  const m = /bytes=(\d+)-(\d*)/.exec(req.headers.range || '');
  if (!m) { res.writeHead(200, { 'Content-Length': size }); return fs.createReadStream(f).pipe(res); }
  const a = +m[1], b = Math.min(m[2] ? +m[2] : size - 1, size - 1);
  if (a >= size) { res.writeHead(416); return res.end(); }
  res.writeHead(206, { 'Content-Range': `bytes ${a}-${b}/${size}`, 'Content-Length': b - a + 1 });
  fs.createReadStream(f, { start: a, end: b }).pipe(res);
}).listen(0, function () { run(`http://localhost:${this.address().port}/`); });
let pass = 0, fail = 0;
const ok = (c, n, x) => { c ? pass++ : fail++; console.log(c ? 'PASS' : 'FAIL', n, c ? '' : JSON.stringify(x)); };
function freq(file) { // dominant frequency of decoded mono audio via zero crossings
  const pcm = cp.execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', '16000', '-f', 's16le', '-'], { maxBuffer: 1 << 26 });
  const n = pcm.length / 2; let z = 0, prev = 0;
  for (let i = 2000; i < n; i++) { const v = pcm.readInt16LE(i * 2); if (v && prev && (v > 0) !== (prev > 0)) z++; if (v) prev = v; }
  return { hz: Math.round(z / 2 / ((n - 2000) / 16000)), sec: n / 16000 };
}
async function collect(feed, secs) { const out = []; let r; while ((r = await feed.next())) { out.push(...r.frames); if (secs && r.upTo > secs) break; } return out; }
async function run(base) {
  for (const name of ['movie.mkv', 'movie.mp4']) {
    console.log('==', name);
    const src = new M.Source(base + name), p = await M.probe(src);
    console.log('  audio:', p.audio.map(a => `${a.label} [${a.hint}]`).join(' | '), ' subs:', p.subs.map(s => s.label + ':' + s.t.codec).join(' | '));
    ok(p.audio.length === 2 && p.subs.length === (name.endsWith('mkv') ? 2 : 1), 'tracks found', p);
    ok(/हिंदी/.test(p.audio[0].label) && /English/.test(p.audio[1].label), 'language names', p.audio.map(a => a.label));
    const Feed = p.type === 'mkv' ? M._feeds.MkvFeed : M._feeds.Mp4Feed;
    const t = p.audio[1].t;
    const all = await collect(new Feed(new M.Source(base + name), p.info, t));
    const isAac = /AAC|mp4a/.test(t.codec);
    const wrap = isAac ? M._adts(t) : x => x;
    fs.writeFileSync(dir + 'a2.' + (isAac ? 'aac' : 'mp3'), Buffer.concat(all.map(f => Buffer.from(wrap(f.data)))));
    const got = freq(dir + 'a2.' + (isAac ? 'aac' : 'mp3'));
    ok(Math.abs(got.hz - 880) < 15 && Math.abs(got.sec - 60) < 1, 'second audio track extracted intact (880Hz, 60s)', got);
    ok(all[0].time < 0.1 && all.every((f, i) => !i || f.time >= all[i - 1].time - 1e-6), 'timestamps ordered', all.slice(0, 3).map(f => f.time));
    const f2 = new Feed(new M.Source(base + name), p.info, t); await f2.seek(30);
    const r = await f2.next(); ok(r.frames[0].time <= 30.05 && r.frames[0].time > 20, 'seek to 30s', r.frames[0]?.time);
    for (const s of p.subs) {
      const fr = await collect(new Feed(new M.Source(base + name), p.info, s.t));
      const cues = fr.map(f => [f.time.toFixed(1), f.dur.toFixed(1), M._cueText(s.t.codec, f.data)]).filter(c => c[2]);
      console.log('  ', s.label, JSON.stringify(cues));
      if (s.label.includes('हिंदी')) ok(cues.length === 4 && cues[1][2] === 'दूसरी लाइन\nऔर तीसरी' && cues[2][0] === '31.2', 'hindi subtitle text + timing', cues);
      else ok(cues.length === 2 && cues[0][2] === 'Hello, friends\nsecond line, with comma' && cues[1][0] === '40.0', 'ASS subtitle cleaned', cues);
    }
  }
  const blob = new Blob([fs.readFileSync(dir + 'movie.mkv')]);
  const p = await M.probe(new M.Source(blob)); ok(p.audio.length === 2, 'local File input works');
  const ac = await M.probe(new M.Source(base + 'ac3.mka'));
  ok(ac.audio.length === 1 && ac.audio[0].hint.includes('Dolby'), 'AC3 detected as Dolby', ac.audio);
  const srt = M.parseSubtitles(fs.readFileSync(dir + 'hi.srt', 'utf8'));
  const ass = M.parseSubtitles(fs.readFileSync(dir + 'en.ass', 'utf8'));
  const vtt = M.parseSubtitles('WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nhi <c>there</c>\n');
  ok(srt.length === 4 && srt[2].start === 31.2 && ass.length === 2 && ass[0].end === 4 && vtt[0].text === 'hi there' && vtt[0].end === 2, 'external srt/ass/vtt', { srt, ass, vtt });
  console.log(`\n${pass} passed, ${fail} failed`); process.exit(fail ? 1 : 0);
}
