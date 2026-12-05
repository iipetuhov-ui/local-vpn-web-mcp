# local-vpn-web-mcp

Локальный MCP‑сервер, который даёт MCP‑совместимому ИИ веб‑доступ **с этого Windows‑ПК**: запросы проходят через текущую маршрутизацию ОС и VPN, A/AAAA‑разрешение использует системный DNS‑резолвер, а внешний IP совпадает с IP сетевого маршрута этого компьютера.

## Что важно

- Сервер направляет через ПК только те запросы, которые ИИ выполняет его инструментами. Он не может перенаправить встроенный браузер удалённой модели, если клиент продолжает использовать его вместо MCP.
- Это сетевой, а не браузерный MCP: JavaScript на страницах не выполняется, cookies, сессии и fingerprint вашего браузера не копируются.
- Для TUN/системного VPN ничего дополнительно настраивать не нужно. Если VPN предоставляет только локальный HTTP/SOCKS5‑прокси, задайте `MCP_PROXY_URL`.
- Для гарантии веб‑доступа через ПК добавьте в системные инструкции ИИ: «Для поиска, чтения сайтов и HTTP/API‑запросов всегда используй инструменты сервера `local-vpn-web`, а не встроенный веб‑доступ».

## Инструменты

| Инструмент | Назначение |
|---|---|
| `network_status` | Сетевые интерфейсы, DNS, режим маршрута; по запросу проверяет внешний IP |
| `dns_lookup` | A/AAAA через резолвер ОС; CNAME, MX, TXT, NS через настроенные DNS‑серверы |
| `web_search` | Поиск DuckDuckGo с этого ПК |
| `fetch_page` | Загрузка страницы и извлечение текста/ссылок; поддерживает HTML, текст и JSON |
| `http_request` | HTTP/API‑запросы GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS с headers/body |

## Быстрый запуск

Требуется Node.js 22.12+ **или** установленный Kimi Desktop. На текущем ПК зависимости уже установлены и проект уже собран.

```bat
npm install
npm run build
npm test
npm run smoke
```

`start.cmd` сначала ищет системный `node.exe`, а затем использует embedded runtime Kimi. Поэтому конфигурация ниже работает на текущем ПК без отдельной установки Node.js.

Онлайн‑проверка внешнего IP, DNS, загрузки страницы и поиска в PowerShell:

```powershell
$env:MCP_SMOKE_ONLINE = "1"
npm run smoke
```

## Подключение к ИИ‑клиентам

Готовый файл: `examples/mcp.json`. Добавьте его содержимое в настройку MCP вашего клиента. Если проект перемещён, замените абсолютный путь к `start.cmd`.

### Claude Desktop, Cursor и клиенты с форматом `mcpServers`

```json
{
  "mcpServers": {
    "local-vpn-web": {
      "command": "C:\\Windows\\System32\\cmd.exe",
      "args": [
        "/d",
        "/c",
        "C:\\Users\\User\\OneDrive\\Documents\\Kimi\\Workspaces\\MCP\\local-vpn-web-mcp\\start.cmd"
      ],
      "env": {
        "MCP_ALLOW_PRIVATE_NETWORK": "false"
      }
    }
  }
}
```

- Claude Desktop: добавьте объект внутрь существующего `mcpServers` в `claude_desktop_config.json`, затем полностью перезапустите клиент.
- Cursor: используйте этот формат в настройках MCP или `.cursor/mcp.json`.
- Другой MCP‑клиент: укажите транспорт `stdio`, команду `cmd.exe` и те же аргументы.

### VS Code

Используйте готовый `examples/vscode-mcp.json`: у VS Code корневой ключ называется `servers`, а транспорт задаётся как `"type": "stdio"`.

### Клиент с обычным Node.js

Если Node.js установлен отдельно, лаунчер не обязателен:

```json
{
  "mcpServers": {
    "local-vpn-web": {
      "command": "node",
      "args": ["C:\\Users\\User\\OneDrive\\Documents\\Kimi\\Workspaces\\MCP\\local-vpn-web-mcp\\dist\\index.js"]
    }
  }
}
```

После подключения попросите ИИ:

```text
Вызови network_status с includePublicIp=true, затем dns_lookup для example.com.
Все дальнейшие запросы к сайтам выполняй только через local-vpn-web.
```

## Настройки через `env` MCP‑клиента

| Переменная | По умолчанию | Описание |
|---|---:|---|
| `MCP_PROXY_URL` | не задан | Явный `http://`, `https://` или `socks5://` прокси; при отсутствии используется прямой системный/VPN маршрут |
| `MCP_ALLOW_PRIVATE_NETWORK` | `false` | Разрешить localhost, RFC1918 и другие непубличные адреса; включайте только при необходимости |
| `MCP_ALLOWED_DOMAINS` | пусто | Allowlist через запятую: `example.com,api.example.com,*.trusted.org`; пусто — любые публичные домены |
| `MCP_MAX_RESPONSE_BYTES` | `2000000` | Максимум сохраняемых байт ответа |
| `MCP_MAX_REQUEST_BODY_BYTES` | `1000000` | Максимум байт тела запроса |
| `MCP_MAX_OUTPUT_CHARS` | `50000` | Максимум символов тела в ответе инструмента |
| `MCP_REQUEST_TIMEOUT_MS` | `30000` | Таймаут сетевого запроса, 1000–120000 мс |
| `MCP_MAX_REDIRECTS` | `5` | Максимум проверяемых редиректов |
| `MCP_IP_CHECK_URL` | `https://api.ipify.org?format=json` | Сервис проверки внешнего IP; plain text или JSON с полем `ip` |
| `MCP_USER_AGENT` | `local-vpn-web-mcp/1.0` | User-Agent по умолчанию; можно переопределить headers отдельного запроса |

Пример для VPN с локальным прокси:

```json
{
  "env": {
    "MCP_PROXY_URL": "http://127.0.0.1:8080"
  }
}
```

Для `socks5://` используйте `socks5://127.0.0.1:1080`. При прокси маршрут и место разрешения имён могут дополнительно зависеть от типа прокси; для точного соответствия системному VPN/DNS предпочтителен прямой TUN‑режим без `MCP_PROXY_URL`.

## Защита

По умолчанию сервер:

- разрешает только HTTP/HTTPS и блокирует URL с логином/паролем;
- блокирует localhost, частные, link-local, multicast, reserved и другие непубличные IP, включая IPv4‑mapped IPv6;
- проверяет DNS и каждый редирект, а при прямом подключении повторно проверяет адрес в момент открытия сокета;
- удаляет `Authorization` и `Cookie` при cross‑origin редиректе;
- не позволяет подменить `Host`, `Content-Length` и transport‑framing headers;
- ограничивает размер запроса, ответа и вывод;
- не возвращает `Set-Cookie` в ответе инструмента и не пишет тела запросов в журнал.

`http_request` может выполнять изменяющие операции. Разрешайте POST/PUT/PATCH/DELETE только для понятных и авторизованных действий.

## Проверки

- `npm test` — unit/integration тесты безопасности, редиректов, ограничения потока и HTML.
- `npm run smoke` — запуск через настоящий MCP stdio‑транспорт и список инструментов.
- `MCP_SMOKE_ONLINE=1 npm run smoke` в Git Bash — дополнительно внешний IP, DNS, страница и поиск.

## Удалённый HTTP‑сервер

Репозиторий: `https://github.com/iipetuhov-ui/local-vpn-web-mcp`.

Удалённый режим использует официальный MCP Streamable HTTP транспорт и статический bearer‑токен. **В этом режиме веб‑запросы исходят с IP/DNS удалённого сервера, а не вашего ПК.** Для исходной схемы с домашним VPN используйте локальный `stdio`‑режим.

### Docker Compose

```bash
cp .env.example .env
# Замените MCP_AUTH_TOKEN в .env на случайную строку длиной не менее 32 символов.
docker compose up -d --build
curl http://127.0.0.1:8769/health
```

Контейнер публикует порт только на `127.0.0.1`. Для внешнего доступа поставьте Nginx/Caddy с HTTPS. Пример location для существующего HTTPS server block: `deploy/nginx-location.conf`.

### systemd на Ubuntu

Пример unit‑файла: `deploy/local-vpn-web-mcp.service`. Он ожидает:

- проект в `/opt/local-vpn-web-mcp`;
- Node.js в `/usr/bin/node`;
- отдельного системного пользователя `local-vpn-web-mcp`;
- `/etc/local-vpn-web-mcp.env` с `MCP_AUTH_TOKEN=...` и правами `0600`.

```bash
npm ci
npm run build
npm test
npm prune --omit=dev
systemctl daemon-reload
systemctl enable --now local-vpn-web-mcp
systemctl status local-vpn-web-mcp
```

### Переменные HTTP‑режима

| Переменная | По умолчанию | Описание |
|---|---:|---|
| `MCP_TRANSPORT` | `stdio` | `stdio` для локального ПК или `http` для удалённого сервера |
| `MCP_AUTH_TOKEN` | обязателен для HTTP | Bearer‑токен, минимум 32 символа; используйте криптографически случайное значение |
| `MCP_HTTP_HOST` | `127.0.0.1` | Адрес прослушивания; в Docker установите `0.0.0.0`, но публикуйте порт только локально |
| `MCP_HTTP_PORT` | `8769` | Внутренний HTTP‑порт |
| `MCP_HTTP_BODY_LIMIT_BYTES` | `1100000` | Лимит JSON‑тела MCP‑запроса |

Healthcheck `GET /health` не требует токена и предназначен только для локальной сети/контейнера. MCP endpoint `/mcp` требует заголовок `Authorization: Bearer ...`.

### Подключение удалённого MCP

Для клиентов с URL‑based MCP конфигурацией:

```json
{
  "mcpServers": {
    "remote-vpn-web": {
      "url": "https://petuhov.site/local-vpn-web-mcp",
      "headers": {
        "Authorization": "Bearer REPLACE_WITH_YOUR_PRIVATE_TOKEN"
      }
    }
  }
}
```

Проверка из Git Bash:

```bash
MCP_REMOTE_URL="https://petuhov.site/local-vpn-web-mcp" \
MCP_AUTH_TOKEN="your-private-token" \
node scripts/verify-remote.js
```

Не публикуйте реальный токен в репозитории, логах, Issue или скриншотах. `npm run smoke:http` проверяет HTTP‑режим локально, включая 401 без токена и полный MCP‑сеанс.

## Автоматический production‑деплой

Workflow `.github/workflows/deploy.yml` запускается после каждого push в `main` и вручную через `workflow_dispatch`.

Pipeline:

1. Устанавливает зависимости и выполняет тесты, включая HTTP MCP smoke test.
2. Подключается к серверу по SSH с отдельным ключом и строгой проверкой host key.
3. Обновляет серверный checkout до `origin/main`, повторяет тесты и собирает production dependencies.
4. Перезапускает только `local-vpn-web-mcp`, ожидает healthcheck и откатывает commit при неудаче.

Параллельные production‑деплои сериализуются через GitHub `concurrency` и серверный `flock`. SSH‑ключ ограничен forced command и не предоставляет интерактивный shell или произвольный root‑доступ. Секреты деплоя хранятся в GitHub Actions Secrets и не входят в репозиторий.

### Telegram‑уведомления о деплое

Финальный шаг `Send Telegram deployment status` выполняется с `if: always()` и отправляет:

- ✅ успешный деплой;
- ❌ ошибку тестов, SSH, сборки, healthcheck или деплоя;
- ⚠️ отмену workflow.

Сообщение содержит короткий SHA коммита и ссылку на конкретный GitHub Actions run. Отправка выполняется существующим серверным Telegram‑каналом через root-owned wrapper с валидацией аргументов. Telegram‑токен не передаётся в GitHub и не хранится в репозитории. Ошибка уведомления фиксируется в логе, но не меняет исходный результат деплоя.
