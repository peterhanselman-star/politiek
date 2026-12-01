/* Politiek – kleine PDF-tekstlezer voor Kamerstukken (moties/amendementen).
   Leest alleen wat in de PDF staat; verzint niets. Werkt in browser (DecompressionStream) en node (zlib). */
(function (root) {
  var WIN = { 0x80: '€', 0x82: '‚', 0x83: 'ƒ', 0x84: '„', 0x85: '…', 0x86: '†', 0x87: '‡', 0x88: 'ˆ', 0x89: '‰', 0x8A: 'Š', 0x8B: '‹', 0x8C: 'Œ', 0x8E: 'Ž',
    0x91: '‘', 0x92: '’', 0x93: '“', 0x94: '”', 0x95: '•', 0x96: '–', 0x97: '—', 0x98: '˜', 0x99: '™', 0x9A: 'š', 0x9B: '›', 0x9C: 'œ', 0x9E: 'ž', 0x9F: 'Ÿ', 0xAD: '-' };
  function latin1(u8, a, b) { var s = ''; for (var i = a; i < b; i += 8192) s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(b, i + 8192))); return s; }
  function dec(code) { return WIN[code] || String.fromCharCode(code); }

  /* Alle streams vinden: {obj, dict, data(Uint8Array)} */
  function streams(u8) {
    var s = latin1(u8, 0, u8.length), out = [], re = />>\s*stream\r?\n/g, m;
    while ((m = re.exec(s))) {
      var kop = s.lastIndexOf(' obj', m.index), nm = /(\d+)\s+0\s*$/.exec(s.slice(Math.max(0, kop - 20), kop));
      if (kop < 0 || !nm) continue;
      var dict = s.slice(kop + 4, m.index + 2);
      var start = m.index + m[0].length, len = /\/Length\s+(\d+)(?!\s+0\s+R)/.exec(dict);
      var end = len ? start + (+len[1]) : s.indexOf('endstream', start);
      out.push({ obj: +nm[1], dict: dict, data: u8.subarray(start, end) });
      re.lastIndex = end;
    }
    return { tekst: s, streams: out };
  }

  /* Pagina-volgorde: /Contents-verwijzingen van pagina's in /Kids-volgorde (best effort). */
  function inhoudVolgorde(s, objTekst) {
    function obj(n) { var m = new RegExp('(?:^|[^0-9])' + n + '\\s+0\\s+obj([\\s\\S]*?)endobj').exec(s); return m ? m[1] : (objTekst[n] || ''); }
    var cat = /\/Type\s*\/Catalog[\s\S]*?\/Pages\s+(\d+)\s+0\s+R/.exec(s) || /\/Pages\s+(\d+)\s+0\s+R[\s\S]*?\/Type\s*\/Catalog/.exec(s);
    var lijst = [];
    function loop(n, diepte) {
      if (diepte > 20) return; var o = obj(n);
      var kids = /\/Kids\s*\[([^\]]*)\]/.exec(o);
      if (kids && /\/Type\s*\/Pages/.test(o)) { kids[1].replace(/(\d+)\s+0\s+R/g, function (_, k) { loop(+k, diepte + 1); }); return; }
      var c = /\/Contents\s*(\[[^\]]*\]|\d+\s+0\s+R)/.exec(o);
      if (c) c[1].replace(/(\d+)\s+0\s+R/g, function (_, k) { lijst.push(+k); });
    }
    if (cat) loop(+cat[1], 0);
    return lijst;
  }

  /* Tokens van een content stream */
  function tokens(s) {
    var t = [], i = 0, n = s.length;
    while (i < n) {
      var c = s[i];
      if (/\s/.test(c)) { i++; continue; }
      if (c === '%') { while (i < n && s[i] !== '\n' && s[i] !== '\r') i++; continue; }
      if (c === '(') {
        var d = 1, str = ''; i++;
        while (i < n && d > 0) {
          var ch = s[i];
          if (ch === '\\') {
            var nx = s[i + 1];
            if (/[0-7]/.test(nx)) { var oct = /^[0-7]{1,3}/.exec(s.substr(i + 1, 3))[0]; str += String.fromCharCode(parseInt(oct, 8)); i += 1 + oct.length; continue; }
            var map = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f' };
            if (nx === '\r' || nx === '\n') { i += 2; if (nx === '\r' && s[i] === '\n') i++; continue; }
            str += map[nx] !== undefined ? map[nx] : nx; i += 2; continue;
          }
          if (ch === '(') d++; else if (ch === ')') { d--; if (!d) { i++; break; } }
          str += ch; i++;
        }
        t.push({ s: str }); continue;
      }
      if (c === '<' && s[i + 1] === '<') { t.push({ o: '<<' }); i += 2; continue; }
      if (c === '>' && s[i + 1] === '>') { t.push({ o: '>>' }); i += 2; continue; }
      if (c === '<') { var e = s.indexOf('>', i); var hex = s.slice(i + 1, e).replace(/\s/g, ''); if (hex.length % 2) hex += '0'; var hs = ''; for (var k = 0; k < hex.length; k += 2) hs += String.fromCharCode(parseInt(hex.substr(k, 2), 16)); t.push({ s: hs }); i = e + 1; continue; }
      if (c === '[' || c === ']') { t.push({ o: c }); i++; continue; }
      if (c === '/') { var m = /^\/[^\s\/\[\]()<>{}%]*/.exec(s.substr(i, 128)); t.push({ nm: m[0].slice(1) }); i += m[0].length; continue; }
      var w = /^[^\s\/\[\]()<>{}%]+/.exec(s.substr(i, 64))[0]; i += w.length;
      if (/^[+-]?(\d+\.?\d*|\.\d+)$/.test(w)) t.push({ n: parseFloat(w) }); else t.push({ o: w });
    }
    return t;
  }

  /* Tekstfragmenten met positie; Artifact (paginakop, ISSN, paginanummer) overslaan. */
  function fragmenten(cs, pagina) {
    var tk = tokens(cs), st = [], stack = [], frag = [];
    var tm = [1, 0, 0, 1, 0, 0], lm = [1, 0, 0, 1, 0, 0], TL = 0, fs = 1;
    function artifact() { return stack.indexOf('Artifact') >= 0; }
    function zet(tx, ty) { lm = [lm[0], lm[1], lm[2], lm[3], lm[4] + tx * lm[0] + ty * lm[2], lm[5] + tx * lm[1] + ty * lm[3]]; tm = lm.slice(); }
    function toon(str) {
      if (artifact()) return;
      var t = ''; for (var i = 0; i < str.length; i++) t += dec(str.charCodeAt(i));
      frag.push({ p: pagina, x: tm[4], y: tm[5], h: Math.abs(tm[3] * fs) || fs, t: t, tag: stack[stack.length - 1] || '' });
    }
    for (var i = 0; i < tk.length; i++) {
      var x = tk[i];
      if (x.o === undefined || x.o === '[' || x.o === ']' || x.o === '<<' || x.o === '>>') { st.push(x); continue; }
      var op = x.o, a = st; st = [];
      if (op === 'BDC' || op === 'BMC') { var nmTok = a.filter(function (q) { return q.nm !== undefined; })[0]; stack.push(nmTok ? nmTok.nm : ''); }
      else if (op === 'EMC') stack.pop();
      else if (op === 'BT') { tm = [1, 0, 0, 1, 0, 0]; lm = tm.slice(); }
      else if (op === 'Tf') { fs = (a[a.length - 1] || {}).n || 1; }
      else if (op === 'Tm') { var v = a.filter(function (q) { return q.n !== undefined; }).map(function (q) { return q.n; }).slice(-6); tm = v; lm = v.slice(); }
      else if (op === 'Td' || op === 'TD') { var n2 = a.filter(function (q) { return q.n !== undefined; }).slice(-2); if (op === 'TD') TL = -n2[1].n; zet(n2[0].n, n2[1].n); }
      else if (op === 'TL') TL = a[a.length - 1].n;
      else if (op === 'T*') zet(0, -TL);
      else if (op === 'Tj') { var sTok = a.filter(function (q) { return q.s !== undefined; }).pop(); if (sTok) toon(sTok.s); }
      else if (op === "'" || op === '"') { zet(0, -TL); var s2 = a.filter(function (q) { return q.s !== undefined; }).pop(); if (s2) toon(s2.s); }
      else if (op === 'TJ') {
        var buf = '';
        a.forEach(function (q) { if (q.s !== undefined) buf += q.s; else if (q.n !== undefined && q.n < -250) buf += ' '; });
        toon(buf);
      }
    }
    return frag;
  }

  /* Fragmenten -> regels -> alinea's */
  function opbouw(frag) {
    var regels = [];
    frag.forEach(function (f) {
      var r = regels[regels.length - 1];
      if (r && r.p === f.p && Math.abs(r.y - f.y) < Math.max(1.5, f.h * 0.4)) { r.t += f.t; return; }
      regels.push({ p: f.p, y: f.y, h: f.h, t: f.t, tag: f.tag });
    });
    regels.forEach(function (r) { r.t = r.t.replace(/\s+/g, ' ').trim(); });
    regels = regels.filter(function (r) { return r.t; });
    var alineas = [], cur = null;
    for (var i = 0; i < regels.length; i++) {
      var r = regels[i], vorige = regels[i - 1];
      var nieuw = !cur || !vorige || r.p !== vorige.p ? true : (vorige.y - r.y) > r.h * 1.6 || (vorige.y - r.y) < 0;
      if (r.p !== (vorige && vorige.p) && cur && i > 0) nieuw = !/[a-z,;-]$/.test(cur.t); /* alinea loopt door over pagina */
      if (nieuw) { cur = { t: r.t, h: r.h, tag: r.tag }; alineas.push(cur); }
      else {
        var t = cur.t;
        if (/[a-zà-ÿ]-$/.test(t) && /^[a-zà-ÿ]/.test(r.t) && !/^(en|of|tot|als|t\/m)\b/.test(r.t)) cur.t = t.slice(0, -1) + r.t;
        else if (/-$/.test(t)) cur.t = t + r.t;
        else cur.t = t + ' ' + r.t;
      }
    }
    return alineas;
  }

  function inflateBrowser(data) {
    var ds = new DecompressionStream('deflate');
    var w = new Response(new Blob([data]).stream().pipeThrough(ds));
    return w.arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }

  /* Hoofdfunctie: Uint8Array -> Promise<{alineas:[{t,h}], ruw}> */
  function lees(u8, inflate) {
    inflate = inflate || inflateBrowser;
    var f = streams(u8);
    var kandidaten = f.streams.filter(function (x) { return /FlateDecode/.test(x.dict) && !/\/Subtype|\/Type|\/Length1|\/N\s+\d|\/DecodeParms/.test(x.dict); });
    var objStm = f.streams.filter(function (x) { return /\/Type\s*\/ObjStm/.test(x.dict); });
    return Promise.all(kandidaten.map(function (x) { return Promise.resolve(inflate(x.data)).then(function (d) { return latin1(d, 0, d.length); }, function () { return ''; }); }))
      .then(function (teksten) {
        return Promise.all(objStm.map(function (x) { return Promise.resolve(inflate(x.data)).then(function (d) { return latin1(d, 0, d.length); }, function () { return ''; }); }))
          .then(function (objTeksten) {
            /* objecten uit object streams (voor de paginaboom) */
            var objTekst = {};
            objStm.forEach(function (x, i) {
              var t = objTeksten[i], N = +(/\/N\s+(\d+)/.exec(x.dict) || [0, 0])[1], F = +(/\/First\s+(\d+)/.exec(x.dict) || [0, 0])[1];
              var kop = t.slice(0, F).trim().split(/\s+/).map(Number);
              for (var k = 0; k < N; k++) objTekst[kop[2 * k]] = t.slice(F + kop[2 * k + 1], k + 1 < N ? F + kop[2 * k + 3] : t.length);
            });
            var volg = inhoudVolgorde(f.tekst + '\n' + Object.keys(objTekst).map(function (k) { return k + ' 0 obj' + objTekst[k] + 'endobj'; }).join('\n'), objTekst);
            var perObj = {}; kandidaten.forEach(function (x, i) { perObj[x.obj] = teksten[i]; });
            var inhoud = volg.length && volg.every(function (n) { return perObj[n] !== undefined; }) ? volg.map(function (n) { return perObj[n]; }) :
              teksten.filter(function (t) { return /\bBT\b/.test(t) && /T[jJ]/.test(t); });
            var frag = [];
            inhoud.forEach(function (cs, pi) { frag = frag.concat(fragmenten(cs, pi)); });
            return { alineas: opbouw(frag), paginas: inhoud.length };
          });
      });
  }

  /* Alleen het stuk zelf: vanaf de kop (MOTIE/AMENDEMENT/…) tot het eind; voet- en kopregels eruit. */
  function stuk(alineas) {
    var weg = /^(kst-\d|ISSN \d|’s-Gravenhage \d{4}|'s-Gravenhage \d{4}|Tweede Kamer, vergaderjaar \d{4}|Tweede Kamer der Staten-Generaal$|Vergaderjaar \d{4})/;
    var a = alineas.filter(function (x) { return !weg.test(x.t) && !/^\d{1,3}$/.test(x.t); });
    var i = -1;
    for (var k = 0; k < a.length; k++) { if (/\b(MOTIE|AMENDEMENT)\b/.test(a[k].t)) { i = k; break; } }
    if (i < 0) for (var k2 = 0; k2 < a.length; k2++) { if (/^Nr\. \d+/.test(a[k2].t)) { i = k2; break; } }
    var kop = i >= 0 ? a[i].t.replace(/^Nr\. ?\d+\s*/, '') : '', datum = '';
    var m = /^(.*?)\s+((?:Voorgesteld|Ontvangen)\b.*)$/.exec(kop);
    if (m) { kop = m[1]; datum = m[2]; }
    var rest = i >= 0 ? a.slice(i + 1) : a;
    return { kop: kop, datum: datum, alineas: rest.map(function (x) { return x.t; }) };
  }

  /* Word-bestand (.docx): sommige amendementen staan zo in de TK-database. */
  function inflateRawBrowser(data) {
    var ds = new DecompressionStream('deflate-raw');
    return new Response(new Blob([data]).stream().pipeThrough(ds)).arrayBuffer().then(function (b) { return new Uint8Array(b); });
  }
  function leesDocx(u8, inflateRaw) {
    inflateRaw = inflateRaw || inflateRawBrowser;
    var dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength), eocd = -1;
    for (var i = u8.length - 22; i >= Math.max(0, u8.length - 70000); i--) if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) return Promise.reject(new Error('geen zip'));
    var n = dv.getUint16(eocd + 10, true), p = dv.getUint32(eocd + 16, true), doel = null;
    for (var k = 0; k < n; k++) {
      var methode = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true), nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true), off = dv.getUint32(p + 42, true);
      var naam = latin1(u8, p + 46, p + 46 + nl);
      if (naam === 'word/document.xml') doel = { m: methode, c: csize, o: off };
      p += 46 + nl + el + cl;
    }
    if (!doel) return Promise.reject(new Error('geen document.xml'));
    var lo = doel.o, start = lo + 30 + dv.getUint16(lo + 26, true) + dv.getUint16(lo + 28, true);
    var data = u8.subarray(start, start + doel.c);
    return Promise.resolve(doel.m === 0 ? data : inflateRaw(data)).then(function (x) {
      var xml = new TextDecoder('utf-8').decode(x);
      var ent = function (t) { return t.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, function (_, d) { return String.fromCharCode(+d); }).replace(/&amp;/g, '&'); };
      var alineas = [];
      (xml.match(/<w:p[ >][\s\S]*?<\/w:p>/g) || []).forEach(function (pp) {
        var t = '';
        pp.replace(/<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\/>/g, function (m0, txt) { t += txt !== undefined ? ent(txt) : ' '; return m0; });
        t = t.replace(/\s+/g, ' ').trim(); if (t) alineas.push({ t: t, h: 10 });
      });
      return { alineas: alineas, paginas: 0, docx: true };
    });
  }
  /* Kiest zelf: PDF of Word. */
  function leesBestand(u8, inflate, inflateRaw) {
    if (u8[0] === 0x25 && u8[1] === 0x50) return lees(u8, inflate);
    if (u8[0] === 0x50 && u8[1] === 0x4b) return leesDocx(u8, inflateRaw);
    return Promise.reject(new Error('onbekend bestand'));
  }

  var api = { lees: lees, leesDocx: leesDocx, leesBestand: leesBestand, stuk: stuk };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PdfTekst = api;
})(this);
