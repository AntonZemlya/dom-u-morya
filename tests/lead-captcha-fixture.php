<?php
declare(strict_types=1);

if (!function_exists('fixtureCaptcha')) {
    define('SITE_LEADS_TEST_CAPTCHA', 'fixtureCaptcha');

    function fixtureCaptcha(string $url, array $params): array
    {
        $token = $params['token'] ?? '';
        $error = match ($token) {
            'fixture-outage' => [28, 0, null],
            'fixture-http5xx' => [0, 503, null],
            'fixture-malformed' => [0, 200, ['status' => 'ok', 'host' => []]],
            'fixture-bot-rejected' => [0, 200, ['status' => 'failed', 'message' => '']],
            'fixture-expired' => [0, 200, ['status' => 'failed', 'message' => 'Invalid or expired Token.']],
            default => null,
        };
        if ($error !== null) {
            return $error;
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
