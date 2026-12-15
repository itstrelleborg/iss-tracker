/**
 * Lädt die aktuelle Besatzung der Internationalen Raumstation (ISS):
 * 1. Primär über den lokalen PHP-Proxy (./iss-crew.php, z. B. XAMPP/Apache).
 * 2. Automatischer Fallback auf den statischen JSON-Snapshot (./assets/iss-crew.json)
 *    für statisches Hosting wie GitHub Pages (aktualisiert per GitHub Action).
 */

function parseCrewPayload(data, sourceLabel) {
  const allPeople = Array.isArray(data?.people) ? data.people : [];
  const issCrew = allPeople
    .filter((p) => String(p?.craft || "").toUpperCase() === "ISS")
    .map((p) => String(p?.name || "").trim())
    .filter(Boolean);

  if (issCrew.length === 0) return null;

  return {
    ok: data?.message === "success",
    source: sourceLabel,
    count: issCrew.length,
    members: issCrew
  };
}

async function fetchJsonEndpoint(url, requireJsonContentType) {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok) return null;
  if (requireJsonContentType) {
    const contentType = (res.headers.get("content-type") || "").toLowerCase();
    if (!contentType.includes("application/json")) return null;
  }
  return res.json();
}

export async function fetchIssCrew() {
  const sources = [
    { url: "./iss-crew.php", requireJsonContentType: true, label: "Open Notify (Live-Proxy)" },
    { url: "./assets/iss-crew.json", requireJsonContentType: false, label: "Open Notify (Snapshot)" }
  ];

  for (const src of sources) {
    try {
      const data = await fetchJsonEndpoint(src.url, src.requireJsonContentType);
      const parsed = parseCrewPayload(data, src.label);
      if (parsed) return parsed;
    } catch {
      // Nächste Quelle versuchen
    }
  }

  return {
    ok: false,
    source: "Nicht verfügbar",
    count: 0,
    members: []
  };
}
