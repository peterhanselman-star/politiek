/* Politiek – gedeelde logica (browser + node). Alleen echte TK Open Data. */
(function (root) {
  var API = 'https://gegevensmagazijn.tweedekamer.nl/OData/v4/2.0/Besluit';
  var SELECT = '$select=Id,StemmingsSoort,BesluitSoort,BesluitTekst,Status';
  var EXPAND = '$expand=Stemming($filter=Verwijderd eq false;$select=Soort,ActorFractie,ActorNaam,FractieGrootte,Persoon_Id,Vergissing),' +
    'Zaak($select=Nummer,Soort,Onderwerp,Titel,Kabinetsappreciatie,Volgnummer;$expand=Kamerstukdossier($select=Nummer,Toevoeging),Document($select=DocumentNummer,Soort)),' +
    'Agendapunt($select=Onderwerp;$expand=Activiteit($select=Datum,Soort))';

  function pageUrl(fromDate, skip) {
    return API + '?' + [
      '$filter=Verwijderd eq false and StemmingsSoort ne null and Agendapunt/Activiteit/Datum ge ' + fromDate,
      '$orderby=Id', '$top=250', '$skip=' + skip, SELECT, EXPAND
    ].map(function (s) { return s.replace(/ /g, '%20'); }).join('&');
  }

  function soortGroep(s) {
    if (s === 'Motie') return 'Motie';
    if (s === 'Amendement') return 'Amendement';
    if (s === 'Wetgeving' || s === 'Initiatiefwetgeving' || s === 'Begroting') return 'Wet';
    return 'Overig';
  }

  /* Documentnummer van de motie/het amendement zelf (voor een nette link naar tweedekamer.nl). */
  function docNr(z) {
    var ds = z.Document || [];
    var want = (z.Soort || '').toLowerCase();
    var d = ds.filter(function (x) { return x.Soort && x.Soort.toLowerCase() === want; })[0] ||
      ds.filter(function (x) { return want && x.Soort && x.Soort.toLowerCase().indexOf(want + ' (') === 0; })[0];
    return d ? d.DocumentNummer : '';
  }
  function tkLink(r) {
    if (r.di) return 'https://www.tweedekamer.nl/kamerstukken/detail?id=' + encodeURIComponent(r.zn) + '&did=' + encodeURIComponent(r.di);
    return 'https://www.tweedekamer.nl/zoeken?qry=' + encodeURIComponent(r.zn);
  }

  function uitslagCode(b) {
    var s = (b.BesluitSoort || '').toLowerCase();
    if (s.indexOf('niet aangenomen') >= 0) return 'N';
    if (s.indexOf('aangenomen') >= 0) return 'A';
    if (s.indexOf('verworpen') >= 0) return 'V';
    if (s.indexOf('gestaakt') >= 0) return 'G';
    return '?';
  }

  /* Eén Besluit (OData) -> compact record. Partijen als object naam -> stem.
     stem: 'V' voor, 'T' tegen, 'N' niet deelgenomen,
     of bij hoofdelijke stemming met verdeelde fractie: {v:aantal,t:aantal,n:aantal} */
  function compact(b) {
    var st = b.Stemming || [];
    var leeg = !st.length; /* bv. gestaakte stemming: geen stemmen per partij in de bron */
    var z = (b.Zaak && b.Zaak[0]) || {};
    var act = (b.Agendapunt && b.Agendapunt.Activiteit) || {};
    var dt = act.Datum || '';
    var ks = '';
    var dos = z.Kamerstukdossier && z.Kamerstukdossier[0];
    if (dos) {
      ks = dos.Nummer + (dos.Toevoeging ? '-' + dos.Toevoeging : '');
      if (z.Volgnummer && z.Soort !== 'Wetgeving' && z.Soort !== 'Initiatiefwetgeving' && z.Soort !== 'Begroting') ks += ', nr. ' + z.Volgnummer;
    }
    var hoofd = b.StemmingsSoort === 'Hoofdelijk';
    var p = {}, voor = 0, tegen = 0, verg = [];
    if (!hoofd) {
      st.forEach(function (s) {
        var naam = s.ActorFractie || s.ActorNaam;
        var c = s.Soort === 'Voor' ? 'V' : s.Soort === 'Tegen' ? 'T' : 'N';
        p[naam] = c;
        if (c === 'V') voor += s.FractieGrootte || 0;
        if (c === 'T') tegen += s.FractieGrootte || 0;
        if (s.Vergissing) verg.push(naam);
      });
    } else {
      var tel = {};
      st.forEach(function (s) {
        var naam = s.ActorFractie || s.ActorNaam;
        var t = tel[naam] || (tel[naam] = { v: 0, t: 0, n: 0 });
        if (s.Soort === 'Voor') { t.v++; voor++; } else if (s.Soort === 'Tegen') { t.t++; tegen++; } else t.n++;
        if (s.Vergissing && verg.indexOf(naam) < 0) verg.push(naam);
      });
      Object.keys(tel).forEach(function (naam) {
        var t = tel[naam];
        /* Afwezigen (niet deelgenomen) tellen niet als 'verdeeld': alleen voor én tegen binnen één fractie = verdeeld. */
        if (t.v && !t.t) p[naam] = 'V';
        else if (t.t && !t.v) p[naam] = 'T';
        else if (!t.v && !t.t) p[naam] = 'N';
        else p[naam] = t; /* echt verdeeld: {v,t,n} */
      });
    }
    var r = {
      id: b.Id, d: dt.slice(0, 10), u: dt.slice(11, 16), s: z.Soort || '', g: soortGroep(z.Soort),
      di: docNr(z), zn: z.Nummer || '', o: (z.Onderwerp || '').trim(), ti: (z.Titel || '').trim(), ks: ks,
      ap: z.Kabinetsappreciatie || '', r: uitslagCode(b), bt: b.BesluitTekst || '',
      vz: leeg ? null : voor, tz: leeg ? null : tegen, p: p
    };
    if (hoofd) r.h = 1;
    if (verg.length) r.vg = verg;
    return r;
  }

  /* Alle pagina's vanaf datum ophalen (max 250 per keer). */
  function fetchSince(fromDate, onPage) {
    var out = [];
    function next(skip) {
      return fetch(pageUrl(fromDate, skip)).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).then(function (j) {
        (j.value || []).forEach(function (b) { var c = compact(b); if (c) out.push(c); });
        if (onPage) onPage(out.length);
        if ((j.value || []).length === 250) return next(skip + 250);
        return out;
      });
    }
    return next(0);
  }

  function sortNieuwste(a, b) {
    return (b.d + b.u + b.zn).localeCompare(a.d + a.u + a.zn);
  }

  /* Compacte opslag: partijlijst P, per stemming een codestring (één teken per partij). */
  function encode(recs) {
    var P = [], idx = {}, T = [], tidx = {};
    recs.forEach(function (r) { Object.keys(r.p).forEach(function (n) { if (!(n in idx)) { idx[n] = P.length; P.push(n); } }); });
    var rows = recs.map(function (r) {
      var code = '', hs = {};
      P.forEach(function (n, i) {
        var v = r.p[n];
        if (v === undefined) code += '-';
        else if (typeof v === 'string') code += v;
        else { code += 'S'; hs[i] = [v.v, v.t, v.n]; }
      });
      if (!(r.ti in tidx)) { tidx[r.ti] = T.length; T.push(r.ti); }
      var o = [r.id, r.d, r.u, r.s, r.zn, r.o, tidx[r.ti], r.ks, r.ap, r.r, r.bt, r.vz, r.tz, code, r.h || 0];
      o.push(Object.keys(hs).length ? hs : 0, r.vg ? r.vg.map(function (n) { return idx[n]; }) : 0, r.di || '');
      return o;
    });
    return { P: P, T: T, rows: rows };
  }
  function decode(e) {
    return e.rows.map(function (o) {
      var p = {}, hs = o[15] || {};
      for (var i = 0; i < e.P.length; i++) {
        var c = o[13].charAt(i);
        if (c === 'S') { var h = hs[i]; p[e.P[i]] = { v: h[0], t: h[1], n: h[2] }; }
        else if (c && c !== '-') p[e.P[i]] = c;
      }
      var r = { id: o[0], d: o[1], u: o[2], s: o[3], g: soortGroep(o[3]), zn: o[4], o: o[5], ti: e.T[o[6]], ks: o[7], ap: o[8],
        r: o[9], bt: o[10], vz: o[11], tz: o[12], p: p };
      if (o[14]) r.h = 1;
      if (o[16] && o[16].length) r.vg = o[16].map(function (i) { return e.P[i]; });
      r.di = o[17] || '';
      return r;
    });
  }

  var api = { tkLink: tkLink, encode: encode, decode: decode, pageUrl: pageUrl, compact: compact, fetchSince: fetchSince, soortGroep: soortGroep, sortNieuwste: sortNieuwste };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PolitiekLib = api;
})(this);
