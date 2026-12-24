/**
 * Wilnu Taxi — boekingsformulier widget (eerste aanzet)
 *
 * Losstaand, vanilla JS (geen build-stap, geen dependencies) — bedoeld om
 * op een WordPress/Elementor-pagina ingesloten te worden via een Custom
 * HTML-blok of shortcode, zoals afgesproken in het startdocument
 * ("Platform en huisstijl: WordPress met Elementor", "Gekozen architectuur:
 * hybride"). De widget praat op de achtergrond (fetch, geen navigatie, geen
 * iframe) met de losse backend voor configuratie, prijzen en boekingen.
 *
 * Gebruik (zie ook demo.html):
 *   <div data-wnt-widget data-api-base="https://boekingen-api.wilnutaxi.nl"></div>
 *   <script src="widget.js" defer></script>
 *
 * Wat deze eerste versie WEL doet:
 * - Adresvelden met POI-snelkeuze (voor het typen) EN echte, live
 *   Google-adressuggesties tijdens het typen (via GET
 *   /api/places-autocomplete — de Google-sleutel blijft aan de serverkant),
 *   zoals de huidige proefversie ook al doet. Een adres moet uit de lijst
 *   gekozen worden (of exact overeenkomen met een suggestie) voordat er
 *   verder gegaan kan worden — typt iemand toch door en drukt op verder,
 *   dan volgt een duidelijke melding die uitlegt wát er moet gebeuren (zie
 *   `renderAddressField`/`isFieldConfirmed`), in plaats van de te summiere
 *   melding van het huidige systeem (feedback Hans, 18 augustus 2026).
 *   Werkt de adressuggestie-service niet (bv. Places API niet ingeschakeld,
 *   zie placesAutocomplete.js), dan valt de widget terug op vrije tekst
 *   mét een zichtbare melding, in plaats van de klant helemaal vast te
 *   zetten.
 * - Richting (heen/terug) wordt automatisch afgeleid uit welk veld een
 *   herkende POI bevat, niet apart gevraagd.
 * - Datum/tijd standaard op "nu + 24u10min", met de gekozen datum/tijd
 *   altijd goed zichtbaar (tegen het per-ongeluk-verkeerde-dag-boeken).
 * - Bagage-invoer volledig config-gedreven (haalt bagagetypen/bijzondere
 *   bagage-opties op via GET /api/config — niks hardgecodeerd).
 * - Prijzen ophalen (POST /api/price), voertuigen die niet passen worden
 *   grijs getoond, niet verborgen (met reden erbij).
 * - Boeken (POST /api/book), met een bevestigingsscherm inclusief
 *   track-and-trace-link.
 *
 * Sinds 3 oktober 2026: de zone-herkenning van een vrij getypt adres
 * gebeurt niet meer via een komma-gok, en een letterlijk getypt POI-adres
 * levert nu de startdocument-bevestigingsvraag op ("Bedoelt u Eindhoven
 * Airport?") — zie resolveAddressZoneAndPoiMatch hieronder en
 * src/maps/resolveAddress.js in de backend. `guessZoneFromAddress` bestaat
 * nog, puur als stille terugval zodra die aanroep een keer niet lukt.
 *
 * Online betalen (8 oktober 2026): staat dat in de backend aan (/api/config
 * -> onlinePayment.enabled), dan stuurt "Bevestig en betaal" de klant naar de
 * MultiSafepay-betaalpagina en komt de klant terug op dezelfde pagina met
 * ?wnt_order=...; de widget toont dan de status (GET /api/booking-status) en
 * daarna de bevestiging. Staat het uit, dan gaat de rit direct naar taxiID.
 *
 * Tweetalig (16 oktober 2026): Nederlands en Engels. De taal volgt de pagina
 * (vertaalcookie, lang-attribuut, adresvoorvoegsel, browsertaal) of
 * data-lang="nl|en" op het widget-element; data-lang-switch="on" toont een
 * NL | EN-knop. Zie t(), applyLanguage() en tm() hieronder.
 *
 * Wat bewust nog NIET (goed) zit — zie widget/README.md voor de volledige
 * lijst: huisstijl-afstemming met de echte Elementor-pagina (nu een neutrale
 * eigen stijl via CSS-variabelen).
 */
(function () {
  "use strict";

  // Het adres van dit script, om widget.css uit dezelfde map te halen (en dus
  // dezelfde versie). document.currentScript bestaat alleen tijdens het eerste
  // uitvoeren van het script, daarom nu vastleggen.
  const OWN_SCRIPT_SRC = document.currentScript && document.currentScript.src ? document.currentScript.src : "";

  // 14 oktober 2026 (Hans): de opmaak ging verloren toen de <link>-regel voor
  // widget.css uit de Elementor-tekstbewerker verdween (die haalt <link>-tags
  // weg bij het opslaan). Daarom laadt de widget zijn opmaak nu zelf, uit
  // dezelfde map en dezelfde versie als widget.js. Staat er al een verwijzing
  // naar widget.css op de pagina, dan doet dit niets.
  function ensureStylesheet(done) {
    const already = Array.from(document.querySelectorAll('link[rel="stylesheet"]')).some((l) => /widget\.css/.test(l.getAttribute("href") || ""));
    if (already || !OWN_SCRIPT_SRC || !/widget\.js(\?.*)?$/.test(OWN_SCRIPT_SRC)) {
      done();
      return;
    }
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      done();
    };
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = OWN_SCRIPT_SRC.replace(/widget\.js(\?.*)?$/, "widget.css$1");
    link.onload = finish;
    link.onerror = finish;
    document.head.appendChild(link);
    // Nooit langer wachten dan 2 seconden op de opmaak.
    setTimeout(finish, 2000);
  }

  // ---- Taal (16 oktober 2026, Hans: "het formulier wordt niet vertaald naar het Engels") ----
  // Het formulier is tweetalig: Nederlands en Engels. Alle teksten staan op de
  // plek waar ze gebruikt worden als t("Nederlands", "English"). De taal wordt
  // bepaald uit (op volgorde): de keuze van de bezoeker zelf (taalknop, alleen
  // als die aan staat), data-lang op het widget-element, de vertaalcookie van
  // Google Translate/GTranslate (googtrans), een taalvoorvoegsel in het adres
  // (/en/...), het lang-attribuut van de pagina en tot slot de browsertaal.
  // Voor elke andere taal dan Nederlands tonen we Engels; de echte taalcode
  // (bv. "DE") gaat wel mee naar taxiID, zie detectPageLanguageCode.
  let LANG = "nl"; // "nl" of "en": de taal waarin het formulier nu getoond wordt
  let PAGE_LANG_CODE = "NL"; // taalcode van 2 letters voor taxiID
  let LANG_OVERRIDE = null; // keuze van de bezoeker via de taalknop

  function t(nl, en) {
    return LANG === "nl" ? nl : en;
  }

  function locale() {
    return LANG === "nl" ? "nl-NL" : "en-GB";
  }

  function twoLetterCode(value) {
    const match = /^([a-zA-Z]{2})(?:[-_]|$)/.exec(String(value || "").trim());
    return match ? match[1].toLowerCase() : null;
  }

  const URL_LANGUAGE_PREFIXES = ["en", "de", "fr", "es", "it", "pt", "pl", "tr", "ru", "zh", "ja", "ar", "da", "sv", "no", "fi", "cs", "el", "hu", "ro", "uk"];

  function readTranslateCookieTarget() {
    try {
      const match = /(?:^|;\s*)googtrans=([^;]*)/.exec(document.cookie || "");
      if (!match) return null;
      const parts = decodeURIComponent(match[1]).split("/").filter(Boolean);
      return parts.length ? twoLetterCode(parts[parts.length - 1]) : null;
    } catch (err) {
      return null;
    }
  }

  function readUrlLanguagePrefix() {
    try {
      const match = /^\/([a-z]{2})(?:\/|$)/i.exec(window.location.pathname || "");
      const code = match ? match[1].toLowerCase() : null;
      return code && URL_LANGUAGE_PREFIXES.indexOf(code) !== -1 ? code : null;
    } catch (err) {
      return null;
    }
  }

  function readStoredLanguageChoice() {
    try {
      const value = window.sessionStorage.getItem("wnt-lang");
      return value === "nl" || value === "en" ? value : null;
    } catch (err) {
      return null;
    }
  }

  function languageSignals(root) {
    return {
      choice: LANG_OVERRIDE || readStoredLanguageChoice(),
      dataLang: twoLetterCode(root && root.dataset && root.dataset.lang),
      translateCookie: readTranslateCookieTarget(),
      urlPrefix: readUrlLanguagePrefix(),
      htmlLang: twoLetterCode(document.documentElement && document.documentElement.lang),
      browser: twoLetterCode(typeof navigator !== "undefined" ? navigator.language : ""),
    };
  }

  // Zet LANG en PAGE_LANG_CODE; geeft true terug als de getoonde taal veranderde.
  function applyLanguage(root) {
    const s = languageSignals(root);
    const code = s.choice || s.dataLang || s.translateCookie || s.urlPrefix || s.htmlLang || s.browser || "nl";
    const before = LANG + "|" + PAGE_LANG_CODE;
    PAGE_LANG_CODE = code.toUpperCase();
    LANG = code === "nl" ? "nl" : "en";
    return before !== LANG + "|" + PAGE_LANG_CODE;
  }

  // Handig om te controleren welke taal het formulier waarom kiest: in de
  // console van de browser (F12) typen: wntLanguageInfo()
  window.wntLanguageInfo = function () {
    const root = document.querySelector("[data-wnt-widget]");
    return Object.assign({ shown: LANG, taxiIdCode: PAGE_LANG_CODE }, languageSignals(root));
  };

  // Namen uit het beheerscherm (bagagesoorten, voertuigen, toeslagen,
  // locatiecategorieën) staan in het Nederlands. Deze lijst geeft de Engelse
  // naam voor de bekende namen; een nieuwe of gewijzigde naam die hier niet
  // in staat, wordt gewoon in het Nederlands getoond.
  const EN_NAMES = {
    "grote ruimbagage": "Large checked luggage",
    handbagage: "Hand luggage",
    "rug- of handtas": "Backpack or handbag",
    "geen bijzondere bagage": "No special luggage",
    rollator: "Rollator (walking frame)",
    "opvouwbare rolstoel": "Folding wheelchair",
    "inklapbare scootmobiel": "Foldable mobility scooter",
    "opvouwbare kinderwagen": "Folding pushchair / stroller",
    zitverhoger: "Child booster seat",
    "1x skiset": "1x Ski set",
    "2x skisets": "2x Ski sets",
    "1x golfset": "1x Golf set",
    "2x golfsets": "2x Golf sets",
    "sedan/stationwagon": "Sedan/estate car",
    suv: "SUV",
    "ev (elektrisch)": "EV (electric)",
    "elektrisch (ev)": "Electric (EV)",
    "ev - elektrisch": "EV - electric",
    "suv/stationwagon": "SUV/estate car",
    "nachttoeslag airport": "Airport night surcharge",
    "staptoeslag weekend": "Weekend night-out surcharge",
    spitstoeslag: "Rush-hour surcharge",
    "toeslag reservering binnen 24 uur": "Surcharge for booking within 24 hours",
    vliegveld: "Airport",
    ziekenhuis: "Hospital",
    cruiseport: "Cruise port",
    station: "Station",
    "geen bagage": "No luggage",
  };

  function label(name) {
    if (LANG === "nl" || name == null) return name;
    const key = String(name).trim().toLowerCase();
    return Object.prototype.hasOwnProperty.call(EN_NAMES, key) ? EN_NAMES[key] : name;
  }

  // "Bijzondere bagage: Rollator" (naam van de toeslag die de server maakt)
  function surchargeLabel(name) {
    if (LANG === "nl") return name;
    const m = /^Bijzondere bagage: (.+)$/.exec(String(name || ""));
    if (m) return `Special luggage: ${label(m[1])}`;
    // "Zitverhoger" / "Zitverhoger (2x)" (toeslag van de server, 18 oktober 2026)
    const seat = /^Zitverhoger(?: \((\d+)x\))?$/.exec(String(name || ""));
    if (name === "Tussenstop (omweg)") return "Stopover (detour)";
    if (name === "Tussenstop") return "Stopover";
    if (seat) return seat[1] ? `Child booster seat (${seat[1]}x)` : "Child booster seat";
    return label(name);
  }

  // "2x Grote ruimbagage, Rollator" / "Geen bagage" (samenvatting van de server)
  function translateBaggageSummary(text) {
    if (LANG === "nl" || typeof text !== "string") return text;
    return text
      .split(", ")
      .map((part) => {
        const m = /^(\d+)x (.+)$/.exec(part);
        return m ? `${m[1]}x ${label(m[2])}` : label(part);
      })
      .join(", ");
  }

  // Meldingen die de server in het Nederlands stuurt (fouten, waarschuwingen,
  // redenen bij een niet beschikbaar voertuig), vertaald naar het Engels. Een
  // melding die hier niet bij staat, blijft Nederlands.
  const TM_EXACT = {
    "Het aantal zitverhogers kan niet hoger zijn dan het aantal kinderen.": "The number of booster seats cannot be higher than the number of children.",
    "Een zitverhoger is niet beschikbaar. Ververs de pagina en kies opnieuw.": "A booster seat is not available. Please refresh the page and choose again.",
    "Ongeldige aanvraag": "Invalid request",
    "Ongeldige boekingsaanvraag": "Invalid booking request",
    "Deze rit valt buiten ons werkgebied voor online boekingen. Neem telefonisch contact met ons op, dan maken we samen een offerte.":
      "This trip is outside our service area for online bookings. Please call us and we will prepare a quote together.",
    "Route kon niet bepaald worden via Google Maps": "The route could not be determined. Please try again.",
    "Route van de terugrit kon niet bepaald worden via Google Maps": "The route of the return trip could not be determined. Please try again.",
    "De terugrit moet later zijn dan de heenrit. Controleer de datum en tijd van de terugrit.":
      "The return trip must be later than the outbound trip. Please check the date and time of the return trip.",
    "Er ging iets onverwacht mis bij het berekenen van de prijs. Probeer het opnieuw.": "Something went wrong while calculating the price. Please try again.",
    "Om te boeken moet u akkoord gaan met de algemene voorwaarden en het privacy statement.":
      "To book, you must agree to the terms and conditions and the privacy statement.",
    "Online betalen is op dit moment niet beschikbaar. Neem telefonisch contact met ons op om te boeken.":
      "Online payment is not available at the moment. Please call us to book.",
    "Ongeldige of ontbrekende terugkeeradres voor de betaling.": "Invalid or missing return address for the payment.",
    "De betaling kon niet gestart worden. Probeer het opnieuw of neem telefonisch contact met ons op.":
      "The payment could not be started. Please try again or call us.",
    "Uw heenrit is vastgelegd, maar de terugrit kon niet worden aangemaakt. Neem telefonisch contact met ons op, dan regelen we de terugrit.":
      "Your outbound trip has been booked, but the return trip could not be created. Please call us and we will arrange the return trip.",
    "taxiID kon de rit niet aanmaken": "The trip could not be created. Please try again or call us.",
    "Er ging iets onverwacht mis bij het verwerken van de boeking. Probeer het opnieuw of neem telefonisch contact op.":
      "Something went wrong while processing the booking. Please try again or call us.",
    "Vluchtnummer ontbreekt. Bij een rit die start op een luchthaven is het vluchtnummer verplicht.":
      "Flight number is missing. For a trip that starts at an airport, the flight number is required.",
    "Bagage past niet in de gekozen voertuigcategorie": "The luggage does not fit in the chosen vehicle category",
    "Prijs kon niet berekend worden": "The price could not be calculated",
    "De gekozen voertuigcategorie bestaat niet (meer). Ververs de pagina en kies opnieuw.":
      "The chosen vehicle category no longer exists. Please refresh the page and choose again.",
    "Een van de gekozen bagagesoorten bestaat niet (meer). Ververs de pagina en vul de bagage opnieuw in.":
      "One of the chosen luggage types no longer exists. Please refresh the page and enter the luggage again.",
    "De gekozen bijzondere bagage bestaat niet (meer). Ververs de pagina en kies opnieuw.":
      "The chosen special luggage no longer exists. Please refresh the page and choose again.",
    "Deze boeking valt binnen 24 uur voor vertrek, maar de toeslag daarvoor is nog niet geconfigureerd (zie startdocument, 'Openstaande keuzes'). Er is dus geen toeslag toegepast.":
      "This booking is within 24 hours of departure, but the surcharge for that has not been set up yet. No surcharge has been applied.",
    "Deze kortingscode kennen we niet. Controleer de code en probeer het opnieuw.": "We do not recognise this discount code. Please check the code and try again.",
    "Deze kortingscode is niet meer actief.": "This discount code is no longer active.",
    "Deze kortingscode is al gebruikt.": "This discount code has already been used.",
    "Deze kortingscode geldt alleen voor ritten van of naar een luchthaven.": "This discount code only applies to trips to or from an airport.",
    "Deze kortingscode wordt op dit moment gebruikt voor een boeking die nog niet betaald is. Probeer het over een paar minuten opnieuw.":
      "This discount code is currently being used for a booking that has not been paid yet. Please try again in a few minutes.",
    "Te veel mislukte pogingen met een kortingscode. Probeer het over een kwartier opnieuw.":
      "Too many failed attempts with a discount code. Please try again in fifteen minutes.",
    "Terugbelverzoeken zijn op dit moment niet beschikbaar.": "Callback requests are not available at the moment. Please give us a call.",
    "Controleer uw naam en telefoonnummer.": "Please check your name and phone number.",
    "Er zijn te veel verzoeken verstuurd. Bel ons gerust even.": "Too many requests have been sent. Please give us a call.",
    "Er ging iets mis. Bel ons gerust even.": "Something went wrong. Please give us a call.",
    "Onbekende boeking": "Unknown booking",
    "De status kon niet worden opgehaald.": "The status could not be retrieved.",
    "Adressuggesties konden niet opgehaald worden": "Address suggestions could not be retrieved",
    "Adressuggesties konden niet opgehaald worden door een onverwachte fout.": "Address suggestions could not be retrieved due to an unexpected error.",
    "De aanvraag is te groot om te verwerken.": "The request is too large to process.",
    "De aanvraag is geen geldige JSON.": "The request is not valid.",
    "Er ging iets onverwacht mis.": "Something went wrong unexpectedly.",
    "Een tussenstop is op dit moment niet beschikbaar. Neem telefonisch contact met ons op.":
      "A stopover is not available at the moment. Please call us.",
    "Route met tussenstop kon niet bepaald worden via Google Maps": "The route with the stopover could not be determined. Please try again.",
    "Route met tussenstop van de terugrit kon niet bepaald worden via Google Maps": "The route with the stopover of the return trip could not be determined. Please try again.",
  };

  const TM_PATTERNS = [
    [
      /^Deze tussenstop ligt te ver van de route \(meer dan (\d+) km omweg\)\. Neem telefonisch contact met ons op, dan maken we samen een offerte\.$/,
      (m) => "This stopover is too far from the route (more than " + m[1] + " km detour). Please call us and we will prepare a quote together.",
    ],
    [
      /^Een rit die tussen (\d\d:\d\d) en (\d\d:\d\d) vertrekt, kunt u niet binnen 24 uur van tevoren online boeken\. Kies een ander tijdstip, of neem telefonisch contact met ons op\.$/,
      (m) => `A trip departing between ${m[1]} and ${m[2]} cannot be booked online within 24 hours in advance. Please choose another time, or call us.`,
    ],
    [
      /^Een rit moet minimaal (\d+) minuten van tevoren geboekt worden\. Kies een later tijdstip, of neem telefonisch contact met ons op\.$/,
      (m) => `A trip must be booked at least ${m[1]} minutes in advance. Please choose a later time, or call us.`,
    ],
    [/^Er kunnen maximaal (\d+) zitverhogers per rit worden aangevraagd\.$/, (m) => `A maximum of ${m[1]} booster seats can be requested per trip.`],
    [
      /^Voor het gekozen tijdstip is er helaas geen capaciteit meer beschikbaar in de categorie "(.+)"\.$/,
      (m) => `Unfortunately there is no capacity left for the chosen time in the category "${label(m[1])}".`,
    ],
    [
      /^Voertuigcategorie ".+" is voor dit tijdstip helaas net vol geboekt\. Kies een ander tijdstip of een andere categorie\.$/,
      () => "This vehicle category has just been fully booked for this time. Please choose another time or category.",
    ],
    [
      /^(\d+) passagiers past niet in (.+) \(max\. (\d+) passagiers\)\.$/,
      (m) => `${m[1]} passengers do not fit in the ${label(m[2])} (max. ${m[3]} passengers).`,
    ],
    [
      /^Bagage \((.+) L\) past niet binnen de (\d+) L van (.+)\.$/,
      (m) => `Luggage (${m[1]} L) does not fit within the ${m[2]} L capacity of the ${label(m[3])}.`,
    ],
    [
      /^Gewone bagage \((.+) L\) past al niet binnen de (\d+) L van (.+) met de achterbank rechtop\. De achterbank-plat-ruimte is alleen bedoeld voor de bijzondere bagage zelf, niet voor extra losse koffers\.$/,
      (m) =>
        `Regular luggage (${m[1]} L) already does not fit within the ${m[2]} L of the ${label(m[3])} with the rear seat upright. The space with the rear seat folded is only meant for the special luggage itself, not for extra suitcases.`,
    ],
    [
      /^Bagage \((.+) L\) past ook niet met achterbank plat \((\d+) L max\)\.$/,
      (m) => `Luggage (${m[1]} L) does not fit even with the rear seat folded (${m[2]} L max).`,
    ],
    [
      /^(.+) vereist een deels platgelegde achterbank; dan kunnen er nog maar (\d+) volwassenen mee \(of (\d+) volwassene \+ (\d+) kinderen\), niet (\d+) passagiers\.$/,
      (m) =>
        `${m[1] === "Bagage" ? "Luggage requires" : `${label(m[1])} requires`} a partly folded rear seat; then only ${m[2]} adults can travel (or ${m[3]} adult + ${m[4]} children), not ${m[5]} passengers.`,
    ],
    [
      /^Inhoudsmaat voor bagagetype "(.+)" is nog niet geconfigureerd; (\d+) stuk\(s\) zijn niet meegeteld in de volumeberekening\.$/,
      (m) => `The volume of luggage type "${label(m[1])}" has not been set up yet; ${m[2]} item(s) were not counted in the volume calculation.`,
    ],
    [
      /^Inhoudsmaat voor bijzondere bagage "(.+)" is nog niet geconfigureerd; dit item is niet meegeteld in de volumeberekening\.$/,
      (m) => `The volume of special luggage "${label(m[1])}" has not been set up yet; this item was not counted in the volume calculation.`,
    ],
    [/^Deze kortingscode geldt voor ritten vanaf (.+)\.$/, (m) => `This discount code is valid for trips from ${m[1]}.`],
    [/^Deze kortingscode geldt voor ritten tot en met (.+)\.$/, (m) => `This discount code is valid for trips up to and including ${m[1]}.`],
    [/^Deze kortingscode is pas geldig vanaf (.+)\.$/, (m) => `This discount code is only valid from ${m[1]}.`],
    [/^Deze kortingscode is verlopen \(geldig tot en met (.+)\)\.$/, (m) => `This discount code has expired (valid until and including ${m[1]}).`],
    [/^Geen van de ritten valt binnen de periode van deze kortingscode \(ritten van (.+) tot en met (.+)\)\.$/, (m) => `None of the trips fall within the validity period of this discount code (trips from ${m[1]} up to and including ${m[2]}).`],
  ];

  function tm(message) {
    if (LANG === "nl" || typeof message !== "string" || !message) return message;
    const text = message.trim();
    if (Object.prototype.hasOwnProperty.call(TM_EXACT, text)) return TM_EXACT[text];
    const lead = /^(Heenrit|Terugrit): ([\s\S]+)$/.exec(text);
    if (lead) return `${lead[1] === "Heenrit" ? "Outbound" : "Return"}: ${tm(lead[2])}`;
    for (let i = 0; i < TM_PATTERNS.length; i += 1) {
      const m = TM_PATTERNS[i][0].exec(text);
      if (m) return TM_PATTERNS[i][1](m);
    }
    return message;
  }

  function euro(amount) {
    return new Intl.NumberFormat(locale(), { style: "currency", currency: "EUR" }).format(amount);
  }

  // "K7M3QX9P" -> "K7M3-QX9P" (alleen om te tonen)
  function formatDiscountCode(code) {
    const c = String(code || "").toUpperCase();
    return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : c;
  }

  function formatDateTime(date) {
    return new Intl.DateTimeFormat(locale(), {
      weekday: "long",
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      timeZone: NL_TIME_ZONE,
    }).format(date);
  }

  // 23 november 2026 (ritten WNT26112167 en WNT26112139): alle tijden in het
  // formulier zijn NEDERLANDSE tijd, ongeacht de tijdzone van de browser. Eerder
  // werd een ingevulde tijd in de tijdzone van de browser gelezen: wie vanuit het
  // buitenland boekte (Londen +1 uur, New York +6 uur) kreeg een verschoven rit.
  const NL_TIME_ZONE = "Europe/Amsterdam";

  // Klokdelen van een moment in Nederlandse tijd.
  function nlClockParts(date) {
    const parts = {};
    new Intl.DateTimeFormat("en-CA", {
      timeZone: NL_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(date)
      .forEach((p) => {
        if (p.type !== "literal") parts[p.type] = Number(p.value);
      });
    return parts;
  }

  // Verschil (ms) tussen Nederlandse klok en UTC op dit moment (zomer +2 uur, winter +1 uur).
  function nlOffsetMs(ms) {
    const p = nlClockParts(new Date(ms));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(ms / 1000) * 1000;
  }

  // "YYYY-MM-DD" + "HH:mm" (Nederlandse klok) -> het echte moment.
  function nlWallClockToDate(ymd, hhmm) {
    const d = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
    const h = /^(\d{1,2}):(\d{2})/.exec(hhmm);
    if (!d || !h) return new Date(NaN);
    const asUtc = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3]), Number(h[1]), Number(h[2]));
    // Twee rondes, zodat ook de uren rond de zomer-/wintertijdovergang goed uitkomen.
    let guess = asUtc - nlOffsetMs(asUtc);
    guess = asUtc - nlOffsetMs(guess);
    return new Date(guess);
  }

  const NIGHT_CLOCK_FORMAT = new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Amsterdam", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });

  // Een korte melding als de browser in een andere tijdzone staat dan Nederland.
  function timezoneNote(date) {
    try {
      const at = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
      if (-at.getTimezoneOffset() * 60000 === nlOffsetMs(at.getTime())) return null;
      return el("p", {
        class: "wnt-hint wnt-timezone-note",
        text: t(
          "Let op: uw apparaat staat op een andere tijdzone. Vul de ophaaltijd in als Nederlandse tijd (de tijd op de plaats van ophalen).",
          "Please note: your device is set to a different time zone. Enter the pickup time as Dutch time (the local time at the pickup place)."
        ),
      });
    } catch {
      return null;
    }
  }

  // ---- Hulpfuncties voor de datum- en tijdkiezer (24 november 2026) ----
  // Alles in Nederlandse tijd (zie nlWallClockToDate). Eén dag is een tekst
  // "JJJJ-MM-DD" volgens de Nederlandse kalender.

  const pad2 = (n) => String(n).padStart(2, "0");

  // Naar boven afronden op 5 minuten (14:37 wordt 14:40): voor tijden die het
  // formulier zelf voorstelt (standaardmoment, aanpassen aan de landing, eerstvolgende
  // vrije tijd). Nooit eerder dan de oorspronkelijke tijd, dus nooit te kort.
  function ceilToFiveMinutes(date) {
    const step = 5 * 60 * 1000;
    return new Date(Math.ceil(date.getTime() / step) * step);
  }

  function ymdAddDays(ymd, days) {
    const [y, m, d] = ymd.split("-").map(Number);
    return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
  }

  // Het moment van uur:minuut op die dag (Nederlandse klok).
  function pickerSlot(ymd, hour, minute) {
    return nlWallClockToDate(ymd, `${pad2(hour)}:${pad2(minute)}`);
  }

  function pickerFormat(date, options) {
    return new Intl.DateTimeFormat(locale(), Object.assign({ timeZone: NL_TIME_ZONE }, options)).format(date);
  }

  // 15 oktober 2026: willekeurige code per paginabezoek, alleen om bij de
  // backend "gemiste aanvragen" (een volle categorie, daarna toch een ander
  // tijdstip of niet geboekt) aan elkaar te kunnen koppelen. Wordt niet
  // opgeslagen en bevat geen persoonsgegevens.
  function newSessionId() {
    const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let out = "";
    try {
      const bytes = new Uint8Array(16);
      window.crypto.getRandomValues(bytes);
      bytes.forEach((b) => (out += chars[b % chars.length]));
    } catch (err) {
      for (let i = 0; i < 16; i += 1) out += chars[Math.floor(Math.random() * chars.length)];
    }
    return out;
  }

  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    attrs = attrs || {};
    Object.keys(attrs).forEach((key) => {
      if (key === "class") {
        if (attrs[key]) node.className = attrs[key];
      }
      else if (key === "text") node.textContent = attrs[key];
      else if (key === "html") node.innerHTML = attrs[key];
      else if (key.startsWith("on") && typeof attrs[key] === "function") {
        node.addEventListener(key.slice(2).toLowerCase(), attrs[key]);
      } else if (attrs[key] !== undefined && attrs[key] !== null && attrs[key] !== false) {
        node.setAttribute(key, attrs[key] === true ? "" : attrs[key]);
      }
    });
    (children || []).forEach((child) => {
      if (child) node.appendChild(typeof child === "string" ? document.createTextNode(child) : child);
    });
    return node;
  }

  // Best-effort gok naar de "zone" (woonplaats/regio) uit een vrij
  // getypt adres, voor het matchen tegen vaste POI-tarieven. Dit is het
  // openstaande punt uit het startdocument ("Openstaand: hoe een ingetypt
  // huisadres tot een zone leidt") — hier tijdelijk opgelost door de
  // plaatsnaam uit het adres te gokken (meestal het één-na-laatste,
  // door komma's gescheiden onderdeel, bv. "Vincent van Goghstraat 1,
  // Nuenen, Nederland" -> "Nuenen"). Klopt de gok niet, dan vindt de
  // backend simpelweg geen vast tarief en valt automatisch terug op het
  // metertarief — er gaat dus nooit een verkeerde vaste prijs uit.
  function guessZoneFromAddress(address) {
    const parts = address
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean);
    if (parts.length < 2) return null;
    return parts[parts.length - 2];
  }

  function createWidget(root) {
    applyLanguage(root);
    const apiBase = (root.dataset.apiBase || "").replace(/\/$/, "");
    // Algemene voorwaarden en privacy statement (14 oktober 2026). Standaard de
    // pagina's op wilnutaxi.nl; te overschrijven met data-terms-url en
    // data-privacy-url op het widget-element.
    // Voor een Engelstalige bezoeker kunnen data-terms-url-en en
    // data-privacy-url-en een Engelse pagina aanwijzen; ontbreken ze, dan
    // gaat de link naar dezelfde pagina als bij Nederlands.
    const termsUrlNl = root.dataset.termsUrl || "https://wilnutaxi.nl/algemene-voorwaarden/";
    const privacyUrlNl = root.dataset.privacyUrl || "https://wilnutaxi.nl/privacy-policy/";
    // Herkomst van de boeking (18 oktober 2026): op een landingspagina voor
    // Google Ads of Facebook zet je data-origin="Airport EHV - adwords" (de
    // naam zoals die in taxiID bij "Oorsprong" moet staan) op het
    // widget-element. De waarde gaat bij het boeken mee en komt in taxiID in
    // het veld "Oorsprong". Zonder data-origin verandert er niets.
    const bookingOrigin = (root.dataset.origin || "").replace(/\s+/g, " ").trim().slice(0, 60);
    // 23 november 2026: eigen apparaat uitsluiten van dagrapport en Inzichten. Open de
    // pagina één keer met ?intern=<sleutel uit /admin> (of ?intern=uit om te wissen);
    // het apparaat onthoudt de sleutel en stuurt hem mee. Zonder sleutel verandert er niets.
    const internalKey = (() => {
      try {
        const m = /[?&]intern=([^&#]*)/.exec(window.location.search);
        if (m) {
          const v = decodeURIComponent(m[1]).trim().slice(0, 64);
          if (v && v !== "uit") localStorage.setItem("wntIntern", v);
          else localStorage.removeItem("wntIntern");
        }
        return localStorage.getItem("wntIntern") || "";
      } catch {
        return "";
      }
    })();
    const termsUrlEn = root.dataset.termsUrlEn || termsUrlNl;
    const privacyUrlEn = root.dataset.privacyUrlEn || privacyUrlNl;
    const termsUrl = () => (LANG === "nl" ? termsUrlNl : termsUrlEn);
    const privacyUrl = () => (LANG === "nl" ? privacyUrlNl : privacyUrlEn);
    if (!apiBase) {
      root.appendChild(
        el("p", { class: "wnt-error" }, [t("Configuratiefout: data-api-base ontbreekt op de widget-container.", "Configuration error: data-api-base is missing on the widget container.")])
      );
      return;
    }

    const defaultLeadMinutesFallback = 1450; // 24u10min, zie startdocument — fallback totdat /api/config geladen is.

    const state = {
      step: "loading",
      config: null,
      loadError: null,
      // confirmed: true zodra het adres via een klik op een suggestie (POI
      // of Google Places) is gekozen, of exact met zo'n suggestie
      // overeenkomt. Zolang dat niet zo is, mag de klant niet verder — zie
      // isFieldConfirmed/renderAddressField.
      // zone/poiConfirmPending: zie resolveAddressZoneAndPoiMatch hieronder
      // (3 oktober 2026) -- de vervanging van de komma-gok door Google's
      // eigen locatiedata, en de geocoding-bevestigingsvraag uit het
      // startdocument ("Bedoelt u Eindhoven Airport?"). `zone` is de via
      // GET /api/resolve-address herkende plaatsnaam voor dit adres (null
      // zolang die nog niet (succesvol) is opgevraagd -- dan valt
      // resolveZone terug op de oude komma-gok). `poiConfirmPending` is
      // gezet zodra dat adres in de praktijk hetzelfde blijkt te zijn als
      // een bekende POI die niet via naam/snelkeuze gekozen is; de klant
      // moet dat eerst bevestigen of afwijzen (zie renderAddressField).
      origin: { text: "", poiId: null, confirmed: false, zone: null, poiConfirmPending: null },
      destination: { text: "", poiId: null, confirmed: false, zone: null, poiConfirmPending: null },
      // Wordt true zodra een aanroep naar /api/places-autocomplete is
      // mislukt (bv. Places API niet ingeschakeld voor de sleutel) — dan
      // laten we vrije tekst wél toe, met een zichtbare melding, in plaats
      // van de klant vast te zetten op een kapotte functie.
      placesUnavailable: false,
      // 9 november 2026: per adresveld het voorstel "Bedoelt u ...?" (zie renderAddressField).
      addressOffers: {},
      // dateTime/dateTimeTouched: zolang de klant het veld niet zelf heeft
      // aangepast, wordt het moment ELKE keer opnieuw berekend als "nu +
      // voorsprongstijd" (zie getEffectiveDateTime hieronder), in plaats
      // van één keer bij het laden van de widget vastgezet. Zou het maar
      // één keer vastgezet worden, dan zakt de berekende tijd door het
      // eigen gewicht onder de 24u10min-grens zodra de klant een paar
      // minuten bezig is met het formulier — met een onterechte
      // "binnen 24 uur"-waarschuwing tot gevolg bij het boeken.
      dateTime: null,
      dateTimeTouched: false,
      // Open stand van de datum- en tijdkiezer (zie renderDateTimePicker), of null.
      picker: null,
      // ⓘ bij "Gekozen moment" uitgeklapt? (stap 1)
      dateInfoOpen: false,
      arrivalInfoOpen: false,
      passengerCount: 1,
      childCount: 0,
      // 18 oktober 2026: gevraagde zitverhogers (0 t/m maximaal 2, nooit meer dan het aantal kinderen).
      childSeatCount: 0,
      // hasBaggage: gevraagd op het eerste scherm (Hans, 19 augustus 2026,
      // na zijn eigen eerste test). Standaard `true` (dus standaard nog
      // steeds de bagage-stap tonen, zoals nu al) totdat de klant expliciet
      // "Nee" kiest — dan wordt de hele bagage-stap overgeslagen (zie
      // renderRideStep hieronder), want baggageCounts/specialBaggageId
      // blijven dan gewoon op hun neutrale standaardwaarde (leeg/"geen"),
      // wat precies "geen bagage" betekent voor de bagagecheck op de server.
      hasBaggage: true,
      baggageCounts: {},
      specialBaggageId: "geen",
      airportBaggageAnswer: null,
      // 2 oktober 2026 (Hans): vluchtnummer, gevraagd zodra de rit op een
      // luchthaven BEGINT (dus een aankomende passagier die wordt
      // opgehaald, zie isAirportPickup hieronder) -- zodat de
      // chauffeur/planning de vlucht kan volgen (vertraging, geland, etc.).
      // Los van `note` omdat taxiID's eigen Ride-schema hier een
      // toegewijd veld voor heeft (`flightNumber`, zie taxiidClient.js
      // backend-kant), geen vrije tekst.
      flightAirportPoiId: null,
      returnFlightAirportPoiId: null,
      flightNumber: "",
      // 5 oktober 2026: resultaat van de vluchtopzoeking (GET
      // /api/flight-lookup), { key, status, flights } -- alleen informatief.
      flightInfo: null,
      // 5 oktober 2026 (Hans): geplande landingstijd die de passagier zelf
      // invult ("HH:MM") als de opzoeking er geen kon geven.
      flightManualLanding: "",
      flightManualOpen: false,
      // 6 oktober 2026 (Hans): vastlegging van elke keer dat de ophaaltijd
      // NIET door de klant zelf in het datumveld is gekozen, maar via een
      // knop is overgenomen ("Kies dit tijdstip" bij een volle categorie, of
      // "Ophaaltijd aanpassen aan de landing"). Elke stap: { reason, from,
      // to } (ISO). Gaat bij het boeken mee zodat de rit bij taxiID een
      // duidelijke melding krijgt (voorkomt latere discussies). Zodra de
      // klant daarna zelf het datumveld wijzigt, wordt de lijst leeggemaakt.
      timeSteps: [],
      // 12 oktober 2026: retourrit in dezelfde boeking. De terugrit gebruikt de
      // omgekeerde adressen en dezelfde passagiers, bagage en voertuigcategorie;
      // de klant kiest alleen datum en tijd (verplicht), en bij een terugrit
      // die op een luchthaven begint ook het vluchtnummer van de terugvlucht.
      // `returnTimeSteps`: zoals timeSteps, voor een via "Kies dit tijdstip"
      // overgenomen tijd van de terugrit.
      roundTrip: false,
      returnDateTime: null,
      returnFlightNumber: "",
      // Vluchtopzoeking en zelf ingevulde landingstijd van de terugvlucht
      // (zelfde werking als flightInfo/flightManualLanding hierboven).
      returnFlightInfo: null,
      returnFlightManualLanding: "",
      returnFlightManualOpen: false,
      // Meldingen bij velden (14 oktober 2026): sleutel -> { message, check? }.
      fieldErrors: {},
      // Akkoord met de algemene voorwaarden en het privacy statement.
      termsAccepted: false,
      returnTimeSteps: [],
      // 5 november 2026: tussenstop (één per rit). Een veld bestaat altijd, maar
      // wordt pas getoond als de klant "Tussenstop toevoegen" kiest. De
      // terugrit heeft een eigen tussenstop; returnSwapped = de klant heeft de
      // volgorde van de terugrit omgedraaid (tip over een goedkopere volgorde).
      stop: { text: "", poiId: null, confirmed: false, zone: null, poiConfirmPending: null },
      stopOpen: false,
      returnStop: { text: "", poiId: null, confirmed: false, zone: null, poiConfirmPending: null },
      returnStopOpen: false,
      returnStopDeclined: false,
      returnSwapped: false,
      note: "",
      priceResult: null,
      priceError: null,
      selectedVehicleId: null,
      // 11 oktober 2026: persoonlijke kortingscode (zie renderDiscountBox).
      // `discountInput` is wat de klant typt, `discountCode` de code die met
      // de prijsaanvraag meegaat (pas na "Toepassen"), `discountApplied` het
      // door de server bevestigde antwoord { code, kind, value }.
      discountInput: "",
      discountCode: "",
      discountOpen: false,
      sessionId: newSessionId(),
      // 15 oktober 2026: "Bel mij terug" bij een volle categorie, zie renderCallbackBox.
      callback: { open: false, name: "", phone: "", note: "", submitting: false, error: null, done: false },
      discountApplied: null,
      discountError: null,
      passenger: { firstName: "", lastName: "", email: "", phoneNumber: "" },
      bookResult: null,
      bookError: null,
      submitting: false,
      // Terugkeer van de betaalpagina (online betalen), zie startPaymentReturn.
      payment: null,
      // Spoedrit online (23 december 2026): rit binnen 2 uur, de chauffeur wordt via de dispatch gezocht.
      // offered: tonen we de keuze (alleen als spoed aan staat en er nu iemand is, GET /api/spoed/aan);
      // mode: null | "asap" | "tijd"; check: null | "busy" | "ok" | "nee" (POST /api/spoed/check);
      // id/token/view: de lopende aanvraag (POST /api/spoed/start, GET /api/spoed/:id).
      spoed: { offered: false, offeredAt: 0, mode: null, slot: "", check: null, checkKey: "", checkMsg: "", id: null, token: null, view: null, error: null, busy: false, requested: null, totalEuro: null },
    };

    function findPoiById(id) {
      return (state.config.pois || []).find((p) => p.id === id) || null;
    }

    // Bepaalt de zone (woonplaats/regio) van een adresveld, voor het
    // werkgebied en het per-plaats minimumtarief. Is dit veld via een
    // snelkeuze (POI) ingevuld, dan gebruiken we bij voorkeur de eigen,
    // beheerde zone van die POI (bv. Eindhoven Airport -> "Eindhoven") --
    // 20 augustus 2026, naar aanleiding van Hans: "Eindhoven airport wordt
    // niet herkend als locatie binnen ons werkgebied". Reden: een via een
    // snelkeuze ingevulde tekst ("Eindhoven Airport") bevat geen komma's,
    // dus guessZoneFromAddress (die een "Straat, Plaats, Land"-adres
    // verwacht) gaf daar altijd `null` terug. Heeft de POI zelf nog geen
    // zone ingesteld, of is het veld niet via een POI ingevuld, dan valt dit
    // gewoon terug op dezelfde tekst-gok als voorheen. NB: dit raakt bewust
    // niet aan fixedRouteZone in determineRideMeta hieronder -- dat is de
    // zone van de ANDERE kant van de rit (de woonplaats van de klant), niet
    // van de POI zelf.
    function resolveZone(field) {
      if (field.poiId) {
        const poi = findPoiById(field.poiId);
        if (poi && poi.zone) return poi.zone;
      }
      // field.zone: de via GET /api/resolve-address herkende, echte
      // plaatsnaam (zie resolveAddressZoneAndPoiMatch hieronder, 3 oktober
      // 2026) -- vervangt hier de komma-gok zodra die bekend is. Is die
      // aanroep (nog) niet gelukt (storing, of nog niet afgerond), dan valt
      // dit terug op de oude gok -- fail-safe, nooit erger dan voorheen.
      if (field.zone) return field.zone;
      return guessZoneFromAddress(field.text);
    }

    // ---- Tussenstop (5 november 2026) ----
    function stopoverEnabled() {
      return Boolean(state.config && state.config.stopover && state.config.stopover.enabled);
    }
    // Een tussenstop telt pas mee zodra er een adres is ingevuld.
    function stopActive() {
      return stopoverEnabled() && state.stopOpen && state.stop.text.trim() !== "";
    }
    function returnStopActive() {
      return stopoverEnabled() && state.roundTrip && state.returnStopOpen && state.returnStop.text.trim() !== "";
    }
    function emptyStopField() {
      return { text: "", poiId: null, confirmed: false, zone: null, poiConfirmPending: null };
    }
    function stopBody(field) {
      return { stopAddress: field.text.trim(), stopZone: resolveZone(field) || undefined };
    }
    function shortAddress(text) {
      return String(text || "").split(",").slice(0, 2).join(",").trim();
    }
    // Wisselt de tussenstop (index 1) met het eerste of laatste adres.
    function applyStopSwap(seq, swapEnd) {
      const out = seq.slice();
      const i = swapEnd === "origin" ? 0 : 2;
      const tmp = out[i];
      out[i] = out[1];
      out[1] = tmp;
      return out;
    }
    // De volgorde van de adressen van een rit: eerst ophalen, dan de tussenstop, dan de bestemming.
    function stopSequence(leg) {
      if (leg === "return") {
        const seq = [state.destination.text, state.returnStop.text, state.origin.text];
        const info = state.priceResult && state.priceResult.returnRoute && state.priceResult.returnRoute.stopover;
        return state.returnSwapped && info ? applyStopSwap(seq, info.swapEnd) : seq;
      }
      return [state.origin.text, state.stop.text, state.destination.text];
    }
    // De knop bij de volgorde-tip. Heenrit: de velden wisselen echt van plaats.
    // Terugrit: de terugrit wordt apart omgedraaid (de heenrit blijft ongemoeid).
    function swapStopOrder(leg, swapEnd) {
      if (leg === "return") {
        state.returnSwapped = !state.returnSwapped;
      } else {
        const key = swapEnd === "origin" ? "origin" : "destination";
        const swapped = state[key];
        state[key] = state.stop;
        state.stop = swapped;
        state.returnSwapped = false;
      }
      fetchPrice();
    }
    function removeStop(leg) {
      if (leg === "return") {
        state.returnStopOpen = false;
        state.returnStop = emptyStopField();
        state.returnStopDeclined = true;
        state.returnSwapped = false;
        delete state.fieldErrors.returnStop;
      } else {
        state.stopOpen = false;
        state.stop = emptyStopField();
        state.returnSwapped = false;
        delete state.fieldErrors.stop;
      }
      render();
    }
    function renderStopToggle(leg) {
      const isReturn = leg === "return";
      return el("div", { class: "wnt-stopover-toggle" }, [
        el("button", {
          type: "button",
          class: "wnt-link-button",
          text: isReturn ? t("+ Tussenstop op de terugrit", "+ Add a stopover on the return trip") : t("+ Tussenstop toevoegen", "+ Add a stopover"),
          onclick: () => {
            if (isReturn) state.returnStopOpen = true;
            else state.stopOpen = true;
            render();
          },
        }),
      ]);
    }
    function renderStopBlock(leg, onChange) {
      const isReturn = leg === "return";
      const box = el("div", { class: "wnt-stopover" });
      box.appendChild(
        renderAddressField(
          isReturn ? t("Tussenstop terugrit", "Stopover on the return trip") : t("Tussenstop (onderweg)", "Stopover (on the way)"),
          isReturn ? "returnStop" : "stop",
          onChange,
          { noPoi: true }
        )
      );
      box.appendChild(
        el("p", { class: "wnt-hint" }, [
          t(
            "Bijvoorbeeld voor een medereiziger die op een ander adres woont. Voor de omweg rekenen we een toeslag; die ziet u bij de prijzen.",
            "For example for a fellow traveller who lives at a different address. We charge a surcharge for the detour; you will see it with the prices."
          ),
        ])
      );
      box.appendChild(
        el("button", {
          type: "button",
          class: "wnt-link-button",
          text: t("Tussenstop verwijderen", "Remove stopover"),
          onclick: () => removeStop(leg),
        })
      );
      return box;
    }
    // In het retourblok: de heenrit-stop voorstellen, of een eigen stop toevoegen.
    function renderReturnStopBlock(onChange) {
      if (!stopoverEnabled()) return null;
      if (state.returnStopOpen) return renderStopBlock("return", onChange);
      if (stopActive() && !state.returnStopDeclined) {
        const short = shortAddress(state.stop.text);
        return el("div", { class: "wnt-stopover-proposal" }, [
          el("p", { class: "wnt-hint" }, [
            t(
              "U heeft een tussenstop bij de heenrit (" + short + "). Ook op de terugrit?",
              "You have a stopover on the outbound trip (" + short + "). Also on the return trip?"
            ),
          ]),
          el("div", { class: "wnt-poi-confirm-buttons" }, [
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-secondary wnt-button-small",
              text: t("Ja, zelfde tussenstop", "Yes, same stopover"),
              onclick: () => {
                state.returnStop = Object.assign({}, state.stop);
                state.returnStopOpen = true;
                state.returnSwapped = false;
                render();
              },
            }),
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-secondary wnt-button-small",
              text: t("Nee", "No"),
              onclick: () => {
                state.returnStopDeclined = true;
                delete state.fieldErrors.returnStop;
                render();
              },
            }),
          ]),
          fieldErrorNode("returnStop"),
        ]);
      }
      return renderStopToggle("return");
    }
    // Tip: een andere volgorde van de adressen is goedkoper (alleen als de server dat meldt).
    function renderStopTip(leg) {
      if (leg === "return" && !state.roundTrip) return null;
      const vehicles = (state.priceResult && state.priceResult.vehicles) || [];
      let best = null;
      vehicles.forEach((v) => {
        const tip = leg === "return" ? v.returnTrip && v.returnTrip.stopoverTip : v.stopoverTip;
        if (tip && (!best || (tip.savingKm || 0) > (best.savingKm || 0))) best = tip;
      });
      if (!best) return null;
      const tipKm = Number(best.savingKm || 0).toFixed(1).replace(LANG === "nl" ? "." : ",", LANG === "nl" ? "," : ".");
      const seq = stopSequence(leg);
      const now = seq.map(shortAddress).join(" → ");
      const next = applyStopSwap(seq, best.swapEnd).map(shortAddress).join(" → ");
      const title = state.roundTrip ? (leg === "return" ? t("Tip voor de terugrit", "Tip for the return trip") : t("Tip voor de heenrit", "Tip for the outbound trip")) : t("Tip", "Tip");
      return el("div", { class: "wnt-stopover-tip" }, [
        el("p", {}, [
          el("strong", { text: title + ": " }),
          t("een andere volgorde is korter: ca. ", "a different order is shorter: approx. "),
          el("strong", { text: tipKm + " km" }),
          t(" minder rijden", " less driving"),
          best.savingMinutes >= 2 ? t(" (ca. " + best.savingMinutes + " min)", " (approx. " + best.savingMinutes + " min)") : "",
          best.savingEuro >= 0.5 ? t(" en ", " and ") : "",
          best.savingEuro >= 0.5 ? el("strong", { text: euro(best.savingEuro) + t(" goedkoper", " cheaper") }) : "",
          ".",
        ]),
        el("p", { class: "wnt-hint" }, [t("Nu: ", "Now: ") + now]),
        el("p", { class: "wnt-hint" }, [t("Voorstel: ", "Suggestion: ") + next]),
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary wnt-button-small",
          text: t("Volgorde omdraaien", "Swap the order"),
          onclick: () => swapStopOrder(leg, best.swapEnd),
        }),
      ]);
    }

    function getDefaultLeadMinutes() {
      return (state.config && state.config.advanceBookingRule && state.config.advanceBookingRule.defaultLeadTimeMinutes) || defaultLeadMinutesFallback;
    }

    // Extra marge (in minuten) bovenop de backend's eigen 24u10min-drempel,
    // puur aan de widget-kant. Zonder deze marge zou het standaard-moment
    // exact ÓP de drempel liggen: de tijd die verstrijkt tussen het
    // berekenen van "nu" in de browser en het evalueren van "nu" op de
    // server (netwerklatentie, verwerkingstijd — al is dat maar een paar
    // milliseconden) duwt dat moment dan altijd net over de grens, met een
    // onterechte "binnen 24 uur"-waarschuwing tot gevolg. Deze marge lost
    // dat structureel op, net zoals je bij het vergelijken van kommagetallen
    // nooit exact op de grens vergelijkt.
    const widgetSafetyBufferMinutes = 5;

    // Het daadwerkelijk te gebruiken ophaalmoment. Heeft de klant het veld
    // niet zelf aangepast, dan wordt dit bij elke aanroep vers berekend
    // (zie toelichting bij state.dateTime hierboven) — dus altijd "nu +
    // voorsprongstijd (+ marge)" op het moment van bevragen, nooit een
    // verouderd, bij het laden van de widget bevroren moment.
    function getEffectiveDateTime() {
      // Spoedrit: zo snel mogelijk (voor de prijs nu + 20 min; de echte tijd komt van de chauffeur) of een tijd binnen 2 uur.
      if (state.spoed && state.spoed.mode === "asap") return new Date(Date.now() + 20 * 60 * 1000);
      if (state.spoed && state.spoed.mode === "tijd" && state.spoed.slot) return new Date(state.spoed.slot);
      if (state.dateTimeTouched && state.dateTime) return state.dateTime;
      return ceilToFiveMinutes(new Date(Date.now() + (getDefaultLeadMinutes() + widgetSafetyBufferMinutes) * 60 * 1000));
    }

    // ---- Datum- en tijdkiezer in drie stappen (24 november 2026, Hans) ----
    // Vervangt <input type="datetime-local">: die ziet er per apparaat en browser
    // anders uit en het scrollwiel voor de minuten is niet te vinden. Nu kiest de
    // klant eerst de dag (kalender), dan het uur en dan de minuten per 5, zoals
    // bij andere taxi-sites. Alles in Nederlandse tijd. Tijden die niet kunnen
    // (te kort van tevoren, nachtblokkade, niet na de heenrit) staan grijs.
    // De open stand staat in state.picker, zodat een nieuwe tekenbeurt van het
    // formulier een open kiezer niet sluit.
    const PICKER_MINUTES = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];

    // Kalender helemaal in beeld (26 november 2026, Hans: op een telefoon opende hij deels onder
    // de rand van het scherm, waardoor een klant de maandpijlen en latere dagen niet zag).
    // Past het paneel niet onder het datumveld, dan schuift de pagina omhoog tot het hele paneel
    // zichtbaar is; past het helemaal niet, dan in elk geval de bovenkant met de maand en pijlen.
    //
    // 26 november 2026 (tweede ronde): op een laptop met een vaste menubalk van de website (Edge)
    // viel de bovenkant van het paneel onder die balk. Daarom wordt eerst de hoogte van zo'n
    // vaste of plakkende balk bovenaan het scherm bepaald, en blijft het paneel daaronder.
    function topObstruction() {
      let inset = 0;
      try {
        const vw = window.innerWidth;
        const vhAll = window.innerHeight;
        for (const x of [vw * 0.25, vw * 0.5, vw * 0.75]) {
          for (const y of [3, 12, 24]) {
            for (const el of document.elementsFromPoint(x, y)) {
              if (el === document.documentElement || el === document.body || root.contains(el)) continue;
              const pos = window.getComputedStyle(el).position;
              if (pos !== "fixed" && pos !== "sticky") continue;
              const b = el.getBoundingClientRect();
              // Alleen een brede balk die bovenin vastzit en niet een groot deel van het scherm beslaat.
              if (b.top <= 24 && b.bottom > 0 && b.bottom < vhAll * 0.4 && b.width >= vw * 0.5) {
                inset = Math.max(inset, b.bottom);
              }
            }
          }
        }
      } catch (e) {
        inset = 0;
      }
      return inset;
    }

    // Zichtbaar deel van het scherm, rekening houdend met het schermtoetsenbord: de visualViewport
    // wordt kleiner zodra het toetsenbord open is (iPhone en Android), en kan ook verschoven zijn.
    function visibleBand() {
      const vv = window.visualViewport;
      const top = vv ? vv.offsetTop : 0;
      const height = (vv && vv.height) || window.innerHeight;
      return { top, bottom: top + height };
    }

    // Schuift de pagina zo dat het blok van `topEl` tot en met `bottomEl` in beeld is, of in elk
    // geval de bovenkant (`topEl`) als het niet past. Houdt rekening met toetsenbord en een vaste
    // menubalk. Doet niets als het blok al goed in beeld is.
    function revealBox(topEl, bottomEl) {
      if (!topEl || !topEl.isConnected) return;
      const a = topEl.getBoundingClientRect();
      const b = (bottomEl && bottomEl.isConnected ? bottomEl : topEl).getBoundingClientRect();
      if (!a.height && !b.height) return;
      const band = visibleBand();
      const margin = 12;
      const topLimit = Math.max(band.top, topObstruction()) + margin;
      const bottomLimit = band.bottom - margin;
      let dy = 0;
      if (b.bottom > bottomLimit) dy = b.bottom - bottomLimit;
      if (a.top - dy < topLimit) dy = a.top - topLimit;
      if (Math.abs(dy) > 1) {
        try {
          window.scrollBy({ top: dy, behavior: "smooth" });
        } catch (e) {
          window.scrollBy(0, dy);
        }
      }
    }

    function revealPicker(panel) {
      revealBox(panel, panel);
    }

    // Open suggestielijst of "Bedoelt u ...?"-vraag van het veld waar de klant mee bezig is, in beeld
    // houden wanneer het toetsenbord opkomt of verdwijnt (30 november 2026, To do B).
    let viewportListenerBound = false;
    function bindViewportListener() {
      if (viewportListenerBound || !window.visualViewport) return;
      viewportListenerBound = true;
      let timer = null;
      window.visualViewport.addEventListener("resize", () => {
        clearTimeout(timer);
        timer = setTimeout(() => {
          const active = document.activeElement;
          const wrapper = active && active.closest ? active.closest(".wnt-address-field") : null;
          if (!wrapper) return;
          const below = wrapper.querySelector(".wnt-suggestions:not([hidden])") || wrapper.querySelector(".wnt-poi-confirm:not([hidden])");
          if (below) revealBox(active, below);
        }, 150);
      });
    }

    function focusPicker(key) {
      const panel = root.querySelector(`[data-wnt-dtp="${key}"] .wnt-dtp-panel`);
      if (!panel) return;
      const target =
        panel.querySelector('.wnt-dtp-cell[aria-pressed="true"]:not([disabled])') ||
        panel.querySelector(".wnt-dtp-cell.wnt-dtp-today:not([disabled])") ||
        panel.querySelector(".wnt-dtp-cell:not([disabled])");
      if (target) {
        try {
          target.focus({ preventScroll: true });
        } catch (e) {
          target.focus();
        }
      }
      revealPicker(panel);
    }

    // value: gekozen moment (of null); minDate: eerste moment dat mag; extraDisabled(slot):
    // true als dit moment niet kan; onPick(date): wordt aangeroepen met het gekozen moment.
    function renderDateTimePicker({ key, value, minDate, extraDisabled, legend, ariaLabel, invalid, onPick }) {
      let current = value;
      let panel = null;
      const wrapper = el("div", { class: "wnt-dtp", "data-wnt-dtp": key });
      const textNode = el("span", { class: "wnt-dtp-text" });
      const open = () => Boolean(state.picker && state.picker.key === key);

      const slotDisabled = (ymd, hour, minute) => {
        const slot = pickerSlot(ymd, hour, minute);
        const parts = nlClockParts(slot);
        if (parts.hour !== hour || parts.minute !== minute) return true; // bestaat niet (zomertijd-overgang)
        if (minDate && slot.getTime() < minDate.getTime()) return true;
        return Boolean(extraDisabled && extraDisabled(slot));
      };
      const hourDisabled = (ymd, hour) => PICKER_MINUTES.every((m) => slotDisabled(ymd, hour, m));
      // Een hele dag valt alleen weg als hij helemaal voor de eerste toegestane tijd ligt.
      const dayDisabled = (ymd) => Boolean(minDate) && pickerSlot(ymd, 23, 55).getTime() < minDate.getTime();
      const sameDay = (date, ymd) => Boolean(date) && localDateString(date) === ymd;

      const fieldClass = "wnt-dtp-field" + (invalid && invalid.class ? ` ${invalid.class}` : "");
      const fieldNode = el(
        "button",
        {
          type: "button",
          class: fieldClass,
          "aria-haspopup": "dialog",
          "aria-label": ariaLabel,
          "aria-invalid": invalid && invalid["aria-invalid"] ? "true" : undefined,
          onclick: () => {
            if (open()) {
              state.picker = null;
              draw();
              return;
            }
            const base = current || minDate || new Date();
            const ymd = localDateString(base);
            state.picker = { key, stage: "date", year: Number(ymd.slice(0, 4)), month: Number(ymd.slice(5, 7)) - 1, ymd: current ? localDateString(current) : null, hour: null };
            render(); // sluit ook een eventueel andere open kiezer
            focusPicker(key);
          },
        },
        [
          el("span", {
            class: "wnt-dtp-icon",
            "aria-hidden": "true",
            html: '<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>',
          }),
          textNode,
        ]
      );
      wrapper.fieldNode = fieldNode;
      wrapper.appendChild(fieldNode);

      function cell(label, opts) {
        return el("button", {
          type: "button",
          class: "wnt-dtp-cell" + (opts.today ? " wnt-dtp-today" : "") + (opts.selected ? " wnt-dtp-selected" : ""),
          disabled: opts.disabled || undefined,
          "aria-pressed": opts.selected ? "true" : "false",
          "aria-label": opts.aria || label,
          "data-ymd": opts.ymd,
          "data-hour": opts.hour,
          "data-minute": opts.minute,
          onclick: opts.onclick,
          text: label,
        });
      }

      function navButton(symbol, label, disabled, onclick) {
        return el("button", { type: "button", class: "wnt-dtp-nav", "aria-label": label, disabled: disabled || undefined, onclick, text: symbol });
      }

      function buildPanel(p) {
        const today = localDateString(new Date());
        const head = el("div", { class: "wnt-dtp-head" });
        const grid = el("div", { class: "wnt-dtp-grid wnt-dtp-grid-" + p.stage });
        let hint;
        let anyDisabled = false;

        if (p.stage === "date") {
          hint = t("Kies de dag", "Choose the day");
          const first = Date.UTC(p.year, p.month, 1);
          const daysInMonth = new Date(Date.UTC(p.year, p.month + 1, 0)).getUTCDate();
          const lead = (new Date(first).getUTCDay() + 6) % 7; // week begint op maandag
          const prevLast = new Date(Date.UTC(p.year, p.month, 0)).toISOString().slice(0, 10);
          const goMonth = (delta) => {
            const d = new Date(Date.UTC(p.year, p.month + delta, 1));
            p.year = d.getUTCFullYear();
            p.month = d.getUTCMonth();
            draw();
            focusPicker(key);
          };
          head.appendChild(navButton("‹", t("Vorige maand", "Previous month"), dayDisabled(prevLast), () => goMonth(-1)));
          head.appendChild(
            el("span", { class: "wnt-dtp-title", text: new Intl.DateTimeFormat(locale(), { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(first)) })
          );
          head.appendChild(navButton("›", t("Volgende maand", "Next month"), false, () => goMonth(1)));
          for (let i = 0; i < 7; i += 1) {
            grid.appendChild(el("span", { class: "wnt-dtp-weekday", text: new Intl.DateTimeFormat(locale(), { weekday: "short", timeZone: "UTC" }).format(new Date(Date.UTC(2024, 0, 1 + i))) }));
          }
          for (let i = 0; i < lead; i += 1) grid.appendChild(el("span", { class: "wnt-dtp-blank" }));
          for (let d = 1; d <= daysInMonth; d += 1) {
            const ymd = `${p.year}-${pad2(p.month + 1)}-${pad2(d)}`;
            const disabled = dayDisabled(ymd);
            if (disabled) anyDisabled = true;
            grid.appendChild(
              cell(String(d), {
                ymd,
                disabled,
                today: ymd === today,
                selected: sameDay(current, ymd),
                aria: pickerFormat(pickerSlot(ymd, 12, 0), { weekday: "long", day: "numeric", month: "long", year: "numeric" }),
                onclick: () => {
                  p.ymd = ymd;
                  p.stage = "hour";
                  draw();
                  focusPicker(key);
                },
              })
            );
          }
        } else if (p.stage === "hour") {
          hint = t("Kies het uur", "Choose the hour");
          const prevYmd = ymdAddDays(p.ymd, -1);
          const goDay = (delta) => {
            p.ymd = ymdAddDays(p.ymd, delta);
            draw();
            focusPicker(key);
          };
          head.appendChild(navButton("‹", t("Vorige dag", "Previous day"), dayDisabled(prevYmd), () => goDay(-1)));
          head.appendChild(
            el("button", {
              type: "button",
              class: "wnt-dtp-title wnt-dtp-title-button",
              "aria-label": t("Andere dag kiezen", "Choose another day"),
              onclick: () => {
                p.stage = "date";
                p.year = Number(p.ymd.slice(0, 4));
                p.month = Number(p.ymd.slice(5, 7)) - 1;
                draw();
                focusPicker(key);
              },
              text: pickerFormat(pickerSlot(p.ymd, 12, 0), { weekday: "short", day: "numeric", month: "short", year: "numeric" }) + " ▾",
            })
          );
          head.appendChild(navButton("›", t("Volgende dag", "Next day"), false, () => goDay(1)));
          for (let h = 0; h < 24; h += 1) {
            const disabled = hourDisabled(p.ymd, h);
            if (disabled) anyDisabled = true;
            grid.appendChild(
              cell(`${pad2(h)}:00`, {
                hour: String(h),
                disabled,
                selected: Boolean(current) && sameDay(current, p.ymd) && nlClockParts(current).hour === h,
                onclick: () => {
                  p.hour = h;
                  p.stage = "minute";
                  // Een uur kiezen zet meteen een geldige tijd (normaal :00), zodat er nooit een halve keuze
                  // overblijft als de klant het paneel sluit zonder minuten te kiezen (20 december 2026).
                  const firstMinute = PICKER_MINUTES.find((m) => !slotDisabled(p.ymd, h, m));
                  if (firstMinute !== undefined) {
                    const slot = pickerSlot(p.ymd, h, firstMinute);
                    current = slot;
                    draw(); // veld en minutenstap tonen meteen de gekozen tijd
                    onPick(slot); // het paneel blijft open op de minutenstap
                    focusPicker(key);
                    return;
                  }
                  draw();
                  focusPicker(key);
                },
              })
            );
          }
        } else {
          hint = current && sameDay(current, p.ymd) && nlClockParts(current).hour === p.hour
            ? t(
                `Gekozen: ${formatDateTime(current)}. Klopt dat? Tik op Klaar, of kies hieronder andere minuten.`,
                `Selected: ${formatDateTime(current)}. Is that right? Tap Done, or choose different minutes below.`
              )
            : t("Kies de minuten", "Choose the minutes");
          head.appendChild(el("span", { class: "wnt-dtp-nav wnt-dtp-nav-blank", "aria-hidden": "true" }));
          head.appendChild(
            el("button", {
              type: "button",
              class: "wnt-dtp-title wnt-dtp-title-button",
              "aria-label": t("Ander uur kiezen", "Choose another hour"),
              onclick: () => {
                p.stage = "hour";
                draw();
                focusPicker(key);
              },
              text: `${pickerFormat(pickerSlot(p.ymd, 12, 0), { weekday: "short", day: "numeric", month: "short", year: "numeric" })}, ${pad2(p.hour)}:00 ▾`,
            })
          );
          head.appendChild(el("span", { class: "wnt-dtp-nav wnt-dtp-nav-blank", "aria-hidden": "true" }));
          PICKER_MINUTES.forEach((m) => {
            const disabled = slotDisabled(p.ymd, p.hour, m);
            if (disabled) anyDisabled = true;
            const slot = pickerSlot(p.ymd, p.hour, m);
            grid.appendChild(
              cell(`${pad2(p.hour)}:${pad2(m)}`, {
                minute: String(m),
                disabled,
                selected: Boolean(current) && current.getTime() === slot.getTime(),
                onclick: () => {
                  state.picker = null;
                  current = slot;
                  draw();
                  onPick(slot);
                },
              })
            );
          });
        }

        const node = el("div", { class: "wnt-dtp-panel", role: "dialog", "aria-label": ariaLabel, onkeydown: (e) => {
          if (e.key === "Escape") {
            state.picker = null;
            draw();
            fieldNode.focus();
          }
        } }, [head, el("p", { class: "wnt-dtp-hint", text: hint }), grid]);
        if (anyDisabled && p.stage !== "date" && legend) node.appendChild(el("p", { class: "wnt-hint wnt-dtp-legend", text: legend }));
        node.appendChild(
          el("button", {
            type: "button",
            class: "wnt-dtp-close" + (p.stage === "minute" ? " wnt-dtp-done" : ""),
            onclick: () => {
              state.picker = null;
              draw();
              fieldNode.focus();
            },
            text: p.stage === "minute" ? t("Klaar", "Done") : t("Sluiten", "Close"),
          })
        );
        return node;
      }

      function draw() {
        textNode.textContent = current ? formatDateTime(current) : t("Selecteer datum en tijd", "Select date and time");
        textNode.classList.toggle("wnt-dtp-placeholder", !current);
        fieldNode.setAttribute("aria-expanded", open() ? "true" : "false");
        if (panel) {
          panel.remove();
          panel = null;
        }
        if (open()) {
          panel = buildPanel(state.picker);
          wrapper.appendChild(panel);
        }
      }
      draw();
      return wrapper;
    }

    // Woorden die voor de klant hetzelfde betekenen. Een zoekterm van minimaal
    // drie tekens die (een deel van) een van deze woorden is, zoekt ook op de
    // andere woorden uit dezelfde rij.
    const SEARCH_SYNONYMS = [
      ["vliegveld", "luchthaven", "airport", "vlieghaven"],
      ["ziekenhuis", "hospital", "kliniek"],
      ["station", "treinstation"],
      ["cruise", "cruiseterminal", "cruisehaven"],
    ];

    function poiMatchesQuery(poi, query) {
      const needle = String(query || "").trim().toLowerCase();
      if (!needle) return true;
      const variants = [needle];
      if (needle.length >= 3) {
        SEARCH_SYNONYMS.forEach((group) => {
          if (group.some((word) => word.includes(needle))) variants.push(...group);
        });
      }
      // Ook de zoekwoorden van de locatie (bv. "Amsterdam Airport Schiphol"), 30 november 2026.
      const haystack = `${poi.name} ${poi.category || ""} ${(poi.keywords || []).join(" ")}`.toLowerCase();
      return variants.some((v) => haystack.includes(v));
    }

    function matchPoiByText(text) {
      const needle = text.trim().toLowerCase();
      if (!needle) return null;
      return (
        (state.config.pois || []).find(
          (p) => p.name.toLowerCase() === needle || p.address.toLowerCase() === needle
        ) || null
      );
    }

    // Een veld mag alleen verder gebruikt worden (naar de volgende stap, of
    // om te boeken) als het adres via een suggestie bevestigd is, óf als de
    // suggestieservice niet beschikbaar bleek (dan kunnen we niet meer
    // eisen dan vrije tekst). Zie Hans' feedback (18 augustus 2026): dit
    // vervangt het te simpel foutmeldingen geven bij een niet-gekozen adres.
    function isFieldConfirmed(field) {
      return field.confirmed || state.placesUnavailable;
    }

    // Melding bij "Verder" als bij een gekozen straat of plaats het huisnummer ontbreekt (10 november 2026).
    function numberErrorFor(field) {
      if (!field.numberNeeded) return null;
      return field.numberNeeded === "number"
        ? t("Vul ook het huisnummer in. Typ straat en huisnummer en kies uw adres in de lijst die verschijnt.", "Please also enter the house number. Type street and house number and choose your address from the list that appears.")
        : t("Vul een adres in met straat en huisnummer en kies het in de lijst die verschijnt.", "Enter an address with street and house number and choose it from the list that appears.");
    }

    // Haalt live adressuggesties op bij de backend (die op zijn beurt
    // Google Places aanroept, zie placesRoute.js). Puur de aanroep zelf —
    // de debounce (om niet bij elke toetsaanslag een aanvraag te doen) zit
    // per veld in renderAddressField, zodat het ophaaladres- en
    // bestemmingsveld elkaars debounce-timer niet kunnen verstoren.
    async function fetchAddressSuggestionsNow(query) {
      try {
        const response = await fetch(`${apiBase}/api/places-autocomplete?input=${encodeURIComponent(query)}`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = await response.json();
        return data.suggestions || [];
      } catch (err) {
        // Adressuggesties zijn een verrijking, geen harde vereiste — bij
        // een storing valt de widget terug op vrije tekst (zie
        // isFieldConfirmed) in plaats van de klant vast te zetten.
        state.placesUnavailable = true;
        return [];
      }
    }

    // Haalt, voor een BEVESTIGD adres dat niet via een eigen POI-snelkeuze
    // gekozen is, de door Google herkende zone op en controleert of dit
    // adres in de praktijk hetzelfde is als een bekende POI (zie
    // src/maps/resolveAddress.js in de backend, 3 oktober 2026 — vervangt
    // de komma-gok en bouwt de startdocument-bevestigingsvraag "Bedoelt u
    // Eindhoven Airport?"). Roept zelf render() aan zodra het antwoord
    // binnen is (dit gebeurt na een netwerk-rondje, dus nooit synchroon
    // binnen de aanroepende render-cyclus).
    // 30 november 2026: houdt bij welke aanroep er voor dit veld nog loopt (`field.resolving`), zodat
    // "Verder" kan wachten op het antwoord. Zonder dat kon een klant die snel doorklikte (of een trage
    // verbinding) voorbij de vraag "Bedoelt u ...?" komen, omdat die er dan nog niet was.
    function resolveAddressZoneAndPoiMatch(field) {
      const promise = resolveAddressZoneAndPoiMatchNow(field).finally(() => {
        if (field.resolving === promise) field.resolving = null;
      });
      field.resolving = promise;
      return promise;
    }

    async function resolveAddressZoneAndPoiMatchNow(field) {
      if (field.poiId) return; // kent al zijn eigen, beheerde zone.
      const address = field.text.trim();
      if (!address) return;
      try {
        const response = await fetch(`${apiBase}/api/resolve-address?address=${encodeURIComponent(address)}`);
        if (!response.ok) return;
        const data = await response.json();
        // De klant kan intussen zijn doorgetypt (een nieuwere aanroep is
        // dan al onderweg of al afgehandeld) — een verlaat antwoord dat
        // niet meer bij de huidige tekst van dit veld past, negeren we,
        // anders zou een oudere zone/bevestigingsvraag over nieuwere tekst
        // heen kunnen vallen.
        if (field.text.trim() !== address) return;
        field.zone = data.zone || null;
        field.poiConfirmPending = data.poiMatch || null;
        // De vraag verschijnt pas na dit netwerk-rondje; zorg dat de klant hem ziet (To do C).
        field.poiConfirmReveal = !!data.poiMatch;
      } catch (err) {
        // Verrijking, geen harde vereiste (zelfde aanpak als
        // fetchAddressSuggestionsNow hierboven) — bij een storing blijft de
        // widget gewoon werken met de oude komma-gok en zonder
        // bevestigingsvraag.
      }
      render();
    }

    // De backend verwacht `passengerCount` als TOTAAL aantal inzittenden
    // (volwassenen + kinderen samen, zie checkVehicleFit in de backend) --
    // `childCount` komt er apart bovenop voor de volwassene/kinderen-
    // uitsplitsing bij de achterbank-plat-uitzondering. state.passengerCount
    // zelf is puur de teller van het "Aantal volwassenen"-veld; hier wordt
    // het kindertal erbij opgeteld vlak vóór het versturen (Hans, 20
    // augustus 2026: "je kunt nu dus met 4 volwassenen en 1 of meerdere
    // kinderen reizen in een auto geschikt voor 4 passagiers" -- de
    // capaciteitscheck kreeg zonder deze optelling nooit de kinderen te
    // zien).
    function totalPassengerCount() {
      return state.passengerCount + state.childCount;
    }

    // Zitverhoger voor kinderen (18 oktober 2026). De instelling (aan/uit,
    // prijs per stuk, maximum) komt uit /api/config; de keuze is er alleen als
    // er kinderen bij de rit zijn en nooit hoger dan het aantal kinderen. De
    // server controleert dit opnieuw en rekent de prijs zelf uit.
    function childSeatConfig() {
      const c = state.config && state.config.childSeat;
      return c && c.enabled && c.maxCount > 0 ? c : null;
    }
    function maxChildSeats() {
      const c = childSeatConfig();
      return c ? Math.min(c.maxCount, state.childCount) : 0;
    }
    function effectiveChildSeatCount() {
      return Math.min(state.childSeatCount, maxChildSeats());
    }

    // 30 september 2026 (Hans): de taal bij een boeking kwam bij taxiID
    // altijd als "en" binnen, ook op de Nederlandstalige pagina. Oorzaak:
    // deze widget stuurde helemaal geen taal mee, waardoor de backend zijn
    // vaste standaardwaarde gebruikte -- en die stond op "nl-NL", een vorm
    // die taxiID kennelijk niet herkent (hun documentatie-voorbeeld
    // gebruikt een korte code als "EN") en zelf liet terugvallen op "en".
    // document.documentElement.lang volgt de daadwerkelijk getoonde
    // paginataal (WordPress/Weglot zet dit attribuut correct) -- dus een
    // Nederlandstalige bezoeker geeft "NL", een bezoeker op de Engelse
    // (Weglot-)versie geeft "EN".
    //
    // 16 oktober 2026: de taal wordt nu uitgebreider bepaald (zie
    // applyLanguage bovenaan dit bestand: taalknop, data-lang, vertaalcookie,
    // adresvoorvoegsel, lang-attribuut, browsertaal) en is dezelfde als die
    // van het formulier zelf.
    function detectPageLanguageCode() {
      return PAGE_LANG_CODE;
    }

    function determineRideMeta() {
      // Richting volgt uit welk veld een herkende POI bevat — geen aparte
      // vraag (zie startdocument, "Gekozen ontwerp: POI-herkenning...").
      if (state.destination.poiId) {
        const poi = findPoiById(state.destination.poiId);
        return {
          direction: "heen",
          poiId: state.destination.poiId,
          // resolveZone (in plaats van rechtstreeks guessZoneFromAddress,
          // 3 oktober 2026): gebruikt de via Google herkende zone van het
          // ophaaladres zodra die bekend is, met de oude gok als vangnet.
          fixedRouteZone: resolveZone(state.origin),
          poi,
        };
      }
      if (state.origin.poiId) {
        const poi = findPoiById(state.origin.poiId);
        return {
          direction: "terug",
          poiId: state.origin.poiId,
          fixedRouteZone: resolveZone(state.destination),
          poi,
        };
      }
      return { direction: "heen", poiId: undefined, fixedRouteZone: undefined, poi: null };
    }

    // Hans, 19 augustus 2026, na zijn eigen tweede test: de "bagage van de
    // band ophalen"-vraag gaat over de wachttijd ná landing, en is dus
    // alleen relevant als de OPHAALLOCATIE een luchthaven is (een
    // aankomende passagier die wordt opgehaald) -- niet bij een rit NAAR de
    // luchthaven (een vertrekkende passagier, waar deze vraag geen betekenis
    // heeft). Vervangt de eerdere, bredere isAirportRide() die beide
    // richtingen liet gelden.
    function isAirportPickup() {
      if (!state.origin.poiId) return false;
      const poi = findPoiById(state.origin.poiId);
      return !!(poi && poi.category === "Vliegveld");
    }

    // --- Vluchtopzoeking (5 oktober 2026, Hans) ------------------------
    // Na het invullen van het vluchtnummer zoeken we via de backend
    // (GET /api/flight-lookup, AeroDataBox) herkomst en geplande aankomst
    // op en tonen die onder het veld: de klant ziet een typefout meteen,
    // en we waarschuwen als de vlucht pas NA het gekozen ophaaltijdstip
    // landt. Puur informatief: een mislukte of lege opzoeking blokkeert
    // nooit en het ingevulde vluchtnummer blijft gewoon staan.
    const FLIGHT_NUMBER_PATTERN = /^[A-Z0-9]{2}\d{1,4}[A-Z]?$/;

    function normalizeFlightNumberInput(raw) {
      const cleaned = String(raw || "").toUpperCase().replace(/[\s-]+/g, "");
      return FLIGHT_NUMBER_PATTERN.test(cleaned) ? cleaned : null;
    }

    function localDateString(date) {
      const pad = (n) => String(n).padStart(2, "0");
      const p = nlClockParts(date);
      return `${p.year}-${pad(p.month)}-${pad(p.day)}`;
    }

    // Vluchtgegevens per rit (13 oktober 2026): de heenrit (ophaalrit vanaf een
    // luchthaven) en de terugrit van een retourboeking (terugrit vanaf de
    // luchthaven waar de heenrit naartoe gaat) gebruiken dezelfde opzoeking,
    // landingscontrole en knoppen. `kind` is "outbound" (standaard) of "return".
    function legFlight(kind) {
      if (kind === "return") {
        return {
          get number() { return state.returnFlightNumber; },
          get info() { return state.returnFlightInfo; },
          set info(v) { state.returnFlightInfo = v; },
          get manualLanding() { return state.returnFlightManualLanding; },
          set manualLanding(v) { state.returnFlightManualLanding = v; },
          get manualOpen() { return state.returnFlightManualOpen; },
          set manualOpen(v) { state.returnFlightManualOpen = v; },
          pickup: () => state.returnDateTime,
          airportPoiId: () => state.destination.poiId,
          active: () => isReturnAirportPickup(),
          adopt: (date) => adoptReturnPickupTime(date, "flight"),
        };
      }
      return {
        get number() { return state.flightNumber; },
        get info() { return state.flightInfo; },
        set info(v) { state.flightInfo = v; },
        get manualLanding() { return state.flightManualLanding; },
        set manualLanding(v) { state.flightManualLanding = v; },
        get manualOpen() { return state.flightManualOpen; },
        set manualOpen(v) { state.flightManualOpen = v; },
        pickup: () => getEffectiveDateTime(),
        airportPoiId: () => state.origin.poiId,
        active: () => isAirportPickup(),
        adopt: (date) => adoptPickupTime(date, "flight"),
      };
    }

    function flightLookupKey(kind) {
      const f = legFlight(kind);
      const flight = normalizeFlightNumberInput(f.number);
      const pickup = f.pickup();
      if (!flight || !pickup) return null;
      return `${flight}|${localDateString(pickup)}`;
    }

    async function lookupFlightInfo(kind) {
      const f = legFlight(kind);
      if (!f.active()) return;
      const key = flightLookupKey(kind);
      if (!key) {
        f.info = null;
        render();
        return;
      }
      if (f.info && f.info.key === key) return;
      f.info = { key, status: "pending", flights: [] };
      render();
      const [flight, date] = key.split("|");
      let result = { key, status: "unavailable", flights: [] };
      try {
        const response = await fetch(
          `${apiBase}/api/flight-lookup?flight=${encodeURIComponent(flight)}&date=${encodeURIComponent(date)}`
        );
        const data = await response.json();
        result = { key, status: data.status || "unavailable", flights: data.flights || [] };
      } catch (err) {
        // Stil negeren: de opzoeking is een extraatje, geen vereiste.
      }
      // Is de klant inmiddels iets anders gaan invullen, dan negeren we dit
      // verouderde antwoord.
      if (!f.info || f.info.key !== key) return;
      f.info = result;
      render();
    }

    // Opzoeken/hertekenen een fractie later dan het 'change'-event: dat event
    // komt van het veld dat de focus verliest, en gebeurt vaak precies terwijl
    // de klant op een knop drukt. Zouden we dan meteen opnieuw tekenen, dan
    // verdwijnt de knop onder de vinger en gaat de eerste klik verloren.
    let flightRefreshTimer = null;
    function scheduleFlightRefresh(fn) {
      if (flightRefreshTimer) clearTimeout(flightRefreshTimer);
      flightRefreshTimer = setTimeout(() => {
        flightRefreshTimer = null;
        fn();
      }, 350);
    }

    // Bij een vlucht met meerdere etappes: kies de etappe die op de gekozen
    // luchthaven aankomt (op naam/plaats), anders de eerste.
    function pickFlightLeg(flights, kind) {
      const poi = findPoiById(legFlight(kind).airportPoiId());
      const poiName = poi ? String(poi.name).toLowerCase() : "";
      const ignore = ["airport", "international", "intl", "airfield"];
      const words = (text) =>
        String(text || "")
          .toLowerCase()
          .split(/[^a-z\u00e0-\u00ff]+/)
          .filter((w) => w.length >= 4 && ignore.indexOf(w) === -1);
      const match = flights.find((f) =>
        words(`${f.destination && f.destination.name} ${f.destination && f.destination.city}`).some((w) => poiName.indexOf(w) !== -1)
      );
      return match || flights[0];
    }

    function formatClock(iso, timeZone) {
      return new Intl.DateTimeFormat(locale(), { hour: "2-digit", minute: "2-digit", timeZone: timeZone || "Europe/Amsterdam" }).format(new Date(iso));
    }

    function formatDayAndClock(iso, timeZone) {
      return new Intl.DateTimeFormat(locale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: timeZone || "Europe/Amsterdam",
      }).format(new Date(iso));
    }

    // Neemt een nieuw ophaalmoment over via een knop en legt dat vast.
    function adoptPickupTime(newDate, reason) {
      newDate = ceilToFiveMinutes(newDate);
      const from = getEffectiveDateTime();
      state.timeSteps.push({ reason, from: from.toISOString(), to: newDate.toISOString() });
      state.dateTime = newDate;
      state.dateTimeTouched = true;
    }

    // ---- Retourrit (12 oktober 2026) ----

    // De terugrit begint op de bestemming van de heenrit: is dat een luchthaven,
    // dan is het vluchtnummer van de terugvlucht verplicht (zelfde regel als
    // bij een luchthaven-ophaalrit, zie isAirportPickup).
    function isReturnAirportPickup() {
      if (!state.roundTrip || !state.destination.poiId) return false;
      const poi = findPoiById(state.destination.poiId);
      return !!(poi && poi.category === "Vliegveld");
    }

    function adoptReturnPickupTime(newDate, reason) {
      newDate = ceilToFiveMinutes(newDate);
      const from = state.returnDateTime;
      state.returnTimeSteps.push({ reason: reason || "capacity", from: from ? from.toISOString() : newDate.toISOString(), to: newDate.toISOString() });
      state.returnDateTime = newDate;
    }

    function currentReturnTimeAdjustments() {
      const steps = state.returnTimeSteps || [];
      if (!steps.length || !state.returnDateTime) return undefined;
      const last = steps[steps.length - 1];
      if (new Date(last.to).getTime() !== state.returnDateTime.getTime()) return undefined;
      return steps.map((step) => ({ reason: step.reason, requestedDateTime: step.from, newDateTime: step.to }));
    }

    // Het deel van de aanvraag voor de terugrit, of undefined zonder retourrit.
    function returnTripBody(withDetails) {
      if (!state.roundTrip || !state.returnDateTime) return undefined;
      const body = { dateTime: state.returnDateTime.toISOString() };
      if (returnStopActive()) {
        Object.assign(body, stopBody(state.returnStop));
        if (state.returnSwapped) body.swapOrder = true;
      }
      if (withDetails) {
        const flight = isReturnAirportPickup() ? normalizeFlightNumberInput(state.returnFlightNumber) || state.returnFlightNumber.trim() : "";
        if (flight) body.flightNumber = flight;
        const adjustments = currentReturnTimeAdjustments();
        if (adjustments) body.timeAdjustments = adjustments;
        // Notitie voor de chauffeur bij een terugrit vanaf een luchthaven
        // (zelfde zinnen als bij de heenrit).
        if (isReturnAirportPickup()) {
          const parts = [];
          if (hasBaggageToCollect()) parts.push("Passagier moet bagage van de bagageband ophalen (langere wachttijd na landing).");
          else if (state.hasBaggage === false) parts.push("Passagier heeft alleen handbagage bij zich.");
          const manualLanding = manualLandingDate("return");
          if (manualLanding) parts.push(`Geplande landingstijd (door passagier opgegeven): ${formatClock(manualLanding.toISOString())}.`);
          if (parts.length) body.note = parts.join(" ");
        }
      }
      return body;
    }

    // Knop "Ophaaltijd aanpassen aan de landing": alleen als de gekozen
    // ophaaltijd vóór de landing ligt (Hans, 6 oktober 2026: niet bij een
    // latere tijd). De ophaaltijd wordt precies de landingstijd.
    function renderAdjustToLandingButton(landingDate, kind) {
      const f = legFlight(kind);
      const pickup = f.pickup();
      if (!pickup || !(pickup.getTime() < landingDate.getTime())) return null;
      return el("button", {
        type: "button",
        class: "wnt-button wnt-button-danger wnt-button-small",
        text: t(`Ophaaltijd aanpassen aan de landing (${formatClock(landingDate.toISOString())})`, `Adjust pickup time to the landing (${formatClock(landingDate.toISOString())})`),
        onclick: () => {
          f.adopt(landingDate);
          render();
          // De opzoeking geldt per ophaaldatum; die kan hiermee zijn verschoven.
          if (f.active() && f.number.trim()) lookupFlightInfo(kind);
        },
      });
    }

    // Landingstijd uit de opzoeking (ISO) of null.
    function lookedUpLandingIso(kind) {
      const info = legFlight(kind).info;
      if (!info || info.status !== "found" || !info.flights || !info.flights.length) return null;
      const leg = pickFlightLeg(info.flights, kind);
      return leg.estimatedArrivalUtc || leg.scheduledArrivalUtc || null;
    }

    // Bekende landing (opzoeking of door de passagier ingevuld) die NA de
    // gekozen ophaaltijd ligt, anders null. Hans, 6 oktober 2026: de klant
    // mag pas naar de bagage-stap als dit is opgelost -- door de rode knop
    // te gebruiken of zelf een ophaaltijd vanaf de landing te kiezen.
    function landingAfterPickup(kind) {
      const f = legFlight(kind);
      const pickup = f.pickup();
      if (!f.active() || !f.number.trim() || !pickup) return null;
      const iso = lookedUpLandingIso(kind);
      const landing = iso ? new Date(iso) : manualLandingDate(kind);
      if (!landing || isNaN(landing.getTime())) return null;
      return pickup.getTime() < landing.getTime() ? landing : null;
    }

    // Door de passagier ingevulde landingstijd als Date, op de ophaaldag.
    // Landt de vlucht 's avonds en is de rit na middernacht (tijd ligt dan
    // meer dan 12 uur NA de ophaaltijd), dan nemen we de dag ervoor.
    function manualLandingDate(kind) {
      const f = legFlight(kind);
      const match = /^(\d{1,2}):(\d{2})$/.exec(f.manualLanding || "");
      const pickup = f.pickup();
      if (!match || !pickup || lookedUpLandingIso(kind)) return null;
      // Op de ophaaldag volgens de Nederlandse klok (niet die van de browser).
      const day = localDateString(pickup);
      const clock = `${match[1]}:${match[2]}`;
      let landing = nlWallClockToDate(day, clock);
      if (landing.getTime() - pickup.getTime() > 12 * 3600 * 1000) {
        const [y, mo, d] = day.split("-").map(Number);
        landing = nlWallClockToDate(new Date(Date.UTC(y, mo - 1, d - 1)).toISOString().slice(0, 10), clock);
      }
      return landing;
    }

    // Knop/veld om de geplande landingstijd zelf in te vullen, getoond zodra
    // er een vluchtnummer staat en de opzoeking geen landingstijd gaf.
    function renderManualLanding(kind) {
      const f = legFlight(kind);
      if (!f.number.trim() || lookedUpLandingIso(kind)) return null;
      if (f.info && f.info.status === "pending") return null;
      const pickup = f.pickup();
      const wrapper = el("div", { class: "wnt-flight-manual" });
      if (!f.manualOpen && !f.manualLanding) {
        wrapper.appendChild(
          el("button", {
            type: "button",
            class: "wnt-button wnt-button-secondary wnt-button-small",
            text: t("Geplande landingstijd zelf invullen", "Enter the scheduled landing time yourself"),
            onclick: () => {
              f.manualOpen = true;
              render();
            },
          })
        );
        return wrapper;
      }
      wrapper.appendChild(el("label", { text: t("Geplande landingstijd (volgens uw ticket)", "Scheduled landing time (according to your ticket)") }));
      wrapper.appendChild(
        el("input", {
          type: "time",
          value: f.manualLanding,
          onchange: (e) => {
            f.manualLanding = e.target.value || "";
            render();
          },
        })
      );
      wrapper.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary wnt-button-small",
          text: t("Wissen", "Clear"),
          onclick: () => {
            f.manualLanding = "";
            f.manualOpen = false;
            render();
          },
        })
      );
      const landing = manualLandingDate(kind);
      if (landing && pickup && pickup.getTime() < landing.getTime()) {
        wrapper.appendChild(
          el("p", { class: "wnt-warning" }, [
            t(
              `Let op: uw vlucht landt om ${formatClock(landing.toISOString())}, na uw gekozen ophaaltijd (${formatClock(pickup.toISOString())}). U kunt pas verder nadat u de ophaaltijd hebt aangepast.`,
              `Please note: your flight lands at ${formatClock(landing.toISOString())}, after your chosen pickup time (${formatClock(pickup.toISOString())}). You can only continue after you have adjusted the pickup time.`
            ),
          ])
        );
        const adjustButton = renderAdjustToLandingButton(landing, kind);
        if (adjustButton) wrapper.appendChild(adjustButton);
      }
      return wrapper;
    }

    function renderFlightInfo(kind) {
      const f = legFlight(kind);
      const info = f.info;
      if (!info) {
        if (f.number.trim() && !normalizeFlightNumberInput(f.number)) {
          return el("p", { class: "wnt-hint wnt-flight-info" }, [
            t(
              "Dit lijkt geen vluchtnummer. Een vluchtnummer bestaat uit twee letters/cijfers en een nummer, bijvoorbeeld KL1234 of KL 1234.",
              "This does not look like a flight number. A flight number consists of two letters/digits and a number, for example KL1234 or KL 1234."
            ),
          ]);
        }
        return null;
      }
      if (info.status === "pending") {
        return el("p", { class: "wnt-hint wnt-flight-info", text: t("Vlucht opzoeken…", "Looking up flight…") });
      }
      if (info.status === "not_found") {
        return el("p", { class: "wnt-hint wnt-flight-info" }, [
          t(
            "We konden dit vluchtnummer niet vinden voor deze datum. Controleer het nummer en de ophaaldatum. U kunt ook gewoon doorgaan.",
            "We could not find this flight number for this date. Please check the number and the pickup date. You can also simply continue."
          ),
        ]);
      }
      if (info.status !== "found" || !info.flights || !info.flights.length) return null;

      const leg = pickFlightLeg(info.flights, kind);
      const pickup = f.pickup();
      const tz = leg.arrivalTimeZone || "Europe/Amsterdam";
      const where = [leg.origin.city || leg.origin.name, leg.origin.iata ? `(${leg.origin.iata})` : ""].filter(Boolean).join(" ");
      const wrapper = el("div", { class: "wnt-flight-info" });
      const landing = leg.estimatedArrivalUtc || leg.scheduledArrivalUtc;
      const parts = [el("strong", { text: leg.number || normalizeFlightNumberInput(f.number) }), t(` komt uit ${where}`, ` arrives from ${where}`)];
      if (leg.scheduledArrivalUtc) {
        parts.push(t(`, geplande aankomst ${formatDayAndClock(leg.scheduledArrivalUtc, tz)}`, `, scheduled arrival ${formatDayAndClock(leg.scheduledArrivalUtc, tz)}`));
        if (leg.estimatedArrivalUtc && leg.estimatedArrivalUtc !== leg.scheduledArrivalUtc) {
          parts.push(t(` (verwacht ${formatClock(leg.estimatedArrivalUtc, tz)})`, ` (expected ${formatClock(leg.estimatedArrivalUtc, tz)})`));
        }
      }
      parts.push(t(". Klopt dit? Zo niet, controleer dan het vluchtnummer.", ". Is this correct? If not, please check the flight number."));
      wrapper.appendChild(el("p", { class: "wnt-hint" }, parts));

      if (landing && pickup && pickup.getTime() < new Date(landing).getTime()) {
        wrapper.appendChild(
          el("p", { class: "wnt-warning" }, [
            t(
              `Let op: deze vlucht landt om ${formatClock(landing, tz)}, na uw gekozen ophaaltijd (${formatClock(pickup.toISOString(), tz)}). U kunt pas verder nadat u de ophaaltijd hebt aangepast.`,
              `Please note: this flight lands at ${formatClock(landing, tz)}, after your chosen pickup time (${formatClock(pickup.toISOString(), tz)}). You can only continue after you have adjusted the pickup time.`
            ),
          ])
        );
        const adjustButton = renderAdjustToLandingButton(new Date(landing), kind);
        if (adjustButton) wrapper.appendChild(adjustButton);
      }
      return wrapper;
    }

    // Heeft de klant al "Grote ruimbagage" opgegeven, dan weten we al dat er
    // bagage van de band gehaald moet worden -- de losse vraag hieronder is
    // dan overbodig (Hans, 19 augustus 2026). "grote_ruimbagage" is het id
    // uit de meegeleverde configuratie (zie pricingConfig.json/`/admin`);
    // mocht dat id ooit wijzigen, dan valt deze check simpelweg terug op
    // "geen grote ruimbagage bekend" en wordt de vraag weer gewoon gesteld.
    function hasLargeCheckedBaggage() {
      return (state.baggageCounts.grote_ruimbagage || 0) > 0;
    }

    // Hans, 5 oktober 2026: "Als er afwijkende bagage wordt gekozen en de
    // klant heeft geen grote koffer bij, dan komt toch de vraag over bagage
    // van de band -- dat lijkt me overbodig." Klopt: een skiset, rollator,
    // rolstoel, scootmobiel, kinderwagen of golfset reist als ruimbagage (of
    // via de balie voor bijzondere bagage) en moet na de landing opgehaald
    // worden, net als een grote koffer. Het antwoord staat dus al vast en de
    // losse vraag wordt niet meer gesteld.
    function hasSpecialBaggage() {
      return !!state.specialBaggageId && state.specialBaggageId !== "geen";
    }

    function hasBaggageToCollect() {
      return hasLargeCheckedBaggage() || hasSpecialBaggage();
    }

    function shouldAskAirportBaggageQuestion() {
      return isAirportPickup() && !hasBaggageToCollect();
    }

    // Vroege, informatieve werkgebied-check (Hans, 19 augustus 2026, na zijn
    // eigen eerste test met de widget: "ik denk dat we mensen meteen moeten
    // informeren in het eerste scherm"). Zelfde regel als de server
    // (isRideWithinServiceArea in pricingEngine.js): toegestaan zodra het
    // ophaal- ÓF het bestemmingsadres in het werkgebied ligt, gematcht via
    // dezelfde zone-gok (guessZoneFromAddress) als elders in deze widget.
    //
    // Bewust WAARSCHUWEND, niet blokkerend: de zone-gok is een gok (zie
    // guessZoneFromAddress hierboven) en kan dus fout zitten. De server
    // blijft de uiteindelijke, harde beslissing nemen bij het opvragen van
    // de prijs/boeking (zie priceRoute.js/bookRoute.js) — die weigert een
    // rit pas écht. Hier gaat het er alleen om de klant niet onnodig het
    // hele formulier te laten doorlopen voordat hij dat te horen krijgt.
    function isRideWithinServiceArea() {
      const zones = state.config.serviceAreaZones;
      if (!Array.isArray(zones) || zones.length === 0) return true; // nog niet geconfigureerd -> geen beperking

      const allowed = zones.map((z) => z.trim().toLowerCase());
      const matches = (zone) => !!zone && allowed.includes(zone.trim().toLowerCase());

      const originZone = resolveZone(state.origin);
      const destinationZone = resolveZone(state.destination);
      return matches(originZone) || matches(destinationZone);
    }

    async function fetchConfig() {
      try {
        const response = await fetch(`${apiBase}/api/config`);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        state.config = await response.json();
        state.step = "ride";
      } catch (err) {
        state.loadError = t(
          "Kan de configuratie niet laden. Probeer de pagina te verversen, of neem contact op als dit blijft gebeuren.",
          "Cannot load the configuration. Please refresh the page, or contact us if this keeps happening."
        );
      }
      render();
    }

    async function fetchPrice() {
      const sentDiscountCode = state.discountCode;
      state.submitting = true;
      state.priceError = null;
      render();

      const meta = determineRideMeta();
      const body = {
        passengerCount: totalPassengerCount(),
        childCount: state.childCount,
        childSeatCount: effectiveChildSeatCount(),
        baggageCounts: state.baggageCounts,
        specialBaggageId: state.specialBaggageId,
        direction: meta.direction,
        dateTime: getEffectiveDateTime().toISOString(),
        poiId: meta.poiId,
        fixedRouteZone: meta.fixedRouteZone || undefined,
        // Zone van elk adres afzonderlijk (zelfde gok als fixedRouteZone,
        // zie guessZoneFromAddress), nodig voor het per-plaats
        // minimumtarief -- dit geldt voor élke rit, niet alleen POI-ritten
        // (bijvoorbeeld een kort ritje binnen Waalre, zonder POI).
        originZone: resolveZone(state.origin) || undefined,
        destinationZone: resolveZone(state.destination) || undefined,
        originAddress: state.origin.text,
        destinationAddress: state.destination.text,
        ...(stopActive() ? stopBody(state.stop) : {}),
        discountCode: spoedActive() ? undefined : sentDiscountCode || undefined,
        returnTrip: spoedActive() ? undefined : returnTripBody(false),
        // Spoedrit online: prijs zonder spoedtoeslag, binnen 2 uur toegestaan.
        spoed: spoedActive() ? true : undefined,
        spoedAsap: spoedActive() && state.spoed.mode === "asap" ? true : undefined,
        sessionId: state.sessionId,
        // 18 november 2026: de bron (data-origin) ook bij prijsaanvragen, voor de statistieken in /admin.
        origin: bookingOrigin || undefined,
        internalKey: internalKey || undefined,
      };

      try {
        const response = await fetch(`${apiBase}/api/price`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => null);
        if (data === null) {
          state.priceError = t(
            "De prijsberekening is op dit moment tijdelijk niet beschikbaar. Probeer het over enkele minuten opnieuw, of bel ons even.",
            "The price calculation is temporarily unavailable. Please try again in a few minutes, or give us a call."
          );
        } else if (!response.ok) {
          state.priceError = data.details
            ? `${tm(data.error)}: ${JSON.stringify(data.details)}`
            : tm(data.error) || `HTTP ${response.status}`;
        } else {
          state.priceResult = data;
          state.step = "vehicles";
          if (sentDiscountCode) {
            if (data.discount) {
              state.discountApplied = data.discount;
              state.discountError = null;
            } else {
              // Niet (meer) bruikbaar: geen code meer meesturen (anders blijft
              // elke prijsaanvraag een foute poging) en de reden tonen.
              state.discountApplied = null;
              state.discountCode = "";
              state.discountError = tm(data.discountError && data.discountError.message) || t("Deze kortingscode kon niet worden gebruikt.", "This discount code could not be used.");
            }
          }
        }
      } catch (err) {
        state.priceError = t("Kon geen verbinding maken met de prijsberekening. Probeer het opnieuw.", "Could not connect to the price calculation. Please try again.");
      }

      state.submitting = false;
      render();
    }

    function currentTimeAdjustments() {
      const steps = state.timeSteps || [];
      if (!steps.length) return undefined;
      const last = steps[steps.length - 1];
      if (new Date(last.to).getTime() !== getEffectiveDateTime().getTime()) return undefined;
      return steps.map((step) => ({ reason: step.reason, requestedDateTime: step.from, newDateTime: step.to }));
    }

    // ---- Kortingscode (11 oktober 2026) ----

    function applyDiscountInput() {
      const code = state.discountInput.trim();
      if (!code) {
        state.discountError = t("Vul een kortingscode in.", "Please enter a discount code.");
        render();
        return;
      }
      state.discountCode = code;
      state.discountError = null;
      fetchPrice();
    }

    function removeDiscount() {
      state.discountCode = "";
      state.discountApplied = null;
      state.discountError = null;
      state.discountInput = "";
      state.discountOpen = false;
      fetchPrice();
    }

    // ---- Online betalen: terugkeer van de betaalpagina (8 oktober 2026) ----

    // Het adres van deze pagina zonder onze eigen terugkeer-parameters; hier
    // stuurt MultiSafepay de klant na het betalen naartoe.
    function currentReturnUrl() {
      const url = new URL(window.location.href);
      url.hash = "";
      url.searchParams.delete("wnt_order");
      url.searchParams.delete("wnt_cancelled");
      return url.toString();
    }

    function getReturnOrderId() {
      try {
        const id = new URLSearchParams(window.location.search).get("wnt_order");
        return /^WNT[0-9a-f]{32}$/.test(id || "") ? id : null;
      } catch (err) {
        return null;
      }
    }

    function startPaymentReturn(orderId) {
      let cancelled = false;
      try {
        cancelled = new URLSearchParams(window.location.search).get("wnt_cancelled") === "1";
      } catch (err) {
        /* negeren */
      }
      state.step = "payment";
      state.payment = { orderId, view: null, error: null, cancelled, gaveUp: false, startedAt: Date.now() };
      render();
      pollPaymentStatus();
    }

    async function pollPaymentStatus() {
      const p = state.payment;
      try {
        const response = await fetch(`${apiBase}/api/booking-status?order=${encodeURIComponent(p.orderId)}`, { cache: "no-store" });
        if (response.status === 404) {
          p.view = { status: "unknown" };
          p.error = null;
          render();
          return;
        }
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        p.view = await response.json();
        p.error = null;
      } catch (err) {
        p.error = t("Kon de status van uw betaling niet ophalen. We proberen het opnieuw…", "Could not retrieve the status of your payment. We will try again…");
      }
      const status = p.view && p.view.status;
      const keepPolling = !p.view || status === "awaiting_payment" || status === "processing";
      if (keepPolling && Date.now() - p.startedAt >= 15 * 60 * 1000) p.gaveUp = true;
      render();
      if (keepPolling && !p.gaveUp) setTimeout(pollPaymentStatus, 2500);
    }

    // De gegevens van de boeking zoals /api/book (en /api/spoed/start) ze verwachten.
    function buildBookingBody() {
      const meta = determineRideMeta();
      const noteParts = [];
      if (isAirportPickup()) {
        // Grote ruimbagage of bijzondere bagage opgegeven? Dan staat het
        // antwoord feitelijk al vast, ook als de vraag zelf (bewust) niet
        // gesteld is -- zie
        // shouldAskAirportBaggageQuestion hierboven.
        const effectiveAnswer = hasBaggageToCollect() ? "ruimbagage" : state.airportBaggageAnswer;
        if (effectiveAnswer) {
          noteParts.push(
            effectiveAnswer === "ruimbagage"
              ? "Passagier moet bagage van de bagageband ophalen (langere wachttijd na landing)."
              : "Passagier heeft alleen handbagage bij zich."
          );
        }
      }
      if (isAirportPickup()) {
        const manualLanding = manualLandingDate();
        if (manualLanding) {
          noteParts.push(`Geplande landingstijd (door passagier opgegeven): ${formatClock(manualLanding.toISOString())}.`);
        }
      }
      if (state.note) noteParts.push(state.note);

      return {
        vehicleId: state.selectedVehicleId,
        passengerCount: totalPassengerCount(),
        childCount: state.childCount,
        childSeatCount: effectiveChildSeatCount(),
        baggageCounts: state.baggageCounts,
        specialBaggageId: state.specialBaggageId,
        direction: meta.direction,
        dateTime: getEffectiveDateTime().toISOString(),
        poiId: meta.poiId,
        fixedRouteZone: meta.fixedRouteZone || undefined,
        originZone: resolveZone(state.origin) || undefined,
        destinationZone: resolveZone(state.destination) || undefined,
        originAddress: state.origin.text,
        destinationAddress: state.destination.text,
        ...(stopActive() ? stopBody(state.stop) : {}),
        passenger: { ...state.passenger, language: detectPageLanguageCode() },
        note: noteParts.join(" ") || undefined,
        // Het vinkje bij "Gegevens"; de server eist dit en legt het tijdstip vast.
        termsAccepted: state.termsAccepted === true,
        // Los van `note`: taxiID's Ride-schema heeft hier een eigen
        // `flightNumber`-veld voor (zie backend/taxiidClient.js). Alleen
        // relevant/ingevuld bij isAirportPickup() -- in alle andere
        // gevallen blijft state.flightNumber op zijn standaard lege
        // waarde staan.
        flightNumber: normalizeFlightNumberInput(state.flightNumber) || state.flightNumber.trim() || undefined,
        // 6 oktober 2026: elke via een knop overgenomen tijdwijziging
        // (capaciteit/landing), zodat de rit bij taxiID een duidelijke
        // melding krijgt. Alleen als de laatste stap nog de gekozen tijd is.
        timeAdjustments: currentTimeAdjustments(),
        // 8 oktober 2026 (online betalen): alleen wat de klant zelf als
        // opmerking typte, voor het bevestigingsscherm; en de pagina waar
        // de klant na het betalen naartoe teruggestuurd wordt.
        customerNote: state.note || undefined,
        returnUrl: currentReturnUrl(),
        // Kortingscode (11 oktober 2026): alleen als de server hem bij het
        // tonen van de prijzen heeft bevestigd; de server controleert hem
        // bij het boeken opnieuw en rekent de korting zelf uit.
        discountCode: state.discountApplied ? state.discountApplied.code : undefined,
        returnTrip: returnTripBody(true),
        sessionId: state.sessionId,
        bookingOrigin: bookingOrigin || undefined,
        internalKey: internalKey || undefined,
      };
    }

    async function submitBooking() {
      state.submitting = true;
      state.bookError = null;
      render();

      const body = buildBookingBody();

      try {
        const response = await fetch(`${apiBase}/api/book`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        // Een storing onderweg (bv. een foutpagina in plaats van een JSON-antwoord) mag
        // nooit als "geen verbinding" getoond worden: de server heeft dan wél geantwoord.
        const data = await response.json().catch(() => null);
        if (data === null) {
          state.bookError = t(
            "De boeking kon op dit moment niet verwerkt worden door een tijdelijke storing. Probeer het over enkele minuten opnieuw, of bel ons even, dan regelen we het telefonisch.",
            "The booking could not be processed right now due to a temporary problem. Please try again in a few minutes, or give us a call and we will arrange it by phone."
          );
        } else if (!response.ok && data.discountError) {
          // De code geldt niet meer (bv. net door iemand anders gebruikt):
          // terug naar de voertuigkeuze met de normale prijzen en de reden.
          state.discountApplied = null;
          state.discountCode = "";
          state.bookError = null;
          state.submitting = false;
          await fetchPrice();
          state.discountError = `${tm(data.error)} ${t("De prijzen zijn opnieuw berekend zonder korting.", "The prices have been recalculated without the discount.")}`;
          render();
          return;
        } else if (!response.ok) {
          state.bookError = data.details ? `${tm(data.error)}: ${JSON.stringify(data.details)}` : tm(data.error) || `HTTP ${response.status}`;
        } else if (data.requiresPayment && data.paymentUrl) {
          // Online betalen: de rit wordt pas aangemaakt nadat de betaling
          // bevestigd is. De klant gaat naar de betaalpagina van
          // MultiSafepay en komt daarna terug op deze pagina (?wnt_order=...).
          state.step = "redirecting";
          render();
          window.location.href = data.paymentUrl;
          return;
        } else {
          state.bookResult = data;
          state.step = "success";
        }
      } catch (err) {
        state.bookError = t("Kon geen verbinding maken om te boeken. Probeer het opnieuw.", "Could not connect to make the booking. Please try again.");
      }

      state.submitting = false;
      render();
    }


    // ---- Spoedrit online (23 december 2026) ----
    // Binnen 2 uur een taxi: het formulier vraagt de dispatch om een chauffeur. De klant ziet de
    // ophaaltijd en betaalt pas als een chauffeur ja heeft gezegd (bij twijfel nee: geen rit
    // aannemen en daarna terugstorten). De keuze staat er alleen als er nu iemand beschikbaar is.
    function spoedActive() {
      return !!(state.spoed && state.spoed.mode);
    }

    async function refreshSpoedOffered() {
      if (Date.now() - state.spoed.offeredAt < 60 * 1000) return;
      state.spoed.offeredAt = Date.now();
      try {
        const response = await fetch(`${apiBase}/api/spoed/aan`, { cache: "no-store" });
        const data = response.ok ? await response.json() : null;
        const offered = !!(data && data.aan);
        if (offered !== state.spoed.offered) {
          state.spoed.offered = offered;
          if (state.step === "ride") render();
        }
      } catch (err) {
        /* geen spoed aanbieden */
      }
    }

    // Tijden binnen 2 uur, per kwartier, vanaf over een half uur.
    function spoedSlots() {
      const out = [];
      const first = Math.ceil((Date.now() + 30 * 60 * 1000) / (15 * 60 * 1000)) * 15 * 60 * 1000;
      for (let ms = first; ms <= Date.now() + 120 * 60 * 1000; ms += 15 * 60 * 1000) {
        const d = new Date(ms);
        out.push({ value: d.toISOString(), label: formatClock(d.toISOString()) });
      }
      return out;
    }

    function setSpoedMode(mode) {
      state.spoed.mode = mode;
      state.spoed.check = null;
      state.spoed.checkMsg = "";
      if (mode === "tijd") {
        const slots = spoedSlots();
        if (!slots.some((x) => x.value === state.spoed.slot)) state.spoed.slot = slots.length ? slots[0].value : "";
      }
      if (mode) {
        state.roundTrip = false;
        state.discountCode = "";
        state.discountApplied = null;
      }
      delete state.fieldErrors.dateTime;
      delete state.fieldErrors.spoed;
      render();
    }

    function spoedCheckKey() {
      return [state.origin.text, state.destination.text, state.spoed.mode, state.spoed.slot, totalPassengerCount()].join("|");
    }

    async function runSpoedCheck() {
      if (!spoedActive() || state.spoed.check === "busy") return;
      if (!isFieldConfirmed(state.origin) || !isFieldConfirmed(state.destination)) return;
      const key = spoedCheckKey();
      state.spoed.check = "busy";
      state.spoed.checkKey = key;
      render();
      let result = "nee";
      let message = "";
      try {
        const response = await fetch(`${apiBase}/api/spoed/check`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            originAddress: state.origin.text,
            destinationAddress: state.destination.text,
            originZone: resolveZone(state.origin) || undefined,
            destinationZone: resolveZone(state.destination) || undefined,
            passengerCount: totalPassengerCount(),
            asap: state.spoed.mode === "asap",
            dateTime: getEffectiveDateTime().toISOString(),
          }),
        });
        const data = await response.json().catch(() => null);
        if (data && data.beschikbaar) result = "ok";
        else message = (data && (data.bericht || data.error)) || "";
      } catch (err) {
        message = "";
      }
      // Ondertussen iets veranderd? Dan geldt deze uitkomst niet.
      if (state.spoed.checkKey !== key || !spoedActive()) {
        state.spoed.check = null;
      } else {
        state.spoed.check = result;
        state.spoed.checkMsg =
          tm(message) ||
          t(
            "Op dit moment kunnen we geen rit binnen 2 uur aannemen. Kies een later tijdstip, of bel ons tijdens openingstijden.",
            "Right now we cannot accept a trip within 2 hours. Please choose a later time, or call us during office hours."
          );
      }
      render();
    }

    function renderSpoedEntry() {
      return el("div", { class: "wnt-spoed-entry" }, [
        el("span", { text: t("Binnen 2 uur een taxi nodig? ", "Need a taxi within 2 hours? ") }),
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary wnt-spoed-entry-button",
          text: t("Zo snel mogelijk boeken", "Book as soon as possible"),
          onclick: () => setSpoedMode("asap"),
        }),
      ]);
    }

    function renderSpoedPanel() {
      const box = el("div", { class: "wnt-field wnt-spoed-panel" });
      box.appendChild(el("label", { text: t("Wanneer wilt u opgehaald worden?", "When do you want to be picked up?") }));
      const choice = (mode, labelNodes) =>
        el("label", { class: "wnt-radio-label" }, [
          el("input", {
            type: "radio",
            name: "wnt-spoed-mode",
            checked: state.spoed.mode === mode ? "" : undefined,
            onchange: () => setSpoedMode(mode),
          }),
          ...labelNodes,
        ]);
      box.appendChild(choice("asap", [el("span", { text: t("Zo snel mogelijk", "As soon as possible") })]));
      const slots = spoedSlots();
      if (slots.length) {
        box.appendChild(
          choice("tijd", [
            el("span", { text: t("Om ", "At ") }),
            el(
              "select",
              {
                class: "wnt-spoed-slot",
                "aria-label": t("Ophaaltijd binnen 2 uur", "Pickup time within 2 hours"),
                onchange: (e) => {
                  state.spoed.slot = e.target.value;
                  setSpoedMode("tijd");
                },
              },
              slots.map((x) => el("option", { value: x.value, selected: x.value === state.spoed.slot ? "" : undefined, text: x.label }))
            ),
          ])
        );
      }
      const both = isFieldConfirmed(state.origin) && isFieldConfirmed(state.destination);
      if (!both) {
        box.appendChild(el("p", { class: "wnt-hint", text: t("Vul eerst het ophaaladres en de bestemming in; dan kijken we of er nu een taxi in de buurt is.", "First fill in the pickup address and destination; then we will check whether a taxi is nearby right now.") }));
      } else if (state.spoed.check === "busy") {
        box.appendChild(el("p", { class: "wnt-hint", text: t("We kijken of er nu een taxi in de buurt is…", "Checking whether a taxi is nearby right now…") }));
      } else if (state.spoed.check === "ok") {
        box.appendChild(
          el("p", { class: "wnt-spoed-ok", text: t("Er is nu een taxi in de buurt. U ziet de ophaaltijd en betaalt pas als de chauffeur ja heeft gezegd.", "There is a taxi nearby right now. You will see the pickup time and only pay once the driver has said yes.") })
        );
      } else if (state.spoed.check === "nee") {
        box.appendChild(el("p", { class: "wnt-warning", text: state.spoed.checkMsg }));
      }
      if (both && (state.spoed.check === null || state.spoed.checkKey !== spoedCheckKey()) && state.spoed.check !== "busy") {
        setTimeout(runSpoedCheck, 0);
      }
      box.appendChild(
        el("button", {
          type: "button",
          class: "wnt-link-button",
          text: t("Toch een later tijdstip kiezen", "Choose a later time instead"),
          onclick: () => setSpoedMode(null),
        })
      );
      return box;
    }

    async function startSpoed() {
      state.submitting = true;
      state.bookError = null;
      render();
      const body = { ...buildBookingBody(), asap: state.spoed.mode === "asap" };
      delete body.returnTrip;
      delete body.discountCode;
      try {
        const response = await fetch(`${apiBase}/api/spoed/start`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
        });
        const data = await response.json().catch(() => null);
        if (!response.ok || !data || !data.spoedId) {
          state.bookError = (data && tm(data.error)) || t("Er ging iets mis bij het zoeken naar een chauffeur. Probeer het opnieuw of bel ons.", "Something went wrong while looking for a driver. Please try again or call us.");
        } else {
          state.spoed.id = data.spoedId;
          state.spoed.token = data.token;
          state.spoed.view = data;
          state.spoed.error = null;
          state.spoed.totalEuro = data.totalEuro;
          state.spoed.requested = state.spoed.mode === "tijd" ? state.spoed.slot : null;
          state.step = "spoed";
          state.submitting = false;
          render();
          setTimeout(pollSpoed, 2000);
          return;
        }
      } catch (err) {
        state.bookError = t("Kon geen verbinding maken. Probeer het opnieuw.", "Could not connect. Please try again.");
      }
      state.submitting = false;
      render();
    }

    async function pollSpoed() {
      if (state.step !== "spoed" || !state.spoed.id) return;
      try {
        const response = await fetch(`${apiBase}/api/spoed/${encodeURIComponent(state.spoed.id)}?token=${encodeURIComponent(state.spoed.token)}`, { cache: "no-store" });
        const data = await response.json().catch(() => null);
        if (data && data.state) {
          state.spoed.view = data;
          state.spoed.error = null;
        }
      } catch (err) {
        state.spoed.error = t("Even geen verbinding; we proberen het opnieuw…", "No connection for a moment; trying again…");
      }
      if (state.step !== "spoed") return;
      if (!state.spoed.busy) render();
      const st = state.spoed.view && state.spoed.view.state;
      if (st === "zoeken" || st === "gevonden" || st === "betalen") setTimeout(pollSpoed, 2000);
    }

    async function spoedAction(kind) {
      if (state.spoed.busy) return;
      state.spoed.busy = true;
      state.spoed.error = null;
      render();
      try {
        const response = await fetch(`${apiBase}/api/spoed/${encodeURIComponent(state.spoed.id)}/${kind}`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ token: state.spoed.token }),
        });
        const data = await response.json().catch(() => null);
        if (kind === "akkoord" && response.ok && data && data.paymentUrl) {
          state.step = "redirecting";
          render();
          window.location.href = data.paymentUrl;
          return;
        }
        if (!response.ok) {
          state.spoed.error = (data && tm(data.error)) || t("Dat lukte niet. Probeer het opnieuw of bel ons.", "That did not work. Please try again or call us.");
        } else if (data && data.state) {
          state.spoed.view = data;
        }
      } catch (err) {
        state.spoed.error = t("Kon geen verbinding maken. Probeer het opnieuw.", "Could not connect. Please try again.");
      }
      state.spoed.busy = false;
      render();
    }

    function secondsLeft(iso) {
      return iso ? Math.max(0, Math.round((Date.parse(iso) - Date.now()) / 1000)) : 0;
    }
    function mmss(sec) {
      return `${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, "0")}`;
    }

    function renderSpoedStep() {
      const container = el("div", { class: "wnt-step wnt-spoed-step" });
      const v = state.spoed.view || { state: "zoeken" };
      const busy = state.spoed.busy;
      const restart = () => {
        state.spoed.id = null;
        state.spoed.token = null;
        state.spoed.view = null;
        state.spoed.mode = null;
        state.spoed.check = null;
        state.step = "ride";
        render();
      };
      if (v.state === "zoeken") {
        container.appendChild(el("h2", { text: t("We zoeken een chauffeur voor u…", "We are looking for a driver for you…") }));
        const total = 180;
        const left = Math.min(total, secondsLeft(v.zoekenTot));
        const bar = el("div", { class: "wnt-spoed-bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(total), "aria-valuenow": String(total - left) }, [
          el("div", { class: "wnt-spoed-bar-fill", style: `width:${Math.round(((total - left) / total) * 100)}%` }),
        ]);
        container.appendChild(bar);
        container.appendChild(el("p", { class: "wnt-hint", text: t("Dit duurt meestal minder dan een minuut, hooguit 3 minuten. U betaalt pas als een chauffeur ja heeft gezegd.", "This usually takes less than a minute, at most 3 minutes. You only pay once a driver has said yes.") }));
        container.appendChild(
          el("div", { class: "wnt-row wnt-button-row" }, [
            el("button", { type: "button", class: "wnt-button wnt-button-secondary", text: t("Stoppen", "Stop"), disabled: busy ? "" : undefined, onclick: () => spoedAction("annuleren") }),
          ])
        );
      } else if (v.state === "gevonden") {
        container.appendChild(el("h2", { text: t("Er is een chauffeur gevonden", "A driver has been found") }));
        container.appendChild(
          el("p", { class: "wnt-spoed-time" }, [
            t("Uw taxi kan er zijn om ", "Your taxi can be there at "),
            el("strong", { text: formatClock(v.ophaaltijd) }),
          ])
        );
        if (state.spoed.requested && Date.parse(v.ophaaltijd) > Date.parse(state.spoed.requested) + 60 * 1000) {
          container.appendChild(el("p", { class: "wnt-warning", text: t(`Dat is later dan u vroeg (${formatClock(state.spoed.requested)}).`, `That is later than you asked (${formatClock(state.spoed.requested)}).`) }));
        }
        container.appendChild(el("p", { class: "wnt-hint", text: t(`Nog ${mmss(secondsLeft(v.akkoordTot))} om te kiezen.`, `${mmss(secondsLeft(v.akkoordTot))} left to choose.`) }));
        container.appendChild(
          el("p", { class: "wnt-hint", text: t("Na het betalen ligt de rit vast. Een spoedrit annuleren is daarna niet kosteloos.", "After payment the trip is fixed. Cancelling an urgent trip after that is not free of charge.") })
        );
        const price = state.spoed.totalEuro != null ? ` ${euro(state.spoed.totalEuro)}` : "";
        container.appendChild(
          el("div", { class: "wnt-spoed-actions" }, [
            el("button", { type: "button", class: "wnt-button wnt-button-primary", text: busy ? t("Bezig…", "Please wait…") : t(`Akkoord, betalen${price}`, `Agree, pay${price}`), disabled: busy ? "" : undefined, onclick: () => spoedAction("akkoord") }),
            el("button", { type: "button", class: "wnt-button wnt-button-secondary", text: t("Zoek een andere chauffeur", "Find another driver"), disabled: busy ? "" : undefined, onclick: () => spoedAction("andere") }),
            el("button", { type: "button", class: "wnt-link-button", text: t("Nee, toch niet", "No, thank you"), disabled: busy ? "" : undefined, onclick: () => spoedAction("annuleren") }),
          ])
        );
      } else if (v.state === "betalen") {
        container.appendChild(el("h2", { text: t("Nog even betalen", "Almost done: payment") }));
        container.appendChild(el("p", { class: "wnt-spoed-time" }, [t("Ophalen om ", "Pickup at "), el("strong", { text: formatClock(v.ophaaltijd) })]));
        container.appendChild(el("p", { class: "wnt-hint", text: t(`Betaal binnen ${mmss(secondsLeft(v.betalenTot))}; daarna vervalt de aanvraag.`, `Please pay within ${mmss(secondsLeft(v.betalenTot))}; after that the request expires.`) }));
        if (v.paymentUrl) {
          container.appendChild(el("div", { class: "wnt-row wnt-button-row" }, [el("a", { class: "wnt-button wnt-button-primary", href: v.paymentUrl, text: t("Naar betalen", "Go to payment") })]));
        }
      } else if (v.state === "geboekt") {
        container.appendChild(el("h2", { text: t("Uw rit is geboekt", "Your trip is booked") }));
        container.appendChild(el("p", { text: t("U ontvangt de bevestiging per e-mail.", "You will receive the confirmation by email.") }));
      } else {
        container.appendChild(el("h2", { text: t("Geen spoedrit", "No urgent trip") }));
        container.appendChild(el("p", { class: "wnt-warning", text: tm(v.bericht) || t("Er is op dit moment helaas geen taxi beschikbaar.", "Unfortunately no taxi is available right now.") }));
        container.appendChild(
          el("div", { class: "wnt-row wnt-button-row" }, [
            el("button", { type: "button", class: "wnt-button wnt-button-primary", text: t("Een later tijdstip kiezen", "Choose a later time"), onclick: restart }),
          ])
        );
      }
      if (state.spoed.error) container.appendChild(el("p", { class: "wnt-error", text: state.spoed.error }));
      return container;
    }

    // ---- Rendering ----

    // ---- Meldingen bij het veld (14 oktober 2026) ----
    // In plaats van een browser-pop-up (alert) komt de melding direct onder het
    // betreffende veld, met een rode rand; de pagina scrolt naar de eerste.
    // Een melding verdwijnt zodra de klant het veld aanpast; bij meldingen die
    // van de situatie afhangen (landing na ophaaltijd) controleert `check` of
    // het probleem er nog is.
    function fieldErrorMessage(key) {
      const entry = state.fieldErrors[key];
      if (!entry) return null;
      if (entry.check && !entry.check()) return null;
      return entry.message;
    }

    function fieldErrorNode(key) {
      const message = fieldErrorMessage(key);
      if (!message) return null;
      return el("p", { class: "wnt-field-error", role: "alert", "data-wnt-error": key, text: message });
    }

    function invalidAttrs(key) {
      return fieldErrorMessage(key) ? { class: "wnt-invalid", "aria-invalid": "true" } : {};
    }

    // Terugrit vóór (of gelijk aan) de heenrit. De browser-eigen "min" op het
    // datumveld werkt op desktop-Chrome wel, maar iOS Safari negeert die: daar
    // kon de klant een eerdere terugrit kiezen. Daarom controleren we zelf,
    // meteen na het kiezen (en ook als de heenrit daarna nog wijzigt), en
    // blokkeert "Verder" in elk geval (zie de controle bij die knop).
    function returnBeforeOutbound() {
      return !!state.returnDateTime && state.returnDateTime.getTime() <= getEffectiveDateTime().getTime();
    }

    // Minimale tijd vooraf (23 oktober 2026, Hans): de backend weigert een rit
    // die te kort voor vertrek geboekt wordt; hier melden we dat meteen. iOS
    // negeert de "min" van het datumveld, dus controleren we ook zelf.
    function getMinimumLeadMinutes() {
      const rule = state.config && state.config.advanceBookingRule;
      return (rule && Number(rule.minimumLeadTimeMinutes)) || 0;
    }

    function outboundTooSoon() {
      const minutes = getMinimumLeadMinutes();
      if (!minutes) return false;
      return getEffectiveDateTime().getTime() < Date.now() + minutes * 60 * 1000;
    }

    // Nachtblokkade (24 oktober 2026, Hans): binnen 24 uur geen ritten met een
    // ophaaltijd in de nacht (kantoor dicht). Tijden in Nederlandse tijd,
    // zoals op de server.
    function nightBlocked(date) {
      const rule = state.config && state.config.advanceBookingRule;
      if (!rule || !rule.nightBlockEnabled || !date) return false;
      const leadMs = (Number(rule.defaultLeadMinutes) || Number(rule.defaultLeadTimeMinutes) || 1440) * 60 * 1000;
      if (date.getTime() - Date.now() >= leadMs) return false;
      const start = rule.nightBlockStartTime || "22:00";
      const end = rule.nightBlockEndTime || "07:00";
      if (start === end) return false;
      const at = NIGHT_CLOCK_FORMAT.format(date);
      return start < end ? at >= start && at < end : at >= start || at < end;
    }

    function nightBlockMessage() {
      const rule = state.config.advanceBookingRule;
      return t(
        `Een rit die tussen ${rule.nightBlockStartTime} en ${rule.nightBlockEndTime} vertrekt, kunt u niet binnen 24 uur van tevoren online boeken. Kies een ander tijdstip, of neem telefonisch contact met ons op.`,
        `A trip departing between ${rule.nightBlockStartTime} and ${rule.nightBlockEndTime} cannot be booked online within 24 hours in advance. Please choose another time, or call us.`
      );
    }

    // Eerste probleem met de gekozen ophaaltijd, of null.
    function outboundProblem() {
      if (spoedActive()) return null;
      if (outboundTooSoon()) return tooSoonMessage();
      if (nightBlocked(getEffectiveDateTime())) return nightBlockMessage();
      return null;
    }

    function tooSoonMessage() {
      const minutes = getMinimumLeadMinutes();
      return t(
        `Een rit moet minimaal ${minutes} minuten van tevoren geboekt worden. Kies een later tijdstip, of neem telefonisch contact met ons op.`,
        `A trip must be booked at least ${minutes} minutes in advance. Please choose a later time, or call us.`
      );
    }

    function returnOrderMessage() {
      return t(
        "De terugrit moet later zijn dan de heenrit. Controleer de datum en tijd van de terugrit.",
        "The return trip must be later than the outbound trip. Please check the date and time of the return trip."
      );
    }

    // Zet de melding (of haalt hem weg) zonder het hele formulier opnieuw te
    // tekenen, zodat een geopende datumkiezer op iOS niet verstoord wordt.
    // inputNode is het terugrit-datumveld als dat op het scherm staat.
    function syncReturnOrderError(inputNode) {
      const current = state.fieldErrors.returnDateTime;
      const isOrderError = current && current.check === returnBeforeOutbound;
      if (current && !isOrderError) {
        // Een andere melding (bijv. "Kies de datum…"): alleen weghalen als er nu een datum is.
        if (state.returnDateTime) clearFieldError("returnDateTime", inputNode);
        else return;
      } else if (isOrderError) {
        clearFieldError("returnDateTime", inputNode);
      }
      if (!returnBeforeOutbound()) return;
      state.fieldErrors.returnDateTime = { message: returnOrderMessage(), check: returnBeforeOutbound };
      if (inputNode && inputNode.parentNode) {
        inputNode.classList.add("wnt-invalid");
        inputNode.setAttribute("aria-invalid", "true");
        const node = fieldErrorNode("returnDateTime");
        if (node) inputNode.parentNode.appendChild(node);
      }
    }

    function clearFieldError(key, inputNode) {
      if (!state.fieldErrors[key]) return;
      delete state.fieldErrors[key];
      const errorNode = document.querySelector(`[data-wnt-error="${key}"]`);
      if (errorNode) errorNode.remove();
      if (inputNode) {
        inputNode.classList.remove("wnt-invalid");
        inputNode.removeAttribute("aria-invalid");
      }
    }

    // errors: lijst van [sleutel, bericht, check?]. Tekent opnieuw en gaat naar
    // het eerste veld met een melding. Geen meldingen -> niets doen, true.
    function showFieldErrors(errors) {
      state.fieldErrors = {};
      errors.forEach(([key, message, check]) => {
        if (!state.fieldErrors[key]) state.fieldErrors[key] = { message, check };
      });
      if (!errors.length) return true;
      render();
      const target = document.querySelector("[data-wnt-error]");
      if (target) {
        const field = target.closest(".wnt-field") || target;
        field.scrollIntoView({ block: "center", behavior: "smooth" });
        // Niet de adresvelden focussen: dat opent meteen de suggestielijst
        // over de melding heen.
        const input = field.classList.contains("wnt-address-field") ? null : field.querySelector(".wnt-invalid");
        if (input && typeof input.focus === "function") input.focus({ preventScroll: true });
      }
      return false;
    }

    // 9 november 2026 (feedback van passagiers): veel klanten typen het hele adres met postcode,
    // provincie en land. Google vindt het adres dan juist slechter. Herkent zo'n lange invoer,
    // zodat we een tip kunnen tonen.
    function looksOverlong(text) {
      const v = String(text || "").trim();
      if (v.length < 12) return false;
      const parts = v.split(",").filter((p) => p.trim()).length;
      if (parts >= 4) return true;
      if (/\b(nederland|netherlands|holland)\b/i.test(v)) return true;
      if (/\b(noord[\s-]?brabant|zuid[\s-]?holland|noord[\s-]?holland|gelderland|overijssel|drenthe|flevoland|friesland|fryslân)\b/i.test(v)) return true;
      if (/\b[1-9]\d{3}\s?[a-z]{2}\b/i.test(v) && parts >= 3) return true;
      return v.length > 55;
    }

    // 10 november 2026 (Hans): een gewoon adres moet een huisnummer hebben. Google geeft per
    // suggestie de soort mee (`types`). Een straat zonder nummer ("route") of een plaats of wijk
    // is geen volledig adres; een gebouw, bedrijf of bekende plek (establishment, point_of_interest)
    // en een adres met nummer wel. Bekende locaties (POI's) uit de lijst worden hier nooit
    // gecontroleerd. Zonder `types` (oudere backend) controleren we niets.
    // Geeft null (volledig), "number" (straat zonder huisnummer) of "street" (plaats of wijk).
    function placeIncompleteKind(place) {
      const types = place && Array.isArray(place.types) ? place.types : null;
      if (!types || !types.length) return null;
      const complete = ["street_address", "premise", "subpremise", "establishment", "point_of_interest", "airport", "transit_station", "street_number"];
      if (types.some((x) => complete.indexOf(x) !== -1)) return null;
      const firstPart = String((place && place.description) || "").split(",")[0].trim();
      // Eindigt het eerste deel op een huisnummer (12, 12a, 12-3, 12 A), dan is het volledig.
      if (/(^|\s)\d{1,4}(\s?[a-z]|[-\/]\d{1,4}[a-z]?)?$/i.test(firstPart)) return null;
      return types.indexOf("route") !== -1 ? "number" : "street";
    }

    function renderAddressField(labelText, fieldKey, onFieldChange, opts) {
      const field = state[fieldKey];
      // Een tussenstop is altijd een gewoon adres: geen snelkeuzelocaties of vast tarief.
      const noPoi = Boolean(opts && opts.noPoi);
      const wrapper = el("div", { class: "wnt-field wnt-address-field" });
      wrapper.appendChild(el("label", { text: labelText }));

      const suggestions = el("div", { class: "wnt-suggestions", hidden: true });
      // Debounce-timer en laatst opgehaalde Google-suggesties, apart per
      // veld (deze closure bestaat per renderAddressField-aanroep) — zodat
      // het ophaaladres- en bestemmingsveld elkaars timer niet verstoren.
      let debounceTimer = null;
      let lastPlaceSuggestions = [];
      let lastFetchedQuery = null;

      // Uitleg onder het veld (9 november 2026): alleen straat, huisnummer en plaats typen
      // en daarna op het adres in de lijst tikken. Verdwijnt zodra het adres bevestigd is.
      const addressHint = el("p", { class: "wnt-hint wnt-address-hint" }, [
        t(
          "Typ alleen straat, huisnummer en plaats. Tik daarna op uw adres in de lijst die verschijnt.",
          "Type only street, house number and town. Then tap your address in the list that appears."
        ),
      ]);
      const addressTip = el("p", { class: "wnt-address-tip", hidden: true }, [
        t(
          "Tip: u hoeft alleen straat, huisnummer en plaats in te vullen. Hoe meer u invult, hoe moeilijker het adres te vinden is.",
          "Tip: you only need to enter street, house number and town. The more you enter, the harder the address is to find."
        ),
      ]);
      // Melding dat er een huisnummer (of straat) ontbreekt; blijft staan tot het adres compleet is.
      const numberNote = el("p", { class: "wnt-address-tip wnt-address-number-note", hidden: true });
      function updateAddressHints() {
        const open = !field.confirmed && !state.placesUnavailable;
        const needNumber = open && !!field.numberNeeded && !/\d/.test(field.text || "");
        if (needNumber) {
          const example = String(field.numberExample || "").trim();
          numberNote.textContent =
            field.numberNeeded === "number"
              ? t(
                  `Vul ook het huisnummer in${example ? `, bijvoorbeeld "${example} 22"` : ""}. Kies daarna uw adres in de lijst.`,
                  `Please also enter the house number${example ? `, for example "${example} 22"` : ""}. Then choose your address from the list.`
                )
              : t(
                  "Dit is een plaats of wijk. Vul het adres in met straat en huisnummer, bijvoorbeeld \"Molvense Erven 22, Leende\".",
                  "This is a town or district. Enter the address with street and house number, for example \"Molvense Erven 22, Leende\"."
                );
        }
        numberNote.hidden = !needNumber;
        const tip = open && !needNumber && looksOverlong(field.text);
        addressTip.hidden = !tip;
        addressHint.hidden = !open || tip || needNumber;
      }

      // Een suggestie zonder huisnummer wordt niet bevestigd: de klant vult het nummer aan.
      function startNumberEntry(place, kind) {
        delete state.addressOffers[fieldKey];
        const first = String((place && place.description) || "").split(",")[0].trim();
        field.confirmed = false;
        field.poiId = null;
        field.zone = null;
        field.poiConfirmPending = null;
        field.numberNeeded = kind;
        field.numberExample = kind === "number" ? first : "";
        field.text = kind === "number" ? first + " " : "";
        suggestions.hidden = true;
        input.value = field.text;
        updateRecognized();
        if (onFieldChange) onFieldChange();
        input.focus();
        try {
          input.setSelectionRange(field.text.length, field.text.length);
        } catch (e) {
          /* geen probleem */
        }
        refreshSuggestions(field.text);
      }

      // "Bedoelt u ...?": kiest de klant niet zelf een adres uit de lijst, dan stellen we het
      // beste voorstel voor met één knop om het te bevestigen.
      const didYouMean = el("div", { class: "wnt-poi-confirm wnt-address-didyoumean", hidden: true });
      function hideDidYouMean() {
        didYouMean.hidden = true;
        didYouMean.innerHTML = "";
      }
      function showDidYouMean(offer) {
        didYouMean.innerHTML = "";
        didYouMean.appendChild(
          el("p", { class: "wnt-poi-confirm-question" }, [t(`Bedoelt u: ${offer.label}?`, `Do you mean: ${offer.label}?`)])
        );
        didYouMean.appendChild(
          el("div", { class: "wnt-poi-confirm-buttons" }, [
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-primary wnt-button-small",
              text: t("Ja, dat klopt", "Yes, that is correct"),
              onclick: () => {
                delete state.addressOffers[fieldKey];
                if (offer.poi) selectSuggestion(offer.poi.name, offer.poi.id);
                else selectSuggestion(offer.label, null, offer.place);
              },
            }),
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-secondary wnt-button-small",
              text: t("Nee, ik kies zelf", "No, I will choose myself"),
              onclick: () => {
                delete state.addressOffers[fieldKey];
                hideDidYouMean();
                input.focus();
                refreshSuggestions(field.text);
              },
            }),
          ])
        );
        didYouMean.hidden = false;
      }
      async function offerBestSuggestion() {
        if (field.confirmed || state.placesUnavailable) return;
        const query = String(field.text || "").trim();
        if (query.length < 3) return;
        let offer = null;
        const pois = noPoi ? [] : (state.config.pois || []).filter((p) => poiMatchesQuery(p, query));
        if (pois.length === 1) {
          offer = { label: pois[0].name, poi: pois[0] };
        } else if (pois.length === 0) {
          let list = lastPlaceSuggestions;
          if (!list.length || lastFetchedQuery !== query) {
            list = await fetchAddressSuggestionsNow(query);
            lastPlaceSuggestions = list;
            lastFetchedQuery = query;
          }
          if (list.length) {
            const kind = placeIncompleteKind(list[0]);
            if (kind) {
              // Alleen een straat of plaats gevonden: geen voorstel, maar vragen om het huisnummer.
              if (!field.confirmed && String(field.text || "").trim() === query) {
                field.numberNeeded = kind;
                field.numberExample = kind === "number" ? String(list[0].description || "").split(",")[0].trim() : "";
                updateAddressHints();
              }
              return;
            }
            offer = { label: list[0].description, poi: null, place: list[0] };
          }
        }
        // De klant kan intussen verder getypt of gekozen hebben.
        if (!offer || field.confirmed || String(field.text || "").trim() !== query) return;
        state.addressOffers[fieldKey] = { forText: query, label: offer.label, poiId: offer.poi ? offer.poi.id : null, place: offer.place || null };
        if (didYouMean.isConnected) {
          showDidYouMean(offer);
        } else if (!(document.activeElement && ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement.tagName))) {
          // Het veld is intussen opnieuw opgebouwd (bijvoorbeeld door de foutmelding bij "Verder"):
          // bouw het nog eens op, zodat het voorstel zichtbaar wordt. Niet als de klant al in een
          // ander veld typt, om de cursor niet te laten springen.
          render();
        }
      }

      function selectSuggestion(text, poiId, place) {
        const incompleteKind = poiId ? null : placeIncompleteKind(place);
        if (incompleteKind) {
          clearFieldError(fieldKey, input);
          startNumberEntry(place, incompleteKind);
          return;
        }
        delete state.addressOffers[fieldKey];
        field.numberNeeded = null;
        clearFieldError(fieldKey, input);
        field.text = text;
        field.poiId = poiId || null;
        field.confirmed = true;
        // Nieuwe tekst -> een eventuele oudere zone/bevestigingsvraag is
        // niet meer geldig (zie resolveAddressZoneAndPoiMatch).
        field.zone = null;
        field.poiConfirmPending = null;
        suggestions.hidden = true;
        if (onFieldChange) onFieldChange();
        render();
        // Alleen de moeite waard voor een gewoon (niet via POI-snelkeuze
        // gekozen) adres -- resolveAddressZoneAndPoiMatch slaat zelf over
        // als field.poiId al gezet is.
        resolveAddressZoneAndPoiMatch(field);
      }

      function renderSuggestionList(query) {
        const pois = noPoi ? [] : state.config.pois || [];
        // Zoeken op naam, categorie en gelijkwaardige woorden (14 oktober 2026,
        // Hans): "ziekenhuis" toont alle locaties met die categorie, en
        // "vliegveld", "luchthaven" en "airport" worden als hetzelfde gezien.
        const poiMatches = query ? pois.filter((p) => poiMatchesQuery(p, query)) : pois;

        suggestions.innerHTML = "";
        let hasContent = false;

        // Kopje boven de lijst (9 november 2026): veel klanten snapten niet dat je op een
        // regel uit de lijst moet tikken.
        if (poiMatches.length || lastPlaceSuggestions.length) {
          suggestions.appendChild(el("p", { class: "wnt-suggestions-title" }, [t("Kies uw adres in de lijst:", "Choose your address from the list:")]));
        }

        poiMatches.forEach((poi) => {
          hasContent = true;
          suggestions.appendChild(
            el(
              "button",
              { type: "button", class: "wnt-suggestion", onclick: () => selectSuggestion(poi.name, poi.id) },
              [el("span", { class: "wnt-suggestion-badge", text: label(poi.category) }), " " + poi.name]
            )
          );
        });

        lastPlaceSuggestions.forEach((place) => {
          hasContent = true;
          suggestions.appendChild(
            el(
              "button",
              { type: "button", class: "wnt-suggestion", onclick: () => selectSuggestion(place.description, null, place) },
              [el("span", { class: "wnt-suggestion-badge wnt-suggestion-badge-address", text: t("Adres", "Address") }), " " + place.description]
            )
          );
        });

        if (state.placesUnavailable && query) {
          hasContent = true;
          suggestions.appendChild(
            el("p", { class: "wnt-hint wnt-suggestions-hint" }, [
              t(
                "Live adressuggesties zijn nu niet beschikbaar. U kunt het adres gewoon volledig zelf intypen.",
                "Live address suggestions are not available right now. You can simply type the full address yourself."
              ),
            ])
          );
        }

        suggestions.hidden = !hasContent;
        // 30 november 2026 (To do B): de lijst staat onder het veld; met het schermtoetsenbord open of
        // een laag venster kan hij buiten beeld vallen. Schuif de pagina zo dat veld en lijst zichtbaar zijn.
        if (hasContent) {
          bindViewportListener();
          requestAnimationFrame(() => {
            const wrap = suggestions.closest(".wnt-address-field");
            revealBox(wrap ? wrap.querySelector("input[type=text]") : suggestions, suggestions);
          });
        }
      }

      function refreshSuggestions(query) {
        // Toon meteen de bekende-POI-matches (die hebben geen netwerk nodig),
        // en ververs de Google-suggesties pas na de debounce.
        renderSuggestionList(query);
        clearTimeout(debounceTimer);
        if (!query || query.trim().length < 3 || state.placesUnavailable) {
          lastPlaceSuggestions = [];
          return;
        }
        debounceTimer = setTimeout(async () => {
          const wasUnavailable = state.placesUnavailable;
          lastPlaceSuggestions = await fetchAddressSuggestionsNow(query);
          lastFetchedQuery = query.trim();
          renderSuggestionList(query);
          // state.placesUnavailable kan hier pas ná de aanroep echt vastgesteld
          // worden (zie fetchAddressSuggestionsNow) -- ligt dat anders dan
          // vóór deze aanroep, dan is bijvoorbeeld isFieldConfirmed() net
          // veranderd zonder dat er een nieuwe toetsaanslag was. Zonder deze
          // herberekening zou de werkgebied-waarschuwing dan tot de
          // eerstvolgende toetsaanslag verstopt kunnen blijven staan.
          if (state.placesUnavailable !== wasUnavailable && onFieldChange) onFieldChange();
        }, 350);
      }

      const recognized = el("p", { class: "wnt-recognized", hidden: true });

      function updateRecognized() {
        if (field.poiId) {
          const poi = findPoiById(field.poiId);
          // Alleen een vast tarief noemen als deze locatie er echt vaste tarieven voor heeft
          // (8 november 2026, Hans: bij een ziekenhuis gaf dat verkeerde verwachtingen).
          // Een oudere backend zonder dit veld: tekst zoals voorheen.
          recognized.textContent =
            poi.hasFixedRoutes === false
              ? t(`✓ Herkend als ${poi.name}.`, `✓ Recognised as ${poi.name}.`)
              : t(`✓ Herkend als ${poi.name}. Waar mogelijk rekenen we een vast tarief.`, `✓ Recognised as ${poi.name}. Where possible we charge a fixed rate.`);
          recognized.hidden = false;
        } else if (field.confirmed) {
          recognized.textContent = t("✓ Adres bevestigd.", "✓ Address confirmed.");
          recognized.hidden = false;
        } else {
          recognized.hidden = true;
        }
        updateAddressHints();
      }
      updateRecognized();

      // De geocoding-bevestigingsvraag uit het startdocument ("Bedoelt u
      // Eindhoven Airport? Dan geldt ons vaste tarief en vragen we straks
      // naar uw vluchtnummer.") — getoond zodra resolveAddressZoneAndPoiMatch
      // hierboven een poiMatch teruggeeft voor een adres dat de klant zelf
      // (niet via de naam/snelkeuze) heeft ingevoerd. "Ja" laat dit veld
      // vanaf dan precies werken als een POI-snelkeuze (vaste prijs,
      // vluchtnummer-vraag bij een luchthaven-ophaalrit, enz.); "Nee" laat
      // het gewoon een los adres blijven (met de inmiddels bekende, echte
      // zone, geen komma-gok meer).
      const poiConfirm = el("div", { class: "wnt-poi-confirm", hidden: true });

      function updatePoiConfirm() {
        const match = noPoi ? null : field.poiConfirmPending;
        poiConfirm.innerHTML = "";
        if (!match) {
          poiConfirm.hidden = true;
          return;
        }
        // Zinnen over een vast tarief alleen bij locaties die er echt vaste tarieven voor hebben.
        const fixed = (findPoiById(match.id) || match).hasFixedRoutes !== false;
        const question =
          match.category === "Vliegveld"
            ? fixed
              ? t(
                  `Bedoelt u ${match.name}? Dan geldt ons vaste tarief en vragen we straks naar uw vluchtnummer.`,
                  `Do you mean ${match.name}? Then our fixed rate applies and we will ask for your flight number shortly.`
                )
              : t(
                  `Bedoelt u ${match.name}? Dan vragen we straks naar uw vluchtnummer.`,
                  `Do you mean ${match.name}? Then we will ask for your flight number shortly.`
                )
            : fixed
              ? t(`Bedoelt u ${match.name}? Dan geldt ons vaste tarief.`, `Do you mean ${match.name}? Then our fixed rate applies.`)
              : t(`Bedoelt u ${match.name}?`, `Do you mean ${match.name}?`);
        poiConfirm.appendChild(el("p", { class: "wnt-poi-confirm-question" }, [question]));
        poiConfirm.appendChild(
          el("div", { class: "wnt-poi-confirm-buttons" }, [
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-primary wnt-button-small",
              text: t("Ja, dat klopt", "Yes, that is correct"),
              onclick: () => {
                field.poiId = match.id;
                field.text = match.name;
                field.zone = null;
                field.poiConfirmPending = null;
                field.confirmed = true;
                if (onFieldChange) onFieldChange();
                render();
              },
            }),
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-secondary wnt-button-small",
              text: t("Nee, dit gewone adres", "No, this is a regular address"),
              onclick: () => {
                field.poiConfirmPending = null;
                if (onFieldChange) onFieldChange();
                render();
              },
            }),
          ])
        );
        // 30 november 2026 (To do C): de vraag moet beantwoord worden voordat de klant verder kan;
        // bij "Verder" komt hier de melding te staan.
        const needsAnswer = fieldErrorNode(`${fieldKey}Confirm`);
        poiConfirm.classList.toggle("wnt-poi-confirm-needs-answer", !!needsAnswer);
        if (needsAnswer) poiConfirm.appendChild(needsAnswer);
        // Net verschenen (na het netwerk-rondje van resolve-address): zorg dat de klant hem ziet,
        // ook met toetsenbord of een laag venster.
        if (field.poiConfirmReveal) {
          field.poiConfirmReveal = false;
          bindViewportListener();
          requestAnimationFrame(() => {
            const wrap = poiConfirm.closest(".wnt-address-field");
            revealBox(wrap ? wrap.querySelector("input[type=text]") : poiConfirm, poiConfirm);
          });
        }
        poiConfirm.hidden = false;
      }
      updatePoiConfirm();

      const input = el("input", {
        type: "text",
        value: field.text,
        placeholder: noPoi
          ? t("bijv. Molvense Erven 22, Nuenen", "e.g. Molvense Erven 22, Nuenen")
          : t("bijv. Molvense Erven 22, Nuenen, of Schiphol", "e.g. Molvense Erven 22, Nuenen, or Schiphol"),
        autocomplete: "off",
        ...(fieldErrorMessage(fieldKey) ? { "aria-invalid": "true" } : {}),
        class: fieldErrorMessage(fieldKey) ? "wnt-invalid" : undefined,
        oninput: (e) => {
          const hadPoiId = field.poiId;
          clearFieldError(fieldKey, e.target);
          delete state.addressOffers[fieldKey];
          hideDidYouMean();
          field.text = e.target.value;
          // Nieuwe tekst -> een eventuele oudere zone/bevestigingsvraag is
          // niet meer geldig (zie resolveAddressZoneAndPoiMatch).
          field.zone = null;
          field.poiConfirmPending = null;
          const poiMatch = noPoi ? null : matchPoiByText(field.text);
          if (poiMatch) {
            field.poiId = poiMatch.id;
            field.confirmed = true;
          } else {
            field.poiId = null;
            const exactPlaceMatch = lastPlaceSuggestions.find(
              (s) => s.description.trim().toLowerCase() === field.text.trim().toLowerCase()
            );
            const exactKind = exactPlaceMatch ? placeIncompleteKind(exactPlaceMatch) : null;
            field.confirmed = !!exactPlaceMatch && !exactKind;
            if (exactKind) {
              field.numberNeeded = exactKind;
              field.numberExample = exactKind === "number" ? String(exactPlaceMatch.description || "").split(",")[0].trim() : "";
            }
            if (!field.text.trim()) field.numberNeeded = null;
            if (field.confirmed) resolveAddressZoneAndPoiMatch(field);
          }
          refreshSuggestions(field.text);
          updateRecognized();
          if (onFieldChange) onFieldChange();
          // Hans, 4 oktober 2026: typt een klant het adres van een POI
          // letterlijk exact uit (matchPoiByText hierboven), dan wordt
          // field.poiId meteen gezet -- maar de hierboven gedane updates
          // zijn bewust lokaal (geen volledige render(), om de cursor
          // tijdens gewoon typen niet te laten springen). Daardoor bleef
          // bijvoorbeeld het Vluchtnummer-veld (isAirportPickup(), alleen
          // zichtbaar via een volledige render()) verborgen totdat er
          // toevallig ergens anders iets een render triggerde. Fix:
          // alleen bij een daadwerkelijke overgang (poiId gezet/ontzet),
          // niet bij elke toetsaanslag, alsnog een volledige render().
          if (field.poiId !== hadPoiId) {
            render();
          }
        },
        onfocus: () => refreshSuggestions(field.text),
        onblur: () =>
          setTimeout(() => {
            suggestions.hidden = true;
            offerBestSuggestion();
          }, 150),
      });

      wrapper.appendChild(input);
      wrapper.appendChild(addressHint);
      wrapper.appendChild(addressTip);
      wrapper.appendChild(numberNote);
      wrapper.appendChild(suggestions);
      wrapper.appendChild(recognized);
      wrapper.appendChild(poiConfirm);
      wrapper.appendChild(didYouMean);
      // Na een volledige render (bijvoorbeeld door een foutmelding bij "Volgende") het eerdere
      // voorstel opnieuw tonen, zolang de tekst nog dezelfde is.
      const earlierOffer = state.addressOffers[fieldKey];
      if (earlierOffer && !field.confirmed && String(field.text || "").trim() === earlierOffer.forText) {
        showDidYouMean({ label: earlierOffer.label, poi: earlierOffer.poiId ? findPoiById(earlierOffer.poiId) : null, place: earlierOffer.place || null });
      }
      const addressErrorNode = fieldErrorNode(fieldKey);
      if (addressErrorNode) wrapper.appendChild(addressErrorNode);

      return wrapper;
    }

    // 9 oktober 2026 (Hans): vluchtnummer, landingstijd en de "bagageband"-
    // keuze horen alleen bij een ophaalrit vanaf een luchthaven. Wijzigt de
    // klant het ophaaladres naar iets anders, dan wissen we ze, zodat ze niet
    // blijven staan en bij een latere luchthaven-keuze ineens ongemerkt weer
    // terugkomen. Wordt aan het begin van elke render() aangeroepen: de
    // overgang luchthaven <-> geen luchthaven triggert altijd een render()
    // (zie renderAddressField), dus dit loopt nooit achter.
    function resetAirportOnlyState() {
      // Wissel van de ene luchthaven naar een andere (Hans, 23 oktober 2026):
      // het ingevulde vluchtnummer hoorde bij de eerste luchthaven en mag niet
      // ongemerkt blijven staan. Dan vragen we het opnieuw.
      const originAirportId = isAirportPickup() ? state.origin.poiId : null;
      if (state.flightAirportPoiId && originAirportId && state.flightAirportPoiId !== originAirportId) {
        state.flightNumber = "";
        state.flightInfo = null;
        state.flightManualLanding = "";
        state.flightManualOpen = false;
        delete state.fieldErrors.flightNumber;
      }
      state.flightAirportPoiId = originAirportId;
      // Zelfde voor de terugvlucht: de terugrit start bij de bestemming.
      const returnAirportId = isReturnAirportPickup() ? state.destination.poiId : null;
      if (state.returnFlightAirportPoiId && state.returnFlightAirportPoiId !== returnAirportId) {
        state.returnFlightNumber = "";
        state.returnFlightInfo = null;
        state.returnFlightManualLanding = "";
        state.returnFlightManualOpen = false;
        delete state.fieldErrors.returnFlight;
      }
      state.returnFlightAirportPoiId = returnAirportId;
      if (isAirportPickup()) return;
      state.flightNumber = "";
      state.flightInfo = null;
      state.flightManualLanding = "";
      state.flightManualOpen = false;
      state.airportBaggageAnswer = null;
    }

    // Zet bagage-gerelateerde state terug naar de neutrale standaardwaarde
    // ("geen bagage") -- gebruikt zodra de klant op stap 1 alsnog "Nee"
    // kiest bij "Heeft u bagage die mee moet?", zodat eerder op stap 2
    // ingevulde aantallen niet blijven meetellen in de prijs-/bagagecheck
    // (zie de toelichting bij de onchange-handler hieronder).
    function resetBaggageSelections() {
      state.baggageCounts = {};
      state.specialBaggageId = "geen";
      state.airportBaggageAnswer = null;
    }

    function renderRideStep() {
      const container = el("div", { class: "wnt-step" });
      container.appendChild(el("h2", { text: t("Uw rit", "Your trip") }));

      // Werkgebied-waarschuwing: direct bijgewerkt (geen render()) zodra één
      // van beide adresvelden verandert, zodat typen niet de focus/cursor
      // verliest -- zelfde principe als updateRecognized() hierboven. Ligt
      // onder de adresvelden, dus meteen zichtbaar op dit eerste scherm
      // (Hans, 19 augustus 2026: "ik denk dat we mensen meteen moeten
      // informeren in het eerste scherm").
      const serviceAreaWarning = el("p", { class: "wnt-warning", hidden: true });
      function updateServiceAreaWarning() {
        // Pas tonen zodra BEIDE adressen bevestigd zijn (niet alleen
        // "niet leeg") -- anders verscheen de waarschuwing al na een paar
        // getypte letters van de bestemming, terwijl de ophaallocatie (bv.
        // Eindhoven Airport) prima binnen het werkgebied ligt (Hans, 20
        // augustus 2026: "dat lijkt mij te vroeg en voor onrust zorgen").
        // isFieldConfirmed() is dezelfde toets die ook de "Verder"-knop al
        // gebruikt, dus dit blijft consistent met wanneer een adres als
        // "af" geldt.
        const bothFilled = state.origin.text.trim() && state.destination.text.trim();
        const bothConfirmed = isFieldConfirmed(state.origin) && isFieldConfirmed(state.destination);
        if (bothFilled && bothConfirmed && !isRideWithinServiceArea()) {
          serviceAreaWarning.textContent = t(
            "Let op: deze rit lijkt buiten ons werkgebied te vallen. Online boeken is dan helaas niet mogelijk — neem telefonisch contact met ons op, dan maken we samen een offerte.",
            "Please note: this trip seems to be outside our service area. Unfortunately, online booking is then not possible — please call us and we will prepare a quote together."
          );
          serviceAreaWarning.hidden = false;
        } else {
          serviceAreaWarning.hidden = true;
        }
      }
      updateServiceAreaWarning();

      // Retourrit (12 oktober 2026): toont/verbergt het vluchtnummer van de
      // terugvlucht en de tekst "van ... naar ..." zodra een adres verandert,
      // zonder het hele scherm opnieuw te tekenen (zelfde reden als hierboven:
      // typen mag de focus niet verliezen).
      let updateReturnBlock = () => {};
      const onAddressChange = () => {
        updateServiceAreaWarning();
        updateReturnBlock();
      };
      container.appendChild(renderAddressField(t("Ophaaladres", "Pickup address"), "origin", onAddressChange));
      // Tussenstop (5 november 2026): het veld verschijnt pas als de klant kiest voor "Tussenstop toevoegen".
      if (stopoverEnabled() && state.stopOpen) container.appendChild(renderStopBlock("outbound", onAddressChange));
      container.appendChild(renderAddressField(t("Bestemming", "Destination"), "destination", onAddressChange));
      if (stopoverEnabled() && !state.stopOpen) container.appendChild(renderStopToggle("outbound"));
      container.appendChild(serviceAreaWarning);

      refreshSpoedOffered();
      if (spoedActive()) container.appendChild(renderSpoedPanel());
      const dateWrapper = el("div", { class: "wnt-field", hidden: spoedActive() ? "" : undefined });
      dateWrapper.appendChild(el("label", { text: t("Ophaaldatum en -tijd", "Pickup date and time") }));
      dateWrapper.appendChild(
        renderDateTimePicker({
          key: "outbound",
          value: getEffectiveDateTime(),
          minDate: new Date(Date.now() + getMinimumLeadMinutes() * 60 * 1000),
          extraDisabled: (slot) => nightBlocked(slot),
          legend: t(
            "Grijze tijden kunt u niet online boeken (te kort van tevoren of in de nacht). Wilt u toch dan rijden? Neem dan telefonisch contact met ons op.",
            "Greyed-out times cannot be booked online (too short notice or at night). Want to travel then anyway? Please call us."
          ),
          ariaLabel: t("Ophaaldatum en -tijd", "Pickup date and time"),
          invalid: invalidAttrs("dateTime"),
          onPick: (picked) => {
            state.dateTime = picked;
            state.timeSteps = [];
            state.dateTimeTouched = true;
            // Te kort van tevoren? Meteen melden; anders een eerdere melding weghalen.
            delete state.fieldErrors.dateTime;
            if (outboundProblem()) state.fieldErrors.dateTime = { message: outboundProblem(), check: () => !!outboundProblem() };
            // Ligt de al gekozen terugrit nu vóór de heenrit? Dan meteen melden.
            syncReturnOrderError(null);
            render();
            // Andere ophaaldag: de vluchtopzoeking geldt per datum.
            if (isAirportPickup() && state.flightNumber.trim()) lookupFlightInfo();
          },
        })
      );
      const dateErrorNode = fieldErrorNode("dateTime");
      if (dateErrorNode) dateWrapper.appendChild(dateErrorNode);
      const dateZoneNote = timezoneNote(getEffectiveDateTime());
      if (dateZoneNote) dateWrapper.appendChild(dateZoneNote);
      // 10 oktober 2026 (Hans, om ruimte te besparen): compacte regel met een
      // ⓘ-knop die de uitleg over de 24 uur inline openklapt (geen pop-up:
      // werkt ook in een iframe/mobiel zonder extra "ok"-knop).
      dateWrapper.appendChild(
        el("p", { class: "wnt-hint wnt-moment-line" }, [
          t("Gekozen moment: ", "Chosen time: "),
          // Dag+datum/tijd extra opvallend (vet en groter) gemaakt, zodat
          // het meteen opvalt als het formulier de datum automatisch heeft
          // doorgezet (Hans, 20 augustus 2026: "zou daar de dag en de datum
          // vet en groter kunnen worden weergegeven zodat het beter
          // opvalt").
          el("strong", { class: "wnt-chosen-moment", text: formatDateTime(getEffectiveDateTime()) }),
          " ",
          el("button", {
            type: "button",
            class: "wnt-info-button",
            text: "ⓘ",
            title: t("Uitleg over het gekozen moment", "Explanation of the chosen time"),
            "aria-label": t("Uitleg over het gekozen moment", "Explanation of the chosen time"),
            "aria-expanded": state.dateInfoOpen ? "true" : "false",
            onclick: () => {
              state.dateInfoOpen = !state.dateInfoOpen;
              render();
            },
          }),
        ])
      );
      if (state.dateInfoOpen) {
        dateWrapper.appendChild(
          el("p", { class: "wnt-hint wnt-info-text" }, [
            t(
              "We gaan standaard uit van minimaal 24 uur van tevoren boeken voor de scherpste prijs — pas gerust aan als u eerder wilt vertrekken.",
              "By default we assume you book at least 24 hours in advance for the best price — feel free to change it if you want to leave earlier."
            ),
          ])
        );
      }
      if (!spoedActive()) {
        container.appendChild(dateWrapper);
        if (state.spoed.offered) container.appendChild(renderSpoedEntry());
      }

      // 6 oktober 2026 (Hans): het Vluchtnummer-veld staat bewust NA de
      // datum/tijd-keuze (de opzoeking gebruikt de ophaaldatum).
      // Vluchtnummer (Hans, 2 oktober 2026): verschijnt zodra de
      // OPHAALLOCATIE een luchthaven is (isAirportPickup, zelfde regel als
      // de bagageband-vraag in renderBaggageStep) -- dus alleen bij een
      // aankomende passagier die wordt opgehaald, niet bij een rit NAAR de
      // luchthaven. Bewust hier op stap 1 (niet in de bagage-stap): bij
      // "Heeft u bagage die mee moet?" -> "Nee" wordt de bagage-stap
      // overgeslagen (zie de knop hieronder), en het vluchtnummer is dan nog
      // steeds nodig.
      if (isAirportPickup()) {
        const flightWrapper = el("div", { class: "wnt-field" });
        flightWrapper.appendChild(el("label", { text: t("Vluchtnummer", "Flight number") }));
        flightWrapper.appendChild(
          el("input", {
            type: "text",
            value: state.flightNumber,
            placeholder: t("bijv. KL1234 of KL 1234", "e.g. KL1234 or KL 1234"),
            ...invalidAttrs("flightNumber"),
            oninput: (e) => {
              state.flightNumber = e.target.value;
              clearFieldError("flightNumber", e.target);
            },
            // Pas bij verlaten van het veld opzoeken (niet bij elke
            // toetsaanslag: bespaart aanroepen en laat de cursor met rust).
            onchange: () => {
              scheduleFlightRefresh(() => lookupFlightInfo());
            },
          })
        );
        flightWrapper.appendChild(
          el("p", { class: "wnt-hint" }, [
            t("Zo kunnen we de vlucht volgen en op tijd klaarstaan, ook bij vertraging.", "This way we can follow the flight and be ready on time, even if it is delayed."),
          ])
        );
        const flightInfoNode = renderFlightInfo();
        if (flightInfoNode) flightWrapper.appendChild(flightInfoNode);
        const manualLandingNode = renderManualLanding();
        if (manualLandingNode) flightWrapper.appendChild(manualLandingNode);
        const flightErrorNode = fieldErrorNode("flightNumber");
        if (flightErrorNode) flightWrapper.appendChild(flightErrorNode);
        container.appendChild(flightWrapper);
      }

      // ---- Retourrit in dezelfde boeking (12 oktober 2026) ----
      // Eén keer betalen voor heen- en terugrit. De terugrit gebruikt de
      // omgekeerde adressen, dezelfde passagiers, bagage en voertuigcategorie;
      // wie iets anders wil (andere bagage of route) boekt twee losse ritten.
      const returnBox = el("div", { class: "wnt-field wnt-roundtrip" + (state.roundTrip ? " wnt-roundtrip-open" : "") });
      returnBox.appendChild(
        el("label", { class: "wnt-radio-label", for: "wnt-round-trip" }, [
          el("input", {
            type: "checkbox",
            id: "wnt-round-trip",
            checked: state.roundTrip ? "" : undefined,
            onchange: (e) => {
              state.roundTrip = e.target.checked;
              if (!state.roundTrip) {
                state.returnDateTime = null;
                state.returnFlightNumber = "";
                state.returnFlightInfo = null;
                state.returnFlightManualLanding = "";
                state.returnFlightManualOpen = false;
                state.returnTimeSteps = [];
                state.returnStopOpen = false;
                state.returnStop = emptyStopField();
                state.returnStopDeclined = false;
                state.returnSwapped = false;
                delete state.fieldErrors.returnStop;
              }
              render();
            },
          }),
          t(" Ook een retourrit boeken", " Also book a return trip"),
        ])
      );
      if (state.roundTrip) {
        const returnRoute = el("p", { class: "wnt-hint" });
        const returnFlightBox = el("div", { class: "wnt-field", hidden: !isReturnAirportPickup() });
        updateReturnBlock = () => {
          returnRoute.textContent = t(
            `Terugrit: van ${state.destination.text.trim() || "de bestemming"} naar ${state.origin.text.trim() || "het ophaaladres"}, met dezelfde reizigers, bagage en voertuigcategorie. Iets anders nodig? Boek dan twee losse ritten.`,
            `Return trip: from ${state.destination.text.trim() || "the destination"} to ${state.origin.text.trim() || "the pickup address"}, with the same travellers, luggage and vehicle category. Need something different? Then book two separate trips.`
          );
          returnFlightBox.hidden = !isReturnAirportPickup();
        };
        updateReturnBlock();
        returnBox.appendChild(returnRoute);

        const returnDateField = el("div", { class: "wnt-field" });
        returnDateField.appendChild(el("label", { text: t("Datum en tijd terugrit", "Date and time of return trip") }));
        const returnPicker = renderDateTimePicker({
          key: "return",
          value: state.returnDateTime,
          // De terugrit moet na de heenrit liggen (zelfde regel als returnBeforeOutbound).
          minDate: new Date(getEffectiveDateTime().getTime() + 1),
          extraDisabled: (slot) => nightBlocked(slot),
          legend: t("Grijze tijden liggen niet na de heenrit (of zijn 's nachts niet online te boeken).", "Greyed-out times are not after the outbound trip (or cannot be booked online at night)."),
          ariaLabel: t("Datum en tijd terugrit", "Date and time of return trip"),
          invalid: invalidAttrs("returnDateTime"),
          onPick: (picked) => {
            state.returnDateTime = picked;
            state.returnTimeSteps = [];
            syncReturnOrderError(returnPicker.fieldNode);
            returnDateHint.textContent = t(`Gekozen: ${formatDateTime(state.returnDateTime)}`, `Chosen: ${formatDateTime(state.returnDateTime)}`);
            // Andere terugritdag/-tijd: de vluchtopzoeking en de landingscontrole
            // gelden per datum en ophaaltijd.
            // Staat de kiezer nog open (een uur kiezen zet al een tijd, 20 december 2026), dan wachten we met
            // het opnieuw tekenen tot hij dicht is, anders verdwijnt het vakje waar de klant net op tikt.
            const refreshAfterPick = () => {
              if (state.picker) {
                scheduleFlightRefresh(refreshAfterPick);
                return;
              }
              render();
              if (isReturnAirportPickup() && state.returnFlightNumber.trim()) lookupFlightInfo("return");
            };
            scheduleFlightRefresh(refreshAfterPick);
          },
        });
        returnDateField.appendChild(returnPicker);
        const returnDateHint = el("p", {
          class: "wnt-hint",
          text: state.returnDateTime
            ? t(`Gekozen: ${formatDateTime(state.returnDateTime)}`, `Chosen: ${formatDateTime(state.returnDateTime)}`)
            : t(
                "Kies een vaste datum en tijd. Weet u dat nog niet? Boek de terugrit dan later als losse rit.",
                "Choose a fixed date and time. Don't know yet? Then book the return trip later as a separate trip."
              ),
        });
        returnDateField.appendChild(returnDateHint);
        const returnZoneNote = timezoneNote(state.returnDateTime || getEffectiveDateTime());
        if (returnZoneNote) returnDateField.appendChild(returnZoneNote);
        const returnDateErrorNode = fieldErrorNode("returnDateTime");
        if (returnDateErrorNode) returnDateField.appendChild(returnDateErrorNode);
        returnBox.appendChild(returnDateField);
        const returnStopNode = renderReturnStopBlock(updateReturnBlock);
        if (returnStopNode) returnBox.appendChild(returnStopNode);

        returnFlightBox.appendChild(el("label", { text: t("Vluchtnummer terugvlucht", "Flight number of return flight") }));
        returnFlightBox.appendChild(
          el("input", {
            type: "text",
            id: "wnt-return-flight",
            value: state.returnFlightNumber,
            placeholder: t("bijv. KL1234 of KL 1234", "e.g. KL1234 or KL 1234"),
            ...invalidAttrs("returnFlight"),
            oninput: (e) => {
              state.returnFlightNumber = e.target.value;
              clearFieldError("returnFlight", e.target);
            },
            // Pas bij verlaten van het veld opzoeken (zoals bij de heenrit).
            onchange: () => {
              scheduleFlightRefresh(() => lookupFlightInfo("return"));
            },
          })
        );
        returnFlightBox.appendChild(
          el("p", { class: "wnt-hint", text: t("De terugrit begint op de luchthaven. Zo kunnen we de vlucht volgen en op tijd klaarstaan, ook bij vertraging.", "The return trip starts at the airport. This way we can follow the flight and be ready on time, even if it is delayed.") })
        );
        const returnFlightInfoNode = renderFlightInfo("return");
        if (returnFlightInfoNode) returnFlightBox.appendChild(returnFlightInfoNode);
        const returnManualLandingNode = renderManualLanding("return");
        if (returnManualLandingNode) returnFlightBox.appendChild(returnManualLandingNode);
        const returnFlightErrorNode = fieldErrorNode("returnFlight");
        if (returnFlightErrorNode) returnFlightBox.appendChild(returnFlightErrorNode);
        returnBox.appendChild(returnFlightBox);
      }
      if (!spoedActive()) container.appendChild(returnBox);

      const passengersRow = el("div", { class: "wnt-row wnt-passengers-row" });
      passengersRow.appendChild(renderStepperField(t("Aantal volwassenen", "Number of adults"), state.passengerCount, 1, 8, (v) => (state.passengerCount = v)));
      passengersRow.appendChild(renderStepperField(t("Aantal kinderen", "Number of children"), state.childCount, 0, 8, (v) => (state.childCount = v)));
      container.appendChild(passengersRow);

      // Zitverhoger (18 oktober 2026): alleen als er kinderen bij de rit zijn.
      const seatMax = maxChildSeats();
      if (seatMax > 0) {
        const seatConfig = childSeatConfig();
        state.childSeatCount = Math.min(state.childSeatCount, seatMax);
        const seatWrapper = el("div", { class: "wnt-field" });
        seatWrapper.appendChild(el("label", { for: "wnt-child-seats", text: t("Zitverhoger voor kinderen", "Booster seat for children") }));
        const seatSelect = el("select", {
          id: "wnt-child-seats",
          onchange: (e) => {
            state.childSeatCount = Number(e.target.value) || 0;
          },
        });
        for (let n = 0; n <= seatMax; n += 1) {
          const optionLabel =
            n === 0
              ? t("Geen zitverhoger", "No booster seat")
              : n === 1
                ? t(`1 zitverhoger (+${euro(seatConfig.priceEuro)})`, `1 booster seat (+${euro(seatConfig.priceEuro)})`)
                : t(`${n} zitverhogers (+${euro(seatConfig.priceEuro * n)})`, `${n} booster seats (+${euro(seatConfig.priceEuro * n)})`);
          seatSelect.appendChild(el("option", { value: String(n), selected: n === state.childSeatCount ? "" : undefined }, [optionLabel]));
        }
        seatWrapper.appendChild(seatSelect);
        seatWrapper.appendChild(
          el("p", {
            class: "wnt-hint",
            text: t(
              `Voor het comfort en de veiligheid van uw kinderen. ${euro(seatConfig.priceEuro)} per zitverhoger, maximaal ${seatConfig.maxCount} per rit.`,
              `For the comfort and safety of your children. ${euro(seatConfig.priceEuro)} per booster seat, maximum ${seatConfig.maxCount} per trip.`
            ),
          })
        );
        container.appendChild(seatWrapper);
      } else {
        state.childSeatCount = 0;
      }

      // "Heeft u bagage?" (Hans, 19 augustus 2026, na zijn eigen eerste test
      // met de widget): zo hoeven klanten zonder bagage niet eerst door de
      // hele bagage-stap heen, met alles op "0 stuks"/"geen" -- die stap
      // wordt dan gewoon overgeslagen (zie de knop hieronder). Standaard op
      // "Ja" (dus standaard nog steeds de bagage-stap tonen, zoals nu al),
      // zodat er niets verandert totdat de klant hier bewust "Nee" kiest.
      const baggageQuestionWrapper = el("div", { class: "wnt-field" });
      baggageQuestionWrapper.appendChild(el("label", { text: t("Heeft u bagage die mee moet?", "Do you have luggage that needs to come along?") }));
      const baggageSegments = el("div", { class: "wnt-segmented" });
      [
        { value: true, label: t("Ja", "Yes") },
        { value: false, label: t("Nee", "No") },
      ].forEach((opt) => {
        const radioId = `wnt-has-baggage-${opt.value}`;
        baggageSegments.appendChild(
          el("label", { class: "wnt-segment" + (state.hasBaggage === opt.value ? " wnt-segment-active" : ""), for: radioId }, [
            el("input", {
              type: "radio",
              id: radioId,
              name: "wnt-has-baggage",
              checked: state.hasBaggage === opt.value ? "" : undefined,
              onchange: () => {
                state.hasBaggage = opt.value;
                // Bug (Hans, 2 september 2026): vult iemand eerst bagage
                // in bij stap 2, gaat daarna terug naar stap 1 en kiest hier
                // alsnog "Nee", dan bleven baggageCounts/specialBaggageId
                // van de eerdere invoer gewoon staan -- de bagage-stap
                // wordt dan wel overgeslagen, maar de oude aantallen werden
                // nog steeds meegestuurd naar de prijs-/bagagecheck, met
                // als gevolg dat er onterecht voertuigen als "niet
                // beschikbaar" werden getoond terwijl de klant net had
                // aangegeven geen bagage mee te nemen. "Nee" moet dus altijd
                // ook echt terug naar de neutrale standaardwaarde, niet
                // alleen de stap overslaan.
                if (state.hasBaggage === false) {
                  resetBaggageSelections();
                }
                // Wél opnieuw renderen (in tegenstelling tot bij het typen
                // in een tekstveld): dit is een discrete klik, geen
                // doorlopende invoer, en de knoptekst hieronder ("Verder
                // naar bagage" vs. "Bekijk prijzen") hangt hiervan af.
                render();
              },
            }),
            opt.label,
          ])
        );
      });
      baggageQuestionWrapper.appendChild(baggageSegments);
      container.appendChild(baggageQuestionWrapper);

      container.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-primary",
          text: state.hasBaggage === false ? (state.submitting ? t("Bezig…", "Please wait…") : t("Bekijk prijzen", "View prices")) : t("Verder naar bagage", "Continue to luggage"),
          disabled: state.submitting ? "" : undefined,
          onclick: async () => {
            // Loopt de controle van een gekozen adres nog (resolve-address)? Wacht dan even, maximaal 5
            // seconden, zodat de vraag "Bedoelt u ...?" er zeker is voordat we verder gaan.
            const waiting = [state.origin, state.destination].filter((f) => f.confirmed && f.resolving).map((f) => f.resolving);
            if (waiting.length) {
              if (state.verifyingRide) return; // tweede tik tijdens het wachten: negeren
              state.verifyingRide = true;
              try {
                await Promise.race([Promise.allSettled(waiting), new Promise((resolve) => setTimeout(resolve, 5000))]);
              } finally {
                state.verifyingRide = false;
              }
            }
            // Alle problemen tegelijk tonen, elk bij het eigen veld (14 oktober 2026).
            const errors = [];
            if (!state.origin.text.trim()) {
              errors.push(["origin", t("Vul het ophaaladres in.", "Please enter the pickup address.")]);
            } else if (!isFieldConfirmed(state.origin)) {
              // Zie isFieldConfirmed hierboven: een adres moet uit de
              // voorgestelde lijst gekozen zijn (of exact overeenkomen), zodat
              // we zeker weten dat het een geldig, door Google herkend adres is.
              errors.push(["origin", numberErrorFor(state.origin) || t("Dit adres herkennen we niet. Typ het opnieuw en kies een adres uit de lijst die verschijnt.", "We do not recognise this address. Type it again and choose an address from the list that appears.")]);
            }
            if (!state.destination.text.trim()) {
              errors.push(["destination", t("Vul de bestemming in.", "Please enter the destination.")]);
            } else if (!isFieldConfirmed(state.destination)) {
              errors.push(["destination", numberErrorFor(state.destination) || t("Deze bestemming herkennen we niet. Typ hem opnieuw en kies een adres uit de lijst die verschijnt.", "We do not recognise this destination. Type it again and choose an address from the list that appears.")]);
            }
            // 30 november 2026 (To do C): de vraag "Bedoelt u ...?" bij het ophaal- of bestemmingsadres moet
            // beantwoord zijn (Ja of Nee). Anders ging een klant zonder het te merken door met een gewoon adres
            // en kreeg hij de meterprijs in plaats van het vaste tarief.
            [["origin", state.origin], ["destination", state.destination]].forEach(([key, f]) => {
              if (f.poiConfirmPending && !f.poiId) {
                errors.push([
                  `${key}Confirm`,
                  t("Beantwoord eerst deze vraag: kies Ja of Nee.", "Please answer this question first: choose Yes or No."),
                  () => !!f.poiConfirmPending && !f.poiId,
                ]);
              }
            });
            // Tussenstop (5 november 2026): een geopende tussenstop moet een herkend adres hebben.
            // De vraag "ook op de terugrit?" moet beantwoord zijn, anders blijft de stop stilzwijgend weg.
            if (stopoverEnabled() && state.roundTrip && stopActive() && !state.returnStopOpen && !state.returnStopDeclined) {
              errors.push([
                "returnStop",
                t("Kies of de terugrit ook een tussenstop heeft: Ja of Nee.", "Please choose whether the return trip also has a stopover: Yes or No."),
                () => stopoverEnabled() && state.roundTrip && stopActive() && !state.returnStopOpen && !state.returnStopDeclined,
              ]);
            }
            [["stop", stopoverEnabled() && state.stopOpen, state.stop], ["returnStop", stopoverEnabled() && state.roundTrip && state.returnStopOpen, state.returnStop]].forEach(([key, open, field]) => {
              if (!open) return;
              if (!field.text.trim()) {
                errors.push([key, t("Vul het adres van de tussenstop in, of verwijder de tussenstop.", "Enter the address of the stopover, or remove the stopover.")]);
              } else if (!isFieldConfirmed(field)) {
                errors.push([key, numberErrorFor(field) || t("Dit adres herkennen we niet. Typ het opnieuw en kies een adres uit de lijst die verschijnt.", "We do not recognise this address. Type it again and choose an address from the list that appears.")]);
              }
            });
            // Vluchtnummer verplicht bij een luchthaven-ophaalrit (Hans, 2
            // oktober 2026, expliciete keuze: "Verplicht veld" i.p.v. optioneel).
            if (isAirportPickup() && !state.flightNumber.trim()) {
              errors.push(["flightNumber", t("Vul uw vluchtnummer in, zodat we de vlucht kunnen volgen en op tijd voor u klaarstaan.", "Please enter your flight number, so we can follow the flight and be ready on time for you.")]);
            } else {
              // Ophaaltijd vóór de landing: eerst aanpassen (rode knop) voordat
              // de klant verder kan.
              const conflictLanding = landingAfterPickup();
              if (conflictLanding) {
                errors.push([
                  "flightNumber",
                  t(
                    `Uw vlucht landt om ${formatClock(conflictLanding.toISOString())}, na uw gekozen ophaaltijd. Gebruik de rode knop "Ophaaltijd aanpassen aan de landing" of kies zelf een later tijdstip.`,
                    `Your flight lands at ${formatClock(conflictLanding.toISOString())}, after your chosen pickup time. Use the red button "Adjust pickup time to the landing" or choose a later time yourself.`
                  ),
                  () => !!landingAfterPickup(),
                ]);
              }
            }
            if (outboundProblem()) {
              errors.push(["dateTime", outboundProblem(), () => !!outboundProblem()]);
            }
            // Retourrit (12 oktober 2026): vaste datum en tijd verplicht, later dan
            // de heenrit, en bij een terugrit vanaf een luchthaven het vluchtnummer.
            if (state.roundTrip) {
              if (!state.returnDateTime) {
                errors.push(["returnDateTime", t("Kies de datum en tijd van de terugrit, of haal het vinkje bij \"Ook een retourrit boeken\" weg.", "Choose the date and time of the return trip, or untick \"Also book a return trip\".")]);
              } else if (state.returnDateTime.getTime() <= getEffectiveDateTime().getTime()) {
                errors.push(["returnDateTime", t("De terugrit moet later zijn dan de heenrit. Controleer de datum en tijd van de terugrit.", "The return trip must be later than the outbound trip. Please check the date and time of the return trip.")]);
              }
              if (state.returnDateTime && nightBlocked(state.returnDateTime) && !errors.some((e) => e[0] === "returnDateTime")) {
                errors.push(["returnDateTime", nightBlockMessage()]);
              }
              if (isReturnAirportPickup() && !state.returnFlightNumber.trim()) {
                errors.push(["returnFlight", t("Vul het vluchtnummer van uw terugvlucht in, zodat we de vlucht kunnen volgen en op tijd voor u klaarstaan.", "Please enter the flight number of your return flight, so we can follow the flight and be ready on time for you.")]);
              } else {
                const returnConflictLanding = landingAfterPickup("return");
                if (returnConflictLanding) {
                  errors.push([
                    "returnFlight",
                    t(
                      `Uw terugvlucht landt om ${formatClock(returnConflictLanding.toISOString())}, na de gekozen ophaaltijd van de terugrit. Gebruik de rode knop "Ophaaltijd aanpassen aan de landing" of kies zelf een later tijdstip.`,
                      `Your return flight lands at ${formatClock(returnConflictLanding.toISOString())}, after the chosen pickup time of the return trip. Use the red button "Adjust pickup time to the landing" or choose a later time yourself.`
                    ),
                    () => !!landingAfterPickup("return"),
                  ]);
                }
              }
            }
            if (!showFieldErrors(errors)) return;
            // Spoedrit: pas verder als er nu een taxi in de buurt is (bij twijfel nee).
            if (spoedActive() && state.spoed.check !== "ok") {
              if (state.spoed.check !== "busy" && state.spoed.check !== "nee") runSpoedCheck();
              return;
            }
            state.fieldErrors = {};
            if (state.hasBaggage === false) {
              // Geen bagage-stap nodig. Extra zekerheid (naast de reset in
              // de onchange-handler hierboven, zie resetBaggageSelections):
              // ook hier nog eens expliciet terugzetten voor het geval
              // baggageCounts/specialBaggageId via een ander pad toch nog
              // een oude waarde zouden hebben -- zo kan er nooit meer
              // eerder ingevulde bagage worden meegeteld terwijl de klant
              // hier "Nee" heeft gekozen. Bij een luchthavenrit is "geen
              // bagage" ook meteen het antwoord op de bagageband-vraag (zie
              // renderBaggageStep) -- die stap wordt hier overgeslagen, dus
              // die vullen we hier vast zelf in, in plaats van de chauffeur
              // zonder enig antwoord te laten.
              resetBaggageSelections();
              if (isAirportPickup() && !state.airportBaggageAnswer) {
                state.airportBaggageAnswer = "handbagage";
              }
              fetchPrice();
              return;
            }
            state.step = "baggage";
            render();
          },
        })
      );

      return container;
    }

    // "ca. 85 × 55 × 35 cm" of null als er geen (volledige) afmetingen zijn.
    function dimensionsLabel(type) {
      const d = type && type.dimensionsCm;
      if (!d || !(d.l > 0) || !(d.w > 0) || !(d.h > 0)) return null;
      return `${t("ca.", "approx.")} ${d.l} × ${d.w} × ${d.h} cm`;
    }

    function renderStepperField(labelText, value, min, max, onChange, extraText) {
      const wrapper = el("div", { class: "wnt-field wnt-stepper" });
      wrapper.appendChild(
        el("label", {}, extraText ? [labelText, " ", el("span", { class: "wnt-dimensions", text: `(${extraText})` })] : [labelText])
      );
      const valueLabel = el("span", { class: "wnt-stepper-value", text: String(value) });
      wrapper.appendChild(
        el("div", { class: "wnt-stepper-controls" }, [
          el("button", {
            type: "button",
            class: "wnt-stepper-button",
            text: "−",
            onclick: () => {
              if (value > min) {
                onChange(value - 1);
                render();
              }
            },
          }),
          valueLabel,
          el("button", {
            type: "button",
            class: "wnt-stepper-button",
            text: "+",
            onclick: () => {
              if (value < max) {
                onChange(value + 1);
                render();
              }
            },
          }),
        ])
      );
      return wrapper;
    }

    function renderBaggageStep() {
      const container = el("div", { class: "wnt-step" });
      container.appendChild(el("h2", { text: t("Bagage", "Luggage") }));
      // 9 oktober 2026 (Hans): afmetingen (l x b x h in cm) bij het bagagetype,
      // zodat de klant weet welke koffermaat erbij hoort. Alleen als ze in
      // /admin zijn ingevuld (bv. niet bij een rug-/handtas).
      const types = state.config.baggageTypes || [];
      const showDimensions = types.some((t) => dimensionsLabel(t));
      container.appendChild(
        el("p", { class: "wnt-hint" }, [
          t("Zo weten we zeker dat we met een voertuig komen waar alle bagage in past.", "This way we can be sure we arrive with a vehicle that fits all your luggage.") +
            (showDimensions ? t(" Afmetingen zijn lengte × breedte × hoogte, bij benadering.", " Dimensions are length × width × height, approximately.") : ""),
        ])
      );

      types.forEach((type) => {
        container.appendChild(
          renderStepperField(
            label(type.name),
            state.baggageCounts[type.id] || 0,
            0,
            10,
            (v) => {
              state.baggageCounts[type.id] = v;
            },
            dimensionsLabel(type)
          )
        );
      });

      const specialWrapper = el("div", { class: "wnt-field" });
      specialWrapper.appendChild(el("label", { text: t("Bijzondere bagage", "Special luggage") }));
      const select = el("select", {
        onchange: (e) => {
          state.specialBaggageId = e.target.value;
          // Volledige render, zodat de vraag "Bij aankomst op de luchthaven"
          // (zie shouldAskAirportBaggageQuestion) meteen verdwijnt/verschijnt
          // zodra bijzondere bagage wordt gekozen of weer op "geen" gezet.
          render();
        },
      });
      (state.config.specialBaggageOptions || []).forEach((option) => {
        const priceLabel = option.free ? t("gratis", "free") : `+${euro(option.surchargeEuro)}`;
        select.appendChild(
          el("option", { value: option.id, selected: option.id === state.specialBaggageId ? "" : undefined }, [
            `${label(option.name)} (${priceLabel})`,
          ])
        );
      });
      specialWrapper.appendChild(select);
      container.appendChild(specialWrapper);

      if (shouldAskAirportBaggageQuestion()) {
        const airportWrapper = el("div", { class: "wnt-field" });
        airportWrapper.appendChild(el("label", { text: t("Bij aankomst op de luchthaven", "On arrival at the airport") }));
        const options = [
          { value: "ruimbagage", label: t("Ik moet bagage van de bagageband ophalen", "I need to collect luggage from the baggage belt") },
          { value: "handbagage", label: t("Ik heb alleen handbagage bij me", "I only have hand luggage with me") },
        ];
        options.forEach((opt) => {
          const radioId = `wnt-airport-${opt.value}`;
          const label = el("label", { class: "wnt-radio-label", for: radioId }, [
            el("input", {
              type: "radio",
              id: radioId,
              name: "wnt-airport-baggage",
              checked: state.airportBaggageAnswer === opt.value ? "" : undefined,
              onchange: () => {
                state.airportBaggageAnswer = opt.value;
                clearFieldError("airportBaggage");
              },
            }),
            " " + opt.label,
          ]);
          airportWrapper.appendChild(label);
        });
        airportWrapper.appendChild(
          el("p", { class: "wnt-hint" }, [t("Zo kunnen we beter inschatten hoe laat u daadwerkelijk buiten staat.", "This helps us estimate better when you will actually be waiting outside.")])
        );
        const airportErrorNode = fieldErrorNode("airportBaggage");
        if (airportErrorNode) airportWrapper.appendChild(airportErrorNode);
        container.appendChild(airportWrapper);
      }

      if (state.priceError) {
        container.appendChild(el("p", { class: "wnt-error" }, [String(state.priceError)]));
      }

      const buttonRow = el("div", { class: "wnt-row wnt-button-row" });
      buttonRow.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary",
          text: t("Vorige", "Back"),
          onclick: () => {
            state.step = "ride";
            render();
          },
        })
      );
      buttonRow.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-primary",
          text: state.submitting ? t("Bezig…", "Please wait…") : t("Bekijk prijzen", "View prices"),
          disabled: state.submitting ? "" : undefined,
          onclick: () => {
            // Bug (Hans, 2 september 2026): de vraag "Bij aankomst op de
            // luchthaven" werd wel getoond zolang er nog geen grote
            // ruimbagage was opgegeven (zie shouldAskAirportBaggageQuestion
            // hierboven -- bewust ook zichtbaar bij alleen handbagage,
            // want dat is precies het twijfelgeval), maar was niet
            // verplicht: de klant kon zonder antwoord gewoon doorklikken
            // naar de prijzen. Net als bij de adresvelden op stap 1
            // (isFieldConfirmed hierboven) blokkeren we nu het doorgaan
            // zolang deze vraag zichtbaar is én nog onbeantwoord.
            if (shouldAskAirportBaggageQuestion() && !state.airportBaggageAnswer) {
              showFieldErrors([
                ["airportBaggage", t("Kies hier uw antwoord, zodat we uw wachttijd na aankomst goed kunnen inschatten.", "Please choose your answer here, so we can estimate your waiting time after arrival.")],
              ]);
              return;
            }
            fetchPrice();
          },
        })
      );
      container.appendChild(buttonRow);

      return container;
    }

    // Generieke auto-icoon (inline SVG) als er voor een voertuigcategorie
    // nog geen `imageUrl` is ingesteld in het beheerscherm (19 augustus
    // 2026, naar aanleiding van Hans' derde testronde: "een afbeelding of
    // icoon van het type voertuig"). Zo staat er nooit een kapot
    // afbeeldingsicoontje op de voertuigkaart.
    const GENERIC_VEHICLE_ICON_SVG =
      '<svg viewBox="0 0 24 24" width="48" height="48" fill="none" stroke="currentColor" stroke-width="1.5" ' +
      'stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 11l1.5-4.5A2 2 0 0 1 8.4 5h7.2a2 2 0 0 1 1.9 1.5L19 11" />' +
      '<rect x="3" y="11" width="18" height="6" rx="2" /><circle cx="7.5" cy="17.5" r="1.5" /><circle cx="16.5" cy="17.5" r="1.5" /></svg>';

    function renderVehicleImage(vehicle) {
      if (vehicle.imageUrl) {
        return el("img", {
          class: "wnt-vehicle-image",
          src: vehicle.imageUrl,
          alt: vehicle.name,
          // Als de geconfigureerde URL toch niet laadt, val terug op het
          // generieke icoon in plaats van een kapot-plaatje-icoontje te tonen.
          onerror: (e) => {
            const fallback = el("div", { class: "wnt-vehicle-image wnt-vehicle-icon", html: GENERIC_VEHICLE_ICON_SVG });
            e.target.replaceWith(fallback);
          },
        });
      }
      return el("div", { class: "wnt-vehicle-image wnt-vehicle-icon", html: GENERIC_VEHICLE_ICON_SVG });
    }

    // 10 oktober 2026 (Hans' testpanel-idee): verwachte aankomsttijd met de
    // gebruikelijke drukte op het gekozen ophaalmoment. Alleen informatie --
    // de prijs verandert er niet door. Omdat een klant hieraan verwachtingen
    // kan ontlenen staat de vrijwaring bewust ALTIJD zichtbaar direct onder
    // de tijd (niet achter een ⓘ), en wordt er één "ca."-tijdstip getoond.
    function renderEstimatedArrival(iso, pickupDate, label, withDisclaimer) {
      if (!iso || Number.isNaN(new Date(iso).getTime())) return null;
      const pickup = (pickupDate || getEffectiveDateTime()).toISOString();
      const sameDay =
        new Intl.DateTimeFormat(locale(), { dateStyle: "short", timeZone: "Europe/Amsterdam" }).format(new Date(pickup)) ===
          new Intl.DateTimeFormat(locale(), { dateStyle: "short", timeZone: "Europe/Amsterdam" }).format(new Date(iso));
      const when = sameDay ? formatClock(iso) : formatDayAndClock(iso);
      // 14 oktober 2026 (Hans): de lange vrijwaring staat niet meer altijd in
      // beeld maar achter een ⓘ-knop met het woord "Schatting!!!" (zoals de
      // uitleg op stap 1). Het woord zelf blijft altijd zichtbaar naast de
      // tijd, de volledige uitleg klapt inline open.
      const infoButton = el("button", {
        type: "button",
        class: "wnt-info-button wnt-arrival-info-button",
        title: t("Uitleg over de verwachte aankomsttijd", "Explanation of the expected arrival time"),
        "aria-label": t("Uitleg over de verwachte aankomsttijd", "Explanation of the expected arrival time"),
        "aria-expanded": state.arrivalInfoOpen ? "true" : "false",
        onclick: () => {
          state.arrivalInfoOpen = !state.arrivalInfoOpen;
          render();
        },
      }, [t("ⓘ Schatting!!!", "ⓘ Estimate!!!")]);
      return el("div", { class: "wnt-arrival" }, [
        el("p", { class: "wnt-arrival-line" }, [label || t("Verwachte aankomst: ", "Expected arrival: "), el("strong", { text: `${t("ca.", "approx.")} ${when}` }), " ", infoButton]),
        withDisclaimer === false || !state.arrivalInfoOpen
          ? null
          : el("p", { class: "wnt-arrival-disclaimer" }, [
              t(
                "Dit is een schatting op basis van de gebruikelijke drukte op het gekozen tijdstip. De werkelijke aankomsttijd kan afwijken, bijvoorbeeld door files, weer of wegwerkzaamheden. Aan deze schatting kunnen geen rechten worden ontleend. De prijs blijft ongewijzigd.",
                "This is an estimate based on the usual traffic at the chosen time. The actual arrival time may differ, for example due to traffic jams, weather or roadworks. No rights can be derived from this estimate. The price remains unchanged."
              ),
            ]),
      ]);
    }

    function renderAppliedSurcharges(price, prefix) {
      // Een toeslag met een negatief bedrag (bijv. -15%) is in feite een
      // korting: die tonen we apart als "inclusief korting" (14 oktober 2026,
      // Hans: de korting werd verrekend maar er stond geen reden bij).
      const all = ((price && price.appliedSurcharges) || []).filter(
        (item) => item && item.name && Number.isFinite(item.amountEuro) && Math.abs(item.amountEuro) >= 0.005
      );
      const surcharges = all.filter((item) => item.amountEuro > 0);
      const reductions = all.filter((item) => item.amountEuro < 0);
      if (!surcharges.length && !reductions.length) return null;
      const sentences = [];
      if (surcharges.length) {
        const parts = surcharges.map((item) => `${surchargeLabel(item.name)} (+${euro(item.amountEuro)})`);
        sentences.push(
          `${surcharges.length === 1 ? t("toeslag", "surcharge") : t("toeslagen", "surcharges")}: ${parts.join(", ")}`
        );
      }
      if (reductions.length) {
        const parts = reductions.map((item) => `${surchargeLabel(item.name)} (\u2212${euro(Math.abs(item.amountEuro))})`);
        sentences.push(`${reductions.length === 1 ? t("korting", "discount") : t("kortingen", "discounts")}: ${parts.join(", ")}`);
      }
      const lead = prefix ? prefix + t(": inclusief ", ": including ") : t("Inclusief ", "Including ");
      return el("p", {
        class: "wnt-vehicle-surcharges",
        text: lead + sentences.join(t(" \u00b7 inclusief ", " \u00b7 including ")),
      });
    }

    // 11 oktober 2026: persoonlijke kortingscode op de voertuigkeuze. Een
    // compacte link die een invulveld opent; na "Toepassen" vraagt de widget
    // de prijzen opnieuw op (de server rekent de korting uit en bevestigt de
    // code). Een code die niet (meer) geldt geeft een duidelijke melding.
    function discountValueText(discount) {
      return discount.kind === "percent"
        ? t(`${String(discount.value).replace(".", ",")}% korting`, `${discount.value}% discount`)
        : t(`${euro(discount.value)} korting`, `${euro(discount.value)} discount`);
    }

    function renderDiscountBox() {
      const box = el("div", { class: "wnt-discount" });

      if (state.discountApplied) {
        box.appendChild(
          el("p", { class: "wnt-discount-applied" }, [
            t("✓ Kortingscode ", "✓ Discount code "),
            el("strong", { text: formatDiscountCode(state.discountApplied.code) }),
            t(` toegepast (${discountValueText(state.discountApplied)}). `, ` applied (${discountValueText(state.discountApplied)}). `),
            el("button", {
              type: "button",
              class: "wnt-link-button",
              text: t("Verwijderen", "Remove"),
              disabled: state.submitting ? "" : undefined,
              onclick: removeDiscount,
            }),
          ])
        );
        // 9 november 2026: bij een retour waarvan één rit buiten de periode van de code valt, krijgt
        // alleen de andere rit korting. Dat zeggen we er duidelijk bij.
        if (state.discountApplied.appliesTo === "outbound" || state.discountApplied.appliesTo === "return") {
          const outboundOnly = state.discountApplied.appliesTo === "outbound";
          box.appendChild(
            el("p", {
              class: "wnt-hint wnt-discount-partial",
              text: outboundOnly
                ? t(
                    "De korting geldt alleen voor de heenrit: de terugrit valt buiten de periode van de code en kost het normale tarief.",
                    "The discount only applies to the outbound trip: the return trip falls outside the validity period of the code and costs the regular fare."
                  )
                : t(
                    "De korting geldt alleen voor de terugrit: de heenrit valt buiten de periode van de code en kost het normale tarief.",
                    "The discount only applies to the return trip: the outbound trip falls outside the validity period of the code and costs the regular fare."
                  ),
            })
          );
        }
        return box;
      }

      if (!state.discountOpen && !state.discountError) {
        box.appendChild(
          el("button", {
            type: "button",
            class: "wnt-link-button",
            text: t("Heeft u een kortingscode?", "Do you have a discount code?"),
            onclick: () => {
              state.discountOpen = true;
              render();
              const input = document.querySelector(".wnt-discount-input");
              if (input) input.focus();
            },
          })
        );
        return box;
      }

      const row = el("div", { class: "wnt-discount-row" });
      row.appendChild(
        el("input", {
          type: "text",
          class: "wnt-discount-input",
          value: state.discountInput,
          placeholder: t("Uw kortingscode", "Your discount code"),
          autocomplete: "off",
          autocapitalize: "characters",
          spellcheck: "false",
          maxlength: "20",
          "aria-label": t("Kortingscode", "Discount code"),
          oninput: (e) => {
            state.discountInput = e.target.value;
          },
          onkeydown: (e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              applyDiscountInput();
            }
          },
        })
      );
      row.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary",
          text: state.submitting ? t("Bezig…", "Please wait…") : t("Toepassen", "Apply"),
          disabled: state.submitting ? "" : undefined,
          onclick: applyDiscountInput,
        })
      );
      box.appendChild(row);
      if (state.discountError) box.appendChild(el("p", { class: "wnt-error", text: state.discountError }));
      return box;
    }

    // Drie regels (geen doorgestreepte "oude" prijs): prijs, korting, totaal.
    function renderDiscountedPrice(price) {
      const line = (label, value, strong) =>
        el("div", { class: "wnt-price-line" + (strong ? " wnt-price-line-total" : "") }, [
          el("span", { text: label }),
          el("span", { text: value }),
        ]);
      return el("div", { class: "wnt-vehicle-price-breakdown" }, [
        line(t("Prijs", "Price"), euro(price.originalTotalEuro)),
        line(t(`Korting (${formatDiscountCode(price.discount.code)})`, `Discount (${formatDiscountCode(price.discount.code)})`), `− ${euro(price.discount.amountEuro)}`),
        line(t("Totaal", "Total"), euro(price.totalEuro), true),
      ]);
    }

    // Retourboeking (12 oktober 2026): prijs van heen- en terugrit en het
    // totaal (met eventuele korting over het geheel). De bedragen komen van de
    // server (vehicle.roundTrip); de widget rekent niets zelf uit.
    function renderRoundTripPrice(vehicle) {
      const rt = vehicle.roundTrip;
      const line = (label, value, strong) =>
        el("div", { class: "wnt-price-line" + (strong ? " wnt-price-line-total" : "") }, [
          el("span", { text: label }),
          el("span", { text: value }),
        ]);
      const outbound = vehicle.price.originalTotalEuro != null ? vehicle.price.originalTotalEuro : vehicle.price.totalEuro;
      const back = vehicle.returnTrip.price;
      const backOriginal = back.originalTotalEuro != null ? back.originalTotalEuro : back.totalEuro;
      const lines = [line(t("Heenrit", "Outbound trip"), euro(outbound)), line(t("Terugrit", "Return trip"), euro(backOriginal))];
      if (rt.discount) lines.push(line(t(`Korting (${formatDiscountCode(rt.discount.code)})`, `Discount (${formatDiscountCode(rt.discount.code)})`), `− ${euro(rt.discount.amountEuro)}`));
      lines.push(line(t("Totaal", "Total"), euro(rt.totalEuro), true));
      return el("div", { class: "wnt-vehicle-price-breakdown" }, lines);
    }

    // 14 oktober 2026 (UX-ronde): een compacte samenvatting van wat de klant
    // tot nu toe koos, boven "Voertuig" en "Gegevens", zodat hij steeds ziet
    // wat hij boekt. `withVehicle`: ook het gekozen voertuig tonen (stap 4).
    function describePassengers() {
      const adults = state.passengerCount;
      const kids = state.childCount;
      const parts = [`${adults} ${adults === 1 ? t("volwassene", "adult") : t("volwassenen", "adults")}`];
      if (kids > 0) parts.push(`${kids} ${kids === 1 ? t("kind", "child") : t("kinderen", "children")}`);
      return parts.join(", ");
    }

    function renderTripSummary(withVehicle) {
      const from = state.origin.text.trim();
      const to = state.destination.text.trim();
      const rows = [];
      rows.push([t("Van", "From"), from]);
      if (stopActive()) rows.push([t("Tussenstop", "Stopover"), state.stop.text.trim()]);
      rows.push([t("Naar", "To"), to]);
      if (state.roundTrip && state.returnDateTime) {
        rows.push([t("Heenrit", "Outbound trip"), formatDateTime(getEffectiveDateTime())]);
        rows.push([t("Terugrit", "Return trip"), formatDateTime(state.returnDateTime)]);
        if (returnStopActive()) rows.push([t("Tussenstop terugrit", "Return stopover"), state.returnStop.text.trim()]);
      } else {
        rows.push([
          t("Wanneer", "When"),
          state.spoed.mode === "asap"
            ? t("Zo snel mogelijk (u ziet de ophaaltijd voordat u betaalt)", "As soon as possible (you will see the pickup time before you pay)")
            : formatDateTime(getEffectiveDateTime()),
        ]);
      }
      rows.push([t("Reizigers", "Travellers"), describePassengers()]);
      rows.push([t("Bagage", "Luggage"), state.hasBaggage === false ? t("Geen bagage", "No luggage") : describeBaggageForSummary()]);
      if (effectiveChildSeatCount() > 0) {
        const seats = effectiveChildSeatCount();
        rows.push([t("Zitverhoger", "Booster seat"), seats === 1 ? t("1 zitverhoger", "1 booster seat") : t(`${seats} zitverhogers`, `${seats} booster seats`)]);
      }
      if (withVehicle) {
        const vehicle = state.priceResult && (state.priceResult.vehicles || []).find((v) => v.vehicleId === state.selectedVehicleId);
        if (vehicle) rows.push([t("Voertuig", "Vehicle"), [label(vehicle.name), vehicle.model].filter(Boolean).join(" - ")]);
      }
      const list = el("dl", { class: "wnt-trip-summary-list" });
      rows.forEach(([label, value]) => {
        list.appendChild(el("dt", { text: label }));
        const lines = Array.isArray(value) ? value : [value];
        list.appendChild(el("dd", {}, lines.map((line) => el("span", { class: "wnt-trip-summary-line", text: line }))));
      });
      return el("div", { class: "wnt-trip-summary" }, [
        el("div", { class: "wnt-trip-summary-head" }, [
          el("strong", { text: state.roundTrip ? t("Uw ritten", "Your trips") : t("Uw rit", "Your trip") }),
          el("button", {
            type: "button",
            class: "wnt-link-button",
            text: t("Wijzigen", "Change"),
            onclick: () => {
              state.step = "ride";
              render();
            },
          }),
        ]),
        list,
      ]);
    }

    // ---- Terugbelverzoek bij een volle categorie (15 oktober 2026) ----
    // Verschijnt onder de voertuigkaarten zodra er een categorie vol zit. De
    // klant laat zelf naam en telefoonnummer achter; de backend mailt Hans.
    function fullLegForCallback() {
      const vehicles = (state.priceResult && state.priceResult.vehicles) || [];
      if (vehicles.some((v) => v.capacity && v.capacity.full)) return "outbound";
      if (state.roundTrip && vehicles.some((v) => v.returnTrip && v.returnTrip.capacity && v.returnTrip.capacity.full)) return "return";
      return null;
    }

    async function submitCallback() {
      const cb = state.callback;
      const name = cb.name.trim();
      const phone = cb.phone.trim();
      if (!name) {
        cb.error = t("Vul uw naam in.", "Please enter your name.");
        render();
        return;
      }
      if (!/^[0-9+()\-\s]{6,25}$/.test(phone)) {
        cb.error = t("Vul een geldig telefoonnummer in (alleen cijfers, spaties en + - ( ) ).", "Please enter a valid phone number (only digits, spaces and + - ( ) ).");
        render();
        return;
      }
      const leg = fullLegForCallback() || "outbound";
      const isReturn = leg === "return" && state.returnDateTime;
      cb.submitting = true;
      cb.error = null;
      render();
      try {
        const response = await fetch(`${apiBase}/api/callback-request`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            sessionId: state.sessionId,
            name,
            phoneNumber: phone,
            note: (isReturn ? "Terugrit. " : "") + cb.note.trim() || undefined,
            rideDateTime: (isReturn ? new Date(state.returnDateTime) : getEffectiveDateTime()).toISOString(),
            originAddress: isReturn ? state.destination.text : state.origin.text,
            destinationAddress: isReturn ? state.origin.text : state.destination.text,
            passengerCount: totalPassengerCount(),
          }),
        });
        const data = await response.json().catch(() => ({}));
        if (response.ok) {
          cb.done = true;
          cb.open = false;
        } else {
          cb.error = tm(data.error) || t("Het versturen is niet gelukt. Bel ons gerust even.", "Sending did not work. Please give us a call.");
        }
      } catch (err) {
        cb.error = t("Kon geen verbinding maken. Probeer het opnieuw, of bel ons even.", "Could not connect. Please try again, or give us a call.");
      }
      cb.submitting = false;
      render();
    }

    function renderCallbackBox() {
      const cb = state.callback;
      if (!fullLegForCallback()) return null;
      const box = el("div", { class: "wnt-callback" });
      if (cb.done) {
        box.appendChild(el("p", { class: "wnt-callback-done" }, [t("✓ Bedankt, wij hebben uw verzoek ontvangen en bellen u zo snel mogelijk terug.", "✓ Thank you, we have received your request and will call you back as soon as possible.")]));
        return box;
      }
      box.appendChild(el("h3", { text: t("Past het tijdstip niet in ons rooster?", "Doesn't the time fit our schedule?") }));
      box.appendChild(el("p", { class: "wnt-hint" }, [t("Wij denken graag met u mee. Laat uw telefoonnummer achter, dan bellen wij u terug om samen een oplossing te zoeken.", "We are happy to think along with you. Leave your phone number and we will call you back to find a solution together.")]));
      if (!cb.open) {
        box.appendChild(
          el("button", {
            type: "button",
            class: "wnt-button wnt-button-secondary",
            text: t("Bel mij terug", "Call me back"),
            onclick: () => {
              cb.open = true;
              render();
            },
          })
        );
        return box;
      }
      const field = (labelText, id, input) => {
        const w = el("div", { class: "wnt-field" });
        w.appendChild(el("label", { text: labelText, for: id }));
        w.appendChild(input);
        return w;
      };
      box.appendChild(
        field(
          t("Uw naam", "Your name"),
          "wnt-callback-name",
          el("input", { type: "text", id: "wnt-callback-name", value: cb.name, maxlength: "80", autocomplete: "name", oninput: (e) => (cb.name = e.target.value) })
        )
      );
      box.appendChild(
        field(
          t("Uw telefoonnummer", "Your phone number"),
          "wnt-callback-phone",
          el("input", { type: "tel", id: "wnt-callback-phone", value: cb.phone, maxlength: "25", autocomplete: "tel", inputmode: "tel", oninput: (e) => (cb.phone = e.target.value) })
        )
      );
      box.appendChild(
        field(
          t("Opmerking (niet verplicht)", "Remark (optional)"),
          "wnt-callback-note",
          el("input", { type: "text", id: "wnt-callback-note", value: cb.note, maxlength: "300", oninput: (e) => (cb.note = e.target.value) })
        )
      );
      box.appendChild(el("p", { class: "wnt-hint" }, [t("Wij gebruiken uw gegevens alleen om u terug te bellen en bewaren ze maximaal 30 dagen.", "We only use your details to call you back and keep them for a maximum of 30 days.")]));
      if (cb.error) box.appendChild(el("p", { class: "wnt-error", text: cb.error }));
      box.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-primary",
          text: cb.submitting ? t("Bezig…", "Please wait…") : t("Verstuur terugbelverzoek", "Send callback request"),
          disabled: cb.submitting ? "" : undefined,
          onclick: submitCallback,
        })
      );
      return box;
    }

    function renderVehiclesStep() {
      const container = el("div", { class: "wnt-step" });
      container.appendChild(el("h2", { text: t("Kies uw voertuig", "Choose your vehicle") }));
      container.appendChild(renderTripSummary(false));

      if (state.priceResult && state.priceResult.route) {
        container.appendChild(
          el("p", { class: "wnt-hint" }, [
            t(
              `Afstand: ${state.priceResult.route.distanceKm.toFixed(1)} km, rijtijd: ${Math.round(state.priceResult.route.durationMinutes)} min.`,
              `Distance: ${state.priceResult.route.distanceKm.toFixed(1)} km, travel time: ${Math.round(state.priceResult.route.durationMinutes)} min.`
            ),
          ])
        );
        if (state.priceResult.route.stopover && stopActive()) {
          const so = state.priceResult.route.stopover;
          container.appendChild(
            el("p", { class: "wnt-hint" }, [
              t(
                "Tussenstop bij " + shortAddress(state.stop.text) + ": omweg ca. " + so.extraKm.toFixed(1).replace(".", ",") + " km, " + so.extraMinutes + " min. De toeslag voor de tussenstop staat bij de prijs.",
                "Stopover at " + shortAddress(state.stop.text) + ": detour approx. " + so.extraKm.toFixed(1) + " km, " + so.extraMinutes + " min. The stopover surcharge is included in the price."
              ),
            ])
          );
        }
        const isRound = Boolean(state.roundTrip && state.priceResult.returnRoute);
        const arrivalNode = renderEstimatedArrival(
          state.priceResult.route.estimatedArrival,
          getEffectiveDateTime(),
          isRound ? t("Verwachte aankomst heenrit: ", "Expected arrival outbound trip: ") : undefined,
          !isRound
        );
        if (arrivalNode) container.appendChild(arrivalNode);
        if (isRound) {
          const back = state.priceResult.returnRoute;
          container.appendChild(
            el("p", { class: "wnt-hint" }, [
              t(
                `Terugrit op ${formatDateTime(state.returnDateTime)}. Afstand: ${back.distanceKm.toFixed(1)} km, rijtijd: ${Math.round(back.durationMinutes)} min.`,
                `Return trip on ${formatDateTime(state.returnDateTime)}. Distance: ${back.distanceKm.toFixed(1)} km, travel time: ${Math.round(back.durationMinutes)} min.`
              ),
            ])
          );
          if (back.stopover && returnStopActive()) {
            container.appendChild(
              el("p", { class: "wnt-hint" }, [
                t(
                  "Tussenstop terugrit bij " + shortAddress(state.returnStop.text) + ": omweg ca. " + back.stopover.extraKm.toFixed(1).replace(".", ",") + " km, " + back.stopover.extraMinutes + " min.",
                  "Return stopover at " + shortAddress(state.returnStop.text) + ": detour approx. " + back.stopover.extraKm.toFixed(1) + " km, " + back.stopover.extraMinutes + " min."
                ),
              ])
            );
          }
          const backArrival = renderEstimatedArrival(back.estimatedArrival, state.returnDateTime, t("Verwachte aankomst terugrit: ", "Expected arrival return trip: "));
          if (backArrival) container.appendChild(backArrival);
        }
      }

      // 2 september 2026 (Hans: "volgens mij werkt het berekenen van de
      // afwijkende bagage nog niet goed" -- bleek bij uitzoeken geen
      // rekenfout: checkVehicleFit telt een bagagetype/bijzonder item bewust
      // NIET mee zolang de inhoudsmaat ervan nog niet is ingevuld via
      // /admin (zie baggageCheck.js), zodat er nooit een verzonnen 0 L
      // gebruikt wordt -- de server stuurt daar per voertuig al een
      // duidelijke waarschuwing bij (vehicle.baggage.warnings), maar die
      // werd tot nu toe nergens getoond, waardoor het leek alsof de bagage
      // gewoon "paste" zonder duidelijke reden. Deze waarschuwingen zijn
      // voor élk voertuig identiek (dezelfde opgegeven bagage), dus hier
      // gededupliceerd één keer boven de voertuigkaarten getoond, in
      // plaats van drie keer identiek onder elke kaart apart.
      if (state.priceResult && state.priceResult.vehicles) {
        const baggageWarnings = [];
        state.priceResult.vehicles.forEach((vehicle) => {
          (vehicle.baggage?.warnings || []).forEach((w) => {
            if (!baggageWarnings.includes(w)) baggageWarnings.push(w);
          });
        });
        baggageWarnings.forEach((w) => container.appendChild(el("p", { class: "wnt-hint", text: tm(w) })));
      }

      if (!spoedActive()) container.appendChild(renderDiscountBox());

      ["outbound", "return"].forEach((leg) => {
        const tipNode = renderStopTip(leg);
        if (tipNode) container.appendChild(tipNode);
      });

      const grid = el("div", { class: "wnt-vehicle-grid" });
      (state.priceResult ? state.priceResult.vehicles : []).forEach((vehicle) => {
        const isSelected = state.selectedVehicleId === vehicle.vehicleId;
        const card = el("div", {
          class: "wnt-vehicle-card" + (vehicle.available ? "" : " wnt-vehicle-unavailable") + (isSelected ? " wnt-vehicle-selected" : ""),
        });
        card.appendChild(renderVehicleImage(vehicle));
        card.appendChild(el("h3", { text: label(vehicle.name) }));
        card.appendChild(el("p", { class: "wnt-vehicle-model", text: vehicle.model }));
        const roundTripPrices = Boolean(state.roundTrip && vehicle.roundTrip && vehicle.price && vehicle.returnTrip && vehicle.returnTrip.price);
        if (roundTripPrices) {
          card.appendChild(renderRoundTripPrice(vehicle));
          const outSurcharges = renderAppliedSurcharges(vehicle.price, t("Heenrit", "Outbound trip"));
          if (outSurcharges) card.appendChild(outSurcharges);
          const backSurcharges = renderAppliedSurcharges(vehicle.returnTrip.price, t("Terugrit", "Return trip"));
          if (backSurcharges) card.appendChild(backSurcharges);
        } else if (vehicle.price && !(state.roundTrip && vehicle.returnTrip)) {
          if (vehicle.price.discount) {
            card.appendChild(renderDiscountedPrice(vehicle.price));
          } else {
            card.appendChild(el("p", { class: "wnt-vehicle-price", text: euro(vehicle.price.totalEuro) }));
          }
          // 10 oktober 2026 (Hans): laat zien waarom de prijs hoger is dan
          // normaal -- alle toegepaste toeslagen (spits, nacht, weekend,
          // feestdag, bijzondere bagage, boeking binnen 24 uur) met naam en
          // bedrag. De naam is de naam uit /admin; de notitie daar is intern.
          const surchargeNode = renderAppliedSurcharges(vehicle.price);
          if (surchargeNode) card.appendChild(surchargeNode);
        }
        if (!vehicle.available) {
          // 30 september 2026: de capaciteitscheck (vehicle.capacity.full,
          // zie startdocument "Capaciteitscheck gebouwd") kan een voertuig
          // ook onbeschikbaar maken terwijl de bagage prima past en de prijs
          // gewoon berekend kon worden -- zonder deze tak viel dat geval
          // ten onrechte terug op de generieke priceError-melding hieronder.
          //
          // 1 oktober 2026 (Hans): capaciteit wordt bewust VOOR bagage
          // gecheckt. Reden: bij een volgeboekte categorie helpt het de
          // klant niet om de bagage aan te passen (bijv. minder stuks) --
          // die auto is sowieso niet beschikbaar, ongeacht de bagagekeuze.
          // Zou bagage eerst getoond worden, dan kan dat ten onrechte de
          // indruk wekken dat een andere bagagekeuze het zou oplossen.
          let reasonText;
          // Retourboeking: ook de terugrit kan vol zijn; de melding zegt welke rit.
          const outboundFull = Boolean(vehicle.capacity && vehicle.capacity.full);
          const returnFull = Boolean(state.roundTrip && vehicle.returnTrip && vehicle.returnTrip.capacity && vehicle.returnTrip.capacity.full);
          const legPrefix = state.roundTrip ? (outboundFull ? t("Heenrit: ", "Outbound trip: ") : t("Terugrit: ", "Return trip: ")) : "";
          const fullLeg = outboundFull
            ? { capacity: vehicle.capacity, adopt: (d) => adoptPickupTime(d, "capacity") }
            : returnFull
              ? { capacity: vehicle.returnTrip.capacity, adopt: (d) => adoptReturnPickupTime(d) }
              : null;
          if (fullLeg) {
            reasonText = legPrefix + (tm(fullLeg.capacity.reason) || t("Dit voertuigtype is voor het gekozen tijdstip helaas al volgeboekt.", "Unfortunately this vehicle type is already fully booked for the chosen time."));
          } else if (!vehicle.baggage.fits) {
            reasonText = tm(vehicle.baggage.reason) || t("Bagage past niet in dit voertuig.", "The luggage does not fit in this vehicle.");
          } else {
            reasonText = tm(vehicle.priceError) || t("Prijs kon niet berekend worden.", "The price could not be calculated.");
          }
          card.appendChild(el("p", { class: "wnt-vehicle-reason" }, [reasonText]));
          // 5 oktober 2026 (Hans): is een categorie vol, dan geeft de server
          // (vehicle.capacity.nextAvailableAt) het eerste LATERE tijdstip
          // waarop er weer een auto vrij is. Bewust alleen later, nooit
          // eerder (een eerder moment kan onder de 24-uursgrens vallen).
          // De knop neemt dat tijdstip over en rekent de prijs opnieuw uit
          // -- de prijs kan op dat moment anders zijn (nacht-/weekendtoeslag).
          if (fullLeg && fullLeg.capacity.nextAvailableAt) {
            const nextAt = new Date(fullLeg.capacity.nextAvailableAt);
            if (!isNaN(nextAt.getTime())) {
              card.appendChild(
                el("p", { class: "wnt-vehicle-next-available" }, [
                  t("Wel beschikbaar vanaf ", "Available from "),
                  el("strong", { text: formatDateTime(nextAt) }),
                  ".",
                ])
              );
              card.appendChild(
                el("button", {
                  type: "button",
                  class: "wnt-button wnt-button-secondary",
                  text: t("Kies dit tijdstip", "Choose this time"),
                  disabled: state.submitting,
                  onclick: () => {
                    fullLeg.adopt(nextAt);
                    fetchPrice();
                  },
                })
              );
            }
          }
        }
        if (vehicle.price && vehicle.price.warnings && vehicle.price.warnings.length) {
          vehicle.price.warnings.forEach((w) => card.appendChild(el("p", { class: "wnt-vehicle-warning", text: tm(w) })));
        }
        if (state.roundTrip && vehicle.returnTrip && vehicle.returnTrip.price && vehicle.returnTrip.price.warnings) {
          const shown = (vehicle.price && vehicle.price.warnings) || [];
          vehicle.returnTrip.price.warnings
            .filter((w) => !shown.includes(w))
            .forEach((w) => card.appendChild(el("p", { class: "wnt-vehicle-warning", text: `${t("Terugrit: ", "Return trip: ")}${tm(w)}` })));
        }
        if (vehicle.available) {
          card.appendChild(
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-primary",
              text: isSelected ? t("Geselecteerd", "Selected") : t("Kies dit voertuig", "Choose this vehicle"),
              onclick: () => {
                state.selectedVehicleId = vehicle.vehicleId;
                state.step = "details";
                render();
              },
            })
          );
        }
        grid.appendChild(card);
      });
      container.appendChild(grid);

      const callbackBox = renderCallbackBox();
      if (callbackBox) container.appendChild(callbackBox);

      container.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary",
          text: t("Vorige", "Back"),
          onclick: () => {
            // Als de bagage-stap is overgeslagen (state.hasBaggage === false,
            // zie renderRideStep), dan bestaat die stap voor deze klant niet
            // -- "Vorige" moet dan terug naar het eerste scherm, niet naar
            // een bagage-pagina die de klant nooit gezien heeft.
            state.step = state.hasBaggage === false ? "ride" : "baggage";
            render();
          },
        })
      );

      return container;
    }

    function renderDetailsStep() {
      const container = el("div", { class: "wnt-step" });
      container.appendChild(el("h2", { text: t("Uw gegevens", "Your details") }));
      container.appendChild(renderTripSummary(true));

      // Invulhulp (14 oktober 2026): `autocomplete` laat de telefoon naam, e-mail
      // en nummer zelf invullen, `inputmode` toont het juiste toetsenbord.
      function textField(labelText, key, type, options) {
        const { hint, ...extra } = options || {};
        const wrapper = el("div", { class: "wnt-field" });
        wrapper.appendChild(el("label", { text: labelText, for: `wnt-passenger-${key}` }));
        wrapper.appendChild(
          el("input", {
            type: type || "text",
            id: `wnt-passenger-${key}`,
            name: key,
            value: state.passenger[key],
            required: "",
            ...extra,
            ...invalidAttrs(key),
            oninput: (e) => {
              state.passenger[key] = e.target.value;
              clearFieldError(key, e.target);
            },
          })
        );
        if (hint) wrapper.appendChild(el("p", { class: "wnt-hint", text: hint }));
        const errorNode = fieldErrorNode(key);
        if (errorNode) wrapper.appendChild(errorNode);
        return wrapper;
      }

      container.appendChild(textField(t("Voornaam", "First name"), "firstName", "text", { autocomplete: "given-name" }));
      container.appendChild(textField(t("Achternaam", "Last name"), "lastName", "text", { autocomplete: "family-name" }));
      container.appendChild(textField(t("E-mailadres", "Email address"), "email", "email", { autocomplete: "email", inputmode: "email", autocapitalize: "off" }));
      container.appendChild(
        textField(t("Telefoonnummer", "Phone number"), "phoneNumber", "tel", {
          autocomplete: "tel",
          inputmode: "tel",
          placeholder: t("bijv. 06 12345678", "e.g. +31 6 12345678"),
          hint: t(
            "Voor contact over uw rit. Een buitenlands nummer mag ook, met landcode (bijv. +49 151 1234567).",
            "For contact about your trip. A foreign number is fine too, with country code (e.g. +49 151 1234567)."
          ),
        })
      );

      const noteWrapper = el("div", { class: "wnt-field" });
      noteWrapper.appendChild(el("label", { text: t("Opmerking (optioneel)", "Remark (optional)") }));
      noteWrapper.appendChild(
        el("textarea", {
          rows: "2",
          oninput: (e) => {
            state.note = e.target.value;
          },
          text: state.note,
        })
      );
      container.appendChild(noteWrapper);

      if (state.bookError) {
        container.appendChild(el("p", { class: "wnt-error" }, [String(state.bookError)]));
      }

      // Online betalen (8 oktober 2026): staat dat aan, dan betaalt de klant
      // eerst en wordt de rit pas daarna vastgelegd. Een korte uitleg vooraf,
      // zodat de doorverwijzing naar de betaalpagina geen verrassing is.
      const onlinePayment = state.config.onlinePayment || {};
      const selectedVehicle =
        state.priceResult && (state.priceResult.vehicles || []).find((v) => v.vehicleId === state.selectedVehicleId);
      // Retourboeking (12 oktober 2026): één bedrag voor heen- en terugrit.
      const roundTripTotal = state.roundTrip && selectedVehicle && selectedVehicle.roundTrip ? selectedVehicle.roundTrip : null;
      if (roundTripTotal && state.returnDateTime) {
        container.appendChild(
          el("p", { class: "wnt-hint", text: t("U betaalt één keer voor beide ritten.", "You pay once for both trips.") })
        );
      }
      const totalToPay = roundTripTotal
        ? roundTripTotal.totalEuro
        : selectedVehicle && selectedVehicle.price
          ? selectedVehicle.price.totalEuro
          : null;
      const appliedDiscount = roundTripTotal ? roundTripTotal.discount : selectedVehicle && selectedVehicle.price ? selectedVehicle.price.discount : null;
      if (appliedDiscount) {
        container.appendChild(
          el("p", { class: "wnt-hint", text: t(`Kortingscode ${formatDiscountCode(appliedDiscount.code)} toegepast: − ${euro(appliedDiscount.amountEuro)}.`, `Discount code ${formatDiscountCode(appliedDiscount.code)} applied: − ${euro(appliedDiscount.amountEuro)}.`) })
        );
      }
      const freeRide = totalToPay === 0;
      if (freeRide) {
        container.appendChild(
          el("p", { class: "wnt-hint", text: state.roundTrip
              ? t("Met uw kortingscode zijn deze ritten gratis. U hoeft niets te betalen.", "With your discount code these trips are free. You do not have to pay anything.")
              : t("Met uw kortingscode is deze rit gratis. U hoeft niets te betalen.", "With your discount code this trip is free. You do not have to pay anything.") })
        );
      }
      if (onlinePayment.enabled && !freeRide) {
        const onlyIdeal = totalToPay !== null && totalToPay <= (onlinePayment.lowAmountThresholdEuro || 0);
        container.appendChild(
          el("p", {
            class: "wnt-hint",
            text: onlyIdeal
              ? t(
                  `U betaalt direct online met iDEAL | Wero. Na het bevestigen gaat u naar de beveiligde betaalpagina; ${state.roundTrip ? "uw ritten worden" : "uw rit wordt"} vastgelegd zodra de betaling is gelukt.`,
                  `You pay directly online with iDEAL | Wero. After confirming you will go to the secure payment page; ${state.roundTrip ? "your trips are" : "your trip is"} booked as soon as the payment has succeeded.`
                )
              : t(
                  `U betaalt direct online. Na het bevestigen gaat u naar de beveiligde betaalpagina, waar u uw betaalmethode kiest; ${state.roundTrip ? "uw ritten worden" : "uw rit wordt"} vastgelegd zodra de betaling is gelukt.`,
                  `You pay directly online. After confirming you will go to the secure payment page, where you choose your payment method; ${state.roundTrip ? "your trips are" : "your trip is"} booked as soon as the payment has succeeded.`
                ),
          })
        );
      }

      // Akkoord met de voorwaarden (14 oktober 2026): verplicht vinkje direct
      // boven de knop, met links naar beide pagina's in een nieuw tabblad.
      const termsField = el("div", { class: "wnt-field wnt-terms" });
      termsField.appendChild(
        el("label", { class: "wnt-terms-label", for: "wnt-terms" }, [
          el("input", {
            type: "checkbox",
            id: "wnt-terms",
            checked: state.termsAccepted ? "" : undefined,
            ...invalidAttrs("terms"),
            onchange: (e) => {
              state.termsAccepted = e.target.checked;
              if (e.target.checked) clearFieldError("terms", e.target);
            },
          }),
          el("span", {}, [
            t("Ik ga akkoord met de ", "I agree to the "),
            el("a", { href: termsUrl(), target: "_blank", rel: "noopener noreferrer", text: t("algemene voorwaarden", "terms and conditions") }),
            t(" en heb het ", " and have read the "),
            el("a", { href: privacyUrl(), target: "_blank", rel: "noopener noreferrer", text: t("privacy statement", "privacy statement") }),
            t(" gelezen.", "."),
          ]),
        ])
      );
      const termsErrorNode = fieldErrorNode("terms");
      if (termsErrorNode) termsField.appendChild(termsErrorNode);
      container.appendChild(termsField);

      const buttonRow = el("div", { class: "wnt-row wnt-button-row" });
      buttonRow.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-secondary",
          text: t("Vorige", "Back"),
          onclick: () => {
            state.step = "vehicles";
            render();
          },
        })
      );
      buttonRow.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-primary",
          text: state.submitting
            ? t("Bezig…", "Please wait…")
            : spoedActive()
              ? t("Zoek een chauffeur", "Find a driver")
            : onlinePayment.enabled && !freeRide
              ? totalToPay !== null
                ? t(`Bevestig en betaal ${euro(totalToPay)}`, `Confirm and pay ${euro(totalToPay)}`)
                : t("Bevestig en betaal", "Confirm and pay")
              : t("Bevestig boeking", "Confirm booking"),
          disabled: state.submitting ? "" : undefined,
          onclick: () => {
            const p = state.passenger;
            const errors = [];
            if (!p.firstName.trim()) errors.push(["firstName", t("Vul uw voornaam in.", "Please enter your first name.")]);
            if (!p.lastName.trim()) errors.push(["lastName", t("Vul uw achternaam in.", "Please enter your last name.")]);
            if (!p.email.trim()) errors.push(["email", t("Vul uw e-mailadres in.", "Please enter your email address.")]);
            else if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(p.email.trim())) errors.push(["email", t("Dit e-mailadres lijkt niet te kloppen. Controleer het, bijvoorbeeld naam@voorbeeld.nl.", "This email address does not seem to be correct. Please check it, for example name@example.com.")]);
            if (!p.phoneNumber.trim()) errors.push(["phoneNumber", t("Vul uw telefoonnummer in.", "Please enter your phone number.")]);
            else if (p.phoneNumber.replace(/\D/g, "").length < 6) errors.push(["phoneNumber", t("Dit telefoonnummer lijkt te kort. Controleer het nummer.", "This phone number seems too short. Please check the number.")]);
            if (!state.termsAccepted) errors.push(["terms", t("Vink aan dat u akkoord gaat met de algemene voorwaarden en het privacy statement om te kunnen boeken.", "Please tick that you agree to the terms and conditions and the privacy statement in order to book.")]);
            if (!showFieldErrors(errors)) return;
            if (spoedActive()) startSpoed();
            else submitBooking();
          },
        })
      );
      container.appendChild(buttonRow);

      return container;
    }

    // 6 oktober 2026 (Hans): de bevestiging toont zelf de samenvatting van de
    // boeking, in plaats van alleen een link naar de (niet aanpasbare)
    // taxiID-pagina. De gegevens komen uit wat de klant zojuist heeft
    // ingevuld (state) en de bevestiging van de backend (bookResult).
    function formatLongDateTime(date) {
      return new Intl.DateTimeFormat(locale(), {
        weekday: "long",
        day: "numeric",
        month: "long",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Amsterdam",
      }).format(date);
    }

    function describeBaggageForSummary() {
      const parts = [];
      (state.config.baggageTypes || []).forEach((type) => {
        const count = state.baggageCounts[type.id] || 0;
        if (count > 0) parts.push(`${count}x ${label(type.name)}`);
      });
      if (state.specialBaggageId && state.specialBaggageId !== "geen") {
        const option = (state.config.specialBaggageOptions || []).find((o) => o.id === state.specialBaggageId);
        parts.push(option ? label(option.name) : state.specialBaggageId);
      }
      return parts.length ? parts.join(", ") : t("Geen bagage", "No luggage");
    }

    // Samenvatting uit wat de klant zojuist invulde: alleen nog als terugval
    // voor het geval de backend (nog) geen `summary` meestuurt. Normaal komt
    // de samenvatting van de server (zie backend prepareBooking.js), zodat
    // hetzelfde scherm ook na een terugkeer van de betaalpagina te tonen is.
    function buildSummaryFromState(result) {
      const p = state.passenger;
      const vehicle = state.priceResult && (state.priceResult.vehicles || []).find((v) => v.vehicleId === state.selectedVehicleId);
      return {
        originAddress: state.origin.text,
        destinationAddress: state.destination.text,
        dateTime: getEffectiveDateTime().toISOString(),
        flightNumber:
          isAirportPickup() && state.flightNumber.trim()
            ? normalizeFlightNumberInput(state.flightNumber) || state.flightNumber.trim()
            : null,
        passengerCount: totalPassengerCount(),
        vehicleName: vehicle ? vehicle.name : null,
        vehicleModel: vehicle ? vehicle.model : null,
        baggage: describeBaggageForSummary(),
        childSeatCount: effectiveChildSeatCount(),
        note: state.note || null,
        name: `${p.firstName} ${p.lastName}`.trim(),
        phoneNumber: p.phoneNumber,
        email: p.email,
        totalEuro: result.price.totalEuro,
        discount: result.price.discount
          ? { code: result.price.discount.code, amountEuro: result.price.discount.amountEuro, originalTotalEuro: result.price.originalTotalEuro }
          : null,
      };
    }

    function renderSummaryView({ summary, rideNumber, reference, returnRideNumber, returnReference, warnings, paid }) {
      const container = el("div", { class: "wnt-step wnt-success" });
      const firstName = (summary.name || "").split(" ")[0];
      const back = summary.returnTrip || null;
      container.appendChild(el("h2", { text: back ? t("Uw ritten zijn geboekt", "Your trips have been booked") : t("Uw rit is geboekt", "Your trip has been booked") }));
      container.appendChild(
        el("p", {
          text: paid
            ? t(
                `Bedankt${firstName ? ", " + firstName : ""}! Uw betaling is ontvangen en uw boeking is bevestigd. Hieronder vindt u de gegevens van ${back ? "uw ritten" : "uw rit"}.`,
                `Thank you${firstName ? ", " + firstName : ""}! Your payment has been received and your booking is confirmed. Below you will find the details of ${back ? "your trips" : "your trip"}.`
              )
            : t(
                `Bedankt${firstName ? ", " + firstName : ""}! Uw boeking is bevestigd. Hieronder vindt u de gegevens van ${back ? "uw ritten" : "uw rit"}.`,
                `Thank you${firstName ? ", " + firstName : ""}! Your booking is confirmed. Below you will find the details of ${back ? "your trips" : "your trip"}.`
              ),
        })
      );

      const rows = [];
      // Het ritnummer is het nummer dat ook in het taxiID-portaal staat, zodat een
      // centralist de rit kan opzoeken. Alleen als dat ontbreekt tonen we de korte
      // taxiID-referentie als terugval.
      // Bij een retourboeking heeft elke rit een eigen nummer.
      if (back) {
        if (rideNumber) rows.push([t("Ritnummer heenrit", "Trip number outbound"), rideNumber]);
        else if (reference) rows.push([t("Referentie heenrit", "Reference outbound"), reference]);
        if (returnRideNumber) rows.push([t("Ritnummer terugrit", "Trip number return"), returnRideNumber]);
        else if (returnReference) rows.push([t("Referentie terugrit", "Reference return"), returnReference]);
        if (summary.roundTripCode) rows.push([t("Retourcode", "Return code"), summary.roundTripCode]);
      } else if (rideNumber) rows.push([t("Ritnummer", "Trip number"), rideNumber]);
      else if (reference) rows.push([t("Referentie", "Reference"), reference]);
      rows.push([back ? t("Heenrit: ophalen", "Outbound: pickup") : t("Ophalen", "Pickup"), summary.originAddress]);
      if (summary.stopAddress) rows.push([back ? t("Heenrit: tussenstop", "Outbound: stopover") : t("Tussenstop", "Stopover"), summary.stopAddress]);
      rows.push([back ? t("Heenrit: bestemming", "Outbound: destination") : t("Bestemming", "Destination"), summary.destinationAddress]);
      rows.push([back ? t("Heenrit: datum en tijd", "Outbound: date and time") : t("Datum en tijd", "Date and time"), formatLongDateTime(new Date(summary.dateTime))]);
      if (summary.flightNumber) rows.push([back ? t("Heenrit: vluchtnummer", "Outbound: flight number") : t("Vluchtnummer", "Flight number"), summary.flightNumber]);
      if (back) {
        rows.push([t("Terugrit: ophalen", "Return: pickup"), back.originAddress]);
        if (back.stopAddress) rows.push([t("Terugrit: tussenstop", "Return: stopover"), back.stopAddress]);
        rows.push([t("Terugrit: bestemming", "Return: destination"), back.destinationAddress]);
        rows.push([t("Terugrit: datum en tijd", "Return: date and time"), formatLongDateTime(new Date(back.dateTime))]);
        if (back.flightNumber) rows.push([t("Terugrit: vluchtnummer", "Return: flight number"), back.flightNumber]);
      }
      rows.push([t("Passagiers", "Passengers"), String(summary.passengerCount)]);
      if (summary.vehicleName) rows.push([t("Voertuig", "Vehicle"), [label(summary.vehicleName), summary.vehicleModel].filter(Boolean).join(" - ")]);
      rows.push([t("Bagage", "Luggage"), translateBaggageSummary(summary.baggage)]);
      if (summary.childSeatCount > 0) {
        rows.push([t("Zitverhoger", "Booster seat"), summary.childSeatCount === 1 ? t("1 zitverhoger", "1 booster seat") : t(`${summary.childSeatCount} zitverhogers`, `${summary.childSeatCount} booster seats`)]);
      }
      if (summary.note) rows.push([t("Opmerking", "Remark"), summary.note]);
      rows.push([t("Naam", "Name"), summary.name]);
      rows.push([t("Telefoonnummer", "Phone number"), summary.phoneNumber]);
      rows.push([t("E-mailadres", "Email address"), summary.email]);
      if (summary.discount) {
        rows.push([t("Prijs zonder korting", "Price without discount"), euro(summary.discount.originalTotalEuro)]);
        rows.push([t(`Korting (${formatDiscountCode(summary.discount.code)})`, `Discount (${formatDiscountCode(summary.discount.code)})`), `− ${euro(summary.discount.amountEuro)}`]);
      } else if (back && Number.isFinite(summary.outboundTotalEuro) && Number.isFinite(back.totalEuro)) {
        rows.push([t("Prijs heenrit", "Price outbound trip"), euro(summary.outboundTotalEuro)]);
        rows.push([t("Prijs terugrit", "Price return trip"), euro(back.totalEuro)]);
      }
      const totalLabel = paid ? t("Betaald", "Paid") : t("Totaalprijs", "Total price");
      rows.push([totalLabel, euro(summary.totalEuro)]);

      const list = el("dl", { class: "wnt-summary-list" });
      rows.forEach(([rowLabel, value]) => {
        const isTotal = rowLabel === totalLabel;
        list.appendChild(el("dt", { class: isTotal ? "wnt-summary-total" : undefined, text: rowLabel }));
        list.appendChild(el("dd", { class: isTotal ? "wnt-summary-total" : undefined, text: value }));
      });
      container.appendChild(el("div", { class: "wnt-summary" }, [list]));

      // Geen link naar de taxiID-ritpagina (Hans, 6 oktober 2026): die pagina
      // heeft een andere URL en opmaak dan onze website en wekt onrust bij
      // klanten, en annuleren door de klant is niet de bedoeling.
      container.appendChild(
        el("p", {
          class: "wnt-hint",
          text: back
            ? t("Wilt u iets wijzigen aan uw ritten? Neem dan telefonisch contact met ons op.", "Do you want to change anything about your trips? Please call us.")
            : t("Wilt u iets wijzigen aan uw rit? Neem dan telefonisch contact met ons op.", "Do you want to change anything about your trip? Please call us."),
        })
      );
      // Interne mededeling over de nog niet gekoppelde online betaling hoort
      // niet bij de klant; de overige waarschuwingen blijven staan.
      (warnings || [])
        .filter((w) => !/paymentMeta/i.test(w))
        .forEach((w) => container.appendChild(el("p", { class: "wnt-hint", text: tm(w) })));

      // 10 oktober 2026 (Hans): vanaf de bevestiging was er geen duidelijke
      // weg terug naar het beginscherm voor een volgende rit. De pagina wordt
      // opnieuw geladen op het adres zonder onze terugkeer-parameters
      // (?wnt_order=...), zodat het formulier helemaal schoon begint en de
      // pagina bovenaan staat.
      container.appendChild(
        el("button", {
          type: "button",
          class: "wnt-button wnt-button-primary wnt-new-booking",
          text: t("Nog een rit boeken", "Book another trip"),
          onclick: () => {
            window.location.href = currentReturnUrl();
          },
        })
      );
      return container;
    }

    function renderSuccessStep() {
      const result = state.bookResult;
      return renderSummaryView({
        summary: result.summary || buildSummaryFromState(result),
        rideNumber: result.rideNumber,
        reference: result.reference,
        returnRideNumber: result.returnRideNumber,
        returnReference: result.returnReference,
        warnings: result.warnings,
        paid: false,
      });
    }

    // Tussenscherm terwijl de browser naar de betaalpagina gaat.
    function renderRedirectStep() {
      const container = el("div", { class: "wnt-step" });
      container.appendChild(el("h2", { text: t("Even geduld…", "One moment…") }));
      container.appendChild(el("p", { text: t("U wordt doorgestuurd naar de beveiligde betaalpagina.", "You are being redirected to the secure payment page.") }));
      return container;
    }

    // Scherm na terugkeer van de betaalpagina (?wnt_order=...): wacht op de
    // bevestiging van de betaling en toont daarna de bevestiging, of een
    // duidelijke uitleg als het niet gelukt is.
    function renderPaymentStep() {
      const p = state.payment;
      const view = p.view;
      const status = view && view.status;
      const container = el("div", { class: "wnt-step" });
      const newBooking = () => {
        window.location.href = currentReturnUrl();
      };
      const phoneHint = t("Neem telefonisch contact met ons op als u vragen heeft.", "Please call us if you have any questions.");

      if (status === "completed") {
        return renderSummaryView({
          summary: view.summary,
          rideNumber: view.rideNumber,
          reference: view.reference,
          returnRideNumber: view.returnRideNumber,
          returnReference: view.returnReference,
          warnings: view.warnings,
          paid: true,
        });
      }

      if (status === "payment_failed") {
        container.appendChild(el("h2", { text: t("Betaling niet gelukt", "Payment failed") }));
        container.appendChild(
          el("p", {
            text:
              view.reason === "expired"
                ? t("De betaallink is verlopen. Er is niets afgeschreven en er is geen rit geboekt.", "The payment link has expired. Nothing has been charged and no trip has been booked.")
                : t("De betaling is geannuleerd of niet gelukt. Er is niets afgeschreven en er is geen rit geboekt.", "The payment was cancelled or failed. Nothing has been charged and no trip has been booked."),
          })
        );
        container.appendChild(
          el("button", { type: "button", class: "wnt-button wnt-button-primary", text: t("Opnieuw boeken", "Book again"), onclick: newBooking })
        );
        return container;
      }

      if (status === "refunded") {
        container.appendChild(el("h2", { text: t("Uw betaling is teruggestort", "Your payment has been refunded") }));
        container.appendChild(
          el("p", {
            text: t(
              "Uw betaling is gelukt, maar het gekozen voertuig bleek op dit tijdstip net niet meer beschikbaar. Er is geen rit geboekt en uw bedrag wordt teruggestort; dat kan een paar werkdagen duren.",
              "Your payment succeeded, but the chosen vehicle turned out to be no longer available at this time. No trip has been booked and your amount will be refunded; this can take a few working days."
            ),
          })
        );
        container.appendChild(el("p", { class: "wnt-hint", text: `${t("U kunt een ander tijdstip proberen.", "You can try a different time.")} ${phoneHint}` }));
        container.appendChild(
          el("button", { type: "button", class: "wnt-button wnt-button-primary", text: t("Opnieuw boeken", "Book again"), onclick: newBooking })
        );
        return container;
      }

      if (status === "needs_attention") {
        container.appendChild(el("h2", { text: t("Uw betaling is ontvangen", "Your payment has been received") }));
        container.appendChild(
          el("p", {
            text: t(
              "Uw betaling is gelukt, maar het vastleggen van uw rit vraagt om een handmatige controle. Wij nemen zo snel mogelijk contact met u op. Wilt u zekerheid, bel ons dan.",
              "Your payment succeeded, but recording your trip needs a manual check. We will contact you as soon as possible. If you want certainty, please call us."
            ),
          })
        );
        return container;
      }

      if (status === "unknown") {
        container.appendChild(el("h2", { text: t("Boeking niet gevonden", "Booking not found") }));
        container.appendChild(
          el("p", { text: `${t("We kunnen deze boeking niet meer vinden (de link is mogelijk te oud).", "We can no longer find this booking (the link may be too old).")} ${phoneHint}` })
        );
        container.appendChild(
          el("button", { type: "button", class: "wnt-button wnt-button-primary", text: t("Nieuwe boeking", "New booking"), onclick: newBooking })
        );
        return container;
      }

      // Nog onderweg: nog niet betaald (of de bevestiging moet nog komen), of de rit wordt vastgelegd.
      if (status === "awaiting_payment" && p.cancelled) {
        container.appendChild(el("h2", { text: t("Betaling niet voltooid", "Payment not completed") }));
        container.appendChild(
          el("p", { text: t("Er is niets afgeschreven en er is nog geen rit geboekt. U kunt de betaling opnieuw proberen.", "Nothing has been charged and no trip has been booked yet. You can try the payment again.") })
        );
        const row = el("div", { class: "wnt-row" });
        if (view.paymentUrl) {
          row.appendChild(
            el("button", {
              type: "button",
              class: "wnt-button wnt-button-primary",
              text: t("Opnieuw betalen", "Pay again"),
              onclick: () => {
                window.location.href = view.paymentUrl;
              },
            })
          );
        }
        row.appendChild(el("button", { type: "button", class: "wnt-button wnt-button-secondary", text: t("Nieuwe boeking", "New booking"), onclick: newBooking }));
        container.appendChild(row);
        return container;
      }

      container.appendChild(el("h2", { text: status === "processing" ? t("Uw rit wordt vastgelegd…", "Your trip is being recorded…") : t("Uw betaling wordt gecontroleerd…", "Your payment is being checked…") }));
      container.appendChild(
        el("p", {
          text:
            status === "processing"
              ? t(
                  "Uw betaling is ontvangen. We leggen nu uw rit vast; dit duurt een paar seconden. Sluit deze pagina nog niet.",
                  "Your payment has been received. We are now recording your trip; this takes a few seconds. Please do not close this page yet."
                )
              : t(
                  "We controleren of uw betaling is gelukt. Dit duurt meestal een paar seconden. Sluit deze pagina nog niet.",
                  "We are checking whether your payment succeeded. This usually takes a few seconds. Please do not close this page yet."
                ),
        })
      );
      if (p.error) container.appendChild(el("p", { class: "wnt-hint", text: p.error }));
      if (p.gaveUp) {
        container.appendChild(
          el("p", {
            class: "wnt-error",
            text: `${t(
              "Het duurt langer dan verwacht. Heeft u betaald, dan wordt uw rit nog verwerkt en ontvangt u een bevestiging per e-mail en sms.",
              "It is taking longer than expected. If you have paid, your trip will still be processed and you will receive a confirmation by email and text message."
            )} ${phoneHint}`,
          })
        );
      }
      return container;
    }

    // Taalknop NL | EN (alleen als het widget-element data-lang-switch="on"
    // heeft). De keuze geldt voor dit bezoek (sessionStorage) en wint van de
    // automatische taalherkenning.
    function renderLanguageSwitch() {
      if (root.dataset.langSwitch !== "on") return null;
      const bar = el("div", { class: "wnt-lang-switch", role: "group", "aria-label": t("Taal", "Language") });
      [["nl", "NL"], ["en", "EN"]].forEach(([code, text]) => {
        bar.appendChild(
          el("button", {
            type: "button",
            class: "wnt-lang-button" + (LANG === code ? " wnt-lang-button-active" : ""),
            "aria-pressed": LANG === code ? "true" : "false",
            text,
            onclick: () => {
              LANG_OVERRIDE = code;
              try {
                window.sessionStorage.setItem("wnt-lang", code);
              } catch (err) {
                /* geen opslag beschikbaar: de keuze geldt dan alleen tot de volgende paginalading */
              }
              applyLanguage(root);
              state.fieldErrors = {};
              render();
            },
          })
        );
      });
      return bar;
    }

    let lastRenderedStep = null;
    const SCROLL_TOP_OFFSET_PX = 90;
    // Terug van de betaalpagina op een lange pagina (bijv. de homepage): de
    // klant landt dan bovenaan de pagina en ziet zijn bevestiging niet. Eenmalig
    // naar het formulier scrollen zodra de status getoond wordt.
    let pendingReturnScroll = false;
    function scrollWidgetIntoView() {
      const top = root.getBoundingClientRect().top;
      window.scrollTo({ top: window.scrollY + top - SCROLL_TOP_OFFSET_PX, behavior: "auto" });
    }

    function render() {
      resetAirportOnlyState();
      root.innerHTML = "";
      const wrapper = el("div", { class: "wnt-widget" });

      if (state.loadError) {
        wrapper.appendChild(el("p", { class: "wnt-error", text: state.loadError }));
        root.appendChild(wrapper);
        return;
      }
      if (state.step === "loading") {
        wrapper.appendChild(el("p", { class: "wnt-hint", text: t("Even laden…", "Loading…") }));
        root.appendChild(wrapper);
        return;
      }

      const steps = ["ride", "baggage", "vehicles", "details", "success"];
      const stepLabels = [t("Rit", "Trip"), t("Bagage", "Luggage"), t("Voertuig", "Vehicle"), t("Gegevens", "Details"), t("Klaar", "Done")];
      // Tijdens het betalen staat de klant in "Gegevens"; pas als de betaling
      // is bevestigd en de rit vastligt, is het "Klaar".
      const activeStep =
        state.step === "payment"
          ? state.payment && state.payment.view && state.payment.view.status === "completed"
            ? "success"
            : "details"
          : state.step === "redirecting" || state.step === "spoed"
            ? "details"
            : state.step;
      // Testomgeving (29 oktober 2026): de backend meldt testEnvironment in /api/config.
      if (state.config && state.config.testEnvironment) {
        wrapper.appendChild(
          el("p", {
            class: "wnt-test-banner",
            text: t("TESTOMGEVING: dit is niet het echte boekingsformulier. Er wordt geen taxi voor u geboekt.", "TEST ENVIRONMENT: this is not the real booking form. No taxi will be booked for you."),
          })
        );
      }
      const progress = el("div", { class: "wnt-progress" });
      steps.forEach((s, i) => {
        progress.appendChild(
          el("span", { class: "wnt-progress-step" + (activeStep === s ? " wnt-progress-step-active" : "") }, [
            `${i + 1}.`,
            el("span", { class: "wnt-progress-label", text: ` ${stepLabels[i]}` }),
          ])
        );
      });
      wrapper.appendChild(progress);
      const languageSwitch = renderLanguageSwitch();
      if (languageSwitch) wrapper.appendChild(languageSwitch);

      if (state.step === "ride") wrapper.appendChild(renderRideStep());
      else if (state.step === "baggage") wrapper.appendChild(renderBaggageStep());
      else if (state.step === "vehicles") wrapper.appendChild(renderVehiclesStep());
      else if (state.step === "details") wrapper.appendChild(renderDetailsStep());
      else if (state.step === "success") wrapper.appendChild(renderSuccessStep());
      else if (state.step === "redirecting") wrapper.appendChild(renderRedirectStep());
      else if (state.step === "payment") wrapper.appendChild(renderPaymentStep());
      else if (state.step === "spoed") wrapper.appendChild(renderSpoedStep());

      root.appendChild(wrapper);

      // Nieuwe stap: naar de bovenkant van het formulier scrollen (14 oktober
      // 2026, Hans: bij doorklikken kwam hij niet altijd boven in het volgende
      // scherm). Alleen als de bovenkant van het formulier boven het beeld
      // staat; ruimte erboven voor een vaste kop van de website.
      if (lastRenderedStep !== null && lastRenderedStep !== state.step) {
        const top = root.getBoundingClientRect().top;
        if (top < 0) window.scrollTo({ top: window.scrollY + top - SCROLL_TOP_OFFSET_PX, behavior: "auto" });
      }
      lastRenderedStep = state.step;

      if (pendingReturnScroll && state.step !== "loading") {
        pendingReturnScroll = false;
        scrollWidgetIntoView();
        // De pagina eromheen (afbeeldingen, Elementor) kan na het laden nog
        // verspringen: nogmaals uitlijnen zodra alles geladen is.
        if (document.readyState !== "complete") {
          window.addEventListener("load", () => scrollWidgetIntoView(), { once: true });
        }
      }
    }

    // Vertaalplugins (GTranslate, Google Translate, Weglot, ...) wisselen de
    // taal vaak ná het laden van de pagina door het lang-attribuut of een
    // klasse op <html> aan te passen. Dan nemen we de nieuwe taal over.
    if (typeof MutationObserver !== "undefined") {
      let languageTimer = null;
      new MutationObserver(() => {
        if (languageTimer) clearTimeout(languageTimer);
        languageTimer = setTimeout(() => {
          languageTimer = null;
          if (applyLanguage(root)) {
            state.fieldErrors = {};
            render();
          }
        }, 150);
      }).observe(document.documentElement, { attributes: true, attributeFilter: ["lang", "class"] });
    }

    // Terug van de betaalpagina met de browser-terugknop: het formulier
    // staat dan (via de back/forward-cache) nog "Bezig…" -- weer bruikbaar maken.
    window.addEventListener("pageshow", (event) => {
      if (event.persisted && (state.step === "redirecting" || state.submitting)) {
        state.step = "details";
        state.submitting = false;
        render();
      }
    });

    // Terugkeer van de betaalpagina (?wnt_order=...): direct de status tonen,
    // het formulier zelf is dan niet meer nodig.
    const returnOrderId = getReturnOrderId();
    if (returnOrderId) {
      pendingReturnScroll = true;
      startPaymentReturn(returnOrderId);
    } else {
      fetchConfig();
    }
  }

  function init() {
    ensureStylesheet(() => {
      document.querySelectorAll("[data-wnt-widget]").forEach(createWidget);
    });
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
