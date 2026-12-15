/**
 * Übersetzt Ländernamen aus Esri World Countries / ArcGIS Velocity zuverlässig ins Deutsche.
 * Nutzt primär die eingebaute Browser-API `Intl.DisplayNames(["de"], { type: "region" })`
 * über den 2-stelligen ISO-Code (deckt alle Staaten weltweit ab) + englisches Fallback-Wörterbuch.
 */

let regionDisplayDe = null;
try {
  if (typeof Intl !== "undefined" && typeof Intl.DisplayNames === "function") {
    regionDisplayDe = new Intl.DisplayNames(["de"], { type: "region" });
  }
} catch {
  regionDisplayDe = null;
}

const ENGLISH_TO_GERMAN = {
  "russian federation": "Russland",
  "russia": "Russland",
  "united states": "Vereinigte Staaten",
  "united states of america": "Vereinigte Staaten",
  "united kingdom": "Vereinigtes Königreich",
  "germany": "Deutschland",
  "austria": "Österreich",
  "switzerland": "Schweiz",
  "france": "Frankreich",
  "italy": "Italien",
  "spain": "Spanien",
  "portugal": "Portugal",
  "poland": "Polen",
  "czech republic": "Tschechien",
  "czechia": "Tschechien",
  "slovakia": "Slowakei",
  "hungary": "Ungarn",
  "romania": "Rumänien",
  "bulgaria": "Bulgarien",
  "greece": "Griechenland",
  "turkey": "Türkei",
  "türkiye": "Türkei",
  "ukraine": "Ukraine",
  "belarus": "Belarus",
  "netherlands": "Niederlande",
  "belgium": "Belgien",
  "luxembourg": "Luxemburg",
  "denmark": "Dänemark",
  "norway": "Norwegen",
  "sweden": "Schweden",
  "finland": "Finnland",
  "iceland": "Island",
  "ireland": "Irland",
  "croatia": "Kroatien",
  "slovenia": "Slowenien",
  "serbia": "Serbien",
  "bosnia and herzegovina": "Bosnien und Herzegowina",
  "montenegro": "Montenegro",
  "albania": "Albanien",
  "north macedonia": "Nordmazedonien",
  "estonia": "Estland",
  "latvia": "Lettland",
  "lithuania": "Litauen",
  "moldova": "Republik Moldau",
  "kazakhstan": "Kasachstan",
  "uzbekistan": "Usbekistan",
  "turkmenistan": "Turkmenistan",
  "kyrgyzstan": "Kirgisistan",
  "tajikistan": "Tadschikistan",
  "mongolia": "Mongolei",
  "china": "China",
  "japan": "Japan",
  "south korea": "Südkorea",
  "north korea": "Nordkorea",
  "india": "Indien",
  "pakistan": "Pakistan",
  "afghanistan": "Afghanistan",
  "iran": "Iran",
  "iraq": "Irak",
  "saudi arabia": "Saudi-Arabien",
  "united arab emirates": "Vereinigte Arabische Emirate",
  "egypt": "Ägypten",
  "libya": "Libyen",
  "algeria": "Algerien",
  "morocco": "Marokko",
  "tunisia": "Tunesien",
  "south africa": "Südafrika",
  "ethiopia": "Äthiopien",
  "kenya": "Kenia",
  "tanzania": "Tansania",
  "nigeria": "Nigeria",
  "cameroon": "Kamerun",
  "democratic republic of the congo": "Demokratische Republik Kongo",
  "congo drc": "Demokratische Republik Kongo",
  "republic of the congo": "Republik Kongo",
  "madagascar": "Madagaskar",
  "canada": "Kanada",
  "mexico": "Mexiko",
  "brazil": "Brasilien",
  "argentina": "Argentinien",
  "chile": "Chile",
  "peru": "Peru",
  "colombia": "Kolumbien",
  "venezuela": "Venezuela",
  "bolivia": "Bolivien",
  "paraguay": "Paraguay",
  "uruguay": "Uruguay",
  "ecuador": "Ecuador",
  "australia": "Australien",
  "new zealand": "Neuseeland",
  "indonesia": "Indonesien",
  "philippines": "Philippinen",
  "thailand": "Thailand",
  "vietnam": "Vietnam",
  "malaysia": "Malaysia",
  "papua new guinea": "Papua-Neuguinea",
  "greenland": "Grönland",
  "antarctica": "Antarktis",
  "western sahara": "Westsahara",
  "syria": "Syrien",
  "jordan": "Jordanien",
  "lebanon": "Libanon",
  "israel": "Israel",
  "yemen": "Jemen",
  "oman": "Oman",
  "georgia": "Georgien",
  "armenia": "Armenien",
  "azerbaijan": "Aserbaidschan",
  "cyprus": "Zypern",
  "cuba": "Kuba",
  "dominican republic": "Dominikanische Republik",
  "falkland islands": "Falklandinseln",
  "french guiana": "Französisch-Guayana",
  "new caledonia": "Neukaledonien",
  "svalbard": "Spitzbergen"
};

/**
 * Übersetzt einen Ländernamen anhand von ISO-2-Code und/oder englischem Namen ins Deutsche.
 */
export function localizeCountryNameDe(rawName, isoCode = null) {
  // 1. Primär über 2-stelligen ISO-Code mit Intl.DisplayNames("de")
  if (isoCode && regionDisplayDe) {
    const cleanIso = String(isoCode).trim().toUpperCase();
    if (/^[A-Z]{2}$/.test(cleanIso)) {
      try {
        const localized = regionDisplayDe.of(cleanIso);
        if (localized && localized.toUpperCase() !== cleanIso) {
          return localized;
        }
      } catch {
        // Fallback auf Wörterbuch
      }
    }
  }

  // 2. Fallback über englisches Wörterbuch
  if (rawName) {
    const cleaned = String(rawName).trim();
    const mapped = ENGLISH_TO_GERMAN[cleaned.toLowerCase()];
    if (mapped) return mapped;
    return cleaned;
  }

  return "Unbekanntes Gebiet";
}
