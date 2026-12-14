<?php
declare(strict_types=1);

// Только CLI. Подменяем источник ввода и профиль локальной фикстуры, без HTTP-сервера.
namespace {
    if (PHP_SAPI !== 'cli') exit(1);
    require __DIR__.'/lead-captcha-fixture.php';
    function fixtureInput(string $file, ...$args): string|false {
        return $file === 'php://input' ? $GLOBALS['raw'] : file_get_contents($file, ...$args);
    }
}
namespace SiteLeads { const PHP_SAPI = 'cli-server'; }
namespace Sadovye {
    const PHP_SAPI = 'cli-server';
    function file_get_contents(...$args) { return \fixtureInput(...$args); }
}
namespace ZhkU {
    const PHP_SAPI = 'cli-server';
    function file_get_contents(...$args) { return \fixtureInput(...$args); }
}
namespace DomLead {
    function file_get_contents(...$args) { return \fixtureInput(...$args); }
}
namespace {
    [$script,$site,$entry,$path,$origin,$id] = $argv;
    $raw = stream_get_contents(STDIN);
    parse_str(parse_url($path, PHP_URL_QUERY) ?? '', $_GET);
    $_SERVER = ['REQUEST_URI'=>$path,'HTTP_HOST'=>substr($origin,7),'REMOTE_ADDR'=>'127.0.0.1',
        'HTTP_ORIGIN'=>$origin,'HTTP_X_SK_REQUEST'=>'1','HTTP_X_LEAD_REQUEST'=>'1',
        'CONTENT_TYPE'=>'application/json','CONTENT_LENGTH'=>strlen($raw),
        'REQUEST_METHOD'=>$raw === '' ? 'GET' : 'POST','HTTP_IDEMPOTENCY_KEY'=>$id];
    http_response_code(200);
    register_shutdown_function(static fn()=>print("\n".http_response_code()));
    $endpoint = 'leads';
    require $entry;
}
