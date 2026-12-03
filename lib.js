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
        if ((j.value || []).length === 250) {
          return new Promise(function (resolve) { setTimeout(function () { resolve(next(skip + 250)); }, 0); });
        }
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

  var THEMAS = [
    { id: 'klimaat', naam: 'Klimaat & energie' },
    { id: 'landbouw', naam: 'Stikstof & landbouw' },
    { id: 'asiel', naam: 'Asiel & migratie' },
    { id: 'veiligheid', naam: 'Veiligheid & justitie' },
    { id: 'defensie', naam: 'Defensie' },
    { id: 'zorg', naam: 'Zorg' },
    { id: 'wonen', naam: 'Wonen' },
    { id: 'onderwijs', naam: 'Onderwijs' },
    { id: 'economie', naam: 'Economie & belastingen' },
    { id: 'sociaal', naam: 'Sociale zekerheid & werk' },
    { id: 'buitenland', naam: 'Buitenland & EU' },
    { id: 'verkeer', naam: 'Verkeer & infrastructuur' },
    { id: 'natuur', naam: 'Water & natuur' },
    { id: 'digitaal', naam: 'Digitaal & privacy' },
    { id: 'bestuur', naam: 'Bestuur & democratie' },
    { id: 'overig', naam: 'Overig' }
  ];

  function norm(s) {
    return String(s || '').toLowerCase()
      .replace(/[éèêë]/g, 'e').replace(/[áàâä]/g, 'a').replace(/[íìîï]/g, 'i')
      .replace(/[óòôö]/g, 'o').replace(/[úùûü]/g, 'u').replace(/ç/g, 'c')
      .replace(/ij/g, 'y').replace(/[^a-z0-9+]+/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function heeft(t, wrd, padded, set) {
    if (wrd.indexOf(' ') >= 0) return (padded || (' ' + t + ' ')).indexOf(' ' + wrd + ' ') >= 0;
    if (wrd.length >= 5) return t.indexOf(wrd) >= 0;
    if (set) return !!set[wrd];
    var tok = t.split(' '), i;
    for (i = 0; i < tok.length; i++) if (tok[i] === wrd) return true;
    return false;
  }
  function heeftEen(t, lijst) { for (var i = 0; i < lijst.length; i++) if (heeft(t, lijst[i])) return true; return false; }
  function tel(t, lijst, padded, set) {
    var n = 0, i;
    for (i = 0; i < lijst.length; i++) if (heeft(t, lijst[i], padded, set)) n++;
    return n;
  }
  function woordSet(t) {
    var o = {}, tok = t ? t.split(' ') : [], i;
    for (i = 0; i < tok.length; i++) o[tok[i]] = 1;
    return o;
  }

  /* Trefwoorden: losse woorden na normalisatie (ij→y, dus 'asiel' blijft, 'vrijheid' ok). Samenstellingen als geheel. */
  var WOORDEN = {
    klimaat: ['klimaat', 'fossiel', 'fossiele', 'groen gas', 'groengas', 'bymengverplichting', 'bijmengverplichting', 'hernieuwbaar', 'hernieuwbare', 'brandstofsubsidie', 'brandstofsubsidies', 'klimaatbeleid', 'klimaatdoel', 'klimaatfonds', 'klimaatwet', 'broeikas', 'energietransitie', 'energierekening', 'energiecrisis', 'energiebelasting', 'energiearmoede', 'energienet', 'netcongestie', 'elektriciteitsnet', 'hoogspannings', 'windpark', 'windmolen', 'windenergie', 'zonnepark', 'zonneenergie', 'zonnepaneel', 'warmtepomp', 'warmtenet', 'waterstof', 'kernenergie', 'kerncentrale', 'splijtstof', 'kolencentrale', 'kolen', 'aardgasvry', 'emissie', 'emissiehandel', 'ets', 'koolstof', 'co2', 'co2heffing', 'groene groei', 'fitfor55', 'oliewinning', 'gaswinning', 'gasveld', 'winning', 'verduurzaming', 'verduurzamen', 'energielabel', 'zonnedak'],
    landbouw: ['stikstof', 'stikstofdoel', 'stikstofbeleid', 'landbouw', 'landbouwbeleid', 'boer', 'boeren', 'boerenbedryf', 'agrarisch', 'agrarische', 'veehouder', 'veehoudery', 'vee', 'mest', 'mestbeleid', 'piekbelaster', 'piekbelasters', 'visser', 'vissery', 'vissers', 'dierenwelzyn', 'dierenwelzijn', 'veetransport', 'slachthuis', 'slachter', 'glyfosaat', 'gewasbescherming', 'pelsdier', 'pelsdierhoudery', 'megastal', 'weidegang', 'fosfaat', 'derogatie', 'voedselzekerheid', 'landbouwraad', 'lvvn', 'natuurinclusief', 'boerenprotest'],
    asiel: ['asiel', 'asielzoeker', 'asielzoekers', 'asielbeleid', 'asielinstroom', 'asielopvang', 'migrant', 'migranten', 'migratie', 'immigratie', 'immigrant', 'immigranten', 'vreemdeling', 'vreemdelingen', 'vreemdelingenwet', 'vreemdelingenbeleid', 'vreemdelingenbewaring', 'vluchteling', 'vluchtelingen', 'azc', 'coa', 'dublin', 'dublinclaimant', 'dublinclaimanten', 'naturalisatie', 'verblyfsvergunning', 'verblijfsvergunning', 'uitzetting', 'uitzetten', 'uitgezet', 'grensbewaking', 'instroom', 'statushouder', 'statushouders', 'inburgering', 'terugkeer', 'opvangcrisis', 'spr', 'ind', 'asielketen', 'asielprocedure', 'asielaanvraag'],
    veiligheid: ['politie', 'politiewet', 'justitie', 'rechtspraak', 'rechter', 'rechters', 'gevangenis', 'gevangenissen', 'detentie', 'tbs', 'strafrecht', 'strafzaak', 'criminaliteit', 'ondermyning', 'ondermijning', 'jeugdcriminaliteit', 'drugscriminaliteit', 'drugshandel', 'coffeeshop', 'mensenhandel', 'terrorisme', 'terreur', 'extremisme', 'radicalisering', 'rechtsstaat', 'reclassering', 'vuurwapen', 'vuurwapens', 'zedenzaak', 'zedenmisdryf', 'celstraf', 'detentieverlof', 'justitiele', 'inrichtingen', 'bewaring', 'openbaar ministerie', 'officier', 'strafmaat', 'taakstraf', 'preventief', 'voetbalgeweld', 'ondermijnende'],
    defensie: ['defensie', 'krijgsmacht', 'krygsmacht', 'leger', 'opkomstplicht', 'dienstplicht', 'dienstweigeraar', 'navo', 'landmacht', 'luchtmacht', 'koninklyke marine', 'marine', 'defensiebegroting', 'defensieuitgaven', 'munitie', 'veteranen', 'veteraan', 'militair', 'militaire', 'militairen', 'krijgsmachtdelen', 'onderzeeboot', 'onderzeeboten', 'karel doorman', 'f35', ' patriot', 'wapensysteem', 'wapensystemen'],
    zorg: ['zorg', 'ziekenhuis', 'ziekenhuizen', 'huisarts', 'huisartsen', 'medicyn', 'medicijn', 'medicijnen', 'geneesmiddel', 'geneesmiddelen', 'pgb', 'wlz', 'jeugdzorg', 'ggz', 'verpleeghuis', 'verpleeghuizen', 'mantelzorg', 'mantelzorger', 'gezondheid', 'gezondheidszorg', 'vaccin', 'vaccinatie', 'mondzorg', 'tandarts', 'zorgverzekering', 'zorgverzekeraar', 'patient', 'patienten', 'gehandicapten', 'gehandicaptenzorg', 'gehandicaptenbeleid', 'beperking', 'beperkingen', 'meerkosten', 'orgaandonatie', 'abortus', 'euthanasie', 'tabak', 'rookverbod', 'jeugdhulp', 'wijkverpleging', 'zorgmedewerker', 'zorgmedewerkers', 'zorgpersoneel', 'iccapaciteit', 'medisch', 'medische', 'ggd', 'vws', 'ouderen zorg', 'wmo voorziening'],
    wonen: ['woning', 'woningen', 'woningbouw', 'woningmarkt', 'woningnood', 'huur', 'huurder', 'huurders', 'huurprijs', 'huurprijzen', 'huurtoeslag', 'huisvesting', 'volkshuisvesting', 'koopwoning', 'hypotheek', 'dakloos', 'daklozen', 'bouwregelgeving', 'nieuwbouw', 'woonbeleid', 'middenhuur', 'socialehuur', 'sociale huur', 'huurwoning', 'huurwoningen', 'wooncrisis', 'woningcorporatie', 'woningcorporaties', 'grondbeleid', 'omgevingswet', 'nota ruimte', 'bestemmingsplan', 'huisjesmelker', 'beving', 'bevingen', 'aardbeving', 'aardbevingen', 'mynbouwschade', 'mijnbouwschade', 'groningen schade', 'versterking'],
    onderwijs: ['onderwys', 'onderwijs', 'school', 'scholen', 'leraar', 'leraren', 'docent', 'docenten', 'leerling', 'leerlingen', 'student', 'studenten', 'universiteit', 'universiteiten', 'hogeschool', 'basisschool', 'middelbare', 'studiefinanciering', 'collegegeld', 'basisbeurs', 'aanvullende beurs', 'mbo', 'hbo', 'passend onderwys', 'onderwysinspectie', 'curriculum', 'burgerschapsonderwys', 'cultuur', 'erfgoed', 'bibliotheek', 'bibliotheken', 'museum', 'musea', 'omroep', 'npo', 'journalistiek', 'mediawet', 'publieke omroep'],
    economie: ['belasting', 'belastingen', 'belastingdienst', 'belastingplan', 'belastingstelsel', 'btw', 'accijns', 'accijnzen', 'fiscaal', 'fiscale', 'vennootschapsbelasting', 'dividendbelasting', 'industrie', 'industriebeleid', 'mkb', 'ondernemer', 'ondernemers', 'ondernemerschap', 'innovatie', 'groeifonds', 'mededinging', 'koopkracht', 'inflatie', 'begrotingstekort', 'staatsschuld', 'arbeidskorting', 'box 3', 'box3', 'box 2', 'winstbelasting', 'minimumbelasting', 'toeslagenstelsel'],
    sociaal: ['bystand', 'bijstand', 'participatiewet', 'werkloosheid', 'werkgelegenheid', 'minimumloon', 'uitkering', 'uitkeringen', 'arbeidsongeschikt', 'arbeidsongeschiktheid', 'wia', 'wajong', 'armoede', 'armoedebestryding', 'voedselbank', 'bestaanszekerheid', 'kinderopvang', 'uwv', 'pensioen', 'pensioenen', 'pensioenstelsel', 'aow', 'zzp', 'zzpers', 'flexwerk', 'schynzelfstandig', 'schijnzelfstandig', 'arbeidsmigrant', 'arbeidsmigranten', 'cao', 'vakbond', 'sociale zekerheid', 'sociaal domein', 'bijstandsgerechtigden'],
    buitenland: ['gaza', 'israel', 'israël', 'palestina', 'palestynse', 'palestijnse', 'westelyke jordaanoever', 'oekraine', 'oekraiene', 'oekraïne', 'rusland', 'russische', 'poetin', 'china', 'diplomatie', 'ambassade', 'ontwikkelingssamenwerking', 'ontwikkelingshulp', 'mensenrechten', 'europese unie', 'eurogroep', 'europese raad', 'raad buitenlandse', 'raad algemene', 'sancties', 'wapenembargo', 'internationaal strafhof', 'kolonisten', 'kolonistenorganisaties', 'inreisverbod', 'ontwikkelingsland', 'vn resolutie', 'navobondgenoot', 'exportvergunning'],
    verkeer: ['verkeer', 'verkeersveiligheid', 'spoor', 'spoorweg', 'trein', 'treinen', 'openbaar vervoer', 'snelweg', 'snelwegen', 'file', 'files', 'fiets', 'fietsen', 'fietspad', 'schiphol', 'luchtvaart', 'luchtvaartbeleid', 'vliegverkeer', 'vliegticket', 'vliegbelasting', 'luchthaven', 'ovchip', 'maximumsnelheid', 'rijbewys', 'rybewijs', 'kilometerheffing', 'tolweg', 'infrastructuur', 'wegennet', 'busvervoer', 'tram', 'metro', 'ns', 'prorail', 'automobilist', 'vrachtwagen'],
    natuur: ['natuur', 'natuurbeleid', 'natuurherstel', 'natuurgebied', 'biodiversiteit', 'pfas', 'natura2000', 'natura 2000', 'waterkwaliteit', 'waterschap', 'waterschappen', 'rivier', 'rivieren', 'droogte', 'kaderrichtlijn', 'drinkwater', 'overstroming', 'dijken', 'dijk', 'waterbeheer', 'deltafonds', 'zoetwater', 'zoetwateropgaven', 'wolf', 'wolven', 'bosbeheer', 'ontbossing', 'weidevogel', 'weidevogels', 'landschap', 'milieukwaliteit', 'lozing', 'lozingen', 'grondwater', 'krw', 'waterstofnatuur'],
    digitaal: ['privacy', 'datacenter', 'datacenters', 'persoonsgegeven', 'persoonsgegevens', 'avg', 'algoritme', 'algoritmes', 'cybersecurity', 'cyber', 'cyberaanval', 'datalek', 'datalekken', 'surveillance', 'stalkerware', 'onlineplatform', 'onlineplatforms', 'digitalisering', 'ict', 'kunstmatige intelligentie', 'chat gpt', 'desinformatie', 'encryptie', 'digid', 'toezicht tech', 'techbedryf', 'techbedrijven', 'gegevensbescherming', 'camera toezicht', 'anpr', 'dsa', 'dma', 'tiktok', 'meta', 'facebook'],
    bestuur: ['kieswet', 'verkiezing', 'verkiezingen', 'referendum', 'democratie', 'democratisch', 'gemeente', 'gemeenten', 'provincie', 'provincies', 'kabinetsformatie', 'formatie', 'reglement van orde', 'integriteit', 'lobby', 'klokkenluider', 'openbaarheid', 'woo verzoek', 'grondwet', 'grondwettelyk', 'burgemeester', 'discriminatie', 'discriminatoir', 'racisme', 'lhbti', 'emancipatie', 'toeslagenaffaire', 'nationale ombudsman', 'raad van state', 'koning', 'koninklyk huis', 'parlement', 'tweede kamer', 'bestuur', 'decentralisatie', 'interbestuurlijk']
  };

  /* Dossier-titel (ti) en bekende kamerstuknummers: sterke voorkeur, trefwoorden in de motietitel kunnen overregelen. */
  var TI_REGELS = [
    [/vreemdelingenbeleid|vreemdelingenwet|vreemdelingenbewaring|asiel en migratie|opvang asiel/i, 'asiel', 8],
    [/midden-oosten|situatie in oekra[iï]ne|buitenlandse zaken|buitenlandse handel|ontwikkelingssamenwerking|europese raad|raad algemene zaken|raad buitenlandse zaken/i, 'buitenland', 7],
    [/klimaat en groene groei|klimaatfonds|kernenergie|leveringszekerheid energie|energie-effici[eë]ntie|windenergie op zee|noodpakket energie/i, 'klimaat', 7],
    [/ministerie van defensie|defensiematerieel/i, 'defensie', 8],
    [/volksgezondheid|kwaliteit van zorg|gehandicaptenbeleid/i, 'zorg', 8],
    [/woningmarkt|bouwregelgeving/i, 'wonen', 8],
    [/onderwijs, cultuur|primair onderwijs|voortgezet onderwijs|wet op het primair/i, 'onderwijs', 8],
    [/sociale zaken en werkgelegenheid|allocatie arbeidskrachten|participatiewet|pensioenwet/i, 'sociaal', 8],
    [/belastingwetten|belastingplan|belastingstelsel|ministerie van financi[eë]n|rijks financi[eë]n|s rijks financi/i, 'economie', 7],
    [/economische zaken(?! en klimaat)/i, 'economie', 6],
    [/justitie en veiligheid|rechtsstaat en rechtsorde|justiti[eë]le inrichtingen|\bpolitie\b/i, 'veiligheid', 8],
    [/landbouw, visserij|landbouw- en visserijraad|dierenwelzijn|pelsdierhouderij/i, 'landbouw', 8],
    [/problematiek rondom stikstof/i, 'landbouw', 6],
    [/natuurbeleid|deltafonds/i, 'natuur', 8],
    [/schiphol|luchtvaart|verkeersveiligheid/i, 'verkeer', 8],
    [/informatie- en communicatietechnologie|\bict\b/i, 'digitaal', 7],
    [/kabinetsformatie|reglement van orde|kieswet|staten-generaal|algemene zaken|racisme en discriminatie/i, 'bestuur', 7],
    [/koninkrijksrelaties|binnenlandse zaken/i, 'bestuur', 5],
    [/tijdelijke wet groningen|mijnbouwwet|aardgaswinning groningen/i, 'wonen', 8],
    [/nota ruimte/i, 'wonen', 4],
    [/industriebeleid/i, 'economie', 6],
    [/infrastructuur en waterstaat/i, 'verkeer', 4],
    [/economische zaken en klimaat/i, 'economie', 5],
    [/openbaar vervoer|mobiliteitsfonds|mobiliteitsbeleid|wegenverkeerswet|spoorbeveiliging|spoorb[eé]veilig|ertms|zee- en binnenvaart/i, 'verkeer', 8],
    [/toeslagen$|werk en inkomen|sociale zekerheid|arbeidsmigratie|arbeidsmarktbeleid|arbeidsomstandigheden|kinderopvang|wia\b|armoede en sociale/i, 'sociaal', 8],
    [/fraudebestrijding in de zorg|zwangerschap en geboorte|geestelijke gezondheid|jeugdzorg|embryowet|preventief gezondheidsbeleid|herziening zorgstelsel|eerstelynszorg|eerstelijnszorg|acute zorg|tabaksbeleid|ouderenbeleid|subsidiebeleid vws|persoonsgebonden budget/i, 'zorg', 8],
    [/mediawet|hoger onderwijs|leerplichtwet|vmbo|cultuurbeleid|digitale leermiddelen|werken in het onderwijs|beroepsonderwijs|leven lang leren|wet educatie/i, 'onderwijs', 8],
    [/politiewet|huiselijk geweld|terrorismebestrijding|internationaal terrorisme|nationale veiligheid|mensenhandel|georganiseerde criminaliteit|drugbeleid|strafrecht|strafvordering|rechtsbystand|rechtsbijstand|naar een veiliger|justiti[eë]le en strafvorderlijke|personen- en familierecht|burgerlijke rechtsvordering/i, 'veiligheid', 7],
    [/defensienota|materieelprojecten|veteranenzorg|vredesmissies/i, 'defensie', 8],
    [/huurbeleid|woningwet|wooncooper|huurprijzen woonruimte|volkshuisvesting|aanpak wyken|aanpak wijken/i, 'wonen', 8],
    [/kabinetsaanpak klimaatbeleid|internationale klimaatafspraken|duurzame energieproductie|pallas-reactor|grondstoffenvoorziening|bymengverplichting|bijmengverplichting groen gas/i, 'klimaat', 8],
    [/waterbeleid|milieuraad|gezondheid en milieu|omgevingsrecht|omgevingsvisie|bodembeleid|staatsbosbeheer|waddenzee|milieuwetgeving|gewasbescherming/i, 'natuur', 6],
    [/wet milieubeheer/i, 'natuur', 3],
    [/toekomst veehouderij|visserijwet|agrarische sector|voedselveiligheid/i, 'landbouw', 8],
    [/commissievoorstellen|staat van de (europese )?unie|afrika-beleid|lidmaatschap van de europese|ontwikkelingsraad|mensenrechten in het buitenlands|raad van europa|internationaal strafhof|jbz-raad|raad voor concurrentie|raad voor economische/i, 'buitenland', 7],
    [/integratiebeleid/i, 'asiel', 7],
    [/voorjaarsnota|financieel jaarverslag|belastingdienst|brede welvaart|mededingingswet|financieel toezicht|deelnemingenbeleid|innovatiebeleid|bedryfslevenbeleid|bedrijfslevenbeleid|economische perspectieven|concurrentievermogen/i, 'economie', 7],
    [/wet open overheid|wet openbare manifestaties|gemeentewet|herindeling van de gemeenten|gemeentefonds|binnenhof|verkiezingen|emancipatiebeleid|bestuur en bestuurlijke|naamgeving fracties|raming der voor de tweede kamer|archiefwet/i, 'bestuur', 7],
    [/persoonsgegevens|cyberbeveiliging|richtlijn \(eu\) 2022\/2555|richtlijn \(eu\) 2022\/2557/i, 'digitaal', 7]
  ];

  /* Begrotingshoofdstuk (36800-XVI, 37020-X, fondsletters). Zwakker dan trefwoorden in de motie zelf. */
  var HOOFDSTUK = {
    I: 'bestuur', IIA: 'bestuur', IIB: 'bestuur', III: 'bestuur', IIIA: 'bestuur', IV: 'bestuur',
    V: 'buitenland', VI: 'veiligheid', VII: 'bestuur', VIII: 'onderwijs', IX: 'economie', IXB: 'economie',
    X: 'defensie', XII: 'verkeer', XIII: 'economie', XIV: 'landbouw', XV: 'sociaal', XVI: 'zorg',
    XVII: 'buitenland', XX: 'asiel', XXII: 'economie', XXIII: 'klimaat',
    J: 'natuur', K: 'defensie', L: 'economie', M: 'klimaat', C: 'bestuur', H: 'bestuur'
  };
  var DOSNR = {
    '19637': 'asiel', '36871': 'asiel', '35501': 'asiel',
    '23432': 'buitenland', '36045': 'buitenland', '36180': 'buitenland', '21501-02': 'buitenland', '21501-20': 'buitenland',
    '29023': 'klimaat', '32645': 'klimaat',
    '32847': 'wonen', '28325': 'wonen', '29435': 'wonen',
    '33576': 'natuur',
    '29665': 'verkeer',
    '26643': 'digitaal',
    '36848': 'bestuur', '30950': 'bestuur',
    '29279': 'veiligheid', '28286': 'landbouw', '35334': 'landbouw',
    '21501-32': 'landbouw',
    '37022': 'economie', '32140': 'economie',
    '31765': 'zorg', '24170': 'zorg'
  };

  function hoofdstuk(ks) {
    if (!ks) return '';
    var m = String(ks).match(/^\d{4,5}-([IVX]+|[A-Z]{1,4})\b/);
    return m ? m[1] : '';
  }
  function dosKey(ks) {
    if (!ks) return '';
    var m = String(ks).match(/^(\d{4,5})(?:-([^,]+))?/);
    if (!m) return '';
    return m[2] ? m[1] + '-' + m[2].trim() : m[1];
  }

  function themaVan(r) {
    var score = {}, oScore = {};
    function add(id, n, uitO) { if (!id || id === 'overig') return; score[id] = (score[id] || 0) + n; if (uitO) oScore[id] = (oScore[id] || 0) + n; }
    var ti = r.ti || '', o = r.o || '', ks = r.ks || '';
    var to = norm(o), tti = norm(ti);
    var po = ' ' + to + ' ', pti = ' ' + tti + ' ';
    var so = woordSet(to), sti = woordSet(tti);

    var i, k, n;
    for (k in WOORDEN) {
      n = tel(to, WOORDEN[k], po, so);
      if (n) add(k, Math.min(12, n * 4), true);
      n = tel(tti, WOORDEN[k], pti, sti);
      if (n) add(k, Math.min(10, n * 4));
    }
    /* Isolatie bij Groningen is woningversterking, geen klimaatmaatregel. */
    if (/groningen|img |beving|mynbouwschade|mijnbouwschade|aardgaswinning/.test(to + ' ' + tti)) {
      if (score.klimaat) score.klimaat -= 8;
      add('wonen', 8);
    }
    for (i = 0; i < TI_REGELS.length; i++) {
      if (TI_REGELS[i][0].test(ti)) add(TI_REGELS[i][1], TI_REGELS[i][2]);
    }
    var dk = dosKey(ks);
    if (DOSNR[dk]) add(DOSNR[dk], 6);
    else if (dk && DOSNR[dk.split('-')[0]]) add(DOSNR[dk.split('-')[0]], 6);
    var hf = hoofdstuk(ks);
    if (hf && HOOFDSTUK[hf]) add(HOOFDSTUK[hf], 3);

    var best = 'overig', bestN = 0, bestO = 0;
    for (k in score) {
      if (score[k] > bestN || (score[k] === bestN && (oScore[k] || 0) > bestO)) {
        bestN = score[k]; bestO = oScore[k] || 0; best = k;
      }
    }
    if (bestN < 3) return 'overig';
    return best;
  }

  var api = { tkLink: tkLink, encode: encode, decode: decode, pageUrl: pageUrl, compact: compact, fetchSince: fetchSince, soortGroep: soortGroep, sortNieuwste: sortNieuwste, THEMAS: THEMAS, themaVan: themaVan, themaNaam: themaNaam };
  function themaNaam(id) { for (var i = 0; i < THEMAS.length; i++) if (THEMAS[i].id === id) return THEMAS[i].naam; return 'Overig'; }
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.PolitiekLib = api;
})(this);
