# Okibo API v1 - Integration Guide

REST API for reading supplier invoices (PDF / photo) and saving them to your company's account. Written for PHP developers; every example is plain cURL or plain PHP 7.4+.

Base URL: `https://<your-okibo-host>/api/v1` (referred to as `$BASE` below).

## 1. Overview

The API works in two steps. Nothing is charged until step 2.

```
1. POST /invoices/analyze   upload files -> returns a DRAFT (analysisId) with the extracted data   (no credit charged)
2. (your app)               show / correct the data in your own application
3. POST /invoices           {"analysisId": "..."} -> the draft becomes an invoice                  (credits charged here)
```

| Topic | Rule |
|---|---|
| Cost | Charged only on save: `max(1, okPages) x creditMultiplier`. `okPages` = pages that were read successfully. Failed pages are not charged. The exact figure is in the analyze response (`creditsCost`). |
| Pre-check | Analyze rejects with 402 if `totalPages x creditMultiplier` exceeds your remaining credits. Save checks again. |
| Draft lifetime | 24 hours (`expiresAt` in the analyze response). After that, save returns 410 `ANALYSIS_EXPIRED`; analyze again. |
| Corrections | The API stores the raw model output. You cannot send corrected data to the API; keep corrections in your own database. |
| Saved invoices | Created with `status: "PENDING"` and `source: "api"`. |
| Time format | ISO-8601 UTC strings (`2026-12-02T10:00:00.000Z`). |
| Errors | JSON `{"error": {...}}`, see section 5. `message` is English and informational; branch on `code`. |

## 2. Authentication

Every request needs:

```
Authorization: Bearer okb_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX
```

| Topic | Rule |
|---|---|
| Key format | `okb_` + 43 characters (`[A-Za-z0-9_-]`), 47 characters in total. |
| Scope | One key belongs to one company. Every endpoint only sees that company's data. |
| Creating a key | Okibo admin panel -> "API Anahtarlari" (API keys) -> create for the company. |
| Shown once | The full key is displayed only at creation. Only a hash is stored; it cannot be recovered. Lost key = create a new one. |
| Revocation | Revoke in the same admin page. Effective immediately. Drafts belong to the company, so another key of the same company can still save them. |
| Failure | Missing, malformed, unknown, revoked key (or deleted company): `401 UNAUTHORIZED`, always the same body, with header `WWW-Authenticate: Bearer`. |
| Inactive company | `403 COMPANY_INACTIVE`. |

Keep the key in server-side configuration. Never commit it or ship it in a desktop client that end users can inspect.

## 3. Limits

| Limit | Value | Error when exceeded |
|---|---|---|
| Pages per analyze request (sum of all files; an image counts 1) | 100 | 422 `TOO_MANY_PAGES` |
| File size (each file) | 15 MB | 413 `PAYLOAD_TOO_LARGE` |
| Request body (analyze) | 40 MB | 413 `PAYLOAD_TOO_LARGE` |
| Request body (save) | 16 KB | 413 `PAYLOAD_TOO_LARGE` |
| Allowed file types (detected from file content, not extension) | PDF, JPEG, PNG, WEBP | 415 `UNSUPPORTED_FILE_TYPE` |
| `Content-Length` header on every POST | required | 411 `LENGTH_REQUIRED` |
| Analyze requests per key per hour (sliding window) | 60 | 429 `RATE_LIMITED`, reason `WINDOW` |
| Concurrent analyze requests per key | 1 | 429 `RATE_LIMITED`, reason `CONCURRENCY` |
| Concurrent analyze requests, whole server | 2 | 429 `RATE_LIMITED`, reason `SERVER_BUSY` |
| List `pageSize` | 1-100 (default 20) | 400 `VALIDATION_ERROR` |
| Draft lifetime | 24 h | 410 `ANALYSIS_EXPIRED` |

Only `analyze` is rate limited. A request counts against the hourly window as soon as it is accepted, even if it later fails. A `SERVER_BUSY` rejection does not consume your hourly quota. Run one analyze at a time per key; queue the rest.

## 4. Endpoints

### 4.1 `POST /invoices/analyze`

Reads the files and returns a draft. Synchronous: the response arrives when all pages are done (about 5 seconds for one page, minutes for 100 pages).

**Request:** `multipart/form-data`.

| Field | Type | Notes |
|---|---|---|
| any field name holding a file (e.g. `files[0]`, `files[1]`, ...) | file | At least 1. Field names do not matter. Page order = file order in the request, then page order inside each PDF. If any file is invalid the whole request is rejected. |

**Success: `201 Created`**

| Field | Type | Meaning |
|---|---|---|
| `analysisId` | string (24 hex) | Draft id; send it to `POST /invoices` |
| `expiresAt` | string (ISO) | Draft valid until this time (24 h) |
| `pageCount` | int | Total pages received |
| `okPages` | int | Pages read successfully |
| `failedPages` | int | `pageCount - okPages` |
| `creditMultiplier` | number | Company's multiplier |
| `creditsCost` | number | Credits charged on save: `max(1, okPages) x creditMultiplier` |
| `modelUsed` | string or null | Model assigned to the company |
| `pages[]` | array | One entry per received page (below) |
| `result.invoiceMeta` | object | Invoice header data (supplier, number, date, ...), free-form |
| `result.invoiceData[]` | array | `{ "page": 1, "items": [ ... ] }`, only successfully read pages, renumbered 1..okPages |
| `result.invoiceSummary` | object | `total_net`, `total_vat`, `total_gross` (numbers) plus other fields the invoice carried |
| `result.flaggedCells[]` | array | Cells the server considers suspicious (below) |
| `images[]` | array | `{ "pageNumber": int, "url": string }`, page images for display; same numbering as `invoiceData[].page` |
| `sourcePdfs[]` | array | `{ "url", "originalName", "pageCount", "sizeBytes" }`, archived original PDFs |

`pages[]` entry:

| Field | Type | Meaning |
|---|---|---|
| `index` | int | 1..pageCount, position in your request |
| `pageNumber` | int or null | 1..okPages for read pages (matches `invoiceData[].page` and `images[].pageNumber`); `null` for failed pages |
| `fileName` | string | Uploaded file name |
| `pdfPage` | int | Page inside the PDF (images: 1) |
| `status` | `"ok"` or `"failed"` | |
| `inputMode` | `"text"` or `"image"` | Text layer of the PDF used, or page image read |
| `model` | string | Model that read the page (ok pages) |
| `itemCount` | int | Items found (ok pages) |
| `durationMs` | int | Time spent on this page |
| `imageUploaded` | bool | Page image stored (if false there is no entry in `images[]` for it) |
| `error` | string | Reason (failed pages only) |

`invoiceData[].items[]` entry:

| Field | Type |
|---|---|
| `ArtikelNumber` | string |
| `ArtikelBez` | string |
| `Kolli` | number |
| `Inhalt` | number |
| `Menge` | number |
| `Preis` | number |
| `Netto` | number |
| `MwSt` | number |
| `originalNetto` | number (optional) |

Treat unknown extra keys as allowed.

`flaggedCells[]` entry:

| Field | Type | Meaning |
|---|---|---|
| `page` | int | 1-based, matches `invoiceData[].page` |
| `row` | int | 1-based index in that page's `items` |
| `field` | string | Item field name, e.g. `Netto` |
| `reason` | string | Why it is suspicious |
| `product` | string | `ArtikelBez` of that row |
| `articleNumber` | string | `ArtikelNumber` of that row |
| `value` | any | Current value of the cell |

Retrying a failed analyze costs nothing (credits are charged on save only).

**Optional progress stream.** Send `Accept: application/x-ndjson` to receive page progress while the analysis runs. Without that header the response is exactly the single JSON body described above.

- Errors that happen before the analysis starts (401, 402, 411, 413, 415, 422, 429, ...) are still returned as a normal JSON error with the usual HTTP status.
- Once the files and credits are checked, the server answers `200` with `Content-Type: application/x-ndjson; charset=utf-8`. Every line is one JSON object ending in `\n`:

```
{"event":"progress","done":0,"failed":0,"total":12}
{"event":"progress","done":1,"failed":0,"total":12}
...
{"event":"result","status":201,"body":{ ...the normal analyze response... }}
```

- `done` = pages processed (read or failed), `failed` = pages that could not be read, `total` = pages in the request. If no line is produced for 10 seconds, the last `progress` line is repeated so proxies do not drop the idle connection.
- The last line is always `result`. `status` and `body` are what the plain endpoint would have returned (`201` and the draft, or an error such as `{"error":{"code":"ANALYSIS_FAILED",...}}` with `status` 502). Read the outcome from this line: the HTTP status of the stream itself is `200`. The stream ends after it.
- Closing the connection aborts the analysis, as in the plain mode.

**Errors:** 400 `VALIDATION_ERROR` (not multipart, no file, image cannot be decoded), 401, 402 `INSUFFICIENT_CREDITS`, 403, 411, 413, 415, 422 (`TOO_MANY_PAGES`, `PDF_PASSWORD_PROTECTED`, `PDF_UNREADABLE`), 429, 502 `ANALYSIS_FAILED` (no page could be read, or the client disconnected; no draft, no charge), 503 `SERVICE_UNAVAILABLE`, 500.

### 4.2 `POST /invoices`

Saves a draft as an invoice and charges credits.

**Request:** `Content-Type: application/json`, body at most 16 KB, `Content-Length` required.

```json
{ "analysisId": "674c1f0a9b3e2d0012ab34cd" }
```

Other fields are ignored.

**Success:** `201 Created` for the first save, `200 OK` for a repeat (see section 6).

| Field | Type | Meaning |
|---|---|---|
| `invoiceId` | string | New invoice id |
| `status` | string | `PENDING` for a new invoice |
| `creditsCharged` | number | Equals `creditsCost` of the draft |
| `usage.usedCredits` | number | Credits used this month after the save |
| `usage.remainingCredits` | number | Credits left this month |
| `replayed` | bool | `false` first time, `true` on repeat |

**Errors:** 400 (bad JSON, missing or malformed `analysisId`), 401, 402 `INSUFFICIENT_CREDITS` (`details: {required, remaining}`; draft stays usable until it expires), 403, 404 `ANALYSIS_NOT_FOUND`, 409 `SAVE_IN_PROGRESS`, 410 `ANALYSIS_EXPIRED`, 411, 413, 500.

### 4.3 `GET /invoices`

Lists the company's invoices (all sources: mobile app, PHP-side imports and API), paged. The list does not include line items; use 4.4 for those.

| Query param | Allowed values | Default |
|---|---|---|
| `status` | `PENDING`, `PROCESSING`, `COMPLETED`, `DONE`, `CANCELLED` (case-insensitive) | all |
| `from` | `YYYY-MM-DD` (start of that day, 00:00:00.000 UTC) or ISO-8601 timestamp with a time zone (`2026-12-01T08:30:00+01:00`) | none |
| `to` | `YYYY-MM-DD` (end of that day, 23:59:59.999 UTC, inclusive) or ISO-8601 with time zone | none |
| `order` | `asc`, `desc` (by `createdAt`) | `desc` |
| `page` | integer >= 1 | 1 |
| `pageSize` | integer 1-100 | 20 |

`from` is inclusive (`>=`), `to` is inclusive (`<=`). `from` later than `to`, impossible dates (`2026-02-30`), a timestamp without a time zone, or non-integer paging values give 400.

**Success: `200 OK`**

```json
{
  "data": [
    {
      "id": "674c1f0a9b3e2d0012ab34ce",
      "createdAt": "2026-12-02T09:15:00.000Z",
      "status": "PENDING",
      "source": "api",
      "modelUsed": "vendor/model",
      "creditsCost": 2,
      "invoiceMeta": {},
      "invoiceSummary": { "total_net": 716.82, "total_vat": 54.71, "total_gross": 771.53 }
    }
  ],
  "pagination": { "page": 1, "pageSize": 20, "total": 57, "totalPages": 3 }
}
```

| Field | Type | Notes |
|---|---|---|
| `data[].id` | string | |
| `data[].createdAt` | string (ISO) | |
| `data[].status` | string | one of the status values above |
| `data[].source` | string or null | `"api"` for invoices saved through this API, `null` for others |
| `data[].modelUsed` | string or null | |
| `data[].creditsCost` | number | |
| `data[].invoiceMeta` | object | |
| `data[].invoiceSummary` | object or null | |
| `pagination.totalPages` | int | `ceil(total / pageSize)`; 0 when empty |

Page past the end returns `data: []`. **Errors:** 400, 401, 403, 500.

### 4.4 `GET /invoices/{id}`

`{id}` is the 24-hex invoice id. Data is returned as stored (not re-processed).

**Success: `200 OK`**

| Field | Type |
|---|---|
| `id` | string |
| `companyCode` | string |
| `createdAt` | string (ISO) |
| `status` | string |
| `source` | string or null |
| `modelUsed` | string or null |
| `creditsCost` | number |
| `invoiceMeta` | object |
| `invoiceData` | array, same shape as in analyze (`[{page, items[]}]`) |
| `invoiceSummary` | object or null |
| `flaggedCells` | array or null, same shape as in analyze |
| `sourcePdfs` | array or null: `{ publicId, url, originalName, pageCount, sizeBytes }` |
| `images` | array: `{ pageNumber, url, publicId, originalName }`, ordered by `pageNumber` |

**Errors:** 400 (malformed id), 401, 403, 404 `NOT_FOUND` (missing, or belongs to another company; both look identical), 500.

### 4.5 `DELETE /invoices/{id}`

Deletes an invoice. Only `PENDING` invoices can be deleted. Credits are **not** refunded; uploaded files stay in storage.

**Success: `200 OK`**: `{ "deleted": true, "id": "674c1f0a9b3e2d0012ab34ce" }`

**Errors:** 400, 401, 403, 404 `NOT_FOUND`, 409 `INVOICE_NOT_PENDING` (`details: {"status": "<current status>"}`), 500.

### 4.6 `GET /usage`

Credit summary and last 7 days.

**Success: `200 OK`**

| Field | Type | Meaning |
|---|---|---|
| `monthlyCredits` | number | Monthly quota |
| `usedCredits` | number | Used this month (0 if a new month has started) |
| `remainingCredits` | number | `max(0, monthlyCredits - usedCredits)` |
| `creditMultiplier` | number | Credits per page |
| `modelName` | string or null | Display name of the company's model |
| `periodStartedAt` | string (ISO) | Start of the current credit period |
| `nextResetAt` | string (ISO) | First day of next month, server time (UTC) |
| `days[]` | array of 7 | `{ "date": "YYYY-MM-DD", "credits": number }`, oldest first, today last; sum of `creditsCost` of all invoices created that day (any source) |

**Errors:** 401, 403, 500.

## 5. Errors

Format (HTTP status is the one in the table):

```json
{ "error": { "code": "INSUFFICIENT_CREDITS", "message": "Insufficient credits", "details": { "required": 3, "remaining": 1 } } }
```

`details` is present only for some codes.

| Code | HTTP | Meaning | What the client should do |
|---|---|---|---|
| `VALIDATION_ERROR` | 400 | Bad body / query / id, no file, undecodable image | Fix the request; do not retry unchanged |
| `UNAUTHORIZED` | 401 | Key missing, malformed, unknown or revoked | Check the key; create a new one in the admin panel |
| `INSUFFICIENT_CREDITS` | 402 | Not enough credits. `details: {required, remaining}` | Stop; top up the company's credits. On save the draft remains valid until `expiresAt` |
| `COMPANY_INACTIVE` | 403 | Company is deactivated | Contact Okibo; do not retry |
| `NOT_FOUND` | 404 | Invoice does not exist or is not yours | Do not retry |
| `ANALYSIS_NOT_FOUND` | 404 | Draft id unknown, other company's, or too old (cleaned up) | Analyze again, unless you already saved it (look the invoice up with `GET /invoices`) |
| `SAVE_IN_PROGRESS` | 409 | Concurrent save kept conflicting; internal retries ran out. Nothing was charged by this attempt | Wait ~1 s, repeat the same save. Safe: save is idempotent |
| `INVOICE_NOT_PENDING` | 409 | DELETE on an invoice that is not `PENDING`. `details: {status}` | Do NOT retry. Re-read the invoice (`GET /invoices/{id}`); it was already processed, so it cannot be deleted |
| `ANALYSIS_EXPIRED` | 410 | Draft older than 24 h | Analyze again |
| `LENGTH_REQUIRED` | 411 | `Content-Length` missing or not numeric on a POST | Send the body with a `Content-Length` (not chunked) |
| `PAYLOAD_TOO_LARGE` | 413 | File over 15 MB, analyze body over 40 MB, save body over 16 KB. `details.maxBytes` where applicable | Shrink or split the upload |
| `UNSUPPORTED_FILE_TYPE` | 415 | Not PDF / JPEG / PNG / WEBP. `details.fileName` | Remove or convert the file |
| `TOO_MANY_PAGES` | 422 | More than 100 pages in total. `details.maxPages` | Split into several requests |
| `PDF_PASSWORD_PROTECTED` | 422 | Encrypted PDF | Remove the password and resend |
| `PDF_UNREADABLE` | 422 | Corrupt, unrenderable or empty PDF | Re-export the PDF |
| `RATE_LIMITED` | 429 | See below | Wait `Retry-After` seconds, then retry |
| `ANALYSIS_FAILED` | 502 | No page could be read, or the client disconnected. No draft, no charge | Retry later, or try a better scan |
| `SERVICE_UNAVAILABLE` | 503 | Analysis service not configured on the server | Retry later; report to Okibo if it persists |
| `INTERNAL_ERROR` | 500 | Unexpected error | Retry after a short delay (max a few times); report to Okibo if it persists |

**`RATE_LIMITED`** always carries a `Retry-After` header (seconds) and `details: { "reason": ..., "retryAfterSec": n }`:

| `details.reason` | Meaning | `Retry-After` |
|---|---|---|
| `WINDOW` | 60 analyzes per hour reached for this key | until the oldest request leaves the hour window |
| `CONCURRENCY` | This key already has an analyze running | 5 s |
| `SERVER_BUSY` | Server-wide analyze capacity is full (other markets) | 5 s |

**Retry rules of thumb**

| Situation | Retry? |
|---|---|
| 429, 503 | yes, after `Retry-After` (or a backoff) |
| 409 `SAVE_IN_PROGRESS` | yes, same `analysisId`, safe |
| Network error / timeout during save | yes, same `analysisId`, safe (see section 6) |
| Network error / timeout during analyze | yes, but check first whether the server is still working; analyze costs nothing, but a retry while the first one still runs gets `CONCURRENCY` |
| 409 `INVOICE_NOT_PENDING` | no; re-read the invoice and decide |
| other 4xx | no; fix the request first |

## 6. Save: idempotency and replay

Saving the same `analysisId` again never charges twice and never creates a second invoice.

| Draft state when `POST /invoices` arrives | Result |
|---|---|
| Not found (or other company's) | 404 `ANALYSIS_NOT_FOUND` |
| Already saved | `200`, `replayed: true`, same `invoiceId`, `creditsCharged` = the original charge, `usage` = current usage, `status` = the invoice's current status. No credit change. Expiry and quota are not re-checked. |
| Already saved and the invoice was deleted since (`DELETE`) | `200`, `replayed: true`, the old `invoiceId`, `status` falls back to `"PENDING"`. The invoice no longer exists; do not rely on it |
| Not saved, older than 24 h | 410 `ANALYSIS_EXPIRED` |
| Not saved, company inactive | 403 `COMPANY_INACTIVE` |
| Not saved, not enough credits | 402 `INSUFFICIENT_CREDITS` (draft stays unsaved) |
| Not saved, valid | `201`, `replayed: false`: invoice created as `PENDING` / `source: "api"` with its page images and source PDFs, credits charged, all in one transaction |

Notes:

- After a successful save the draft is kept 24 hours from the save time (for replay). It is removed during a later analyze call of the same company; a replay after that returns 404 `ANALYSIS_NOT_FOUND`. Store `invoiceId` in your own database on the first success.
- Concurrent saves of the same draft: exactly one wins and charges; the others get a replay or, after internal retries (3 attempts), `409 SAVE_IN_PROGRESS`.
- Failed analyzes and drafts that are never saved cost nothing.

## 7. PHP integration notes

| Topic | Note |
|---|---|
| cURL timeout | Set `CURLOPT_TIMEOUT` to 600 for analyze (a 100-page PDF can take minutes). Use a short timeout (30 s) for the other endpoints. Also raise PHP's `max_execution_time` (or `set_time_limit(0)` in CLI/worker). |
| `Content-Length` | Required on every POST, otherwise 411. PHP cURL sends it automatically when you pass an array (multipart with `CURLFile`) or a string as `CURLOPT_POSTFIELDS`. Do not use chunked transfer or stream the body with `CURLOPT_READFUNCTION` without setting `CURLOPT_INFILESIZE`. |
| `Expect: 100-continue` | cURL adds it automatically for large bodies. Send an empty `Expect:` header (as in the examples below) to disable it and avoid an extra round-trip delay. |
| Multipart | `CURLOPT_POSTFIELDS => ['files[0]' => new CURLFile($path, $mime, $name), ...]`. Field names are free; file order = page order. Pass the real file name; it appears in `pages[].fileName`. |
| One analyze at a time | Per key only 1 analyze may run. Use a queue in your application. |
| Reading Mongo directly | Invoices saved through this API are stored in the same MongoDB collection as app invoices, with `status: "PENDING"` and `source: "api"`; your existing direct-MongoDB reader must filter `{"source": {"$ne": "api"}}` (or handle them), otherwise the same invoice is imported twice (once from the API response, once from Mongo). |
| Numbers | JSON numbers are floats. Round money yourself; do not compare floats with `==`. |
| Trusting data | Always show the extracted data to a human (use `flaggedCells`) before calling save. Save does not change the data. |

## 8. Examples

All curl examples assume:

```bash
BASE="https://<your-okibo-host>/api/v1"
KEY="okb_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX"
```

### 8.1 curl

```bash
# 1) Analyze (multipart; curl sets Content-Length itself). Two files = one request.
curl -sS -X POST "$BASE/invoices/analyze" \
  -H "Authorization: Bearer $KEY" \
  --max-time 600 \
  -F "files[0]=@Rechnung.pdf" \
  -F "files[1]=@foto.jpg"

# 2) Save (charges credits). Repeating it is safe.
curl -sS -X POST "$BASE/invoices" \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"analysisId":"674c1f0a9b3e2d0012ab34cd"}'

# 3) List (filters and paging)
curl -sS -G "$BASE/invoices" \
  -H "Authorization: Bearer $KEY" \
  --data-urlencode "status=PENDING" \
  --data-urlencode "from=2026-12-01" \
  --data-urlencode "to=2026-12-31" \
  --data-urlencode "order=asc" \
  --data-urlencode "page=1" \
  --data-urlencode "pageSize=50"

# 4) Detail
curl -sS "$BASE/invoices/674c1f0a9b3e2d0012ab34ce" -H "Authorization: Bearer $KEY"

# 5) Delete (PENDING only; otherwise 409 INVOICE_NOT_PENDING)
curl -sS -X DELETE "$BASE/invoices/674c1f0a9b3e2d0012ab34ce" -H "Authorization: Bearer $KEY"

# 6) Usage
curl -sS "$BASE/usage" -H "Authorization: Bearer $KEY"

# Show headers too (Retry-After on 429, WWW-Authenticate on 401): add -i
```

### 8.2 PHP: analyze, review, save

PHP 7.4+, only the cURL extension and `json_*` functions.

```php
<?php
const OKIBO_BASE = 'https://<your-okibo-host>/api/v1';
const OKIBO_KEY  = 'okb_XXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXXX'; // from your config, never hard-code in real code

/**
 * Calls the API. Returns [httpStatus, decodedBody, retryAfterSeconds|null].
 * Throws RuntimeException on transport errors (no HTTP response).
 */
function okibo_request(string $method, string $path, $body = null, bool $json = false, int $timeout = 30): array
{
    $retryAfter = null;
    $headers = ['Authorization: Bearer ' . OKIBO_KEY, 'Accept: application/json'];

    $ch = curl_init(OKIBO_BASE . $path);
    curl_setopt_array($ch, [
        CURLOPT_CUSTOMREQUEST  => $method,
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_CONNECTTIMEOUT => 15,
        CURLOPT_TIMEOUT        => $timeout,
        CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$retryAfter) {
            if (stripos($line, 'Retry-After:') === 0) {
                $retryAfter = (int) trim(substr($line, 12));
            }
            return strlen($line);
        },
    ]);
    if ($body !== null) {
        if ($json) {
            $headers[] = 'Content-Type: application/json';
            $body = json_encode($body);              // string body -> cURL sends Content-Length
        }
        curl_setopt($ch, CURLOPT_POSTFIELDS, $body); // array body -> multipart, Content-Length is sent too
    }
    curl_setopt($ch, CURLOPT_HTTPHEADER, array_merge($headers, ['Expect:']));

    $raw = curl_exec($ch);
    if ($raw === false) {
        $err = curl_error($ch);
        curl_close($ch);
        throw new RuntimeException('Okibo transport error: ' . $err);
    }
    $status = (int) curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    curl_close($ch);

    return [$status, json_decode($raw, true), $retryAfter];
}

function okibo_error_code(?array $body): string
{
    return $body['error']['code'] ?? 'UNKNOWN';
}

// ---- Step 1: analyze (no credit charged) -------------------------------------------------
$files = ['/data/invoices/Rechnung.pdf', '/data/invoices/foto.jpg'];

$fields = [];
foreach ($files as $i => $path) {
    $mime = mime_content_type($path);
    $fields["files[$i]"] = new CURLFile($path, $mime, basename($path));
}

list($status, $draft, $retryAfter) = okibo_request('POST', '/invoices/analyze', $fields, false, 600);

if ($status === 429) {
    // WINDOW, CONCURRENCY or SERVER_BUSY: wait and queue the file again
    sleep(max(1, (int) $retryAfter));
    exit("Rate limited ({$draft['error']['details']['reason']}), retry later\n");
}
if ($status !== 201) {
    exit('Analyze failed: ' . okibo_error_code($draft) . ' - ' . ($draft['error']['message'] ?? '') . "\n");
}

$analysisId = $draft['analysisId'];
printf("Draft %s: %d/%d pages read, will cost %s credits, valid until %s\n",
    $analysisId, $draft['okPages'], $draft['pageCount'], $draft['creditsCost'], $draft['expiresAt']);

foreach ($draft['pages'] as $p) {
    if ($p['status'] === 'failed') {
        echo "Page {$p['index']} ({$p['fileName']} p.{$p['pdfPage']}) not read: {$p['error']}\n";
    }
}
foreach ($draft['result']['flaggedCells'] as $cell) {
    echo "Check page {$cell['page']} row {$cell['row']} {$cell['field']} ({$cell['product']}): {$cell['reason']}\n";
}

// ---- Step 2: show $draft['result'] to the user, apply corrections in YOUR database ------------

// ---- Step 3: save (credits are charged now; safe to repeat) ------------------------------------
$saved = null;
for ($attempt = 0; $attempt < 4; $attempt++) {
    try {
        list($status, $saved, $retryAfter) = okibo_request('POST', '/invoices', ['analysisId' => $analysisId], true);
    } catch (RuntimeException $e) {
        sleep(2);          // network error: the save may or may not have happened; repeating is safe
        continue;
    }
    if ($status === 200 || $status === 201) {
        break;
    }
    if ($status === 409 && okibo_error_code($saved) === 'SAVE_IN_PROGRESS') {
        sleep(1);
        continue;
    }
    break; // 402, 404, 410, ...: do not retry blindly
}

if ($status === 201 || $status === 200) {
    printf("Invoice %s saved (%s credits, %s left, replayed=%s)\n",
        $saved['invoiceId'], $saved['creditsCharged'], $saved['usage']['remainingCredits'],
        $saved['replayed'] ? 'true' : 'false');
    // store $saved['invoiceId'] in your database now
} else {
    echo 'Save failed: ' . okibo_error_code($saved) . "\n"; // e.g. INSUFFICIENT_CREDITS, ANALYSIS_EXPIRED
}
```

### 8.3 PHP: list with pagination, detail, delete

Uses `okibo_request()` from 8.2.

```php
<?php
// All PENDING invoices of December 2026, 50 per page.
$page = 1;
do {
    $query = http_build_query([
        'status'   => 'PENDING',
        'from'     => '2026-12-01',
        'to'       => '2026-12-31',
        'order'    => 'asc',
        'page'     => $page,
        'pageSize' => 50,
    ]);
    list($status, $res) = okibo_request('GET', '/invoices?' . $query);
    if ($status !== 200) {
        exit('List failed: ' . okibo_error_code($res) . "\n");
    }

    foreach ($res['data'] as $inv) {
        $net = $inv['invoiceSummary']['total_net'] ?? null;
        echo "{$inv['id']}  {$inv['createdAt']}  {$inv['status']}  source=" . ($inv['source'] ?? '-') . "  net=$net\n";
    }

    $totalPages = $res['pagination']['totalPages'];
    $page++;
} while ($page <= $totalPages);

// Detail (line items, images)
list($status, $invoice) = okibo_request('GET', '/invoices/674c1f0a9b3e2d0012ab34ce');
if ($status === 200) {
    foreach ($invoice['invoiceData'] as $pageData) {
        foreach ($pageData['items'] as $item) {
            echo "{$item['ArtikelNumber']} {$item['ArtikelBez']} x{$item['Menge']} = {$item['Netto']}\n";
        }
    }
}

// Delete (PENDING only)
list($status, $res) = okibo_request('DELETE', '/invoices/674c1f0a9b3e2d0012ab34ce');
if ($status === 409 && okibo_error_code($res) === 'INVOICE_NOT_PENDING') {
    echo "Cannot delete, current status: {$res['error']['details']['status']}\n"; // do not retry
}

// Usage
list($status, $usage) = okibo_request('GET', '/usage');
if ($status === 200) {
    echo "Remaining credits: {$usage['remainingCredits']} / {$usage['monthlyCredits']}\n";
}
```
