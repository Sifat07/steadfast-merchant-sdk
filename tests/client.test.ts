import { describe, expect, it, vi } from 'vitest';
import { PARCEL_STATES, SteadfastClient, SteadfastError, normalizeBdPhone } from '../src';

type Reply = { status?: number; body: unknown };

function client(...replies: Reply[]) {
  const fetchMock = vi.fn(async () => {
    const r = replies.shift() ?? { body: {} };
    return new Response(typeof r.body === 'string' ? r.body : JSON.stringify(r.body), { status: r.status ?? 200 });
  });
  const sf = new SteadfastClient({ apiKey: 'k', secretKey: 's', fetch: fetchMock as unknown as typeof fetch });
  const call = (i = 0) => {
    const [url, init] = fetchMock.mock.calls[i] as unknown as [string, RequestInit];
    return { url, init, json: init.body ? JSON.parse(init.body as string) : undefined };
  };
  return { sf, fetchMock, call };
}

const order = {
  invoice: 'INV-1',
  recipient_name: 'Rahim',
  recipient_phone: '+880 1712-345678',
  recipient_address: 'Dhanmondi, Dhaka',
  cod_amount: 500,
};

const consignment = {
  consignment_id: 1424107,
  invoice: 'INV-1',
  tracking_code: '15BAEB8A',
  recipient_name: 'Rahim',
  recipient_phone: '01712345678',
  recipient_address: 'Dhanmondi, Dhaka',
  cod_amount: 500,
  status: 'in_review',
  created_at: '2026-10-02T10:00:00.000000Z',
  updated_at: '2026-10-02T10:00:00.000000Z',
};

describe('SteadfastClient', () => {
  it('sends auth headers to the packzy base URL and normalises the phone', async () => {
    const { sf, call } = client({ body: { status: 200, message: 'ok', consignment } });
    const result = await sf.createOrder(order);
    expect(result.consignment_id).toBe(1424107);
    const { url, init, json } = call();
    expect(url).toBe('https://portal.packzy.com/api/v1/create_order');
    expect(init.headers).toMatchObject({ 'Api-Key': 'k', 'Secret-Key': 's', 'Content-Type': 'application/json' });
    expect(json.recipient_phone).toBe('01712345678');
  });

  it('rejects bad input before calling the API', async () => {
    const { sf, fetchMock } = client();
    await expect(sf.createOrder({ ...order, recipient_phone: '12345' })).rejects.toMatchObject({ kind: 'validation' });
    await expect(sf.createOrder({ ...order, cod_amount: 99.5 })).rejects.toMatchObject({ kind: 'validation' });
    await expect(sf.createOrder({ ...order, invoice: ' ' })).rejects.toMatchObject({ kind: 'validation' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('books bulk orders on the extended endpoint and normalises each row', async () => {
    const { sf, call } = client({
      body: {
        status: 200,
        message: 'Processed bulk order entries.',
        data: [
          { invoice: 'INV-1', status: 'success', consignment_id: 1424107, tracking_code: '15BAEB8A', tracking_link: 'https://steadfast.com.bd/t/x' },
          { invoice: 'INV-2', status: 'error', error: ['The recipient phone format is invalid.'], consignment_id: null, tracking_code: null },
          { invoice: 'INV-3', status: null, error: '["THIS_INVOICE_ALREADY_EXISTS"]', consignment_id: null },
        ],
      },
    });
    const rows = await sf.createBulkOrders([order, { ...order, invoice: 'INV-2' }, { ...order, invoice: 'INV-3' }]);
    expect(call().url).toMatch(/\/create_order\/bulk-order\/extended$/);
    expect(call().json.data).toHaveLength(3);
    expect(rows).toEqual([
      { ok: true, invoice: 'INV-1', consignment_id: 1424107, tracking_code: '15BAEB8A', tracking_link: 'https://steadfast.com.bd/t/x' },
      { ok: false, invoice: 'INV-2', errors: ['The recipient phone format is invalid.'] },
      { ok: false, invoice: 'INV-3', errors: ['THIS_INVOICE_ALREADY_EXISTS'], code: 'THIS_INVOICE_ALREADY_EXISTS' },
    ]);
  });

  it('retries a bulk call once with JSON-encoded data if Steadfast answers 400 to the array form', async () => {
    const { sf, call, fetchMock } = client(
      { status: 400, body: { message: 'The data field is required.' } },
      { body: { status: 200, data: [{ invoice: 'INV-1', status: 'success', consignment_id: 1, tracking_code: 'T' }] } },
    );
    await expect(sf.createBulkOrders([order])).resolves.toHaveLength(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(Array.isArray(call(0).json.data)).toBe(true);
    expect(typeof call(1).json.data).toBe('string');
  });

  it('does not retry a bulk call on 422, 401 or 5xx', async () => {
    for (const status of [422, 401, 503]) {
      const { sf, fetchMock } = client({ status, body: { message: 'no' } });
      await expect(sf.createBulkOrders([order])).rejects.toBeDefined();
      expect(fetchMock).toHaveBeenCalledTimes(1);
    }
  });

  it('rejects duplicate invoices and more than 500 orders before sending', async () => {
    const { sf, fetchMock } = client();
    await expect(sf.createBulkOrders([order, order])).rejects.toThrow(/duplicate invoice/);
    await expect(sf.createBulkOrders(Array.from({ length: 501 }, (_, i) => ({ ...order, invoice: `I${i}` })))).rejects.toThrow(/at most 500/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('books the valid orders and returns the invalid ones as failed rows, aligned by invoice', async () => {
    const { sf, call, fetchMock } = client({
      body: {
        status: 200,
        data: [
          { invoice: 'INV-3', status: 'success', consignment_id: 3, tracking_code: 'T3' },
          { invoice: 'INV-1', status: 'success', consignment_id: 1, tracking_code: 'T1' },
        ],
      },
    });
    const rows = await sf.createBulkOrders([
      order,
      { ...order, invoice: 'INV-2', recipient_phone: '12345' },
      { ...order, invoice: 'INV-3' },
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(call().json.data.map((o: { invoice: string }) => o.invoice)).toEqual(['INV-1', 'INV-3']);
    expect(rows.map((r) => [r.invoice, r.ok])).toEqual([['INV-1', true], ['INV-2', false], ['INV-3', true]]);
    expect(rows[1]).toEqual({ ok: false, invoice: 'INV-2', errors: ['recipient_phone is not a valid BD mobile number'] });
  });

  it('does not call the API when every bulk order is invalid', async () => {
    const { sf, fetchMock } = client();
    const rows = await sf.createBulkOrders([
      { ...order, recipient_phone: '12345' },
      { ...order, invoice: 'INV-2', cod_amount: 1.5 },
    ]);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(rows.map((r) => [r.invoice, r.ok])).toEqual([['INV-1', false], ['INV-2', false]]);
  });

  it('keeps customer data out of validation messages', async () => {
    const { sf } = client();
    const secrets = ['01999', '99999999', 'SECRET/INV', 'Secret Name'];
    const msgs: string[] = [];
    const grab = async (p: Promise<unknown>) => {
      await p.then(
        () => expect.unreachable(),
        (e: Error) => msgs.push(e.message),
      );
    };
    await grab(sf.createOrder({ ...order, recipient_phone: '01999' }));
    await grab(sf.createOrder({ ...order, alternative_phone: '99999999' }));
    await grab(sf.createOrder({ ...order, invoice: 'SECRET/INV' }));
    await grab(sf.createOrder({ ...order, recipient_name: 'Secret Name'.padEnd(500, 'x') }));
    await grab(sf.createPickupRequest({ address_id: 1, police_station_id: 1, address: 'a', contact_number: '01999' }));
    await grab(sf.getFraudScore('01999'));
    await grab(sf.getPayment('SECRET'));
    expect(msgs).toHaveLength(7);
    for (const m of msgs) for (const secret of secrets) expect(m).not.toContain(secret);
    expect(msgs[0]).toBe('recipient_phone is not a valid BD mobile number');
  });

  it('enforces the limits Steadfast would silently truncate to', async () => {
    const { sf, fetchMock } = client();
    await expect(sf.createOrder({ ...order, invoice: 'ORD/1' })).rejects.toThrow(/letters, digits/);
    await expect(sf.createOrder({ ...order, invoice: 'x'.repeat(101) })).rejects.toThrow(/100 characters/);
    await expect(sf.createOrder({ ...order, recipient_address: 'a'.repeat(491) })).rejects.toThrow(/truncate/);
    await expect(sf.createOrder({ ...order, note: 'n'.repeat(481) })).rejects.toThrow(/truncate/);
    await expect(sf.createOrder({ ...order, cod_amount: 1_000_001 })).rejects.toThrow(/cod_amount/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('counts an emoji as one character against the limits', async () => {
    const { sf, fetchMock, call } = client();
    const atLimit = `${'a'.repeat(99)}😀`; // 100 characters, 101 UTF-16 units
    await sf.createOrder({ ...order, recipient_name: atLimit }).catch(() => {});
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(call().json.recipient_name).toBe(atLimit);
    await expect(sf.createOrder({ ...order, recipient_name: `${atLimit}😀` })).rejects.toThrow(/truncate/);
  });

  it('looks up status by consignment, invoice and tracking code', async () => {
    const ok = { body: { status: 200, delivery_status: 'delivered_approval_pending' } };
    const { sf, call } = client(ok, ok, ok);
    expect(await sf.getStatusByConsignmentId(1424107)).toBe('delivered_approval_pending');
    await sf.getStatusByInvoice('INV 1');
    await sf.getStatusByTrackingCode('15BAEB8A');
    expect(call(0).url).toMatch(/\/status_by_cid\/1424107$/);
    expect(call(1).url).toMatch(/\/status_by_invoice\/INV%201$/);
    expect(call(2).url).toMatch(/\/status_by_trackingcode\/15BAEB8A$/);
  });

  it('treats an unknown delivery_status as unexpected rather than guessing', async () => {
    const { sf } = client({ body: { status: 200, delivery_status: 'teleported' } });
    await expect(sf.getStatusByConsignmentId(1)).rejects.toMatchObject({ kind: 'unexpected' });
  });

  it('maps HTTP errors and HTTP-200-with-error-body to error kinds', async () => {
    const { sf } = client(
      { status: 401, body: { message: 'Unauthenticated.' } },
      { body: { status: 400, message: 'Invalid', errors: { recipient_phone: ['The recipient phone format is invalid.'] } } },
      { status: 422, body: { message: 'Invalid', errors: { invoice: ['THIS_INVOICE_ALREADY_EXISTS'] } } },
      { status: 403, body: { message: 'Account inactive' } },
      { status: 503, body: 'Service Unavailable' },
    );
    await expect(sf.getBalance()).rejects.toMatchObject({ kind: 'auth', httpStatus: 401, retryable: false });
    await expect(sf.createOrder(order)).rejects.toMatchObject({
      kind: 'validation',
      message: 'Invalid: The recipient phone format is invalid.',
    });
    await expect(sf.createOrder(order)).rejects.toMatchObject({ kind: 'duplicate' });
    await expect(sf.getBalance()).rejects.toMatchObject({ kind: 'forbidden' });
    await expect(sf.getBalance()).rejects.toMatchObject({ kind: 'unavailable', retryable: true });
  });

  it('treats 409 PICKUP_REQUEST_EXISTS as a duplicate', async () => {
    const { sf } = client({ status: 409, body: { message: 'PICKUP_REQUEST_EXISTS' } });
    await expect(
      sf.createPickupRequest({ address_id: 42, police_station_id: 17, address: 'Dhanmondi', contact_number: '01712345678' }),
    ).rejects.toMatchObject({ kind: 'duplicate' });
  });

  it('pings without sending keys', async () => {
    const { sf, call } = client({ body: 'pong' });
    await sf.ping();
    expect(call().url).toMatch(/\/ping$/);
    expect(call().init.headers).not.toHaveProperty('Api-Key');
  });

  it('reads return statuses, tracking history and pickup requests', async () => {
    const { sf, call } = client(
      { body: { status: 200, delivery_status: 'cancelled_return_received' } },
      {
        body: {
          status: 200,
          tracking: [{ consignment_id: 1, tracking_type: 1, text: 'Consignment created by Sender(API).', created_at: 'x' }],
        },
      },
      { status: 201, body: { message: 'Pickup request created successfully.', data: { id: 9081, req_status: 0 } } },
    );
    expect(await sf.getStatusWithReturnByConsignmentId(1)).toBe('cancelled_return_received');
    expect(call(0).url).toMatch(/\/status_with_return_status_by_cid\/1$/);
    expect(await sf.getTrackingByInvoice('INV-1')).toHaveLength(1);
    const pickup = await sf.createPickupRequest({
      address_id: 42,
      police_station_id: 17,
      address: 'House 17/1, Dhanmondi',
      contact_number: '+8801712345678',
      estim_qty: 25,
    });
    expect(pickup.id).toBe(9081);
    expect(call(2).json.contact_number).toBe('01712345678');
  });

  it('pages payments and return requests, and strips non-digits from payment ids', async () => {
    const { sf, call } = client(
      { body: { status: 1, alertClass: 'success', message: 'Fetched successfully!', payments: [{ payment_id: 'SFC-88213', amount: 12450 }] } },
      { body: { data: [{ id: 1, status: 'pending' }] } },
      { body: { payment_id: 'SFC-88213', consignments: [] } },
    );
    const payments = await sf.getPayments(2);
    expect(payments).toMatchObject({ page: 2, items: [{ payment_id: 'SFC-88213' }] });
    expect(call(0).url).toMatch(/\/payments\?page=2$/);
    await expect(sf.getReturnRequests()).resolves.toMatchObject({ page: 1, items: [{ id: 1 }] });
    expect(call(1).url).toMatch(/\/get_return_requests$/);
    await sf.getPayment('SFC-88213');
    expect(call(2).url).toMatch(/\/payments\/88213$/);
  });

  it('returns the fraud score without the envelope status, keeping nulls', async () => {
    const { sf, call } = client({
      body: {
        status: 200,
        phone: '01712345678',
        delivery_ratio: null,
        cancellation_ratio: null,
        volume_band: 'none',
        total_reports: 0,
        fraud_categories: [],
        score: null,
        level: null,
        reasons: [],
        scoring_disabled: true,
        doubtful_reports: false,
      },
    });
    const score = await sf.getFraudScore('+880 1712-345678');
    expect(call().url).toMatch(/\/fraud_check\/score\/01712345678$/);
    expect(score).not.toHaveProperty('status');
    expect(score.delivery_ratio).toBeNull();
  });

  it('never follows redirects, so keys cannot leak to another host', async () => {
    const { sf, call } = client({ body: { status: 200, current_balance: 1 } });
    await sf.getBalance();
    expect(call().init.redirect).toBe('error');
  });

  it('treats a non-JSON 2xx (proxy/CDN page) as retryable, not final', async () => {
    const { sf } = client({ body: '<html>cloudflare</html>' });
    await expect(sf.createOrder(order)).rejects.toMatchObject({ kind: 'unavailable', retryable: true });
  });

  it('accepts a bare-array bulk response (older endpoint shape)', async () => {
    const { sf } = client({ body: [{ invoice: 'INV-1', status: 'success', consignment_id: 1, tracking_code: 'T' }] });
    await expect(sf.createBulkOrders([order])).resolves.toMatchObject([{ ok: true, consignment_id: 1 }]);
  });

  it('reads the balance', async () => {
    const { sf } = client({ body: { status: 200, current_balance: '1520.50' } });
    expect(await sf.getBalance()).toBe(1520.5);
  });

  it('reads the dashboard parcel states', async () => {
    const states = {
      in_review: { count: 12, cod_amount: 18450 },
      delivery_processing: { count: 87, cod_amount: 142300 },
      cod_processing: { count: 9, cod_amount: 11200 },
      return_requests: { count: 2 },
    };
    const { sf, call } = client({ body: { status: 200, states } });
    expect(await sf.getParcelStates()).toEqual(states);
    expect(call().url).toMatch(/\/parcel_states$/);
  });

  it('throws unexpected when parcel_states has no states', async () => {
    const { sf } = client({ body: { status: 200 } });
    await expect(sf.getParcelStates()).rejects.toMatchObject({ kind: 'unexpected' });
  });

  it('lists parcels in one state with paging and sort', async () => {
    const parcel = { consignment_id: 1424107, invoice: 'ORD-10231', status: 'pending', exchange: false };
    const meta = { total: 87, per_page: 50, current_page: 2, last_page: 2, sort: 'asc' };
    const { sf, call } = client({ body: { status: 200, state: 'delivery_processing', data: [parcel], meta } });
    const page = await sf.getParcelsInState('delivery_processing', { page: 2, perPage: 50, sort: 'asc' });
    expect(page).toEqual({ items: [parcel], page: 2, perPage: 50, total: 87, lastPage: 2 });
    expect(call().url).toMatch(/\/parcel_states\/delivery_processing\?page=2&per_page=50&sort=asc$/);
  });

  it('sends no query for the first page with defaults', async () => {
    const { sf, call } = client({ body: { data: [], meta: { total: 0, per_page: 20, current_page: 1, last_page: 1 } } });
    await sf.getParcelsInState('in_review');
    expect(call().url).toMatch(/\/parcel_states\/in_review$/);
  });

  it.each([
    ['an unknown state', () => ['returned' as never, {}]],
    ['perPage over 100', () => ['in_review', { perPage: 101 }]],
    ['page 0', () => ['in_review', { page: 0 }]],
  ] as const)('rejects %s before sending', async (_label, args) => {
    const { sf, fetchMock } = client();
    const [state, options] = args();
    await expect(sf.getParcelsInState(state as never, options as never)).rejects.toMatchObject({ kind: 'validation' });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads stats for a date range', async () => {
    const body = {
      status: 200, from: '2026-10-01', to: '2026-10-31',
      total: { count: 412, cod_amount: 628450 }, success_rate: 84, cancel_rate: 9,
      delivered: { count: 331, cod_amount: 512300, share: 80 },
      partial: { count: 16, cod_amount: 21400, share: 4 },
      cancelled: { count: 37, cod_amount: 52650, share: 9 },
      pending: { count: 21, cod_amount: 33900, share: 5 },
      approval: { count: 7, cod_amount: 8200, share: 2 },
    };
    const { sf, call } = client({ body });
    const stats = await sf.getStats({ from: '2026-10-01', to: '2026-10-31' });
    expect(stats.success_rate).toBe(84);
    expect(stats.delivered).toEqual({ count: 331, cod_amount: 512300, share: 80 });
    expect(stats).not.toHaveProperty('status');
    expect(call().url).toMatch(/\/stats\?from=2026-10-01&to=2026-10-31$/);
  });

  it('asks for the default range when no dates are given', async () => {
    const { sf, call } = client({ body: { total: { count: 0, cod_amount: 0 } } });
    await sf.getStats();
    expect(call().url).toMatch(/\/stats$/);
  });

  it.each([{ from: '2026-02-30' }, { to: '31/10/2026' }, { from: '2026-11-01', to: '2026-10-01' }])(
    'rejects a bad range %j before sending',
    async (range) => {
      const { sf, fetchMock } = client();
      await expect(sf.getStats(range)).rejects.toMatchObject({ kind: 'validation' });
      expect(fetchMock).not.toHaveBeenCalled();
    },
  );

  it('accepts the guide\'s "proccessing" spelling of return statuses', async () => {
    const { sf } = client({ body: { delivery_status: 'cancelled_return_proccessing' } });
    expect(await sf.getStatusWithReturnByConsignmentId(1)).toBe('cancelled_return_processing');
  });

  it('sends exchange and rejects a non-boolean one', async () => {
    const { sf, call } = client({ body: { consignment } });
    await sf.createOrder({ ...order, exchange: true });
    expect(call().json.exchange).toBe(true);
    await expect(sf.createOrder({ ...order, exchange: 'yes' as never })).rejects.toMatchObject({ kind: 'validation' });
  });

  it('keeps a service_alert from beside the consignment', async () => {
    const service_alert = { message: 'Delays in Sylhet', estimated_delay_minutes: 120 };
    const { sf } = client({ body: { consignment, service_alert } });
    expect((await sf.createOrder(order)).service_alert).toEqual(service_alert);
  });

  it('makes SERVICE_AVAILABILITY_UNAVAILABLE retryable and exposes the code', async () => {
    const { sf } = client({ status: 400, body: { code: 'SERVICE_AVAILABILITY_UNAVAILABLE', retryable: true } });
    await expect(sf.createOrder(order)).rejects.toMatchObject({
      kind: 'unavailable', retryable: true, code: 'SERVICE_AVAILABILITY_UNAVAILABLE',
    });
  });

  it('keeps SERVICE_TEMPORARILY_SUSPENDED (a 400) non-retryable, with its code', async () => {
    const body = { status: 400, code: 'SERVICE_TEMPORARILY_SUSPENDED', message: 'Suspended', errors: { recipient_address: ['x'] } };
    const { sf } = client({ status: 400, body });
    await expect(sf.createOrder(order)).rejects.toMatchObject({
      kind: 'validation', retryable: false, code: 'SERVICE_TEMPORARILY_SUSPENDED',
    });
  });

  it('adds error_message and code to a failed bulk row', async () => {
    const { sf } = client({
      body: { data: [{ invoice: 'INV-1', status: 'error', code: 'SERVICE_TEMPORARILY_SUSPENDED', error: [], error_message: 'Paused in Sylhet' }] },
    });
    expect(await sf.createBulkOrders([order])).toEqual([
      { ok: false, invoice: 'INV-1', errors: ['Paused in Sylhet'], code: 'SERVICE_TEMPORARILY_SUSPENDED' },
    ]);
  });

  it('lists hub cancel requests for return_requests', async () => {
    const item = { request_id: 5, reason_id: 2, reason: 'Customer moved', note: null, requested_at: '2026-12-01T10:00:00Z', consignment: { consignment_id: 9, invoice: 'INV-9' } };
    const { sf } = client({ body: { data: [item], meta: { total: 1, per_page: 20, current_page: 1, last_page: 1 } } });
    const page = await sf.getParcelsInState('return_requests');
    expect(page.items[0]?.consignment.invoice).toBe('INV-9');
  });

  it('still accepts a ParcelState variable', async () => {
    const { sf } = client({ body: { data: [] } }, { body: { data: [] } }, { body: { data: [] } }, { body: { data: [] } });
    for (const state of PARCEL_STATES) await sf.getParcelsInState(state);
  });

  it('does not let a stray retryable flag change a 401', async () => {
    const { sf } = client({ status: 401, body: { message: 'Unauthenticated', retryable: true } });
    await expect(sf.getBalance()).rejects.toMatchObject({ kind: 'auth', retryable: false });
  });

  it('only takes underscored error strings as a bulk code', async () => {
    const { sf } = client({ body: { data: [{ invoice: 'INV-1', status: 'error', error: ['FAILED'] }] } });
    expect(await sf.createBulkOrders([order])).toEqual([{ ok: false, invoice: 'INV-1', errors: ['FAILED'] }]);
  });

  it('ignores a service_alert that is not an object', async () => {
    const { sf } = client({ body: { consignment, service_alert: 'oops' } });
    expect(await sf.createOrder(order)).not.toHaveProperty('service_alert');
  });

  it('sorts payouts and keeps the bare page number form', async () => {
    const { sf, call } = client({ body: { payments: [] } }, { body: { payments: [] } });
    await sf.getPayments({ page: 2, sort: 'desc' });
    await sf.getPayments(3);
    expect(call(0).url).toMatch(/\/payments\?page=2&sort=desc$/);
    expect(call(1).url).toMatch(/\/payments\?page=3$/);
  });

  it('requires exactly one return-request target', async () => {
    const { sf, call } = client({ status: 201, body: { id: 7, consignment_id: 1, status: 'pending' } });
    await expect(sf.createReturnRequest({ invoice: 'INV-1' }, 'damaged')).resolves.toMatchObject({ id: 7 });
    expect(call().json).toEqual({ invoice: 'INV-1', reason: 'damaged' });
    await expect(
      sf.createReturnRequest({ invoice: 'a', consignment_id: 1 } as never),
    ).rejects.toMatchObject({ kind: 'validation' });
  });

  it('times out and reports unavailable', async () => {
    const hang = vi.fn((_url: string, init: RequestInit) =>
      new Promise<Response>((_, reject) => init.signal?.addEventListener('abort', () => reject(init.signal?.reason))),
    );
    const sf = new SteadfastClient({ apiKey: 'k', secretKey: 's', timeoutMs: 10, fetch: hang as unknown as typeof fetch });
    await expect(sf.getBalance()).rejects.toMatchObject({ kind: 'unavailable', message: /timed out after 10 ms/ });
  });

  it('times out a body that stalls after the headers', async () => {
    // Headers arrive, then nothing: the stream only ends when fetch's signal aborts.
    const stall = vi.fn(async (_url: string, init: RequestInit) => {
      const body = new ReadableStream({
        start(c) {
          init.signal?.addEventListener('abort', () => c.error(init.signal?.reason));
        },
      });
      return new Response(body, { status: 200 });
    });
    const sf = new SteadfastClient({ apiKey: 'k', secretKey: 's', timeoutMs: 10, fetch: stall as unknown as typeof fetch });
    await expect(sf.getBalance()).rejects.toMatchObject({ kind: 'unavailable', retryable: true, message: /timed out/ });
  });

  it('reports a body that fails mid-read as unavailable, not a raw error', async () => {
    const broken = async () =>
      new Response(new ReadableStream({ start: (c) => c.error(new TypeError('socket reset')) }), { status: 200 });
    const sf = new SteadfastClient({ apiKey: 'k', secretKey: 's', fetch: broken as unknown as typeof fetch });
    const err = await sf.createOrder(order).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(SteadfastError);
    expect(err).toMatchObject({ kind: 'unavailable', retryable: true });
  });

  it('requires a pickup address', async () => {
    const { sf, fetchMock } = client();
    const pickup = { address_id: 1, police_station_id: 1, address: '  ', contact_number: '01712345678' };
    await expect(sf.createPickupRequest(pickup)).rejects.toThrow(/address is required/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('takes a payment id only in its documented forms', async () => {
    const { sf, call } = client({ body: {} }, { body: {} });
    await sf.getPayment('sfc-88213');
    await sf.getPayment(' 88213 ');
    expect(call(0).url).toMatch(/\/payments\/88213$/);
    expect(call(1).url).toMatch(/\/payments\/88213$/);
    for (const bad of ['12abc34', 'SFC 88213', 'ABC-88213', '']) {
      await expect(sf.getPayment(bad)).rejects.toMatchObject({ kind: 'validation' });
    }
  });
});

describe('normalizeBdPhone', () => {
  it.each([
    ['01712345678', '01712345678'],
    ['+8801712345678', '01712345678'],
    ['8801712345678', '01712345678'],
    ['017-1234 5678', '01712345678'],
  ])('%s → %s', (input, out) => expect(normalizeBdPhone(input)).toBe(out));

  it.each(['0171234567', '01212345678', '+14155550100', ''])('rejects %s', (input) =>
    expect(normalizeBdPhone(input)).toBeNull(),
  );
});
