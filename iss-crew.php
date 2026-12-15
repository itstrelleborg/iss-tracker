<?php
/**
 * Server-Helfer für die zweite Open-Notify-Schnittstelle (aktuelle ISS-Crew):
 * http://api.open-notify.org/astros.json
 * Verhindert Mixed-Content-/CORS-Probleme im Browser, sanitiert die Antwort
 * und cacht sie 30 Minuten lang sicher im privaten Projekt-Cache-Ordner.
 */

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: public, max-age=1800");
header("X-Content-Type-Options: nosniff");

if (!in_array($_SERVER["REQUEST_METHOD"] ?? "GET", ["GET", "HEAD"], true)) {
    http_response_code(405);
    echo json_encode(["error" => "Nur GET erlaubt."]);
    exit;
}

$cacheDir = __DIR__ . DIRECTORY_SEPARATOR . "cache";
if (!is_dir($cacheDir)) {
    @mkdir($cacheDir, 0750, true);
}
$cacheFile = $cacheDir . DIRECTORY_SEPARATOR . "iss_astros.json";
$cacheTtlSec = 1800;

if (is_file($cacheFile) && (time() - filemtime($cacheFile)) < $cacheTtlSec) {
    $cached = @file_get_contents($cacheFile);
    if ($cached !== false && strlen($cached) > 20) {
        $cachedDecoded = json_decode($cached, true);
        if (is_array($cachedDecoded) && isset($cachedDecoded["people"])) {
            echo $cached;
            exit;
        }
    }
}

$url = "http://api.open-notify.org/astros.json";
$body = false;

if (function_exists("curl_init")) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 8,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 2,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTP | CURLPROTO_HTTPS
    ]);
    $body = curl_exec($ch);
    curl_close($ch);
} else {
    $ctx = stream_context_create(["http" => ["timeout" => 8, "max_redirects" => 2]]);
    $body = @file_get_contents($url, false, $ctx);
}

if ($body !== false) {
    $decoded = json_decode($body, true);
    if (is_array($decoded) && isset($decoded["people"]) && is_array($decoded["people"])) {
        $cleanPeople = [];
        foreach ($decoded["people"] as $person) {
            if (!is_array($person) || !isset($person["name"], $person["craft"])) {
                continue;
            }
            $name = substr(trim((string)$person["name"]), 0, 80);
            $craft = substr(trim((string)$person["craft"]), 0, 32);
            if ($name !== "" && $craft !== "") {
                $cleanPeople[] = ["name" => $name, "craft" => $craft];
            }
        }
        $safeJson = json_encode([
            "message" => "success",
            "number" => count($cleanPeople),
            "people" => $cleanPeople
        ]);
        if ($safeJson !== false) {
            @file_put_contents($cacheFile, $safeJson, LOCK_EX);
            echo $safeJson;
            exit;
        }
    }
}

// Fallback falls Open Notify kurzzeitig nicht antwortet
echo json_encode([
    "message" => "fallback",
    "number" => 7,
    "people" => [
        ["name" => "ISS Expedition Crew (Open Notify aktuell nicht erreichbar)", "craft" => "ISS"]
    ]
]);
