/**
 * Lädt die aktuelle Besatzung der Internationalen Raumstation (ISS)
 * über Open Notify (astros.json via lokalem XAMPP-Proxy iss-crew.php).
 */

export async function fetchIssCrew() {
  try {
    const res = await fetch("./iss-crew.php", { cache: "no-store" });
    if (!res.ok) throw new Error(`Crew HTTP ${res.status}`);
    const data = await res.json();
    const allPeople = Array.isArray(data?.people) ? data.people : [];
    const issCrew = allPeople
      .filter((p) => String(p.craft || "").toUpperCase() === "ISS")
      .map((p) => p.name)
      .filter(Boolean);

    return {
      ok: data?.message === "success",
      source: data?.message === "success" ? "Open Notify (Live)" : "Fallback",
      count: issCrew.length,
      members: issCrew
    };
  } catch (err) {
    console.warn("ISS-Crew konnte nicht geladen werden:", err);
    return {
      ok: false,
      source: "Nicht verfügbar",
      count: 0,
      members: []
    };
  }
}
