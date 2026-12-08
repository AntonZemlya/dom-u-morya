<?php
declare(strict_types=1);

if (!function_exists('fixtureCaptcha')) {
    define('SITE_LEADS_TEST_CAPTCHA', 'fixtureCaptcha');

    function fixtureCaptcha(string $url, array $params): array
    {
        $token = $params['token'] ?? '';
        if ($token === 'fixture-outage') {
            return [28, 0, null];
        }
        $data = explode(':', $token);
        if (count($data) === 3 && $data[0] === 'fixture-valid') {
            $path = getenv('LEAD_FIXTURE_DIR').'/used-'.$data[2];
            if (preg_match('/\A[a-f0-9]{32}\z/', $data[2]) && ($file = @fopen($path, 'x'))) {
                fclose($file);
                return [0, 200, ['status' => 'ok', 'host' => $data[1]]];
            }
        }
        return [0, 200, ['status' => 'failed', 'message' => 'Invalid or expired Token']];
    }
}
