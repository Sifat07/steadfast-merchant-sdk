/**
 * Request/response shapes for the Steadfast (Packzy) merchant API v1, from
 * Steadfast's in-panel "API guide" (2026). Shapes the guide doesn't show are
 * typed loosely and marked "unverified"; `scripts/smoke.mjs` prints the raw
 * bodies so they can be confirmed against a live account.
 */

export interface SteadfastConfig {
  apiKey: string;
  secretKey: string;
  /** Defaults to `https://portal.packzy.com/api/v1`. */
  baseUrl?: string;
  /** Per-request timeout. Defaults to 30 000 ms. */
  timeoutMs?: number;
  /** Inject a fetch implementation (tests, proxies). Defaults to global fetch. */
  fetch?: typeof fetch;
}

export interface CallOptions {
  signal?: AbortSignal;
}

// ─── Orders ──────────────────────────────────────────────────────────────

export enum DeliveryType {
  HOME = 0,
  POINT = 1,
}

/**
 * Steadfast truncates over-long values instead of rejecting them, so the SDK
 * enforces these limits itself and fails loudly.
 */
export const FIELD_LIMITS = {
  invoice: 100,
  recipient_name: 100,
  recipient_address: 490,
  note: 480,
  item_description: 255,
  cod_amount: 1_000_000,
} as const;

export interface CreateOrderRequest {
  /**
   * Your own order number: letters, digits, `-` and `_` only, up to 100.
   * Steadfast refuses a repeated invoice, which is what makes a retry safe.
   */
  invoice: string;
  recipient_name: string;
  /** 11-digit BD mobile. Other formats are normalised with `normalizeBdPhone`. */
  recipient_phone: string;
  alternative_phone?: string;
  recipient_email?: string;
  recipient_address: string;
  /** Whole taka to collect. 0 for prepaid. Max 1,000,000. */
  cod_amount: number;
  /** Instructions for the rider. */
  note?: string;
  item_description?: string;
  /** Number of items. Defaults to 1. */
  total_lot?: number;
  delivery_type?: DeliveryType;
  /** `true` to book an exchange parcel: the rider collects an item back. */
  exchange?: boolean;
}

export interface Consignment {
  consignment_id: number;
  invoice: string;
  tracking_code: string;
  tracking_link?: string;
  recipient_name: string;
  recipient_phone: string;
  recipient_address: string;
  recipient_email: string | null;
  alternative_phone: string | null;
  item_description: string | null;
  total_lot: number;
  cod_amount: number;
  /** Booked as an exchange parcel. */
  exchange?: boolean;
  /**
   * Set when a service disruption may delay this parcel. It's still booked;
   * show the message to your own customer-service team. Unverified: the
   * guide names the fields but not their types.
   */
  service_alert?: ServiceAlert;
  /** Every new parcel starts at `in_review`. */
  status: DeliveryStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Steadfast's notice about a service disruption. Unverified: the guide names
 * these fields but gives no types, so check each before using it.
 */
export interface ServiceAlert {
  message?: unknown;
  estimated_delay_minutes?: unknown;
  estimated_restoration_at?: unknown;
  alerts?: unknown;
  [key: string]: unknown;
}

/** Max orders per bulk call. */
export const BULK_ORDER_LIMIT = 500;

/** One bulk row, in the order you sent them. Partial success is normal. */
export type BulkOrderResult =
  | { ok: true; invoice: string; consignment_id: number; tracking_code: string; tracking_link?: string }
  | {
      ok: false;
      invoice: string;
      errors: string[];
      /** Steadfast's code for this row, e.g. `SERVICE_AVAILABILITY_UNAVAILABLE` (resend this order shortly). */
      code?: string;
    };

// ─── Status ──────────────────────────────────────────────────────────────

export const DELIVERY_STATUSES = [
  'pending',
  'in_review',
  'hold',
  'delivered_approval_pending',
  'partial_delivered_approval_pending',
  'cancelled_approval_pending',
  'unknown_approval_pending',
  'delivered',
  'partial_delivered',
  'cancelled',
  'exceptional',
  'unknown',
] as const;

export type DeliveryStatus = (typeof DELIVERY_STATUSES)[number];

/**
 * Only from `getStatusWithReturnByConsignmentId`, and only for a parcel that
 * didn't fully arrive. `*_received` is the one signal that the goods are back.
 */
export const RETURN_STATUSES = [
  'partial_delivered_return_processing',
  'partial_delivered_return_rider_assigned',
  'partial_delivered_return_received',
  'cancelled_return_processing',
  'cancelled_return_rider_assigned',
  'cancelled_return_received',
] as const;

export type ReturnStatus = (typeof RETURN_STATUSES)[number];

/**
 * `*_approval_pending` is the rider's word, not Steadfast's. Don't settle
 * stock, refunds or payouts on it — wait for the confirmed status.
 */
export function isApprovalPending(status: DeliveryStatus): boolean {
  return status.endsWith('_approval_pending');
}

/** Confirmed outcome: delivered, partially delivered or cancelled. */
export function isFinalStatus(status: DeliveryStatus): boolean {
  return status === 'delivered' || status === 'partial_delivered' || status === 'cancelled';
}

/** The returned goods are physically back with you. */
export function isReturnReceived(status: DeliveryStatus | ReturnStatus): boolean {
  return status.endsWith('_return_received');
}

export function isDeliveryStatus(value: unknown): value is DeliveryStatus {
  return typeof value === 'string' && (DELIVERY_STATUSES as readonly string[]).includes(value);
}

export function isReturnStatus(value: unknown): value is ReturnStatus {
  return typeof value === 'string' && (RETURN_STATUSES as readonly string[]).includes(value);
}

export interface TrackingEvent {
  consignment_id: number;
  tracking_type: number;
  text: string;
  created_at: string;
}

// ─── Pickups ─────────────────────────────────────────────────────────────

export interface CreatePickupRequest {
  /** One of your saved pickup addresses (Pickup Addresses page). */
  address_id: number;
  /** The thana, from `getPoliceStations()`. */
  police_station_id: number;
  /** Up to 255 characters. */
  address: string;
  /** Who the rider should call. 11-digit BD mobile. */
  contact_number: string;
  /** Up to 500 characters. */
  note?: string;
  /** Roughly how many parcels are waiting. */
  estim_qty?: number;
}

export interface PickupRequest {
  id: number;
  user_id: number;
  user_address_id: number;
  police_station_id: number;
  pickup_location: string;
  contact_number: string;
  note: string | null;
  estim_qty: number | null;
  /** `null` on a new request in Steadfast's API docs. Its values aren't documented. */
  req_status: number | null;
  created_at: string;
}

// ─── Returns ─────────────────────────────────────────────────────────────

export type ReturnRequestStatus = 'pending' | 'approved' | 'processing' | 'completed' | 'cancelled';

/** Identify the consignment by exactly one of these. */
export type ReturnRequestTarget =
  | { consignment_id: number }
  | { invoice: string }
  | { tracking_code: string };

export interface ReturnRequest {
  id: number;
  user_id: number;
  consignment_id: number;
  reason: string | null;
  status: ReturnRequestStatus;
  created_at: string;
  updated_at: string;
}

// ─── Payments ────────────────────────────────────────────────────────────

export interface Payout {
  payment_id: string;
  amount: number;
  method: string;
  due_bills: number;
  paid_bills: number;
  charges: number;
  total: number;
  status_label: string;
  created_at: string;
  ready_at: string | null;
  paid_at: string | null;
}

// ─── Parcels by state ────────────────────────────────────────────────────

/** The four dashboard states `getParcelsInState()` accepts. */
export const PARCEL_STATES = ['in_review', 'delivery_processing', 'cod_processing', 'return_requests'] as const;
export type ParcelState = (typeof PARCEL_STATES)[number];

/** A parcel as `getParcelsInState()` lists it. */
export interface ParcelInState extends Consignment {
  tracking_link: string;
  exchange: boolean;
}

/**
 * An item of `getParcelsInState('return_requests')`: the hub's request, with
 * the parcel under `consignment`. Unverified: the guide names these fields
 * but shows no example or types.
 */
export interface HubCancelRequest {
  request_id: number | string;
  reason_id: number | string | null;
  /** The reason as written in your dashboard. */
  reason: string | null;
  note: string | null;
  requested_at: string | null;
  consignment: Partial<ParcelInState>;
  [key: string]: unknown;
}

export interface ParcelsInStateOptions {
  page?: number;
  /** 1 to 100. Steadfast's default is 20. */
  perPage?: number;
  /** `desc` (default) for latest first, `asc` for oldest first. */
  sort?: 'asc' | 'desc';
}

/** One page of `getParcelsInState()`. */
export interface ParcelStatePage<T = ParcelInState> extends Page<T> {
  perPage: number;
  /** Parcels in this state across all pages. */
  total: number;
  lastPage: number;
}

export interface StateTotal {
  count: number;
  /** Cash on delivery riding on these parcels, in taka. */
  cod_amount: number;
}

/** The four dashboard figures from `getParcelStates()`. */
export interface ParcelStates {
  /** Booked, waiting for Steadfast to approve. */
  in_review: StateTotal;
  /** Approved and with the rider, not yet delivered. */
  delivery_processing: StateTotal;
  /** Finished by the rider, waiting for approval. COD counts delivered or partly delivered parcels only. */
  cod_processing: StateTotal;
  /** A hub asks you to agree to cancel these. Not the returns you raise yourself. */
  return_requests: { count: number };
}

// ─── Stats ───────────────────────────────────────────────────────────────

export interface StatsOutcome extends StateTotal {
  /** Whole percent of all parcels booked in the range. */
  share: number;
}

/** From `getStats()`: parcels booked between `from` and `to`, by outcome. */
export interface Stats {
  from: string;
  to: string;
  total: StateTotal;
  /** Whole percent delivered in full or in part. */
  success_rate: number;
  /** Whole percent cancelled. */
  cancel_rate: number;
  delivered: StatsOutcome;
  partial: StatsOutcome;
  cancelled: StatsOutcome;
  pending: StatsOutcome;
  approval: StatsOutcome;
}

// ─── Lookups ─────────────────────────────────────────────────────────────

/** Unverified: the guide doesn't show this shape. */
export interface PoliceStation {
  id: number;
  name: string;
  [key: string]: unknown;
}

export type VolumeBand = 'none' | 'low' | 'medium' | 'high' | 'very_high';

/**
 * A customer's delivery record across every merchant. A signal, not a verdict.
 * Ratios are whole percents of *finished* parcels and are `null` — not 0 —
 * when nothing has finished yet. Don't render null as a clean record.
 */
export interface FraudScore {
  phone: string;
  delivery_ratio: number | null;
  cancellation_ratio: number | null;
  volume_band: VolumeBand;
  /**
   * The same count as merchants see it: exact below ten (`'7'`), then
   * `'10+'`, `'25+'`, `'50+'` or `'100+'`. `null` when none have finished.
   */
  volume_range?: string | null;
  /**
   * Exact counts behind the ratios. Filled in only while you book regularly
   * (3 of the last 7 days, or more than 3 approved in 24 h); otherwise
   * `null`, which means "not shown", not 0.
   */
  delivered_count?: number | null;
  cancelled_count?: number | null;
  total_reports: number;
  /** e.g. `{ no_response: 3, refused: 1 }`, worst first. */
  fraud_categories: Record<string, number> | [];
  /** Always null while Steadfast has scoring disabled. */
  score: number | null;
  level: string | null;
  reasons: string[];
  scoring_disabled: boolean;
  doubtful_reports: boolean;
}

export interface Page<T> {
  items: T[];
  page: number;
}
