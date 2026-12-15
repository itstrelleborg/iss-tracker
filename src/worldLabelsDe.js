/**
 * Kuratierte deutsche Kartenbeschriftungen (Länder & Ozeane) für die
 * Satelliten- und Dark-Grundkarte mit Prioritätsstufen (tier 1–3) für
 * automatisches maßstabs- und kollisionsbasiertes Decluttering.
 *
 * tier 1: Globale Übersicht (immer bevorzugt)
 * tier 2: Kontinentaler Maßstab
 * tier 3: Regionaler Maßstab (eng beieinanderliegende Länder, z. B. Mitteleuropa)
 */

export const GERMAN_MAP_LABELS = [
  // Europa
  { name: "Deutschland", lat: 51.2, lon: 10.4, kind: "country", tier: 1 },
  { name: "Frankreich", lat: 46.6, lon: 2.4, kind: "country", tier: 2 },
  { name: "Spanien", lat: 40.3, lon: -3.7, kind: "country", tier: 2 },
  { name: "Italien", lat: 42.8, lon: 12.6, kind: "country", tier: 2 },
  { name: "Vereinigtes Königreich", lat: 54.4, lon: -2.6, kind: "country", tier: 2 },
  { name: "Polen", lat: 52.1, lon: 19.4, kind: "country", tier: 2 },
  { name: "Ukraine", lat: 49.0, lon: 31.4, kind: "country", tier: 2 },
  { name: "Schweden", lat: 62.4, lon: 16.5, kind: "country", tier: 2 },
  { name: "Island", lat: 64.9, lon: -18.6, kind: "country", tier: 2 },
  { name: "Norwegen", lat: 64.5, lon: 11.5, kind: "country", tier: 3 },
  { name: "Finnland", lat: 64.5, lon: 26.0, kind: "country", tier: 3 },
  { name: "Rumänien", lat: 45.9, lon: 24.9, kind: "country", tier: 3 },
  { name: "Griechenland", lat: 39.2, lon: 22.0, kind: "country", tier: 3 },
  { name: "Österreich", lat: 47.6, lon: 14.1, kind: "country", tier: 3 },
  { name: "Schweiz", lat: 46.8, lon: 8.2, kind: "country", tier: 3 },

  // Asien
  { name: "Russland", lat: 61.5, lon: 96.0, kind: "country", tier: 1 },
  { name: "Kasachstan", lat: 48.2, lon: 67.3, kind: "country", tier: 1 },
  { name: "China", lat: 35.8, lon: 103.8, kind: "country", tier: 1 },
  { name: "Indien", lat: 22.5, lon: 79.0, kind: "country", tier: 1 },
  { name: "Saudi-Arabien", lat: 24.0, lon: 44.5, kind: "country", tier: 1 },
  { name: "Indonesien", lat: -2.2, lon: 117.5, kind: "country", tier: 1 },
  { name: "Türkei", lat: 39.1, lon: 35.2, kind: "country", tier: 2 },
  { name: "Iran", lat: 32.5, lon: 53.7, kind: "country", tier: 2 },
  { name: "Pakistan", lat: 30.2, lon: 69.3, kind: "country", tier: 2 },
  { name: "Mongolei", lat: 46.9, lon: 103.8, kind: "country", tier: 2 },
  { name: "Japan", lat: 36.4, lon: 138.2, kind: "country", tier: 2 },
  { name: "Thailand", lat: 15.5, lon: 101.0, kind: "country", tier: 2 },
  { name: "Philippinen", lat: 12.6, lon: 122.6, kind: "country", tier: 2 },
  { name: "Papua-Neuguinea", lat: -6.3, lon: 144.8, kind: "country", tier: 2 },
  { name: "Südkorea", lat: 36.4, lon: 127.8, kind: "country", tier: 3 },
  { name: "Vietnam", lat: 15.9, lon: 107.8, kind: "country", tier: 3 },
  { name: "Malaysia", lat: 4.1, lon: 109.5, kind: "country", tier: 3 },

  // Afrika
  { name: "Ägypten", lat: 26.8, lon: 30.8, kind: "country", tier: 1 },
  { name: "Algerien", lat: 28.2, lon: 2.6, kind: "country", tier: 1 },
  { name: "DR Kongo", lat: -2.8, lon: 23.6, kind: "country", tier: 1 },
  { name: "Südafrika", lat: -29.0, lon: 24.5, kind: "country", tier: 1 },
  { name: "Libyen", lat: 27.0, lon: 17.2, kind: "country", tier: 2 },
  { name: "Marokko", lat: 31.8, lon: -6.2, kind: "country", tier: 2 },
  { name: "Sudan", lat: 16.0, lon: 30.0, kind: "country", tier: 2 },
  { name: "Äthiopien", lat: 9.0, lon: 39.6, kind: "country", tier: 2 },
  { name: "Nigeria", lat: 9.6, lon: 8.1, kind: "country", tier: 2 },
  { name: "Kenia", lat: 0.4, lon: 37.9, kind: "country", tier: 2 },
  { name: "Tansania", lat: -6.3, lon: 34.9, kind: "country", tier: 2 },
  { name: "Angola", lat: -12.3, lon: 17.5, kind: "country", tier: 2 },
  { name: "Namibia", lat: -22.2, lon: 17.2, kind: "country", tier: 2 },
  { name: "Madagaskar", lat: -19.0, lon: 46.7, kind: "country", tier: 2 },

  // Nord- & Südamerika
  { name: "Kanada", lat: 57.5, lon: -106.0, kind: "country", tier: 1 },
  { name: "Vereinigte Staaten", lat: 39.5, lon: -98.5, kind: "country", tier: 1 },
  { name: "Mexiko", lat: 23.6, lon: -102.5, kind: "country", tier: 1 },
  { name: "Grönland", lat: 72.0, lon: -41.0, kind: "country", tier: 1 },
  { name: "Brasilien", lat: -11.5, lon: -53.0, kind: "country", tier: 1 },
  { name: "Argentinien", lat: -36.5, lon: -64.5, kind: "country", tier: 1 },
  { name: "Kolumbien", lat: 4.1, lon: -73.1, kind: "country", tier: 2 },
  { name: "Peru", lat: -9.8, lon: -75.0, kind: "country", tier: 2 },
  { name: "Bolivien", lat: -16.7, lon: -64.7, kind: "country", tier: 2 },
  { name: "Chile", lat: -35.5, lon: -71.2, kind: "country", tier: 2 },
  { name: "Venezuela", lat: 7.4, lon: -66.1, kind: "country", tier: 3 },

  // Ozeanien & Antarktis
  { name: "Australien", lat: -25.3, lon: 134.5, kind: "country", tier: 1 },
  { name: "Neuseeland", lat: -42.4, lon: 172.5, kind: "country", tier: 2 },
  { name: "Antarktis", lat: -80.0, lon: 0.0, kind: "country", tier: 1 },

  // Ozeane
  { name: "Atlantischer Ozean", lat: 22.0, lon: -42.0, kind: "ocean", tier: 1 },
  { name: "Südatlantik", lat: -28.0, lon: -18.0, kind: "ocean", tier: 1 },
  { name: "Pazifischer Ozean", lat: 14.0, lon: -148.0, kind: "ocean", tier: 1 },
  { name: "Südpazifik", lat: -28.0, lon: -128.0, kind: "ocean", tier: 1 },
  { name: "Indischer Ozean", lat: -20.0, lon: 78.0, kind: "ocean", tier: 1 }
];
