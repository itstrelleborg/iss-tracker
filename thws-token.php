<?php
/**
 * Lokaler XAMPP-Helfer für THWS ArcGIS Enterprise Portal Token (Code 499)
 *
 * Sicherheitshinweis:
 * - Nur über localhost (127.0.0.1 / ::1) zulässig – für permanente öffentliche
 *   Server stattdessen die Velocity-Services im THWS-Portal auf „Jeder (öffentlich)“
 *   teilen und diese Datei nicht im öffentlichen Webroot betreiben.
 * - Fester Ziel-Endpunkt (kein offener SSRF-Proxy), strikte TLS-Zertifikatsprüfung,
 *   keine Speicherung von Zugangsdaten.
 */

header("Content-Type: application/json; charset=utf-8");
header("Cache-Control: no-store");
header("X-Content-Type-Options: nosniff");

if ($_SERVER["REQUEST_METHOD"] !== "POST") {
    http_response_code(405);
    echo json_encode(["error" => ["message" => "Nur POST erlaubt."]]);
    exit;
}

// Least Privilege: Nur lokale Aufrufe (XAMPP / Entwicklungsrechner) erlauben
$remoteIp = $_SERVER["REMOTE_ADDR"] ?? "";
if (!in_array($remoteIp, ["127.0.0.1", "::1"], true)) {
    http_response_code(403);
    echo json_encode(["error" => ["message" => "Token-Helfer ist nur lokal über localhost zulässig."]]);
    exit;
}

// Localhost-CSRF-Schutz: striktes application/json + Same-Origin prüfen
$contentType = strtolower($_SERVER["CONTENT_TYPE"] ?? "");
if (strpos($contentType, "application/json") !== 0) {
    http_response_code(415);
    echo json_encode(["error" => ["message" => "Content-Type application/json erforderlich."]]);
    exit;
}

$fetchSite = strtolower($_SERVER["HTTP_SEC_FETCH_SITE"] ?? "");
if ($fetchSite !== "" && !in_array($fetchSite, ["same-origin", "none"], true)) {
    http_response_code(403);
    echo json_encode(["error" => ["message" => "Cross-Site-Anfragen sind nicht zulässig."]]);
    exit;
}

$origin = $_SERVER["HTTP_ORIGIN"] ?? "";
if ($origin !== "") {
    $originHost = strtolower((string)parse_url($origin, PHP_URL_HOST));
    if (!in_array($originHost, ["localhost", "127.0.0.1", "::1"], true)) {
        http_response_code(403);
        echo json_encode(["error" => ["message" => "Nicht zulässiger Origin."]]);
        exit;
    }
}

// Begrenzte Body-Größe gegen DoS & strikte JSON-Prüfung
$raw = file_get_contents("php://input", false, null, 0, 4096);
$input = json_decode((string)$raw, true);
if (!is_array($input)) {
    http_response_code(400);
    echo json_encode(["error" => ["message" => "Ungültige JSON-Anfrage."]]);
    exit;
}

$username = trim((string)($input["username"] ?? ""));
$password = (string)($input["password"] ?? "");

if ($username === "" || $password === "" || strlen($username) > 128 || strlen($password) > 256) {
    http_response_code(400);
    echo json_encode(["error" => ["message" => "Bitte gültigen THWS-Benutzernamen und Passwort eingeben."]]);
    exit;
}

// Fester, nicht vom Client manipulierbarer THWS-Portal-Endpunkt (eliminiert SSRF)
const THWS_TOKEN_ENDPOINT = "https://gislabor101.fkv.thws.de/portal/sharing/rest/generateToken";

$postFields = http_build_query([
    "username" => $username,
    "password" => $password,
    "client" => "requestip",
    "expiration" => "120",
    "f" => "json"
]);

$caBundlePath = __DIR__ . DIRECTORY_SEPARATOR . "certs" . DIRECTORY_SEPARATOR . "thws-root-ca.pem";
$responseBody = false;
$httpStatus = 500;

if (function_exists("curl_init")) {
    $ch = curl_init(THWS_TOKEN_ENDPOINT);
    $curlOpts = [
        CURLOPT_POST => true,
        CURLOPT_POSTFIELDS => $postFields,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_TIMEOUT => 15,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_HTTPHEADER => ["Content-Type: application/x-www-form-urlencoded"],
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_SSL_VERIFYHOST => 2
    ];
    if (is_file($caBundlePath)) {
        $curlOpts[CURLOPT_CAINFO] = $caBundlePath;
    }
    curl_setopt_array($ch, $curlOpts);
    $responseBody = curl_exec($ch);
    $httpStatus = (int)curl_getinfo($ch, CURLINFO_HTTP_CODE);
    $curlErr = curl_error($ch);
    curl_close($ch);

    if ($responseBody === false) {
        error_log("[thws-token] Upstream cURL error: " . $curlErr);
        http_response_code(502);
        echo json_encode([
            "error" => [
                "message" => "Verbindung zum THWS-Portal fehlgeschlagen (Netzwerk/VPN oder TLS-Zertifikat prüfen)."
            ]
        ]);
        exit;
    }
} else {
    $sslCtx = [
        "verify_peer" => true,
        "verify_peer_name" => true
    ];
    if (is_file($caBundlePath)) {
        $sslCtx["cafile"] = $caBundlePath;
    }
    $ctx = stream_context_create([
        "http" => [
            "method" => "POST",
            "header" => "Content-Type: application/x-www-form-urlencoded\r\n",
            "content" => $postFields,
            "timeout" => 15,
            "ignore_errors" => true
        ],
        "ssl" => $sslCtx
    ]);
    $responseBody = @file_get_contents(THWS_TOKEN_ENDPOINT, false, $ctx);
    $httpStatus = 200;
    if ($responseBody === false) {
        error_log("[thws-token] Upstream stream error");
        http_response_code(502);
        echo json_encode(["error" => ["message" => "Verbindung zum THWS-Portal fehlgeschlagen."]]);
        exit;
    }
}

$decoded = json_decode($responseBody, true);
if (!is_array($decoded)) {
    http_response_code(502);
    echo json_encode(["error" => ["message" => "Unerwartete Antwort vom THWS-Portal."]]);
    exit;
}

http_response_code($httpStatus >= 400 ? $httpStatus : 200);
echo json_encode($decoded);
