import { supabase } from './supabase';
import { fetchAll } from './fetchAll';
import { isOption, type ClassValuation, type FundData, type HoldingValue, type ItemRow, type UploadRow } from './fundValuation';

export type LotMethod = 'FIFO' | 'FILO' | 'SPECIFIC';
export type LotSource = 'trade' | 'opening' | 'transfer' | 'corporate';

export const SOURCE_LABELS: Record<LotSource, string> = {
  trade: 'Bought',
  opening: 'Held at first statement',
  transfer: 'Transferred in',
  corporate: 'Corporate action',
};

export interface Lot {
  key: string;
  classId: string;
  symbol: string;
  opened: string;
  source: LotSource;
  /** Signed: positive is long, negative is short. */
  quantity: number;
  /** Signed cost of the remaining quantity in the valuation currency; a short lot carries the proceeds received as a negative cost. */
  cost: number;
  seq: number;
  /** Market value at the latest statement, or null when the broker shows no matching holding. */
  value?: number | null;
}

export interface Disposal {
  saleKey: string;
  classId: string;
  symbol: string;
  date: string;
  quantity: number;
  short: boolean;
  lotKey: string;
  lotOpened: string;
  lotSource: LotSource;
  proceeds: number;
  cost: number;
  gain: number;
  days: number;
  how: 'method' | 'chosen' | 'fallback';
}

export type BrokerCheck = 'match' | 'differs' | 'not_comparable' | 'no_broker';

export interface Candidate { key: string; opened: string; quantity: number; unitCost: number; source: LotSource }

export interface Sale {
  key: string;
  classId: string;
  symbol: string;
  date: string;
  quantity: number;
  price: number;
  short: boolean;
  proceeds: number;
  cost: number;
  gain: number;
  broker: number | null;
  check: BrokerCheck;
  checkReason: string;
  corporate: boolean;
  candidates: Candidate[];
  unchosen: number;
}

export interface TransferOut { classId: string; symbol: string; date: string; quantity: number; cost: number }

export interface UnrealisedPoint { month: string; date: string; value: number; cost: number; unrealised: number; unpriced: string[] }

export interface LotBook {
  method: LotMethod;
  open: Lot[];
  disposals: Disposal[];
  sales: Sale[];
  transfersOut: TransferOut[];
  monthEnds: UnrealisedPoint[];
  issues: string[];
}

export interface LotPick { id?: string; sale_key: string; lot_key: string; symbol: string; quantity: number }

const EPS = 1e-8;
const DAY = 86_400_000;
const near = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) <= 3 * DAY;
const monthOf = (u: UploadRow) => `${u.upload_year}-${String(u.upload_month).padStart(2, '0')}`;
const baseSymbol = (s: string) => (s.endsWith('.OLD') ? s.slice(0, -4) : s);
const multiplierOf = (t: ItemRow) => {
  const m = Number(t.multiplier) || 1;
  return m <= 1 && isOption(t.asset_category || '', t.instrument) ? 100 : m;
};

export async function loadLotPicks(fundId: string): Promise<LotPick[]> {
  const rows = await fetchAll(() => supabase.from('analytics_lot_picks').select('id, sale_key, lot_key, symbol, quantity').eq('fund_id', fundId).order('id'));
  return rows.map((r) => ({ id: r.id, sale_key: r.sale_key, lot_key: r.lot_key, symbol: r.symbol, quantity: Number(r.quantity) }));
}

interface Stream { id: string; classId: string; uploads: UploadRow[]; startsMonth: string | null }

function streamsOf(d: FundData): Stream[] {
  return d.classes.flatMap((c) => {
    const own = d.uploads.filter((u) => u.share_class_id === c.id).sort((a, b) => monthOf(a).localeCompare(monthOf(b)));
    const off = d.officialAccounts[c.id];
    if (!off) return [{ id: c.id, classId: c.id, uploads: own, startsMonth: null }];
    const official = (u: UploadRow) => u.broker_account === off.account;
    return [
      { id: `${c.id}:track`, classId: c.id, uploads: own.filter((u) => !official(u) && monthOf(u) < off.fromMonth), startsMonth: null },
      { id: `${c.id}:live`, classId: c.id, uploads: own.filter((u) => official(u) && monthOf(u) >= off.fromMonth), startsMonth: off.fromMonth },
    ];
  }).filter((s) => s.uploads.length);
}

type Event =
  | { type: 'restart'; date: string; prio: 0; seq: number; stream: Stream }
  | { type: 'opening'; date: string; prio: 1; seq: number; stream: Stream; upload: UploadRow }
  | { type: 'item'; date: string; prio: 2 | 3; seq: number; stream: Stream; item: ItemRow; fx: number };

export function buildLots(d: FundData, valuations: ClassValuation[], method: LotMethod, picks: LotPick[] = [], toBase?: (date: string) => number): LotBook {
  const baseAt = (date: string) => (toBase ? toBase(date) : 1);
  const issues = new Set<string>();
  const tradeFx: Record<string, number> = {};
  valuations.forEach((v) => v.months.forEach((m) => Object.assign(tradeFx, m.tradeFx)));
  const streams = streamsOf(d);
  const streamOfUpload = new Map<string, Stream>();
  streams.forEach((s) => s.uploads.forEach((u) => streamOfUpload.set(u.id, s)));

  const events: Event[] = [];
  let seq = 0;
  streams.forEach((s) => {
    if (s.startsMonth) events.push({ type: 'restart', date: `${s.startsMonth}-01`, prio: 0, seq: seq++, stream: s });
    const first = s.uploads[0];
    if (first.statement_data.opening?.positions.length) events.push({ type: 'opening', date: first.statement_data.opening.as_of, prio: 1, seq: seq++, stream: s, upload: first });
  });
  const used = d.items.filter((i) => streamOfUpload.has(i.upload_id));
  const transfers = used.filter((i) => i.notes === 'transfer');
  const mirror = new Map<ItemRow, ItemRow>();
  transfers.forEach((t) => {
    if (t.direction !== 'buy' || mirror.has(t)) return;
    const out = transfers.find((o) => o.direction === 'sell' && !mirror.has(o) && o.instrument === t.instrument
      && streamOfUpload.get(o.upload_id)!.classId !== streamOfUpload.get(t.upload_id)!.classId
      && Math.abs(Number(o.quantity) - Number(t.quantity)) < 1e-6 && near(o.trade_date, t.trade_date));
    if (out) { mirror.set(t, out); mirror.set(out, t); }
  });
  used.forEach((item) => {
    const stream = streamOfUpload.get(item.upload_id)!;
    const ccy = item.currency || 'USD';
    let fx = item.id ? tradeFx[item.id] : undefined;
    if (!fx || fx <= 0) {
      if (ccy !== 'USD') issues.add(`No exchange rate for ${ccy} on ${item.trade_date} (${item.instrument}); that trade is costed at 1:1 until a rate is available.`);
      fx = 1;
    }
    fx *= baseAt(item.trade_date);
    const peer = mirror.get(item);
    const isIn = item.notes === 'transfer' && item.direction === 'buy';
    const date = isIn && peer && peer.trade_date > item.trade_date ? peer.trade_date : item.trade_date;
    events.push({ type: 'item', date, prio: item.notes === 'transfer' && item.direction === 'sell' ? 2 : 3, seq: seq++, stream, item, fx });
  });
  events.sort((a, b) => a.date.localeCompare(b.date) || a.prio - b.prio || a.seq - b.seq);

  const books = new Map<string, Lot[]>();
  const bookKey = (stream: string, symbol: string) => `${stream}|${symbol}`;
  const lotsOf = (stream: string, symbol: string) => {
    const k = bookKey(stream, symbol);
    if (!books.has(k)) books.set(k, []);
    return books.get(k)!;
  };
  const resolve = (stream: string, symbol: string) => {
    const base = baseSymbol(symbol);
    if (base !== symbol && !lotsOf(stream, symbol).length && lotsOf(stream, base).length) return base;
    return symbol;
  };
  const held = (stream: string, symbol: string) => lotsOf(stream, symbol).reduce((s, l) => s + l.quantity, 0);
  let lotSeq = 0;
  const keyCount = new Map<string, number>();
  const uniqueKey = (raw: string) => {
    const n = (keyCount.get(raw) ?? 0) + 1;
    keyCount.set(raw, n);
    return n === 1 ? raw : `${raw}#${n}`;
  };
  const tradeKey = (classId: string, t: ItemRow) => uniqueKey(`${classId}|${t.instrument}|${t.trade_date}|${t.direction}|${Number(t.quantity)}|${Number(t.price)}`);

  const pickMap = new Map<string, LotPick[]>();
  picks.forEach((p) => pickMap.set(p.sale_key, [...(pickMap.get(p.sale_key) ?? []), p]));

  const disposals: Disposal[] = [];
  const sales: Sale[] = [];
  const transfersOut: TransferOut[] = [];
  const pendingMoves = new Map<ItemRow, Lot[]>();

  const addLot = (stream: Stream, symbol: string, key: string, opened: string, source: LotSource, quantity: number, cost: number) => {
    if (Math.abs(quantity) < EPS) return;
    lotsOf(stream.id, symbol).push({ key, classId: stream.classId, symbol, opened, source, quantity, cost, seq: lotSeq++ });
  };

  const ordered = (lots: Lot[], how: LotMethod) => {
    const asc = [...lots].sort((a, b) => a.opened.localeCompare(b.opened) || a.seq - b.seq);
    return how === 'FILO' ? asc.reverse() : asc;
  };

  /** Takes up to `qty` (absolute) out of lots on the opposite side of `sign`, returning slices. */
  const take = (stream: string, symbol: string, qty: number, sign: number, saleKey: string | null) => {
    const lots = lotsOf(stream, symbol);
    const against = lots.filter((l) => Math.sign(l.quantity) === -sign);
    const slices: Array<{ lot: Lot; qty: number; cost: number; how: Disposal['how'] }> = [];
    let left = qty;
    const cut = (lot: Lot, want: number, how: Disposal['how']) => {
      const q = Math.min(want, Math.abs(lot.quantity));
      if (q < EPS) return 0;
      const cost = lot.cost * (q / Math.abs(lot.quantity));
      lot.cost -= cost;
      lot.quantity += sign * q;
      slices.push({ lot, qty: q, cost, how });
      return q;
    };
    if (method === 'SPECIFIC' && saleKey) {
      for (const p of pickMap.get(saleKey) ?? []) {
        const lot = against.find((l) => l.key === p.lot_key);
        if (lot && left > EPS) left -= cut(lot, Math.min(p.quantity, left), 'chosen');
      }
    }
    const fallbackHow: Disposal['how'] = method === 'SPECIFIC' ? 'fallback' : 'method';
    for (const lot of ordered(against, method === 'FILO' ? 'FILO' : 'FIFO')) {
      if (left <= EPS) break;
      left -= cut(lot, left, fallbackHow);
    }
    books.set(bookKey(stream, symbol), lots.filter((l) => Math.abs(l.quantity) > EPS));
    return { slices, left: Math.max(0, left) };
  };

  const snapshot = (stream: string, symbol: string, sign: number): Candidate[] => lotsOf(stream, symbol)
    .filter((l) => Math.sign(l.quantity) === -sign)
    .map((l) => ({ key: l.key, opened: l.opened, quantity: Math.abs(l.quantity), unitCost: l.cost / Math.abs(l.quantity), source: l.source }));

  const trade = (stream: Stream, t: ItemRow, fx: number, symbol: string, corporate: boolean) => {
    const sign = t.direction === 'buy' ? 1 : -1;
    const qty = Number(t.quantity);
    const mult = multiplierOf(t);
    const proceeds = t.proceeds != null ? Number(t.proceeds) : -sign * qty * Number(t.price) * mult;
    const cash = (proceeds - Number(t.fees || 0)) * fx;
    const key = tradeKey(stream.classId, t);
    const opposite = held(stream.id, symbol) * sign < -EPS;
    if (!opposite) { addLot(stream, symbol, key, t.trade_date, corporate ? 'corporate' : 'trade', sign * qty, -cash); return; }
    const candidates = method === 'SPECIFIC' ? snapshot(stream.id, symbol, sign) : [];
    const { slices, left } = take(stream.id, symbol, qty, sign, key);
    const perUnit = cash / qty;
    let sProceeds = 0, sCost = 0, sGain = 0, unchosen = 0;
    let comparable = true;
    for (const s of slices) {
      const closing = perUnit * s.qty;
      const short = sign > 0;
      const proceedsOut = short ? -s.cost : closing;
      const costOut = short ? -closing : s.cost;
      const gain = closing - s.cost;
      sProceeds += proceedsOut; sCost += costOut; sGain += gain;
      if (s.how === 'fallback') unchosen += s.qty;
      if (s.lot.source !== 'trade') comparable = false;
      disposals.push({
        saleKey: key, classId: stream.classId, symbol, date: t.trade_date, quantity: s.qty, short: sign > 0,
        lotKey: s.lot.key, lotOpened: s.lot.opened, lotSource: s.lot.source, proceeds: proceedsOut, cost: costOut, gain,
        days: Math.round((Date.parse(t.trade_date) - Date.parse(s.lot.opened)) / DAY), how: s.how,
      });
    }
    const closedQty = qty - left;
    if (closedQty > EPS) {
      const broker = t.realized_pl != null ? Number(t.realized_pl) * fx : null;
      let check: BrokerCheck = 'no_broker';
      let checkReason = 'Interactive Brokers did not report a realised gain for this trade.';
      if (toBase) { check = 'not_comparable'; checkReason = 'Interactive Brokers reports gains in the statement currency, so they cannot be compared once figures are converted.'; }
      else if (method !== 'FIFO') { check = 'not_comparable'; checkReason = 'Interactive Brokers works gains out first in, first out, so it can only be compared when the fund uses that method.'; }
      else if (!comparable) { check = 'not_comparable'; checkReason = 'Part of this sale came from shares carried in at a statement or transfer value, so the cost differs from the broker\'s original cost.'; }
      else if (broker != null) {
        const diff = Math.abs(broker - sGain);
        check = diff <= Math.max(1, Math.abs(sGain) * 0.001) ? 'match' : 'differs';
        checkReason = check === 'match' ? 'Agrees with Interactive Brokers.' : `Interactive Brokers reports ${broker.toFixed(2)}; difference ${(sGain - broker).toFixed(2)}.`;
      }
      sales.push({
        key, classId: stream.classId, symbol, date: t.trade_date, quantity: closedQty, price: Number(t.price), short: sign > 0,
        proceeds: sProceeds, cost: sCost, gain: sGain, broker, check, checkReason, corporate, candidates, unchosen,
      });
    }
    if (left > EPS) addLot(stream, symbol, `${key}:rest`, t.trade_date, corporate ? 'corporate' : 'trade', sign * left, -cash * (left / qty));
  };

  const corporateDone = new Set<ItemRow>();
  const corporateGroup = (stream: Stream, date: string) => events
    .filter((e): e is Extract<Event, { type: 'item' }> => e.type === 'item' && e.stream === stream && e.item.trade_date === date && e.item.notes === 'corporate_action');

  const corporate = (stream: Stream, date: string) => {
    const group = corporateGroup(stream, date).filter((e) => !corporateDone.has(e.item));
    group.forEach((e) => corporateDone.add(e.item));
    const removals = group.filter((e) => e.item.direction === 'sell');
    const adds = group.filter((e) => e.item.direction === 'buy');
    const matched = new Set<typeof adds[number]>();
    const removedSymbols = [...new Set(removals.map((r) => resolve(stream.id, r.item.instrument)))];
    for (const sym of removedSymbols) {
      const rs = removals.filter((r) => resolve(stream.id, r.item.instrument) === sym);
      const mine = removedSymbols.length === 1 ? adds : adds.filter((a) => baseSymbol(a.item.instrument) === baseSymbol(sym));
      mine.forEach((a) => matched.add(a));
      const cashOut = rs.reduce((s, r) => s + Number(r.item.proceeds ?? 0), 0);
      if (!mine.length) {
        rs.forEach((r) => {
          const qty = Number(r.item.quantity);
          const have = held(stream.id, sym);
          if (Math.abs(cashOut) < EPS && have - qty > EPS) {
            const factor = (have - qty) / have;
            lotsOf(stream.id, sym).forEach((l) => { l.quantity *= factor; });
          } else {
            if (Math.abs(cashOut) < EPS) issues.add(`${sym}: removed by a corporate action on ${date} with no cash paid; recorded as a sale for nothing.`);
            trade(stream, r.item, r.fx, sym, true);
          }
        });
        continue;
      }
      const removedQty = rs.reduce((s, r) => s + Number(r.item.quantity), 0);
      const slices = rs.flatMap((r) => take(stream.id, sym, Number(r.item.quantity), -1, null).slices);
      const values = mine.map((a) => Math.max(0, Number(a.item.price) * Number(a.item.quantity) * multiplierOf(a.item)));
      const total = values.reduce((s, v) => s + v, 0);
      mine.forEach((a, i) => {
        const weight = total > 0 ? values[i] / total : 1 / mine.length;
        const addQty = Number(a.item.quantity);
        slices.forEach((s) => addLot(stream, a.item.instrument, `${s.lot.key}>${a.item.instrument}@${date}`, s.lot.opened, s.lot.source === 'trade' ? 'corporate' : s.lot.source,
          (s.qty / removedQty) * addQty, s.cost * weight));
      });
      if (Math.abs(cashOut) > EPS) issues.add(`${sym}: corporate action on ${date} also paid cash; the cost carried to the new shares was not reduced for it.`);
    }
    adds.filter((a) => !matched.has(a)).forEach((a) => {
      const sym = a.item.instrument;
      const have = held(stream.id, sym);
      if (have > EPS) {
        const factor = (have + Number(a.item.quantity)) / have;
        lotsOf(stream.id, sym).forEach((l) => { l.quantity *= factor; });
      } else {
        const cost = Number(a.item.price) * Number(a.item.quantity) * multiplierOf(a.item) * a.fx;
        issues.add(`${sym}: received through a corporate action on ${date}; costed at the broker's price (${cost.toFixed(2)}).`);
        addLot(stream, sym, tradeKey(stream.classId, a.item), date, 'corporate', Number(a.item.quantity), cost);
      }
    });
  };

  const monthKeys = [...new Set(valuations.flatMap((v) => v.months.map((m) => m.month)))].sort();
  const holdingsAt = new Map<string, Map<string, HoldingValue>>();
  const monthDate = new Map<string, string>();
  valuations.forEach((v) => v.months.forEach((m) => {
    monthDate.set(m.month, [monthDate.get(m.month) ?? '', m.date].sort().pop()!);
    holdingsAt.set(`${v.classId}|${m.month}`, new Map(m.holdings.map((h) => [h.symbol, h])));
  }));
  const monthEnds: UnrealisedPoint[] = [];
  const takeSnapshot = (month: string) => {
    const date = monthDate.get(month)!;
    let value = 0, cost = 0;
    const unpriced = new Set<string>();
    for (const lots of books.values()) {
      for (const l of lots) {
        const h = holdingsAt.get(`${l.classId}|${month}`)?.get(l.symbol);
        cost += l.cost;
        if (!h || Math.abs(h.quantity) < EPS) { unpriced.add(l.symbol); value += l.cost; continue; }
        value += h.marketValue * baseAt(date) * (l.quantity / h.quantity);
      }
    }
    monthEnds.push({ month, date, value, cost, unrealised: value - cost, unpriced: [...unpriced] });
  };

  let mi = 0;
  const flushMonths = (before: string | null) => {
    while (mi < monthKeys.length && (before == null || monthDate.get(monthKeys[mi])! < before)) takeSnapshot(monthKeys[mi++]);
  };

  for (const e of events) {
    flushMonths(e.date);
    if (e.type === 'restart') {
      const track = `${e.stream.classId}:track`;
      let carried = false;
      for (const k of [...books.keys()]) if (k.startsWith(`${track}|`)) { carried ||= books.get(k)!.length > 0; books.delete(k); }
      if (carried) issues.add('Lots held in the pre-launch account were closed at launch; the official account starts its lots at the value they were brought in at.');
      continue;
    }
    if (e.type === 'opening') {
      const o = e.upload.statement_data.opening!;
      const rates = e.upload.statement_data.fx_rates ?? {};
      o.positions.forEach((p) => {
        const ccy = p.currency || 'USD';
        const fx = ccy === 'USD' ? 1 : rates[ccy];
        const mult = Number(p.multiplier) <= 1 && isOption(p.assetCategory, p.symbol) ? 100 : Number(p.multiplier) || 1;
        if (p.price == null || !fx) issues.add(`${p.symbol}: held at the first statement (${o.as_of}) without a ${p.price == null ? 'price' : `${ccy} exchange rate`}; its starting cost is set to zero.`);
        addLot(e.stream, p.symbol, `${e.stream.classId}|${p.symbol}|open|${o.as_of}`, o.as_of, 'opening', Number(p.quantity), (p.price ?? 0) * Number(p.quantity) * mult * (fx || 0) * baseAt(o.as_of));
      });
      continue;
    }
    const t = e.item;
    if (t.notes === 'corporate_action') { if (!corporateDone.has(t)) corporate(e.stream, t.trade_date); continue; }
    const symbol = resolve(e.stream.id, t.instrument);
    if (t.notes === 'transfer') {
      const qty = Number(t.quantity);
      const peer = mirror.get(t);
      if (t.direction === 'sell') {
        const { slices, left } = take(e.stream.id, symbol, qty, -1, null);
        const moved = slices.map((s) => ({ ...s.lot, quantity: s.qty, cost: s.cost }));
        if (peer) pendingMoves.set(t, moved);
        else transfersOut.push({ classId: e.stream.classId, symbol, date: t.trade_date, quantity: qty, cost: moved.reduce((s, l) => s + l.cost, 0) });
        if (left > EPS) issues.add(`${symbol}: ${left} more transferred out on ${t.trade_date} than the lots held.`);
        continue;
      }
      const moved = peer ? pendingMoves.get(peer) : undefined;
      if (moved) {
        moved.forEach((l) => addLot(e.stream, symbol, `${l.key}>${e.stream.classId}`, l.opened, l.source, l.quantity, l.cost));
        pendingMoves.delete(peer!);
      } else {
        addLot(e.stream, symbol, tradeKey(e.stream.classId, t), t.trade_date, 'transfer', qty, qty * Number(t.price) * multiplierOf(t) * e.fx);
      }
      continue;
    }
    trade(e.stream, t, e.fx, symbol, false);
  }
  flushMonths(null);

  const open = [...books.values()].flat().filter((l) => Math.abs(l.quantity) > EPS);
  const last = monthKeys[monthKeys.length - 1];
  const lastRate = last ? baseAt(monthDate.get(last)!) : 1;
  open.forEach((l) => {
    const h = last ? holdingsAt.get(`${l.classId}|${last}`)?.get(l.symbol) : undefined;
    l.value = h && Math.abs(h.quantity) > EPS ? h.marketValue * lastRate * (l.quantity / h.quantity) : null;
  });
  if (last) {
    const bySymbol = new Map<string, number>();
    open.forEach((l) => { const k = `${l.classId}|${l.symbol}`; bySymbol.set(k, (bySymbol.get(k) ?? 0) + l.quantity); });
    valuations.forEach((v) => holdingsAt.get(`${v.classId}|${last}`)?.forEach((h) => {
      const k = `${v.classId}|${h.symbol}`;
      if (!bySymbol.has(k) && Math.abs(h.quantity) > EPS) bySymbol.set(k, 0);
    }));
    bySymbol.forEach((q, k) => {
      const [classId, symbol] = k.split('|');
      const broker = holdingsAt.get(`${classId}|${last}`)?.get(symbol)?.quantity ?? 0;
      if (Math.abs(q - broker) > 1e-6) issues.add(`${symbol}: lots add up to ${+q.toFixed(6)} but the broker holds ${+broker.toFixed(6)} at ${monthDate.get(last)}.`);
    });
  }
  if (method === 'SPECIFIC') {
    const waiting = sales.filter((s) => s.unchosen > EPS).length;
    if (waiting) issues.add(`${waiting} sale${waiting === 1 ? '' : 's'} still need lots chosen; first in, first out is used for the part not chosen.`);
  }

  return { method, open, disposals, sales, transfersOut, monthEnds, issues: [...issues] };
}

export interface PeriodGains {
  realised: number;
  shortTerm: number;
  longTerm: number;
  unrealisedStart: number | null;
  unrealisedEnd: number | null;
}

export function gainsFor(book: LotBook, months: string[]): PeriodGains {
  const set = new Set(months);
  const inPeriod = book.disposals.filter((x) => set.has(x.date.slice(0, 7)));
  const realised = inPeriod.reduce((s, x) => s + x.gain, 0);
  const longTerm = inPeriod.filter((x) => x.days > 365).reduce((s, x) => s + x.gain, 0);
  const sorted = [...months].sort();
  const endPoint = book.monthEnds.find((p) => p.month === sorted[sorted.length - 1]);
  const idx = book.monthEnds.findIndex((p) => p.month === sorted[0]);
  const unrealisedStart = idx === 0 ? 0 : idx > 0 ? book.monthEnds[idx - 1].unrealised : null;
  return { realised, shortTerm: realised - longTerm, longTerm, unrealisedStart, unrealisedEnd: endPoint?.unrealised ?? null };
}
