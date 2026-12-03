/* Politiek – app. Alleen echte gegevens uit TK Open Data. */
(function () {
  var L = window.PolitiekLib;
  var CACHE_KEY = 'politiek-nieuw-v2';
  var ALLES = [], BYID = {}, META = {}, PARTIJEN = [];
  var staat = { soort: 'Alles', q: '', datum: '', stem: 'Alles', eens: 'Alles', toon: 30, open: {}, kies: [], tekstOpen: {} };
  var main = document.getElementById('main');
  var RENDER_GEN = 0, EERSTE_KAARTEN = 20;
  var THEMA_AUTO = {}, THEMA_INDEX = null, THEMA_OV = null, themaRev = 0;
  var themaBezig = false, themaWacht = [], themaBouwId = 0;
  var TAB_TOP = { '#/': 1, '#/themas': 1, '#/partijen': 1 };
  var tabBewaar = {};
  var liveBezig = false, routeWacht = false;
  var MAAND = ['januari','februari','maart','april','mei','juni','juli','augustus','september','oktober','november','december'];
  var DAG = ['zondag','maandag','dinsdag','woensdag','donderdag','vrijdag','zaterdag'];
  var SOORTEN = [['Alles','Alles'],['Motie','Moties'],['Wet','Wetten'],['Amendement','Amendementen'],['Overig','Overig']];

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
  function datumNL(d) { if (!d) return ''; var x = new Date(d + 'T12:00:00'); return DAG[x.getDay()] + ' ' + x.getDate() + ' ' + MAAND[x.getMonth()] + ' ' + x.getFullYear(); }
  function kortDatum(d) { var x = new Date(d + 'T12:00:00'); return x.getDate() + ' ' + MAAND[x.getMonth()].slice(0, 3) + ' ' + x.getFullYear(); }
  function getal(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, '.'); }
  function label(n) { if (META.namen && !META.namen[n] && META.namen['Lid ' + n]) return 'Lid ' + n; return n; }
  var KORT = { 'ChristenUnie': 'CU', 'GroenLinks-PvdA': 'GL-PvdA' };
  function kortLabel(n) { return KORT[n] || label(n); }
  function zetels(n) { return (META.zetels && META.zetels[n]) || 0; }
  function soortLabel(r) { return { Wetgeving: 'Wet', Initiatiefwetgeving: 'Initiatiefwet', Begroting: 'Begroting' }[r.s] || r.s || 'Overig'; }
  function uitslagTekst(r) { return { A: 'Aangenomen', V: 'Verworpen', N: 'Niet aangenomen', G: 'Stemmen gestaakt' }[r.r] || r.bt; }
  function zetelTekst(r) {
    if (r.vz == null) { var m = (r.bt || '').match(/\(.*\)/); return m ? m[0] : ''; }
    return r.vz + ' – ' + r.tz;
  }

  /* ---------- gegevens ---------- */
  function zetAlles(lijst) {
    BYID = {}; lijst.forEach(function (r) { BYID[r.id] = r; });
    ALLES = Object.keys(BYID).map(function (k) { return BYID[k]; }).sort(L.sortNieuwste);
    var gezien = {};
    ALLES.forEach(function (r) { Object.keys(r.p).forEach(function (n) { if (!gezien[n] || r.d > gezien[n]) gezien[n] = r.d; }); });
    var laatsteDag = ALLES.length ? ALLES[0].d : '';
    PARTIJEN = Object.keys(gezien).map(function (n) {
      return { n: n, laatst: gezien[n], oud: !!((META.namen && META.namen[n] && META.namen[n].tot) || (laatsteDag && gezien[n] < verschuif(laatsteDag, -30))) };
    }).sort(function (a, b) { return (a.oud - b.oud) || (zetels(b.n) - zetels(a.n)) || a.n.localeCompare(b.n); });
    THEMA_INDEX = null;
    themaBouwId++;
    themaBezig = false;
  }
  function verschuif(d, dagen) { var x = new Date(d + 'T12:00:00'); x.setDate(x.getDate() + dagen); return x.toISOString().slice(0, 10); }

  function leesCache() { try { return JSON.parse(localStorage.getItem(CACHE_KEY)) || null; } catch (e) { return null; } }

  function start() {
    fetch('data.json').then(function (r) { return r.json(); }).then(function (snap) {
      META = snap;
      var lijst = L.decode(snap.data);
      var c = leesCache();
      if (c && c.vanaf && c.recs) {
        lijst = lijst.filter(function (r) { return r.d < c.vanaf; }).concat(c.recs);
      }
      zetAlles(lijst);
      zetStatus(c && c.tijd ? 'Bijgewerkt ' + tijdTekst(c.tijd) : 'Lijst tot ' + kortDatum(ALLES[0].d));
      route();
      startThemaVooraf();
      bijwerken();
    }).catch(function (e) { main.innerHTML = '<div class="leeg">Kon de gegevens niet laden.</div>'; });
  }

  function tijdTekst(iso) {
    var x = new Date(iso), nu = new Date();
    var t = ('0' + x.getHours()).slice(-2) + ':' + ('0' + x.getMinutes()).slice(-2);
    return (x.toDateString() === nu.toDateString() ? 'vandaag ' : kortDatum(x.toISOString().slice(0, 10)) + ' ') + t;
  }
  function zetStatus(t) { document.getElementById('status').textContent = getal(ALLES.length) + ' stemmingen · ' + t; }

  /* Live bijhalen: alles vanaf (laatste stemdag − 14 dagen) opnieuw ophalen en vervangen. */
  function bijwerken() {
    if (!ALLES.length || !navigator.onLine && navigator.onLine !== undefined) return;
    var vanaf = verschuif(ALLES[0].d, -14);
    zetStatus('nieuwe stemmingen ophalen…');
    liveBezig = true;
    L.fetchSince(vanaf).then(function (nieuw) {
      if (!nieuw.length) throw new Error('leeg');
      var oudAantal = ALLES.length, oudEerste = ALLES[0].id;
      var lijst = ALLES.filter(function (r) { return r.d < vanaf; }).concat(nieuw);
      var tijd = new Date().toISOString();
      function afronden() {
        zetAlles(lijst);
        var moet = ALLES.length !== oudAantal || ALLES[0].id !== oudEerste;
        zetStatus('Bijgewerkt ' + tijdTekst(tijd));
        tabBewaar = {};
        startThemaVooraf();
        if (moet) { pendingLiveRoute = true; planLiveRoute(); }
        setTimeout(function () {
          try { localStorage.setItem(CACHE_KEY, JSON.stringify({ vanaf: vanaf, tijd: tijd, recs: nieuw })); } catch (e) {}
        }, 0);
      }
      setTimeout(function () { afronden(); liveBezig = false; }, 0);
    }).catch(function () {
      liveBezig = false;
      var c = leesCache();
      zetStatus('Geen verbinding · ' + (c && c.tijd ? 'stand van ' + tijdTekst(c.tijd) : 'lijst tot ' + kortDatum(ALLES[0].d)));
    });
  }

  /* ---------- filteren ---------- */
  function past(r, partij, groep) {
    if (staat.soort !== 'Alles' && r.g !== staat.soort) return false;
    if (staat.datum && r.d !== staat.datum) return false;
    if (partij && staat.stem !== 'Alles') {
      var v = r.p[partij]; var c = typeof v === 'string' ? v : (v ? 'S' : '');
      if (c !== staat.stem) return false;
    }
    if (groep && staat.eens !== 'Alles' && eensCode(r, groep) !== staat.eens) return false;
    if (staat.q) {
      var t = (r.o + ' ' + r.ti + ' ' + r.ks + ' ' + r.zn).toLowerCase();
      var woorden = staat.q.toLowerCase().split(/\s+/).filter(Boolean);
      for (var i = 0; i < woorden.length; i++) if (t.indexOf(woorden[i]) < 0) return false;
    }
    return true;
  }

  function filterHtml(metStem) {
    var wis = staat.datum || staat.q || staat.soort !== 'Alles' || (metStem === true && staat.stem !== 'Alles') || (metStem === 'vergelijk' && staat.eens !== 'Alles') ? '<button class="wis" id="wis">Wis</button>' : '';
    var soort = '<select id="soort">' + SOORTEN.map(function (s) {
      return '<option value="' + s[0] + '"' + (staat.soort === s[0] ? ' selected' : '') + '>' + (s[0] === 'Alles' ? 'Alle soorten' : s[1]) + '</option>';
    }).join('') + '</select>';
    var datum = '<div class="datumknop' + (staat.datum ? ' gekozen' : '') + '"><span>' + (staat.datum ? '📅 ' + kortDatum(staat.datum) : '📅 Alle datums') + '</span>' +
      '<input id="dt" type="date" min="' + (META.start || '') + '" value="' + esc(staat.datum) + '" aria-label="Kies datum"></div>';
    var zoek = '<input id="q" type="search" placeholder="Zoek onderwerp…" value="' + esc(staat.q) + '" enterkeyhint="search">';
    /* tab Stemmingen: soort en datum naast elkaar, zodat het eerste kaartje (met Toon tekst) hoger in beeld staat */
    if (!metStem) return '<div class="zoek">' + zoek + wis + '</div><div class="zoek">' + soort + datum + '</div>';
    var h = '<div class="zoek">' + zoek + '</div><div class="zoek">' + soort;
    if (metStem === 'vergelijk') h += '<select id="eens">' + [['Alles', 'Alles'], ['E', 'Alleen eens'], ['O', 'Alleen oneens']].map(function (s) {
      return '<option value="' + s[0] + '"' + (staat.eens === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
    }).join('') + '</select>';
    else h += '<select id="stem">' + [['Alles', 'Alle stemmen'], ['V', 'Voor'], ['T', 'Tegen'], ['N', 'Niet gestemd']].map(function (s) {
      return '<option value="' + s[0] + '"' + (staat.stem === s[0] ? ' selected' : '') + '>' + s[1] + '</option>';
    }).join('') + '</select>';
    return h + '</div><div class="zoek">' + datum + wis + '</div>';
  }
  function koppelFilters(her) {
    document.getElementById('soort').onchange = function () { staat.soort = this.value; staat.toon = 30; her(); };
    var ee = document.getElementById('eens'); if (ee) ee.onchange = function () { staat.eens = this.value; staat.toon = 30; her(); };
    var se = document.getElementById('stem'); if (se) se.onchange = function () { staat.stem = this.value; staat.toon = 30; her(); };
    var q = document.getElementById('q'), t;
    q.oninput = function () { clearTimeout(t); t = setTimeout(function () { staat.q = q.value.trim(); staat.toon = 30; her(true); }, 350); };
    var dt = document.getElementById('dt'); dt.onchange = function () { staat.datum = dt.value; staat.toon = 30; her(); };
    var w = document.getElementById('wis'); if (w) w.onclick = function () { staat.q = ''; staat.datum = ''; staat.soort = 'Alles'; staat.stem = 'Alles'; staat.eens = 'Alles'; staat.toon = 30; her(); };
  }

  /* ---------- kaartje ---------- */
  function partijIcoon(c) { return c === 'V' ? '✓' : c === 'T' ? '✗' : c === 'N' ? '–' : '½'; }
  function partijenHtml(r) {
    var namen = Object.keys(r.p).sort(function (a, b) { return (zetels(b) - zetels(a)) || a.localeCompare(b); });
    if (!namen.length) return '<div class="noot">De Tweede Kamer geeft bij deze stemming geen stemmen per partij.</div>';
    return '<div class="partijen">' + namen.map(function (n) {
      var v = r.p[n], c = typeof v === 'string' ? v : 'S';
      var extra = c === 'S' ? '<span class="split">' + v.v + ' voor · ' + v.t + ' tegen' + (v.n ? ' · ' + v.n + ' niet' : '') + '</span>' : '';
      return '<div class="pt"><span class="ico ' + c + '">' + partijIcoon(c) + '</span><span class="nm">' + esc(kortLabel(n)) + extra + '</span></div>';
    }).join('') + '</div>';
  }
  /* Korte titel voor op het kaartje: volle breedte, zonder 'gewijzigde', kamerstuk-nummers en t.v.v. */
  function titelOpKaart(r) {
    var o = (r.o || r.ti || '').trim();
    o = o.replace(/\s*\((?:t\.v\.v\.|ter vervanging van)[^)]*\)\s*$/i, '');
    o = o.replace(/\s*\(\d{4,5}[-–][^)]*\)\s*$/, '');
    var m = o.match(/^((?:nader\s+)?gewijzigde?\s+)?(motie|amendement)\s+van\s+(?:het lid|de leden)\s+(.+?)\s+over\s+([\s\S]+)$/i);
    var t;
    if (m) t = m[2].charAt(0).toUpperCase() + m[2].slice(1).toLowerCase() + ' ' + namenKort(m[3]) + ': ' + m[4];
    else t = o.replace(/^Wijziging van de /i, '').replace(/^Wijziging van /i, '');
    t = t.replace(/\s+/g, ' ').trim();
    var max = 90;
    if (t.length <= max) return t;
    var k = t.slice(0, max), sp = k.lastIndexOf(' ');
    return (sp > 50 ? k.slice(0, sp) : k) + '…';
  }
  function uitklapInhoud(r, stand) {
    var h = '<div class="volledig"><div class="voltitel">' + esc(r.o || r.ti) + '</div>';
    if (r.ks) h += '<div class="regel">Kamerstuk <b>' + esc(r.ks) + '</b></div>';
    var ap = oordeel(r);
    if (ap) h += '<div class="regel">Oordeel kabinet: <b>' + esc(ap) + '</b></div>';
    if (r.h) h += '<div class="regel">Hoofdelijke stemming (elk Kamerlid apart)</div>';
    if (r.vg) h += '<div class="noot">Achteraf als vergissing gemeld door: ' + r.vg.map(label).map(esc).join(', ') + '. De uitslag blijft zoals gestemd.</div>';
    if (r.ti && r.o && r.ti !== r.o) h += '<div class="noot">Hoort bij: ' + esc(r.ti) + '</div>';
    h += '</div>';
    if (stand === 'laden') h += '<div class="laden">Tekst ophalen…</div>';
    else if (stand === 'fout') { /* caller vult aan */ }
    else if (r.di && (tekstCache()[r.di] || {}).a) h += tekstHtml(r);
    else if (r.di) h += '<div class="laden">Tekst ophalen…</div>';
    h += '<a class="link" href="' + esc(L.tkLink(r)) + '" target="_blank" rel="noopener">Bekijk op tweedekamer.nl ›</a>';
    h += '<button class="knop deel" data-deel="' + r.id + '">Deel ↗︎</button>';
    return h;
  }
  function kaartHtml(r) {
    var h = '<div class="kaart" id="k-' + r.id + '">';
    h += '<div class="kop"><span class="datum">' + datumNL(r.d) + ' · ' + esc(soortLabel(r)) + '</span></div>';
    h += '<div class="titel">' + esc(titelOpKaart(r)) + '</div>';
    h += themaRegelHtml(r);
    h += '<div class="uitslag ' + r.r + '">' + uitslagTekst(r) + ' <span>' + esc(zetelTekst(r)) + '</span></div>';
    if (r.h) h += '<div class="regel">Hoofdelijke stemming (elk Kamerlid apart)</div>';
    h += partijenHtml(r);
    if (Object.keys(r.p).some(function (n) { return typeof r.p[n] !== 'string'; })) h += '<div class="noot">½ = fractie stemde verdeeld.</div>';
    if (r.di) h += '<button class="knop tekstknop" data-tekst="' + r.id + '">' + (staat.tekstOpen[r.id] ? 'Verberg tekst ▴' : 'Toon volledige tekst ▾') + '</button>' +
      '<div class="tekstvak" id="tv-' + r.id + '">' + (staat.tekstOpen[r.id] ? uitklapInhoud(r) : '') + '</div>';
    else h += '<button class="knop deel" data-deel="' + r.id + '">Deel ↗︎</button>';
    return h + '</div>';
  }


  /* ---------- thema's ---------- */
  var THEMA_KEY = 'politiek-themas-v1';
  function themaOverrides() {
    if (THEMA_OV) return THEMA_OV;
    try { THEMA_OV = JSON.parse(localStorage.getItem(THEMA_KEY)) || {}; } catch (e) { THEMA_OV = {}; }
    return THEMA_OV;
  }
  function autoThema(r) {
    if (!r) return 'overig';
    if (THEMA_AUTO[r.id] != null) return THEMA_AUTO[r.id];
    return (THEMA_AUTO[r.id] = L.themaVan(r));
  }
  function themaId(r) { return themaOverrides()[r.id] || autoThema(r); }
  function bouwThemaIndex() {
    var ov = themaOverrides(), i, r, id;
    THEMA_INDEX = {};
    L.THEMAS.forEach(function (t) { THEMA_INDEX[t.id] = []; });
    for (i = 0; i < ALLES.length; i++) {
      r = ALLES[i];
      id = ov[r.id] || autoThema(r);
      if (!THEMA_INDEX[id]) THEMA_INDEX[id] = [];
      THEMA_INDEX[id].push(r);
    }
  }
  function wanneerThemasKlaar(fn) {
    if (THEMA_INDEX) { fn(); return; }
    themaWacht.push(fn);
    if (themaBezig) return;
    themaBezig = true;
    var mijn = ++themaBouwId, i = 0;
    function stuk() {
      if (mijn !== themaBouwId) {
        themaBezig = false;
        if (themaWacht.length) wanneerThemasKlaar(function () {});
        return;
      }
      var n = ALLES.length;
      if (!n) { klaar(); return; }
      var cached = THEMA_AUTO[ALLES[i].id] != null;
      var eind = Math.min(i + (cached ? 400 : 40), n);
      for (; i < eind; i++) autoThema(ALLES[i]);
      if (i < n) setTimeout(stuk, 0);
      else klaar();
    }
    function klaar() {
      if (mijn !== themaBouwId) {
        themaBezig = false;
        if (themaWacht.length) wanneerThemasKlaar(function () {});
        return;
      }
      bouwThemaIndex();
      themaBezig = false;
      var w = themaWacht; themaWacht = [];
      w.forEach(function (f) { f(); });
    }
    setTimeout(stuk, 0);
  }
  function startThemaVooraf() { wanneerThemasKlaar(function () {}); }
  function zetThema(id, th) {
    var r = BYID[id], o = themaOverrides(), auto = autoThema(r);
    var oud = o[id] || auto;
    if (!th || th === auto) delete o[id]; else o[id] = th;
    THEMA_OV = o;
    try { localStorage.setItem(THEMA_KEY, JSON.stringify(o)); } catch (e) {}
    var nieuw = o[id] || auto;
    if (THEMA_INDEX && oud !== nieuw) {
      THEMA_INDEX[oud] = (THEMA_INDEX[oud] || []).filter(function (x) { return x.id !== id; });
      if (!THEMA_INDEX[nieuw]) THEMA_INDEX[nieuw] = [];
      THEMA_INDEX[nieuw].push(r);
      THEMA_INDEX[nieuw].sort(L.sortNieuwste);
    }
    themaRev++;
    tabBewaar = {};
  }
  function themaRegelHtml(r) {
    var id = themaId(r), auto = autoThema(r), gekozen = themaOverrides()[r.id];
    var h = '<div class="themaregel"><span class="themalabel">' + esc(L.themaNaam(id)) + '</span>';
    h += '<label class="themakies">Wijzig <select data-thema="' + r.id + '" aria-label="Wijzig thema">';
    L.THEMAS.forEach(function (t) {
      h += '<option value="' + t.id + '"' + (t.id === id ? ' selected' : '') + '>' + esc(t.naam) + (t.id === auto && gekozen ? ' (automatisch)' : '') + '</option>';
    });
    return h + '</select></label></div>';
  }
  function koppelThema(el) {
    el.querySelectorAll('select[data-thema]').forEach(function (s) {
      s.onchange = function () {
        zetThema(s.dataset.thema, s.value);
        var r = BYID[s.dataset.thema];
        var lab = s.closest('.themaregel') && s.closest('.themaregel').querySelector('.themalabel');
        if (lab) lab.textContent = L.themaNaam(themaId(r));
        if (location.hash.indexOf('#/thema/') === 0) route(true);
      };
    });
  }
  function stemmingenInThema(th) {
    if (!THEMA_INDEX) bouwThemaIndex();
    return THEMA_INDEX[th] || [];
  }
  function meerHtml(toon, tot) {
    return '<button class="knop" id="meer">Toon meer (' + getal(toon) + ' van ' + getal(tot) + ')</button>';
  }
  function zetScrollMeer(fn) {
    if (window.__politiekScrollMeer) window.removeEventListener('scroll', window.__politiekScrollMeer);
    window.__politiekScrollMeer = function () {
      if (!fn) return;
      var meer = document.getElementById('meer');
      if (!meer) return;
      if (meer.getBoundingClientRect().top < window.innerHeight + 500) fn();
    };
    window.addEventListener('scroll', window.__politiekScrollMeer, { passive: true });
  }
  function koppelMeer(onMeer) {
    var m = document.getElementById('meer');
    if (m) m.onclick = onMeer;
    zetScrollMeer(m ? onMeer : null);
  }
  function renderKaarten(el, lijst, prefix, leeg, onMeer) {
    var gen = RENDER_GEN, toon = staat.toon, i;
    var eerste = Math.min(EERSTE_KAARTEN, toon, lijst.length);
    var lh = prefix || '';
    for (i = 0; i < eerste; i++) lh += kaartHtml(lijst[i]);
    if (!lijst.length) lh += leeg || '';
    if (lijst.length > toon) lh += meerHtml(toon, lijst.length);
    el.innerHTML = lh;
    koppelDeelKaart(el);
    koppelMeer(onMeer);
    if (eerste < Math.min(toon, lijst.length)) {
      setTimeout(function () {
        if (gen !== RENDER_GEN || !el.parentNode) return;
        var meer = document.getElementById('meer');
        var tmp = document.createElement('div'), h = '', j;
        for (j = eerste; j < Math.min(toon, lijst.length); j++) h += kaartHtml(lijst[j]);
        tmp.innerHTML = h;
        while (tmp.firstChild) el.insertBefore(tmp.firstChild, meer);
        koppelDeelKaart(el);
      }, 0);
    }
  }
  function themaStats(th) {
    var lijst = stemmingenInThema(th), uit = [];
    PARTIJEN.filter(function (p) { return !p.oud; }).forEach(function (p) {
      var v = 0, t = 0, n = 0;
      lijst.forEach(function (r) {
        var s = r.p[p.n];
        if (s === 'V') v++; else if (s === 'T') t++; else if (s === 'N') n++;
      });
      if (v + t + n) uit.push({ naam: p.n, v: v, t: t, niet: n, pct: (v + t) ? Math.round(100 * v / (v + t)) : null });
    });
    return uit;
  }
  function tekenThemas() {
    var h = '<div class="telling">Stemmingen automatisch in een thema gezet. Tik op een thema voor de kaartjes. Je kunt het thema per motie wijzigen.</div><div class="themalijst">';
    L.THEMAS.forEach(function (t) {
      var n = (THEMA_INDEX[t.id] || []).length;
      h += '<button class="themakn" data-th="' + t.id + '"><span class="tn">' + esc(t.naam) + '</span><span class="ta">' + getal(n) + '</span></button>';
    });
    main.innerHTML = h + '</div>';
    main.querySelectorAll('[data-th]').forEach(function (b) { b.onclick = function () { go('#/thema/' + b.dataset.th); }; });
  }
  function schermThemas() {
    zetNav('th', "Thema's");
    if (THEMA_INDEX) { tekenThemas(); return; }
    var gen = RENDER_GEN;
    main.innerHTML = '<div class="telling">Thema\'s indelen…</div>';
    wanneerThemasKlaar(function () {
      if (gen !== RENDER_GEN) return;
      tekenThemas();
    });
  }
  function partijBalkHtml(s) {
    var tot = s.v + s.t, pv = tot ? Math.round(100 * s.v / tot) : 0, pt = tot ? 100 - pv : 0;
    var balk = tot ? '<div class="tbalk" aria-hidden="true"><span class="tv" style="width:' + pv + '%"></span><span class="tt" style="width:' + pt + '%"></span></div>' : '<div class="tbalk leeg"></div>';
    var pct = s.pct == null ? 'geen voor/tegen' : (s.pct + '% voor');
    return '<div class="tpct">' + pct + '</div>' + balk + '<div class="tcijfers"><span class="tvk">' + s.v + ' voor</span> · <span class="ttk">' + s.t + ' tegen</span>' + (s.niet ? ' · ' + s.niet + ' niet' : '') + '</div>';
  }
  function schermThema(th, partij, alleenLijst) {
    var meta = L.THEMAS.filter(function (t) { return t.id === th; })[0];
    if (!meta) { main.innerHTML = '<div class="leeg">Onbekend thema.</div>'; return; }
    zetNav('th', meta.naam);
    if (!THEMA_INDEX) {
      var genW = RENDER_GEN;
      if (!alleenLijst) main.innerHTML = '<div class="telling">Thema\'s indelen…</div>';
      wanneerThemasKlaar(function () { if (genW === RENDER_GEN) schermThema(th, partij); });
      return;
    }
    var lijst = stemmingenInThema(th);
    if (partij) lijst = lijst.filter(function (r) { var s = r.p[partij]; return s === 'V' || s === 'T' || s === 'N' || (s && typeof s !== 'string'); });
    zetNav('th', meta.naam);
    if (!alleenLijst) {
      var h = '<button class="terug" onclick="go(\'#/themas\')">‹ Alle thema\'s</button>';
      if (partij) {
        h += '<button class="terug" onclick="go(\'#/thema/' + th + '\')">‹ ' + esc(meta.naam) + '</button>';
        h += '<div class="telling">Stemmingen in dit thema waarbij ' + esc(label(partij)) + ' voor, tegen of niet stemde.</div>';
        h += '<div id="lijst"></div>';
      } else {
        h += '<div class="themakoprij"><div class="telling">' + getal(lijst.length) + ' stemmingen in dit thema</div>';
        h += '<button class="knop naaroverzicht" type="button" id="naar-overzicht">Overzicht per partij ↓</button></div>';
        h += '<div id="lijst"></div>';
        h += '<div id="overzicht"><div class="sectie">Overzicht per partij</div><div class="themapartijen">';
        themaStats(th).forEach(function (s) {
          h += '<button class="tpartij" data-p="' + esc(s.naam) + '"><div class="tpn">' + esc(label(s.naam)) + '</div>' + partijBalkHtml(s) + '</button>';
        });
        h += '</div></div>';
      }
      main.innerHTML = h;
      var naar = document.getElementById('naar-overzicht');
      if (naar) naar.onclick = function () {
        var el = document.getElementById('overzicht');
        if (el) el.scrollIntoView({ behavior: 'auto', block: 'start' });
      };
      main.querySelectorAll('[data-p]').forEach(function (b) { b.onclick = function () { go('#/thema/' + th + '/partij/' + encodeURIComponent(b.dataset.p)); }; });
    }
    var l = document.getElementById('lijst');
    renderKaarten(l, lijst, '', '<div class="leeg">Geen stemmingen in dit thema.</div>', function () { staat.toon += 30; schermThema(th, partij, true); });
  }

  /* ---------- schermen ---------- */
  function schermStemmingen(alleenLijst) {
    zetNav('st', 'Stemmingen');
    var lijst = ALLES.filter(function (r) { return past(r); });
    var h = '';
    if (!alleenLijst) h += filterHtml(false) + '<div id="lijst"></div>';
    if (!alleenLijst) main.innerHTML = h;
    var l = document.getElementById('lijst');
    /* telling alleen bij een filter: zonder filter staat het aantal al bovenin, zo komt het eerste kaartje hoger */
    var prefix = (staat.q || staat.soort !== 'Alles' || staat.datum) ? '<div class="telling">' + getal(lijst.length) + ' stemmingen, nieuwste eerst</div>' : '';
    renderKaarten(l, lijst, prefix, '<div class="leeg">Niets gevonden.</div>', function () { staat.toon += 30; schermStemmingen(true); });
    if (!alleenLijst) koppelFilters(function (q) { if (q) schermStemmingen(true); else schermStemmingen(); });
  }
  function vervangKaart(id) {
    var el = document.getElementById('k-' + id); if (!el) return;
    var t = document.createElement('div'); t.innerHTML = kaartHtml(BYID[id]); var nieuw = t.firstChild;
    el.replaceWith(nieuw);
    nieuw.querySelectorAll('[data-open]').forEach(function (b) { b.onclick = function () { staat.open[id] = 1; vervangKaart(id); }; });
    nieuw.querySelectorAll('[data-dicht]').forEach(function (b) { b.onclick = function () { delete staat.open[id]; vervangKaart(id); }; });
    koppelDeelKaart(nieuw);
  }
  /* ---------- tekst van de motie / het amendement ---------- */
  var TEKST_KEY = 'politiek-teksten-v1', TEKST_MAX = 80, LANG = 6000;
  var API_DOC = 'https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0/Document';
  var bezig = {};
  function tekstCache() { try { return JSON.parse(localStorage.getItem(TEKST_KEY)) || {}; } catch (e) { return {}; } }
  function bewaarTekst(di, v) {
    var c = tekstCache(); c[di] = v;
    var ks = Object.keys(c).sort(function (a, b) { return (c[a].ts || 0) - (c[b].ts || 0); });
    while (ks.length > TEKST_MAX) delete c[ks.shift()];
    for (var poging = 0; poging < 5; poging++) {
      try { localStorage.setItem(TEKST_KEY, JSON.stringify(c)); return; }
      catch (e) { ks = Object.keys(c).sort(function (a, b) { return (c[a].ts || 0) - (c[b].ts || 0); }); ks.slice(0, Math.ceil(ks.length / 2)).forEach(function (k) { if (k !== di) delete c[k]; }); }
    }
  }
  function pdfUrl(g) { return API_DOC + '(' + g + ')/resource'; }
  function haalTekst(r) {
    var c = tekstCache()[r.di];
    if (c && c.a) return Promise.resolve(c);
    if (!window.PdfTekst || typeof DecompressionStream === 'undefined') return Promise.reject({ g: c && c.g });
    var g = null;
    return fetch(API_DOC + "?$filter=DocumentNummer%20eq%20'" + encodeURIComponent(r.di) + "'&$select=Id").then(function (x) { if (!x.ok) throw new Error('HTTP ' + x.status); return x.json(); })
      .then(function (j) { g = j.value && j.value[0] && j.value[0].Id; if (!g) throw new Error('geen document'); return fetch(pdfUrl(g)); })
      .then(function (x) { if (!x.ok) throw new Error('HTTP ' + x.status); return x.arrayBuffer(); })
      .then(function (b) { return PdfTekst.leesBestand(new Uint8Array(b)); })
      .then(function (res) {
        var st = PdfTekst.stuk(res.alineas);
        if (!st.datum && st.alineas.length && /^(Voorgesteld|Ontvangen)\b/.test(st.alineas[0])) st.datum = st.alineas.shift();
        if (!st.alineas.join(' ').trim() || st.alineas.join(' ').length < 30) throw new Error('geen leesbare tekst');
        var v = { g: g, k: st.kop, d: st.datum, a: st.alineas, w: !!res.docx, ts: Date.now() };
        bewaarTekst(r.di, v); return v;
      })
      .catch(function (e) { throw { g: g, e: e }; });
  }
  function tekstHtml(r) {
    var c = tekstCache()[r.di];
    if (!c || !c.a) return '<div class="laden">Tekst ophalen…</div>';
    var h = '<div class="motietekst">';
    if (c.k) h += '<div class="mtkop">' + esc(c.k.toUpperCase()) + '</div>';
    if (c.d) h += '<div class="mtdatum">' + esc(c.d) + '</div>';
    var n = 0, i;
    for (i = 0; i < c.a.length; i++) { if (n > LANG && i > 3) break; n += c.a[i].length; h += '<p>' + esc(c.a[i]) + '</p>'; }
    if (i < c.a.length) h += '<div class="mtlang">De tekst is lang; hierboven staat het begin.</div>';
    h += '<a class="link" href="' + esc(pdfUrl(c.g)) + '" target="_blank" rel="noopener">Open het hele stuk' + (c.w ? ' (Word)' : ' (PDF)') + ' ›</a>';
    h += '<div class="mtbron">Tekst uit het officiële stuk van de Tweede Kamer.</div>';
    return h + '</div>';
  }
  function vulTekstvak(r, stand, err) {
    var vak = document.getElementById('tv-' + r.id); if (!vak) return;
    if (stand === 'fout') {
      vak.innerHTML = uitklapInhoud(r, 'fout');
      var fout = '<div class="fout">Tekst niet opgehaald.</div>' + (err && err.g ? '<a class="link" href="' + esc(pdfUrl(err.g)) + '" target="_blank" rel="noopener">Open het stuk zelf ›</a>' : '') +
        '<div class="noot">Gebruik anders “Bekijk op tweedekamer.nl” hieronder.</div>';
      var vol = vak.querySelector('.volledig');
      if (vol) vol.insertAdjacentHTML('afterend', fout);
    } else vak.innerHTML = uitklapInhoud(r, stand);
    vak.querySelectorAll('[data-deel]').forEach(function (b) { b.onclick = function () { deelKaart(BYID[b.dataset.deel]); }; });
  }
  function laadTekst(r) {
    var vak = document.getElementById('tv-' + r.id); if (!vak) return;
    var c = tekstCache()[r.di];
    if (c && c.a) { vulTekstvak(r); return; }
    vulTekstvak(r, 'laden');
    if (bezig[r.id]) return; bezig[r.id] = 1;
    haalTekst(r).then(function () {
      delete bezig[r.id]; if (staat.tekstOpen[r.id]) vulTekstvak(r);
    }, function (err) {
      delete bezig[r.id]; if (staat.tekstOpen[r.id]) vulTekstvak(r, 'fout', err);
    });
  }
  function koppelTekst(el) {
    el.querySelectorAll('[data-tekst]').forEach(function (b) {
      var r = BYID[b.dataset.tekst];
      b.onclick = function () {
        if (staat.tekstOpen[r.id]) { delete staat.tekstOpen[r.id]; document.getElementById('tv-' + r.id).innerHTML = ''; b.textContent = 'Toon volledige tekst ▾'; }
        else { staat.tekstOpen[r.id] = 1; b.textContent = 'Verberg tekst ▴'; laadTekst(r); }
      };
      if (staat.tekstOpen[r.id] && !(tekstCache()[r.di] || {}).a) laadTekst(r);
    });
  }
  function tekstVoorDelen(r) {
    var c = r.di && tekstCache()[r.di];
    if (!c || !c.a) return '';
    return (c.k ? c.k.toUpperCase() + '\n' : '') + (c.d ? c.d + '\n' : '') + '\n' + c.a.join('\n\n');
  }

  /* ---------- deelplaatje bovenaan het open kaartje (zelfde canvas als Deel als plaatje), max 12 in geheugen ---------- */
  var PLAATJES = {}, PLAATJES_VOLGORDE = [];
  function plaatjeUrl(r) {
    if (!PLAATJES[r.id]) {
      PLAATJES[r.id] = tekenKaart(r).toDataURL('image/png'); PLAATJES_VOLGORDE.push(r.id);
      if (PLAATJES_VOLGORDE.length > 12) delete PLAATJES[PLAATJES_VOLGORDE.shift()];
    }
    return PLAATJES[r.id];
  }
  function koppelDeelKaart(el) {
    koppelTekst(el);
    koppelThema(el);
    el.querySelectorAll('[data-deel]').forEach(function (b) { b.onclick = function () { deelKaart(BYID[b.dataset.deel]); }; });
  }

  function schermPartijen() {
    zetNav('pa', 'Partijen');
    var h = '<button class="knop groot" id="naar-kies">Partijen vergelijken ›</button>' +
      '<div class="telling">Of tik op een partij voor al haar stemmingen.</div><div class="plijst">';
    var oudKop = false;
    PARTIJEN.forEach(function (p) {
      if (p.oud && !oudKop) { h += '<div class="sectie">Vroegere fracties</div>'; oudKop = true; }
      var nm = META.namen && (META.namen[p.n] || META.namen['Lid ' + p.n]);
      var vol = nm && nm.naam && nm.naam !== label(p.n) ? nm.naam : '';
      if (p.oud) vol = (vol ? vol + ' · ' : '') + 'laatste stemming ' + kortDatum(p.laatst);
      var z = p.oud ? '' : zetels(p.n) + (zetels(p.n) === 1 ? ' zetel' : ' zetels');
      h += '<button class="pbtn" data-p="' + esc(p.n) + '"><span><div class="pn">' + esc(label(p.n)) + '</div>' + (vol ? '<div class="pv">' + esc(vol) + '</div>' : '') + '</span><span class="pz">' + z + ' ›</span></button>';
    });
    main.innerHTML = h + '</div>';
    main.querySelectorAll('[data-p]').forEach(function (b) { b.onclick = function () { staat.stem = 'Alles'; staat.toon = 30; go('#/partij/' + encodeURIComponent(b.dataset.p)); }; });
    document.getElementById('naar-kies').onclick = function () { go('#/kies'); };
  }

  function stemCode(v) { return typeof v === 'string' ? v : 'S'; }
  function schermPartij(n, alleenLijst) {
    zetNav('pa', label(n));
    var mijn = ALLES.filter(function (r) { return r.p[n] !== undefined; });
    var tel = { V: 0, T: 0, N: 0, S: 0 }; mijn.forEach(function (r) { tel[stemCode(r.p[n])]++; });
    if (!alleenLijst) {
      var nm = META.namen && (META.namen[n] || META.namen['Lid ' + n]);
      var h = '<button class="terug" onclick="history.back()">‹ Alle partijen</button>';
      if (nm && nm.naam && nm.naam !== label(n)) h += '<div class="regel">' + esc(nm.naam) + '</div>';
      h += '<div class="samenv"><div class="V"><b>' + getal(tel.V) + '</b>voor</div><div class="T"><b>' + getal(tel.T) + '</b>tegen</div><div class="N"><b>' + getal(tel.N + tel.S) + '</b>niet / verdeeld</div></div>';
      h += filterHtml(true) + '<div id="lijst"></div>';
      main.innerHTML = h;
    }
    var lijst = mijn.filter(function (r) { return past(r, n); });
    HUIDIG = { soort: 'partij', n: n, lijst: lijst };
    /* telling alleen bij een filter: zonder filter staat het aantal al bovenin, zo komt het eerste kaartje hoger */
    var lh = (staat.q || staat.soort !== 'Alles' || staat.datum) ? '<div class="telling">' + getal(lijst.length) + ' stemmingen, nieuwste eerst</div>' : '';
    if (lijst.length) lh += '<button class="knop deel" id="deel-lijst">Deel deze lijst ↗︎</button>';
    lh += lijst.slice(0, staat.toon).map(function (r) {
      var v = r.p[n], c = stemCode(v);
      var st = c === 'V' ? '✓ VOOR' : c === 'T' ? '✗ TEGEN' : c === 'N' ? '– NIET GESTEMD' : '½ VERDEELD (' + v.v + ' voor, ' + v.t + ' tegen)';
      return '<button class="prow" data-id="' + r.id + '"><div class="kop"><span class="datum">' + datumNL(r.d) + '</span><span class="soort">' + esc(soortLabel(r)) + '</span></div>' +
        '<div class="titel">' + esc(r.o || r.ti) + '</div><div class="stem ' + c + '">' + st + '</div>' +
        '<div class="klein">Uitslag: ' + uitslagTekst(r) + ' ' + esc(zetelTekst(r)) + ' ›</div></button>';
    }).join('');
    if (!lijst.length) lh += '<div class="leeg">Niets gevonden.</div>';
    if (lijst.length > staat.toon) lh += '<button class="knop" id="meer">Toon meer (' + getal(staat.toon) + ' van ' + getal(lijst.length) + ')</button>';
    var l = document.getElementById('lijst'); l.innerHTML = lh;
    l.querySelectorAll('[data-id]').forEach(function (b) { b.onclick = function () { go('#/stemming/' + b.dataset.id); }; });
    var m = document.getElementById('meer'); if (m) m.onclick = function () { staat.toon += 30; schermPartij(n, true); };
    var dl = document.getElementById('deel-lijst'); if (dl) dl.onclick = function () { deel(label(n) + ' — stemmingen', partijTekst(n, lijst)); };
    if (!alleenLijst) koppelFilters(function (q) { schermPartij(n, !!q); });
  }

  function schermStemming(id) {
    var r = BYID[id];
    zetNav(null, 'Stemming');
    main.innerHTML = '<button class="terug" onclick="history.back()">‹ Terug</button>' + (r ? kaartHtml(r, true) : '<div class="leeg">Niet gevonden.</div>');
    koppelDeelKaart(main);
    window.scrollTo(0, 0);
  }

  /* ---------- vergelijken ---------- */
  var HUIDIG = null;
  function vergelijkbaar(v) { return v === 'V' || v === 'T'; }
  /* 'E' eens, 'O' oneens, '' niet te vergelijken (een partij stemde niet, verdeeld, of was er niet) */
  function eensCode(r, groep) {
    var eerste = null;
    for (var i = 0; i < groep.length; i++) { var v = r.p[groep[i]]; if (!vergelijkbaar(v)) return ''; if (eerste === null) eerste = v; else if (v !== eerste) return 'O'; }
    return 'E';
  }
  function telEens(lijst, groep) {
    var e = 0, t = 0;
    lijst.forEach(function (r) { var c = eensCode(r, groep); if (c) { t++; if (c === 'E') e++; } });
    return { eens: e, totaal: t, pct: t ? Math.round(100 * e / t) : 0 };
  }
  function groepNaam(groep) { var g = groep.map(label); return g.length < 3 ? g.join(' en ') : g.slice(0, -1).join(', ') + ' en ' + g[g.length - 1]; }

  function schermKies() {
    zetNav('pa', 'Vergelijken');
    document.body.classList.add('met-balk');
    var h = '<button class="terug" onclick="history.back()">‹ Partijen</button><div class="telling">Kies twee of meer partijen.</div>';
    PARTIJEN.forEach(function (p) {
      var aan = staat.kies.indexOf(p.n) >= 0;
      h += '<button class="kiesrij' + (aan ? ' aan' : '') + '" data-k="' + esc(p.n) + '"><span class="vak">' + (aan ? '✓' : '') + '</span><span class="pn">' + esc(label(p.n)) + '</span>' +
        (p.oud ? '<span class="pz">vroeger</span>' : '') + '</button>';
    });
    h += '<div class="balk"><button id="vergelijk-nu"' + (staat.kies.length < 2 ? ' disabled' : '') + '>' +
      (staat.kies.length < 2 ? 'Kies nog ' + (2 - staat.kies.length) + (staat.kies.length === 1 ? ' partij' : ' partijen') : 'Vergelijk ' + staat.kies.length + ' partijen ›') + '</button></div>';
    main.innerHTML = h;
    main.querySelectorAll('[data-k]').forEach(function (b) { b.onclick = function () {
      var n = b.dataset.k, i = staat.kies.indexOf(n);
      if (i >= 0) staat.kies.splice(i, 1); else staat.kies.push(n);
      var y = window.scrollY; schermKies(); window.scrollTo(0, y);
    }; });
    document.getElementById('vergelijk-nu').onclick = function () {
      if (staat.kies.length < 2) return;
      staat.eens = 'Alles'; staat.toon = 30;
      go('#/vergelijk/' + staat.kies.map(encodeURIComponent).join(','));
    };
  }

  function schermVergelijk(groep, alleenLijst) {
    zetNav('pa', 'Vergelijken');
    var basis = ALLES.filter(function (r) { return groep.some(function (n) { return r.p[n] !== undefined; }) && past(r); });
    var tel = telEens(basis, groep);
    if (!alleenLijst) {
      var h = '<button class="terug" onclick="history.back()">‹ Partijen kiezen</button>';
      h += '<div class="vkop">' + esc(groepNaam(groep)) + '</div>';
      h += '<button class="knop deel" id="deel-lijst">Deel deze vergelijking ↗︎</button>';
      h += '<div class="eensblok"><div class="pct">' + tel.pct + '% <span class="pctl">' + (groep.length > 2 ? 'alle ' + groep.length + ' eens' : 'eens') + '</span></div>' +
        '<div class="pctu">' + getal(tel.eens) + ' van de ' + getal(tel.totaal) + ' stemmingen eens, ' + getal(tel.totaal - tel.eens) + ' keer oneens</div>';
      if (groep.length > 2) {
        h += '<div class="paren">';
        for (var i = 0; i < groep.length; i++) for (var j = i + 1; j < groep.length; j++) {
          var t2 = telEens(basis, [groep[i], groep[j]]);
          h += '<div>' + esc(label(groep[i])) + ' – ' + esc(label(groep[j])) + ': <b>' + t2.pct + '%</b></div>';
        }
        h += '</div>';
      }
      h += '<div class="noot">Alleen stemmingen waarin ' + (groep.length > 2 ? 'alle gekozen partijen' : 'beide partijen') + ' voor of tegen stemden. Niet gestemd of verdeeld telt niet mee.' +
        (staat.soort !== 'Alles' || staat.q || staat.datum ? ' Binnen je zoekopdracht.' : '') + '</div></div>';
      h += filterHtml('vergelijk') + '<div id="lijst"></div>';
      main.innerHTML = h;
    }
    var lijst = basis.filter(function (r) { return past(r, null, groep); });
    HUIDIG = { soort: 'vergelijk', groep: groep, lijst: lijst, tel: tel };
    /* telling alleen bij een filter: zonder filter staat het aantal al bovenin, zo komt het eerste kaartje hoger */
    var lh = (staat.q || staat.soort !== 'Alles' || staat.datum) ? '<div class="telling">' + getal(lijst.length) + ' stemmingen, nieuwste eerst</div>' : '';
    lh += lijst.slice(0, staat.toon).map(function (r) {
      var c = eensCode(r, groep);
      var stemmen = groep.map(function (n) {
        var v = r.p[n], k = v === undefined ? 'N' : stemCode(v);
        return '<span class="vst"><span class="ico ' + k + '">' + (v === undefined ? '–' : partijIcoon(k)) + '</span>' + esc(kortLabel(n)) + '</span>';
      }).join('');
      return '<button class="prow" data-id="' + r.id + '"><div class="kop"><span class="datum">' + datumNL(r.d) + '</span><span class="soort">' + esc(soortLabel(r)) + '</span></div>' +
        '<div class="titel">' + esc(r.o || r.ti) + '</div><div class="vstemmen">' + stemmen + '</div>' +
        '<div class="eens ' + (c || 'X') + '">' + (c === 'E' ? 'EENS' : c === 'O' ? 'ONEENS' : 'Niet te vergelijken') + '</div>' +
        '<div class="klein">Uitslag: ' + uitslagTekst(r) + ' ' + esc(zetelTekst(r)) + ' ›</div></button>';
    }).join('');
    if (!lijst.length) lh += '<div class="leeg">Niets gevonden.</div>';
    if (lijst.length > staat.toon) lh += '<button class="knop" id="meer">Toon meer (' + getal(staat.toon) + ' van ' + getal(lijst.length) + ')</button>';
    var l = document.getElementById('lijst'); l.innerHTML = lh;
    l.querySelectorAll('[data-id]').forEach(function (b) { b.onclick = function () { go('#/stemming/' + b.dataset.id); }; });
    var m = document.getElementById('meer'); if (m) m.onclick = function () { staat.toon += 30; schermVergelijk(groep, true); };
    var dl = document.getElementById('deel-lijst'); if (dl) dl.onclick = function () { deel(groepNaam(groep) + ' — vergelijking', vergelijkTekst(groep, lijst, tel)); };
    if (!alleenLijst) koppelFilters(function (q) { schermVergelijk(groep, !!q); });
  }

  /* ---------- delen ---------- */
  function korteTitel(t, max) {
    max = max || 110; t = t || '';
    if (t.length <= max) return t;
    var k = t.slice(0, max); var sp = k.lastIndexOf(' '); return (sp > 60 ? k.slice(0, sp) : k) + '…';
  }
  function oordeel(r) { return /^Niet beschikbaar/.test(r.ap) ? '' : r.ap; }
  function opZetels(namen) { return namen.sort(function (a, b) { return (zetels(b) - zetels(a)) || a.localeCompare(b); }); }
  /* Kop zoals de Tweede Kamer het schrijft: "de motie-Dobbe over … (37020-V, nr. 52)" */
  function namenKort(t) {
    var cs = /\s+c\.s\.$/.test(t); t = t.replace(/\s+c\.s\.$/, '');
    return t.split(/,\s*|\s+en\s+/).join('/') + (cs ? ' c.s.' : '');
  }
  function kopTitel(r) {
    var o = (r.o || r.ti || '').trim(), kop;
    var m = o.match(/^((?:nader\s+)?gewijzigde?\s+)?(motie|amendement)\s+van\s+(?:het lid|de leden)\s+(.+?)\s+over\s+([\s\S]+)$/i);
    if (m) {
      var soort = m[2].toLowerCase();
      var bijv = m[1] ? (/nader/i.test(m[1]) ? 'nader gewijzigde ' : 'gewijzigde ') : '';
      kop = (soort === 'motie' ? 'de ' : 'het ') + bijv + soort + '-' + namenKort(m[3]) + ' over ' + m[4];
    } else kop = soortLabel(r) + ': ' + o;
    return kop + (r.ks ? ' (' + r.ks + ')' : '');
  }
  var TEKST_ICOON = { V: '✅', T: '❌', N: '➖', S: '🔸' };
  function kaartTekst(r) {
    var regels = [kopTitel(r), datumNL(r.d), ''];
    if (oordeel(r)) regels.push('Appreciatie (oordeel): ' + oordeel(r), '');
    regels.push((r.r === 'A' ? '🟢 ' : r.r === 'G' ? '🟠 ' : '🔴 ') + uitslagTekst(r) + (zetelTekst(r) ? ' ' + zetelTekst(r) : ''));
    if (r.h) regels.push('(hoofdelijke stemming)');
    regels.push('');
    var namen = opZetels(Object.keys(r.p));
    if (!namen.length) regels.push('Geen stemmen per partij bekend.');
    namen.forEach(function (n) {
      var v = r.p[n], c = stemCode(v);
      regels.push(TEKST_ICOON[c] + ' ' + label(n) + (c === 'S' ? ' (' + v.v + ' voor, ' + v.t + ' tegen)' : c === 'N' ? ' (niet gestemd)' : ''));
    });
    regels.push('', L.tkLink(r));
    return regels.join('\n');
  }

  /* ---------- plaatje van een kaartje (zelf getekend op canvas) ---------- */
  var FONT = '-apple-system, "SF Pro Text", "Helvetica Neue", Helvetica, Arial, sans-serif';
  function woorden(ctx, tekst, max) {
    var w = tekst.split(/\s+/), regels = [], r = '';
    w.forEach(function (x) { var t = r ? r + ' ' + x : x; if (ctx.measureText(t).width > max && r) { regels.push(r); r = x; } else r = t; });
    if (r) regels.push(r); return regels;
  }
  function tekenIcoon(ctx, c, x, y, rad) {
    var kleur = { V: '#34c759', T: '#ff453a', N: '#8e8e93', S: '#ffb340' }[c];
    ctx.fillStyle = kleur; ctx.beginPath(); ctx.arc(x, y, rad, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = c === 'T' ? '#fff' : '#000'; ctx.lineWidth = rad * 0.22; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.beginPath();
    if (c === 'V') { ctx.moveTo(x - rad * .45, y + rad * .02); ctx.lineTo(x - rad * .12, y + rad * .38); ctx.lineTo(x + rad * .48, y - rad * .35); }
    else if (c === 'T') { ctx.moveTo(x - rad * .35, y - rad * .35); ctx.lineTo(x + rad * .35, y + rad * .35); ctx.moveTo(x + rad * .35, y - rad * .35); ctx.lineTo(x - rad * .35, y + rad * .35); }
    else if (c === 'N') { ctx.moveTo(x - rad * .4, y); ctx.lineTo(x + rad * .4, y); }
    else { ctx.fillStyle = '#000'; ctx.font = '800 ' + Math.round(rad * 1.1) + 'px ' + FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('½', x, y + 2); ctx.textAlign = 'left'; }
    ctx.stroke();
  }
  function tekenKaart(r) {
    var W = 1080, P = 64, B = W - 2 * P;
    var cv = document.createElement('canvas'), ctx = cv.getContext('2d');
    function teken(echt) {
      var y = P;
      function tekst(t, px, gewicht, kleur, lh) {
        ctx.font = gewicht + ' ' + px + 'px ' + FONT; ctx.fillStyle = kleur; ctx.textBaseline = 'top';
        woorden(ctx, t, B).forEach(function (regel) { if (echt) ctx.fillText(regel, P, y); y += px * (lh || 1.25); });
      }
      if (echt) { ctx.fillStyle = '#1c1c1e'; ctx.fillRect(0, 0, cv.width, cv.height); }
      tekst(datumNL(r.d) + ' · ' + soortLabel(r), 38, '700', '#aeaeb2'); y += 14;
      tekst(kopTitel(r), 54, '800', '#ffffff', 1.22); y += 18;
      if (oordeel(r)) { tekst('Appreciatie (oordeel): ' + oordeel(r), 40, '600', '#e5e5ea'); y += 10; }
      ctx.font = '800 66px ' + FONT; ctx.textBaseline = 'top';
      var u = uitslagTekst(r);
      if (echt) { ctx.fillStyle = r.r === 'A' ? '#34c759' : r.r === 'G' ? '#ffb340' : '#ff453a'; ctx.fillText(u, P, y); ctx.fillStyle = '#fff'; ctx.fillText(zetelTekst(r), P + ctx.measureText(u + ' ').width, y); }
      y += 66 * 1.3;
      if (r.h) tekst('Hoofdelijke stemming', 34, '500', '#aeaeb2');
      y += 18;
      var namen = opZetels(Object.keys(r.p)), kolom = B / 2, rad = 27;
      if (!namen.length) tekst('Geen stemmen per partij bekend.', 38, '500', '#aeaeb2');
      for (var i = 0; i < namen.length; i += 2) {
        var rij = 0;
        for (var k = 0; k < 2 && i + k < namen.length; k++) {
          var n = namen[i + k], v = r.p[n], c = stemCode(v), x = P + k * kolom;
          ctx.font = '700 42px ' + FONT;
          var nl = woorden(ctx, kortLabel(n), kolom - 2 * rad - 30);
          var h = nl.length * 50 + (c === 'S' ? 40 : 0);
          if (echt) {
            tekenIcoon(ctx, c, x + rad, y + 26, rad);
            ctx.font = '700 42px ' + FONT; ctx.fillStyle = '#fff'; ctx.textBaseline = 'top';
            nl.forEach(function (t, j) { ctx.fillText(t, x + 2 * rad + 18, y + 4 + j * 50); });
            if (c === 'S') { ctx.font = '500 30px ' + FONT; ctx.fillStyle = '#aeaeb2'; ctx.fillText(v.v + ' voor · ' + v.t + ' tegen', x + 2 * rad + 18, y + 4 + nl.length * 50); }
          }
          rij = Math.max(rij, h);
        }
        y += Math.max(rij, 2 * rad) + 22;
      }
      y += 16;
      tekst('Tweede Kamer · ' + (r.zn || ''), 30, '500', '#8e8e93');
      return y + P - 20;
    }
    cv.width = W; cv.height = 2000; var hoogte = teken(false);
    cv.height = Math.ceil(hoogte); teken(true);
    return cv;
  }

  function deelKaart(r) {
    var titel = 'Stemming Tweede Kamer, ' + kortDatum(r.d), tekst = kaartTekst(r), mt = tekstVoorDelen(r);
    if (mt) { var reg = tekst.split('\n'); var link = reg.pop(); tekst = reg.join('\n') + '\n— Tekst —\n' + mt + '\n\n' + link; }
    var oud = document.getElementById('deelpaneel'); if (oud) oud.remove();
    var cv = tekenKaart(r), url = cv.toDataURL('image/png'), naam = 'stemming-' + r.d + '-' + (r.zn || 'tk') + '.png', file = null;
    cv.toBlob(function (b) { if (b) file = new File([b], naam, { type: 'image/png' }); }, 'image/png');
    var d = document.createElement('div'); d.id = 'deelpaneel';
    d.innerHTML = '<div class="dp"><div class="dpkop">Delen</div>' +
      '<button class="dpknop wa" id="dp-plaatje">Deel als plaatje</button>' +
      '<button class="dpknop mail" id="dp-tekst">Deel als tekst</button>' +
      '<button class="dpknop dicht" id="dp-dicht">Sluiten</button>' +
      '<div class="dpnoot" id="dp-hulp" hidden>Je iPhone kan het plaatje hier niet direct doorgeven. Houd je vinger op het plaatje hieronder en kies <b>Kopieer</b> of <b>Bewaar in Foto\'s</b>. Plak of kies het daarna in WhatsApp.' +
      '<a class="dpknop" id="dp-bewaar" download="' + naam + '" href="' + url + '">Bewaar plaatje</a></div>' +
      '<div class="dpnoot">Zo ziet het plaatje eruit:</div><img class="dpplaatje" alt="Plaatje van deze stemming" src="' + url + '"></div>';
    document.body.appendChild(d);
    document.getElementById('dp-dicht').onclick = function () { d.remove(); };
    document.getElementById('dp-tekst').onclick = function () { d.remove(); deel(titel, tekst); };
    document.getElementById('dp-plaatje').onclick = function () {
      var hulp = document.getElementById('dp-hulp');
      if (file && navigator.canShare && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file] }).catch(function (e) { if (!e || e.name !== 'AbortError') hulp.hidden = false; });
      } else hulp.hidden = false;
    };
  }

  function selectieTekst(extra) {
    var d = [];
    d.push(staat.soort === 'Alles' ? 'alle soorten' : (SOORTEN.filter(function (s) { return s[0] === staat.soort; })[0] || [0, staat.soort])[1].toLowerCase());
    if (staat.datum) d.push('datum ' + kortDatum(staat.datum));
    if (staat.q) d.push('zoekwoord "' + staat.q + '"');
    if (extra) d.push(extra);
    return 'Selectie: ' + d.join(' · ');
  }
  function bereik(lijst) { return !lijst.length ? '' : lijst.length ? kortDatum(lijst[lijst.length - 1].d) + ' t/m ' + kortDatum(lijst[0].d) : ''; }
  function stemWoord(v) { var c = v === undefined ? '-' : stemCode(v); return { V: 'voor', T: 'tegen', N: 'niet gestemd', S: 'verdeeld', '-': 'geen fractie' }[c]; }
  function partijTekst(n, lijst) {
    var deelLijst = lijst.slice(0, staat.toon);
    var extra = staat.stem === 'Alles' ? '' : 'alleen ' + { V: 'voor', T: 'tegen', N: 'niet gestemd' }[staat.stem];
    var kop = [label(n) + ' — stemmingen in de Tweede Kamer', selectieTekst(extra),
      (deelLijst.length < lijst.length ? deelLijst.length + ' van ' + getal(lijst.length) : getal(lijst.length)) + ' stemmingen' + (deelLijst.length ? ', ' + bereik(deelLijst) + ', nieuwste eerst' : '')];
    var blokken = deelLijst.map(function (r) {
      var v = r.p[n], c = v === undefined ? 'N' : stemCode(v);
      return kortDatum(r.d) + '\n' + korteTitel(kopTitel(r), 130) + '\n' + TEKST_ICOON[c] + ' ' + label(n) + ' ' + stemWoord(v) + ' · ' + uitslagTekst(r) + ' ' + zetelTekst(r);
    });
    return kop.join('\n') + '\n\n' + blokken.join('\n\n') + (deelLijst.length < lijst.length ? '\n\n(Alleen de eerste ' + deelLijst.length + ' gedeeld. De rest staat in de app Politiek.)' : '');
  }
  function vergelijkTekst(groep, lijst, tel) {
    var deelLijst = lijst.slice(0, staat.toon);
    var extra = staat.eens === 'Alles' ? '' : staat.eens === 'E' ? 'alleen eens' : 'alleen oneens';
    var kop = [groepNaam(groep) + ' — vergelijking stemmingen Tweede Kamer',
      'Eens: ' + tel.pct + '% (' + getal(tel.eens) + ' van de ' + getal(tel.totaal) + ' stemmingen waarin ' + (groep.length > 2 ? 'alle' : 'beide') + ' voor of tegen stemden)',
      selectieTekst(extra),
      (deelLijst.length < lijst.length ? deelLijst.length + ' van ' + getal(lijst.length) : getal(lijst.length)) + ' stemmingen' + (deelLijst.length ? ', ' + bereik(deelLijst) + ', nieuwste eerst' : '')];
    var blokken = deelLijst.map(function (r) {
      var c = eensCode(r, groep);
      return kortDatum(r.d) + '\n' + korteTitel(kopTitel(r), 130) + '\n' +
        groep.map(function (n) { var v = r.p[n]; return TEKST_ICOON[v === undefined ? 'N' : stemCode(v)] + ' ' + label(n); }).join('   ') + '  → ' + (c === 'E' ? 'EENS' : c === 'O' ? 'ONEENS' : 'niet te vergelijken');
    });
    return kop.join('\n') + '\n\n' + blokken.join('\n\n') + (deelLijst.length < lijst.length ? '\n\n(Alleen de eerste ' + deelLijst.length + ' gedeeld. De rest staat in de app Politiek.)' : '');
  }

  /* Tekst inkorten (per blok) zodat de link niet te lang wordt. */
  function pasIn(tekst, max) {
    if (encodeURIComponent(tekst).length <= max) return { t: tekst, kort: false };
    var blokken = tekst.split('\n\n'), staart = '\n\n(Ingekort voor dit bericht. Alles staat in de app Politiek.)';
    while (blokken.length > 1 && encodeURIComponent(blokken.join('\n\n') + staart).length > max) blokken.pop();
    var t = blokken.join('\n\n') + staart;
    if (encodeURIComponent(t).length > max) { while (encodeURIComponent(t + '…').length > max) t = t.slice(0, -20); t += '…'; }
    return { t: t, kort: true };
  }
  var WA_MAX = 6000, MAIL_MAX = 6000;
  function waLink(tekst) { return 'https://wa.me/?text=' + encodeURIComponent(pasIn(tekst, WA_MAX).t); }
  function mailLink(titel, tekst) { return 'mailto:?subject=' + encodeURIComponent(titel) + '&body=' + encodeURIComponent(pasIn(tekst, MAIL_MAX).t); }

  function deel(titel, tekst) {
    if (navigator.share) {
      navigator.share({ title: titel, text: tekst }).catch(function (e) { if (e && e.name === 'AbortError') return; deelPaneel(titel, tekst); });
    } else deelPaneel(titel, tekst);
  }
  function deelPaneel(titel, tekst) {
    var oud = document.getElementById('deelpaneel'); if (oud) oud.remove();
    var wa = pasIn(tekst, WA_MAX);
    var d = document.createElement('div'); d.id = 'deelpaneel';
    d.innerHTML = '<div class="dp"><div class="dpkop">Delen</div>' +
      '<div class="dpnoot">Kies hoe je het wilt versturen. Je kiest daarna zelf naar wie.</div>' +
      '<a class="dpknop wa" href="' + esc(waLink(tekst)) + '" target="_blank" rel="noopener">WhatsApp</a>' +
      '<a class="dpknop mail" href="' + esc(mailLink(titel, tekst)) + '">E-mail</a>' +
      '<button class="dpknop" id="dp-kopie">Kopieer tekst</button>' +
      '<button class="dpknop dicht" id="dp-dicht">Sluiten</button>' +
      (wa.kort ? '<div class="dpnoot">Lang bericht: via WhatsApp of e-mail wordt het ingekort. Kopieer tekst neemt alles mee.</div>' : '') +
      '<div class="dpnoot">Dit wordt verstuurd:</div><pre class="dptekst">' + esc(tekst) + '</pre></div>';
    document.body.appendChild(d);
    document.getElementById('dp-dicht').onclick = function () { d.remove(); };
    document.getElementById('dp-kopie').onclick = function () {
      var b = this; (navigator.clipboard ? navigator.clipboard.writeText(tekst) : Promise.reject()).then(function () { b.textContent = 'Gekopieerd ✓'; }).catch(function () { b.textContent = 'Kopiëren lukte niet'; });
    };
  }

  function zetNav(welk, titel) {
    if (titel !== 'Vergelijken' || location.hash.indexOf('#/kies') !== 0) document.body.classList.remove('met-balk');
    document.getElementById('kop').textContent = titel;
    document.getElementById('nav-st').className = welk === 'st' ? 'aan' : '';
    document.getElementById('nav-th').className = welk === 'th' ? 'aan' : '';
    document.getElementById('nav-pa').className = welk === 'pa' ? 'aan' : '';
  }
  function zetNavVoor(h) {
    h = h || '#/';
    if (h === '#/themas') zetNav('th', "Thema's");
    else if (h.indexOf('#/thema/') === 0) {
      var tid = decodeURIComponent(h.slice(8).split('/partij/')[0]);
      zetNav('th', L.themaNaam(tid));
    } else if (h === '#/partijen') zetNav('pa', 'Partijen');
    else if (h.indexOf('#/partij/') === 0) zetNav('pa', label(decodeURIComponent(h.slice(9))));
    else if (h.indexOf('#/stemming/') === 0) zetNav(null, 'Stemming');
    else if (h === '#/kies' || h.indexOf('#/vergelijk/') === 0) zetNav('st', h === '#/kies' ? 'Kies partijen' : 'Vergelijken');
    else zetNav('st', 'Stemmingen');
  }
  function dataSleutel() { return ALLES.length + ':' + (ALLES[0] && ALLES[0].id) + ':' + themaRev; }
  function bewaarHuidigTab(h) {
    if (!TAB_TOP[h] || !main.firstChild) return;
    if (h === '#/themas' && !THEMA_INDEX) return;
    var f = document.createDocumentFragment();
    while (main.firstChild) f.appendChild(main.firstChild);
    tabBewaar[h] = {
      key: dataSleutel(),
      dom: f,
      y: window.scrollY,
      toon: staat.toon, q: staat.q, soort: staat.soort, datum: staat.datum, stem: staat.stem, eens: staat.eens
    };
  }
  function herstelTab(h) {
    var c = tabBewaar[h];
    if (!c || c.key !== dataSleutel() || !c.dom) return false;
    while (main.firstChild) main.removeChild(main.firstChild);
    main.appendChild(c.dom);
    tabBewaar[h] = null;
    staat.toon = c.toon; staat.q = c.q; staat.soort = c.soort; staat.datum = c.datum; staat.stem = c.stem; staat.eens = c.eens;
    window.scrollTo(0, c.y);
    var meer = document.getElementById('meer');
    if (meer && meer.onclick) zetScrollMeer(meer.onclick);
    else zetScrollMeer(null);
    return true;
  }
  var pendingLiveRoute = false;
  function planLiveRoute() {
    if (!pendingLiveRoute || routeWacht) return;
    pendingLiveRoute = false;
    tabBewaar = {};
    setTimeout(function () { route(true); }, 0);
  }

  window.go = function (h) {
    zetNavVoor(h);
    routeWacht = true;
    if (location.hash === h) route(); else location.hash = h;
  };
  var vorige = '';
  function route(stil) {
    var h = location.hash || '#/';
    var y = window.scrollY;
    RENDER_GEN++;
    if (!stil) zetNavVoor(h);
    if (!stil && vorige && vorige !== h && TAB_TOP[vorige]) bewaarHuidigTab(vorige);
    if (!stil && TAB_TOP[h] && herstelTab(h)) {
      zetNavVoor(h);
      routeWacht = false;
      vorige = h;
      planLiveRoute();
      return;
    }
    if (h !== vorige && !stil && h.indexOf('#/stemming/') !== 0) {
      staat.toon = 30;
      /* Ander scherm (niet terug van een stemming): zoekfilters leegmaken. */
      if (vorige.indexOf('#/stemming/') !== 0) { staat.q = ''; staat.datum = ''; staat.soort = 'Alles'; staat.stem = 'Alles'; staat.eens = 'Alles'; }
    }
    if (h.indexOf('#/partij/') === 0) schermPartij(decodeURIComponent(h.slice(9)));
    else if (h === '#/partijen') { staat.soort = 'Alles'; staat.q = ''; staat.datum = ''; staat.eens = 'Alles'; schermPartijen(); }
    else if (h.indexOf('#/stemming/') === 0) schermStemming(h.slice(11));
    else if (h === '#/kies') schermKies();
    else if (h.indexOf('#/vergelijk/') === 0) schermVergelijk(h.slice(12).split(',').map(decodeURIComponent).filter(Boolean));
    else if (h === '#/themas') schermThemas();
    else if (h.indexOf('#/thema/') === 0) {
      var rest = h.slice(8), tp = rest.split('/partij/');
      schermThema(decodeURIComponent(tp[0]), tp[1] ? decodeURIComponent(tp[1]) : '');
    }
    else schermStemmingen();
    if (stil) window.scrollTo(0, y); else if (h.indexOf('#/stemming/') !== 0 && !(TAB_TOP[h] && tabBewaar[h])) window.scrollTo(0, 0);
    routeWacht = false;
    vorige = h;
    planLiveRoute();
  }
  window.addEventListener('hashchange', function () { route(); });
  function koppelNav() {
    var knoppen = [['nav-st', '#/'], ['nav-th', '#/themas'], ['nav-pa', '#/partijen']];
    knoppen.forEach(function (x) {
      var b = document.getElementById(x[0]), gaat = false;
      b.addEventListener('pointerdown', function (e) {
        if (e.button && e.button !== 0) return;
        gaat = true;
        go(x[1]);
      });
      b.addEventListener('click', function (e) {
        e.preventDefault();
        if (gaat) { gaat = false; return; }
        go(x[1]);
      });
    });
  }
  koppelNav();
  window.Politiek = { staat: staat, route: route, alle: function () { return ALLES; }, huidig: function () { return HUIDIG; },
    kaartTekst: function (id) { return kaartTekst(BYID[id]); }, kopTitel: function (id) { return kopTitel(BYID[id]); }, titelOpKaart: function (id) { return titelOpKaart(BYID[id]); }, themaId: function (id) { return themaId(BYID[id]); }, themaOverrides: themaOverrides, tekstCache: tekstCache, deelTekstKaart: function (id) { var r = BYID[id], t = kaartTekst(r), mt = tekstVoorDelen(r); if (mt) { var reg = t.split('\n'); var l = reg.pop(); t = reg.join('\n') + '\n— Tekst —\n' + mt + '\n\n' + l; } return t; }, plaatje: function (id) { return tekenKaart(BYID[id]).toDataURL('image/png'); }, kopVoor: kopTitel, partijTekst: partijTekst, vergelijkTekst: vergelijkTekst, telEens: telEens, waLink: waLink, mailLink: mailLink, pasIn: pasIn, deelPaneel: deelPaneel };
  if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(function () {});
  start();
})();
