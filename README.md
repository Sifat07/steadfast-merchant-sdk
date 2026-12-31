# Steadfast Merchant SDK

[![npm](https://img.shields.io/npm/v/steadfast-merchant-sdk)](https://www.npmjs.com/package/steadfast-merchant-sdk)
[![npm downloads](https://img.shields.io/npm/dm/steadfast-merchant-sdk)](https://www.npmjs.com/package/steadfast-merchant-sdk)
[![CI](https://github.com/Sifat07/steadfast-merchant-sdk/actions/workflows/ci.yml/badge.svg)](https://github.com/Sifat07/steadfast-merchant-sdk/actions/workflows/ci.yml)
[![TypeScript](https://img.shields.io/badge/TypeScript-007ACC?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg)](LICENSE)

An **unofficial**, zero-dependency TypeScript SDK for the [Steadfast Courier](https://steadfast.com.bd) (Packzy) merchant API: booking, status, returns, pickups, payouts, fraud check and signed webhooks.

> **Disclaimer:** community-maintained. Not affiliated with or endorsed by Steadfast Courier Ltd. Built from Steadfast's in-panel API and Webhook guides (2026), cross-checked against Steadfast's own [Laravel package](https://github.com/steadfast-it/SteadFast-Courier-Laravel-Package). See [What's verified](#whats-verified).

- **Complete:** 20 of the 21 endpoints in the 2026 API guide. The plain bulk-order call is left out: the SDK uses its `extended` twin, which books the same parcels and names the field that failed.
- **Zero runtime dependencies:** Node's built-in `fetch` and `crypto`. ESM and CommonJS, with types.
- **Fails loudly:** Steadfast *truncates* over-long values instead of rejecting them, so the SDK checks limits before sending.
- **Safe retries:** typed errors with a `kind`. `duplicate` tells you an earlier attempt already booked the parcel.
- **Signed webhooks:** Bearer token plus HMAC `X-Signature`, framework-agnostic, with retry dedupe via `Idempotency-Key`.
- **Pathao too?** See the sibling [Pathao Merchant SDK](https://github.com/Sifat07/pathao-merchant-sdk).

## Contents

- [Requirements](#requirements)
- [Install](#install)
- [Quick start](#quick-start)
- [Configuration](#configuration)
- [The parcel lifecycle](#the-parcel-lifecycle)
- [API reference](#api-reference)
  - [Booking](#booking)
  - [Status and tracking](#status-and-tracking)
  - [Pickups](#pickups)
  - [Returns](#returns)
  - [Dashboard and stats](#dashboard-and-stats)
  - [Balance and payouts](#balance-and-payouts)
  - [Lookups](#lookups)
  - [Helpers](#helpers)
- [Errors and retries](#errors-and-retries)
- [Webhooks](#webhooks)
- [Statuses](#statuses)
- [What's verified](#whats-verified)
- [Examples](#examples)
- [Development](#development)
- [License](#license)

## Requirements

- Node.js ≥ 18 at runtime. Developing the SDK itself needs Node ≥ 22.
- A Steadfast merchant account. Keys are issued under **API → Your API keys** in the panel. A key belongs to one business profile and sees only that profile's parcels and payouts.

**Steadfast has no sandbox.** Every booking on a live key is a real parcel. Test against a fake `fetch` (see [Configuration](#configuration)).

## Install

```bash
pnpm add steadfast-merchant-sdk
# or
npm install steadfast-merchant-sdk
```

## Quick start

```ts
import { SteadfastClient } from 'steadfast-merchant-sdk';

const steadfast = new SteadfastClient({
  apiKey: process.env.STEADFAST_API_KEY!,
  secretKey: process.env.STEADFAST_SECRET_KEY!,
});

const parcel = await steadfast.createOrder({
  invoice: 'ORD-10231',                 // your order number
  recipient_name: 'Jahid Hasan',
  recipient_phone: '+880 1712-345678',  // sent as 01712345678
  recipient_address: 'House 17/1, Road 3/A, Dhanmondi, Dhaka-1209',
  cod_amount: 1060,                     // whole taka; 0 if prepaid
});

parcel.consignment_id; // 1424107 — use for API lookups
parcel.tracking_code;  // '15BAEB8A'
parcel.tracking_link;  // send this to the customer, as returned
parcel.status;         // 'in_review' — every parcel starts here
```

## Configuration

```ts
new SteadfastClient({
  apiKey: string,         // required
  secretKey: string,      // required
  baseUrl?: string,       // default 'https://portal.packzy.com/api/v1'
  timeoutMs?: number,     // default 30000, per request, including reading the reply
  fetch?: typeof fetch,   // inject for tests, proxies or logging
});
```

The SDK never reads environment variables itself: what you pass is what it uses. That matters when one app serves several merchants with their own keys.

Every method takes an optional last argument `{ signal?: AbortSignal }` to cancel the call.

The client never follows redirects. `Api-Key` and `Secret-Key` are custom headers, and `fetch` would forward them to a redirect target.

## The parcel lifecycle

The order most integrations follow. Each step links to its method below.

1. **Book** with [`createOrder`](#createorderorder) or [`createBulkOrders`](#createbulkordersorders). Store `consignment_id`, `tracking_code` and `tracking_link`. On a timeout, retry with the **same invoice**.
2. **Get a rider** with [`createPickupRequest`](#createpickuprequestreq), unless you have scheduled pickups.
3. **Follow it** with [webhooks](#webhooks). Status answers are cached for 60 s, so polling faster tells you nothing new.
4. **Act on confirmed outcomes only.** `delivered_approval_pending` is the rider's report. `delivered` is Steadfast confirming it, and the COD is now owed to you ([`isFinalStatus`](#helpers)).
5. **Returns:** `cancelled` means *coming back*, not *back*. Restock only when [`getStatusWithReturnByConsignmentId`](#getstatuswithreturnbyconsignmentidid) says `*_return_received` ([`isReturnReceived`](#helpers)).
6. **Reconcile money** with [`getBalance`](#getbalance) and [`getPayment`](#getpaymentpaymentid), which lists every parcel a payout settled.

## API reference

All methods are async and throw [`SteadfastError`](#errors-and-retries) on failure.

### Booking

#### `createOrder(order)`

`POST /create_order` — book one parcel. Returns the `Consignment`. Booking doesn't ask for a rider. Unless you have scheduled pickups, call [`createPickupRequest`](#createpickuprequestreq) as well.

| Field | Type | Rules (checked before sending) |
| --- | --- | --- |
| `invoice` | string | **Required.** Letters, digits, `-`, `_`; ≤ 100. Unique per account; a repeat is refused, which is what makes retries safe. |
| `recipient_name` | string | **Required.** ≤ 100 |
| `recipient_phone` | string | **Required.** BD mobile. `+880…`, `880…`, spaces and dashes are normalised to `01XXXXXXXXX`. |
| `recipient_address` | string | **Required.** ≤ 490 |
| `cod_amount` | number | **Required.** 0 to 1,000,000 taka. `0` for prepaid. The SDK takes whole taka only; Steadfast's guide just says "number". |
| `alternative_phone` | string | BD mobile, normalised like `recipient_phone` |
| `recipient_email` | string | Steadfast checks the domain is deliverable |
| `note` | string | For the rider. ≤ 480 |
| `item_description` | string | ≤ 255 |
| `total_lot` | number | Item count, ≥ 1. Default 1. |
| `delivery_type` | `DeliveryType` | `HOME` (0, default) or `POINT` (1, hub pickup) |
| `exchange` | boolean | `true` to book an exchange parcel. Also per order in `createBulkOrders`. |

```ts
{
  consignment_id: 1424107,
  invoice: 'ORD-10231',
  tracking_code: '15BAEB8A',
  tracking_link: 'https://steadfast.com.bd/tl/a1b2c3d4',
  recipient_name: 'Jahid Hasan',
  recipient_phone: '01712345678',
  recipient_address: 'House 17/1, Road 3/A, Dhanmondi, Dhaka-1209',
  recipient_email: null, alternative_phone: null, item_description: null,
  total_lot: 1,
  cod_amount: 1060,
  status: 'in_review',
  note: null,
  created_at: '2026-09-20T07:05:31.000000Z',
  updated_at: '2026-09-20T07:05:31.000000Z',
}
```

Give customers `tracking_link` exactly as returned. Don't build a link from `tracking_code`: the two can carry different codes, as in this example.

During a service disruption the parcel is still booked, and the result carries `service_alert` (`message`, `estimated_delay_minutes`, `estimated_restoration_at`, `alerts`). Show it to your own customer-service team. The guide doesn't give these fields' types or say where the object sits, so the SDK takes it from beside or inside `consignment`.

Steadfast also replaces some characters (`<`, `>`, `;` and a few others) with spaces in names, addresses and notes. What you send isn't always exactly what comes back.

#### `createBulkOrders(orders)`

`POST /create_order/bulk-order/extended` — book up to 500 parcels in one call. Every order is validated before anything is sent. An order that fails validation does **not** fail the batch: it comes back as `{ ok: false, invoice, errors }` and only the valid orders are sent. If none are valid, nothing is sent. An empty list, more than 500 orders, or a duplicate invoice still throws (`validation`).

A row Steadfast refuses also comes back as `{ ok: false, invoice, errors, code? }`, never as a thrown error. `code` is Steadfast's code for the row: `THIS_INVOICE_ALREADY_EXISTS` means that invoice already exists, `SERVICE_AVAILABILITY_UNAVAILABLE` means resend that order shortly, and `SERVICE_TEMPORARILY_SUSPENDED` means the courier service it needs is paused (Steadfast's explanation is added to `errors`).

The call succeeds even when some orders fail. Results come back **in the order given**, one per order:

```ts
const results = await steadfast.createBulkOrders(orders);
// [
//   { ok: true,  invoice: 'ORD-10231', consignment_id: 1424107, tracking_code: '15BAEB8A', tracking_link: '…' },
//   { ok: false, invoice: 'ORD-10232', errors: ['The recipient phone format is invalid.'] },
// ]
const failed = results.filter((r) => !r.ok);
// Fix the failures and re-send only those, keeping their invoices.
```

The extended endpoint returns readable messages instead of codes, and honours `recipient_email`, `alternative_phone`, `item_description` and `total_lot` per order.

### Status and tracking

#### `getStatusByConsignmentId(id)` / `getStatusByInvoice(invoice)` / `getStatusByTrackingCode(code)`

`GET /status_by_cid/{id}`, `/status_by_invoice/{invoice}`, `/status_by_trackingcode/{code}` — where the parcel is now, as a [`DeliveryStatus`](#statuses). Cached by Steadfast for 60 s. If one invoice was somehow booked twice, the invoice lookup answers for the latest. A status not listed under [Statuses](#statuses) throws `kind: 'unexpected'`, with the raw reply in `error.body`.

```ts
await steadfast.getStatusByConsignmentId(1424107); // 'delivered'
```

#### `getStatusWithReturnByConsignmentId(id)`

`GET /status_with_return_status_by_cid/{id}` — like the above, but for a parcel coming back it says how far back it has got: `cancelled_return_processing`, then `…_rider_assigned`, then `…_received` (and the same for `partial_delivered_*`). **This is the only signal that returned goods are physically with you.** Use it for stock.

#### `getTrackingByInvoice(invoice)`

`GET /trackings_by_invoice/{invoice}` — every step the parcel has been through. Use it for a "where is my order?" page.

```ts
[
  { consignment_id: 1424107, tracking_type: 1, text: 'Consignment created by Sender(API).', created_at: '…' },
  { consignment_id: 1424107, tracking_type: 2, text: 'Parcel received at Dhanmondi hub.', created_at: '…' },
]
```

### Pickups

#### `createPickupRequest(req)`

`POST /create_pickup_request` — ask a rider to collect from one of your saved addresses.

| Field | Type | Notes |
| --- | --- | --- |
| `address_id` | number | **Required.** From the panel's Pickup Addresses page |
| `police_station_id` | number | **Required.** The thana, from [`getPoliceStations`](#getpolicestations) |
| `address` | string | **Required.** ≤ 255 |
| `contact_number` | string | **Required.** BD mobile, normalised |
| `note` | string | ≤ 500 |
| `estim_qty` | number | Roughly how many parcels are waiting |

Asking again for the same address while one request is pending throws `kind: 'duplicate'` (HTTP 409). It's safe to retry: you won't get two riders.

The reply's `req_status` can be `null`, as in Steadfast's own example. Its values aren't documented.

### Returns

#### `createReturnRequest(target, reason?)`

`POST /create_return_request` — ask for a parcel to come back **before** it's delivered. Name the parcel by exactly one of `{ consignment_id }`, `{ invoice }` or `{ tracking_code }`. `reason` ≤ 500.

```ts
const req = await steadfast.createReturnRequest({ invoice: 'ORD-10231' }, 'Customer changed their mind');
// { id: 1, consignment_id: 1424107, status: 'pending', reason: '…', … }
```

Refused with `validation` (422) for a parcel already delivered or already coming back, and also with 422 while an earlier request for it is still open. That one is `duplicate` if Steadfast's message says it already exists, otherwise `validation`: the guide doesn't show the message. Request statuses: `pending`, `approved`, `processing`, `completed`, `cancelled`.

#### `getReturnRequest(id)` / `getReturnRequests(page = 1)`

`GET /get_return_request/{id}` and `GET /get_return_requests`. The list is newest first, ten per page, returned as `{ items, page }`.

### Dashboard and stats

These read live, not cached. A business key sees only that business's parcels; an account key sees the account's.

#### `getParcelStates()`

`GET /parcel_states` — the four figures at the top of your dashboard, with the COD riding on each.

```ts
{ in_review:           { count: 12, cod_amount: 18450 },   // booked, waiting for Steadfast to approve
  delivery_processing: { count: 87, cod_amount: 142300 },  // with the rider, not yet delivered
  cod_processing:      { count: 9,  cod_amount: 11200 },   // finished, waiting for approval
  return_requests:     { count: 2 } }                      // a hub asks you to agree to cancel
```

`cod_processing.cod_amount` counts only delivered or partly delivered parcels (a cancelled one brings in no cash), so it can be less than their COD added up. `return_requests` are cancellations a hub is waiting for you to answer, not the returns you raise with `createReturnRequest()`.

#### `getParcelsInState(state, { page, perPage, sort })`

`GET /parcel_states/{state}` — the parcels behind one of those figures, latest first (`sort: 'asc'` for oldest first). `state` is one of `PARCEL_STATES`; `perPage` is 1 to 100 (Steadfast's default is 20). Returns `{ items, page, perPage, total, lastPage }`. Each item is a parcel like `createOrder` returns, except for `return_requests`: there each item is the hub's request, `{ request_id, reason_id, reason, note, requested_at, consignment }`, with the parcel under `consignment` (the `HubCancelRequest` type).

```ts
for (let page = 1, last = 1; page <= last; page++) {
  const res = await steadfast.getParcelsInState('delivery_processing', { page, perPage: 100 });
  last = res.lastPage;
  for (const p of res.items) console.log(p.invoice, p.status, p.cod_amount);
}
```

#### `getStats({ from, to })`

`GET /stats` — how the parcels you booked between two dates turned out, as on your Stats page. Dates are `YYYY-MM-DD` and `to` counts in full; leave both out for the last 30 days. Parcels still in review or on hold aren't counted. A malformed date, or `from` after `to`, is a `validation` error.

```ts
const s = await steadfast.getStats({ from: '2026-10-01', to: '2026-10-31' });
s.total;        // { count: 412, cod_amount: 628450 }
s.success_rate; // 84: whole percent delivered in full or in part
s.cancel_rate;  // 9
s.delivered;    // { count: 331, cod_amount: 512300, share: 80 }; also partial, cancelled, pending, approval
```

### Balance and payouts

#### `getBalance()`

`GET /get_balance` — delivered COD minus delivery charges and Steadfast's 1% collection charge, in taka. It's what you could request a payout of right now.

#### `getPayments({ page, sort })`

`GET /payments` — payouts made to you, ten per page, as `{ items: Payout[], page }`. Steadfast lists the **oldest first**; pass `sort: 'desc'` for the latest first. `getPayments(2)` still works for page 2.

```ts
{ payment_id: 'SFC-88213', amount: 12450, method: 'bKash', due_bills: 0, paid_bills: 3200,
  charges: 124, total: 12450, status_label: 'Paid', created_at: '…', ready_at: '…', paid_at: '…' }
```

#### `getPayment(paymentId)`

`GET /payments/{id}` — one payout with every parcel it settled, each with its `invoice`. Use it to reconcile against your orders. Accepts `'SFC-88213'` or `88213`; anything else is a `validation` error rather than a guess at another payout. Returned as an untyped object for now ([why](#whats-verified)).

### Lookups

#### `getPoliceStations()`

`GET /police_stations` — every thana Steadfast delivers to, with its district. Changes rarely, so cache it.

#### `getFraudScore(phone)`

`GET /fraud_check/score/{phone}` — a customer's delivery record across **all** merchants. It's a signal, not a verdict.

```ts
{ phone: '01712345678', delivery_ratio: 92, cancellation_ratio: 7, volume_band: 'high',
  volume_range: '50+', delivered_count: 58, cancelled_count: 5,
  total_reports: 0, fraud_categories: [], score: null, level: null, reasons: [],
  scoring_disabled: true, doubtful_reports: false }
```

- `delivery_ratio` and `cancellation_ratio` are whole percents of *finished* parcels. They're each rounded down, so they may add up to 99. They're **`null` when nothing has finished**. Don't show null as a clean record.
- `volume_band` (`none`, `low` 1–5, `medium` 6–20, `high` 21–200, `very_high` 200+) is how many parcels the number has received across every merchant, of those that finished. `volume_range` is the same count as merchants see it: exact below ten (`'7'`), then `'10+'`, `'25+'`, `'50+'` or `'100+'`.
- `delivered_count` and `cancelled_count` are the exact counts behind the ratios, filled in only while you book regularly (parcels on 3 of the last 7 days, or more than 3 approved in 24 hours). Otherwise they're `null`, meaning "not shown", not 0.
- `score` and `level` are always `null` while Steadfast has scoring disabled.
- Rate-limited per merchant, against your own booking volume.

#### `ping()`

`GET /ping` — needs no keys. If it works and other calls fail, the problem is your keys or request, not the network.

### Helpers

| Export | Use |
| --- | --- |
| `isApprovalPending(status)` | `*_approval_pending`: the rider's report, not confirmed. Don't settle money or stock on it. |
| `isFinalStatus(status)` | `delivered`, `partial_delivered` or `cancelled`, confirmed by Steadfast |
| `isReturnReceived(status)` | `*_return_received`: the goods are back with you |
| `isDeliveryStatus(x)` / `isReturnStatus(x)` | Type guards for unknown strings |
| `normalizeBdPhone(input)` | `'+880 1712-345678'` → `'01712345678'`, or `null` if it isn't a BD mobile |
| `DELIVERY_STATUSES`, `RETURN_STATUSES` | Every known status, as arrays |
| `PARCEL_STATES` | The four states `getParcelsInState` accepts |
| `FIELD_LIMITS`, `BULK_ORDER_LIMIT` | The limits the SDK enforces |
| `DEFAULT_BASE_URL` | The live API address used when you don't pass `baseUrl` |

## Errors and retries

Every failure is a `SteadfastError` with a `kind`, the `httpStatus` (if there was a response), the parsed `body`, and a `retryable` flag.

| `kind` | Meaning | Retry? |
| --- | --- | --- |
| `validation` | Rejected input, by the SDK before sending or by Steadfast (400/422). `message` names the field. | No, fix the input |
| `duplicate` | The invoice, pickup or return request already exists | No. It already happened, so look it up |
| `auth` | Missing, wrong or revoked keys (401), or a parcel that belongs to another profile: a business key can't see the main account's parcels | **Never in a loop:** 10 failures in 5 minutes locks you out for an hour |
| `forbidden` | Inactive account or KYC needs resubmitting (403) | No |
| `not_found` | 404, e.g. an unknown state in `getParcelsInState`. Whether an unknown parcel answers 404 or 401 isn't documented. | No |
| `rate_limited` | 429. Limits: 1,000 requests a minute, 6,000 for booking. A 429 can also be the hour-long lockout after repeated 401s, where a short back-off won't help. | Yes, after backing off |
| `unavailable` | 5xx, timeout, network failure, a non-JSON reply (e.g. a proxy page), or Steadfast's `SERVICE_AVAILABILITY_UNAVAILABLE` | Yes, **with the same invoice** |
| `unexpected` | A response the SDK doesn't understand. Check `error.body`. | Report it |

Every error also has `code` when the reply has one. Switch on it, not the message: `SERVICE_TEMPORARILY_SUSPENDED` (normally a `validation` error, as the guide shows a 400) means the courier service the order needs is paused, so don't retry until Steadfast lifts it.

The SDK has **no automatic retries**: whether to retry a booking is your decision. It's safe as long as you keep the invoice, because Steadfast refuses a repeat:

```ts
import { SteadfastError } from 'steadfast-merchant-sdk';

try {
  await steadfast.createOrder(order);
} catch (e) {
  if (e instanceof SteadfastError && e.kind === 'duplicate') {
    // an earlier attempt landed — fetch it instead
    return steadfast.getStatusByInvoice(order.invoice);
  }
  if (e instanceof SteadfastError && e.retryable) { /* back off, then retry the same order */ }
  throw e;
}
```

## Webhooks

In the merchant panel's **Webhook** page, set an https **Callback URL** and an **Auth token** (letters, digits and `- _ . =` only). Without a token there's nothing to verify, so `handleSteadfastWebhook` **throws** if `token` is empty. Check at startup that the token is set, or every event becomes a 500.

Each request carries:

| Header | Value |
| --- | --- |
| `Authorization` | `Bearer <your auth token>`. **Always checked.** |
| `X-Signature` | Hex HMAC-SHA256 of the **raw body**, keyed with the token. Reported, enforced only with `requireSignature`. |
| `Idempotency-Key` | The same value on every retry of one event |
| `User-Agent` | `Steadfast-Webhook/1.0` |

**Delivery rules:** Steadfast waits 5 seconds for a 2xx. A 5xx or no answer is retried after 30 s and again after 2 minutes. A 4xx is **never** retried. So: verify, record the `Idempotency-Key`, answer 200, and do slow work afterwards.

### Handling a request

```ts
import { handleSteadfastWebhook, isDeliveryStatusEvent } from 'steadfast-merchant-sdk/webhooks';

const result = handleSteadfastWebhook({
  rawBody,                                   // Buffer or string — the exact bytes received
  headers,                                   // request headers, any casing
  token: process.env.STEADFAST_WEBHOOK_TOKEN!,
  // requireSignature: true,                 // see below
});

if (result.ok) {
  // dedupe on result.idempotencyKey
  result.signature;            // 'valid' | 'invalid' | 'absent' — log it, see below
  if (isDeliveryStatusEvent(result.event)) {
    result.event.status;       // 'delivered', 'partial_delivered', 'cancelled', …
    result.event.cod_amount;   // for partial_delivered: what was actually collected; null if not sent
  }
}
reply.status(result.httpStatus).send(result.response);
```

**You need the raw body** to check the signature. It covers the exact bytes. If a JSON parser runs first and you re-serialise its output, the signature won't match, even when the content is identical. Complete, tested setups:

- **Fastify:** a buffer content-type parser scoped to the webhook route — [`examples/webhook-fastify.ts`](examples/webhook-fastify.ts)
- **Express:** `express.raw({ type: 'application/json' })` on the route, mounted before any global `express.json()` — [`examples/webhook-express.ts`](examples/webhook-express.ts)

**`requireSignature`:** the Bearer token is always required, and it's what authenticates the request. `X-Signature` is keyed with that same token, so a matching signature proves nothing the Bearer check didn't. Its recipe also comes only from Steadfast's 2026 guide, not their Laravel package or live traffic. So by default a missing or mismatched signature doesn't fail the request; it's reported as `result.signature`. Once your live events show `'valid'`, you can pass `requireSignature: true`. Don't turn it on before then: Steadfast never retries a 4xx, so a misread recipe, or a framework that re-serialises the body, would drop every event. It stays off by default for every 1.x release; turning it on by default would wait for 2.0. Note that Steadfast's own guide treats `X-Signature` as *the* check: its sample code answers 401 on a bad signature.

### Events

| `notification_type` | Typed as | When |
| --- | --- | --- |
| `delivery_status` | `DeliveryStatusEvent` | A parcel's status changed: `consignment_id`, `invoice`, `status`, `cod_amount`, `delivery_charge`, `tracking_message`, `updated_at` |
| `tracking_update` | `TrackingUpdateEvent` | A new tracking step: `consignment_id`, `invoice`, `tracking_message`, `updated_at` |
| `consignment_update`, `return_list_accepted`, `payment_request`, `cancel_request`, `return_request` | `UntypedEvent` (`{ notification_type, raw }`) | The guide shows an example for `consignment_update` and one-line field lists for the others. Passed through as received. |
| `pickup_request` | `PickupRequestEvent`, via `isPickupRequestEvent` | A pickup was requested. `raw` has `pickup_request_id`, `pickup_location`, `estimated_qty`, … |
| `user_update` | `UserUpdateEvent`, via `isUserUpdateEvent` | Your account details changed. `raw` has `changed` (field names) and `values` (the new values). |

`pickup_request` and `user_update` are also passed through as received. Their `raw` types come from live events, and nothing inside `raw` is checked, so treat the fields as hints. For example, `estimated_qty` has arrived as `'2'` and as `null`.

A body without `notification_type` is read as `delivery_status`: Steadfast's Laravel package documents the push in that shape, and a 400 would lose it for good.

Statuses are passed through exactly as sent (lower-cased). Unknown ones aren't rejected or rewritten. `consignment_id` must be a positive whole number or a digit string. Amounts may arrive as numbers or numeric strings; anything else answers 400. A missing amount is `null`, not `0`: unknown is not "collected nothing". Bookings take whole taka, but a webhook `cod_amount` is passed through as sent, fractions included, so check `Number.isInteger` before settling against it.

Lower-level pieces, if you need them: `verifySteadfastWebhook(rawBody, headers, token, options)`, `checkSteadfastSignature(rawBody, headers, token)`, `parseSteadfastWebhook(body)` (throws `SteadfastWebhookError` on a malformed payload) and `signSteadfastWebhook(rawBody, token)` (useful for tests).

## Statuses

`DeliveryStatus`, from the status lookups:

| Status | Meaning | Final? |
| --- | --- | --- |
| `in_review` | Just booked, awaiting Steadfast's approval. Every parcel starts here. | |
| `pending` | Booked, not yet attempted | |
| `hold` | Held, usually an address or payment question. Contact support. | |
| `delivered_approval_pending` | Rider marked it delivered; not confirmed yet | |
| `partial_delivered_approval_pending` | Rider marked it partially delivered; not confirmed | |
| `cancelled_approval_pending` | Rider marked it cancelled; not confirmed | |
| `unknown_approval_pending` | Awaiting confirmation; outcome is none of the above | |
| `delivered` | Delivered and confirmed. The COD is now owed to you. | ✓ |
| `partial_delivered` | Part delivered and confirmed | ✓ |
| `cancelled` | Not delivered, confirmed. **The parcel is coming back.** | ✓ |
| `exceptional` | Lost, damaged or otherwise off the normal path. Contact support. | |
| `unknown` | A state the API doesn't recognise. Treat as "ask Steadfast". | |

`ReturnStatus`, only from `getStatusWithReturnByConsignmentId`, for a parcel that didn't fully arrive: `{partial_delivered,cancelled}_return_{processing,rider_assigned,received}`.

## What's verified

Shapes come from Steadfast's 2026 in-panel guides, checked against their Laravel package and two independent integrations. Not yet fully confirmed against live accounts:

- **The `data` encoding for bulk create.** The guide says an array; the Laravel package sends a JSON string. The SDK sends the array, and if Steadfast answers 400 (nothing booked), it retries once with the string.
- **`X-Signature` on live webhooks**, hence `requireSignature` defaulting to off.
- **`pickup_request` and `user_update` webhooks.** Typed from a handful of live events on one account (December 2026), so other accounts may see other fields or types.
- **Return-status spelling.** The guide spells two statuses `…_return_proccessing`. The SDK accepts both spellings and returns `…_return_processing`.
- **Service-disruption replies.** The HTTP status of `SERVICE_AVAILABILITY_UNAVAILABLE` and `SERVICE_TEMPORARILY_SUSPENDED`, where `service_alert` sits and its field types, and the fields and paging `meta` of a `return_requests` item aren't shown in the guide.
- **The duplicate-invoice reply on single `createOrder`.** The SDK reads `duplicate` from the message (`already exists`, `already been taken`, `ALREADY_EXISTS`); the guide shows only the bulk code.
- **The dashboard and stats calls** (`getParcelStates`, `getParcelsInState`, `getStats`): added from the guide in December 2026, not yet called against a live account.
- **Shapes the guide doesn't show:** `getPoliceStations`, `getPayment`, and the extra parcel fields in `getReturnRequest`. These are returned as received; list endpoints accept a bare array or a `data` / paginator wrapper.

`pnpm smoke` (below) prints raw responses from your account so these can be checked. Please [open an issue](https://github.com/Sifat07/steadfast-merchant-sdk/issues) with anything that doesn't match. Remove keys and customer data first.

## Examples

[`examples/`](examples/) has runnable, type-checked files:

- `book-and-track.ts`: booking with safe retries, then status and history
- `webhook-fastify.ts` and `webhook-express.ts`: complete signed-webhook endpoints
- `reconcile-returns.ts`: restocking only when a return is back

## Development

```bash
pnpm install
pnpm test          # vitest; no network
pnpm type-check    # includes tests and examples
pnpm build         # dist/: ESM, CJS and .d.ts
```

To check against your own account without booking anything:

```bash
cp .env.example .env   # add STEADFAST_API_KEY / STEADFAST_SECRET_KEY
pnpm build && pnpm smoke
```

`pnpm smoke` calls only read endpoints (ping, balance, returns, payouts, police stations, and status lookups if you set a consignment ID and invoice) and prints the raw responses. It never books parcels or creates requests.

See [CONTRIBUTING.md](CONTRIBUTING.md) for more.

## License

[MIT](LICENSE) © Sifat Jasim
