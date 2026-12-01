import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...corsHeaders, "Content-Type": "application/json" } });

const SYMBOL_RE = /^[A-Za-z0-9.\- ]{1,20}$/;
const CCY_RE = /^[A-Z]{3}$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const BENCH_RE = /^\^?[A-Z0-9.=\-]{1,20}$/;

const SUFFIXES: Record<string, string[]> = {
  JPY: [".T"],
  CHF: [".SW"],
  CAD: [".TO", ".V", ".NE", ".CN"],
  AUD: [".AX"],
  GBP: [".L"],
  HKD: [".HK"],
  EUR: [".DE", ".PA", ".AS", ".MI", ".MC", ".BR", ".F"],
  SEK: [".ST"],
  NOK: [".OL"],
  DKK: [".CO"],
  SGD: [".SI"],
  NZD: [".NZ"],
};

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const OPTION_RE = /^([A-Z0-9.]+)\s+(\d{2})([A-Z]{3})(\d{2})\s+([\d.]+)\s+([CP])$/;

function occSymbol(s: string): string | null {
  const m = s.match(OPTION_RE);
  if (!m) return null;
  const mi = MONTHS.indexOf(m[3]);
  if (mi < 0) return null;
  const strike = String(Math.round(parseFloat(m[5]) * 1000)).padStart(8, "0");
  return `${m[1].replace(/\./g, "")}${m[4]}${String(mi + 1).padStart(2, "0")}${m[2]}${m[6]}${strike}`;
}

function candidates(symbol: string, currency: string): string[] {
  const s = symbol.trim().toUpperCase();
  const occ = occSymbol(s);
  if (occ) return [occ];
  if (currency !== "USD" && /\.(T|SW|TO|V|AX|L|HK|DE|PA|AS|MI)$/.test(s)) return [s];
  const base = s.replace(/\s+/g, "-").replace(/\./g, "-");
  const list = SUFFIXES[currency];
  if (!list) return [...new Set([base, s.replace(/[\s.]+/g, ""), s.split(/[\s.]/)[0]])];
  const local = currency === "HKD" ? base.padStart(4, "0") : base;
  return list.map((x) => `${local}${x}`);
}

async function fetchChart(ticker: string, from: number, to: number) {
  const hosts = ["query1", "query2"];
  for (let attempt = 0; attempt < 4; attempt++) {
    const url = `https://${hosts[attempt % 2]}.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?period1=${from}&period2=${to}&interval=1d&events=split`;
    const res = await fetch(url, { headers: { "User-Agent": "Mozilla/5.0 (compatible; ArklineFundPricing/1.0)" } });
    if (res.ok) return await res.json();
    if (res.status === 404) throw new Error("not found");
    await new Promise((r) => setTimeout(r, 400 * 2 ** attempt));
  }
  throw new Error("price source busy");
}

async function fetchDailyCloses(ticker: string, from: number, to: number) {
  const data = await fetchChart(ticker, from, to);
  const r = data?.chart?.result?.[0];
  const quoteCcy: string = r?.meta?.currency ?? "";
  const scale = quoteCcy === "GBp" || quoteCcy === "ZAc" || quoteCcy === "ILA" ? 0.01 : 1;
  const ts: number[] = r?.timestamp ?? [];
  const closes: (number | null)[] = r?.indicators?.quote?.[0]?.close ?? [];
  // Closes are back-adjusted for later splits; undo that so prices match the share counts held on each date.
  const splits = Object.values((r?.events?.splits ?? {}) as Record<string, { date: number; numerator: number; denominator: number }>)
    .filter((s) => s.numerator > 0 && s.denominator > 0);
  const out: Array<[string, number]> = [];
  ts.forEach((t, i) => {
    const c = closes[i];
    if (typeof c !== "number" || !Number.isFinite(c)) return;
    const factor = splits.filter((s) => s.date > t).reduce((f, s) => f * (s.numerator / s.denominator), 1);
    out.push([new Date(t * 1000).toISOString().slice(0, 10), c * scale * factor]);
  });
  return out;
}

async function fetchTotalReturnCloses(ticker: string, from: number, to: number) {
  const data = await fetchChart(ticker, from, to);
  const r = data?.chart?.result?.[0];
  const ts: number[] = r?.timestamp ?? [];
  const adj: (number | null)[] = r?.indicators?.adjclose?.[0]?.adjclose ?? r?.indicators?.quote?.[0]?.close ?? [];
  const out: Array<[string, number]> = [];
  ts.forEach((t, i) => {
    const c = adj[i];
    if (typeof c === "number" && Number.isFinite(c) && c > 0) out.push([new Date(t * 1000).toISOString().slice(0, 10), c]);
  });
  return { currency: String(r?.meta?.currency ?? ""), name: String(r?.meta?.longName ?? r?.meta?.shortName ?? ""), series: out };
}

function pick(series: Array<[string, number]>, dates: string[]) {
  const out: Record<string, number> = {};
  for (const d of dates) {
    let last: number | null = null;
    for (const [day, close] of series) {
      if (day <= d) last = close; else break;
    }
    if (last !== null) out[d] = Math.round(last * 1e6) / 1e6;
  }
  return out;
}

async function inBatches<T>(list: T[], size: number, fn: (x: T) => Promise<void>) {
  for (let i = 0; i < list.length; i += size) await Promise.all(list.slice(i, i + size).map(fn));
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  try {
    const authHeader = req.headers.get("Authorization");
    if (!authHeader) return json({ error: "Unauthorized" }, 401);
    const supabase = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!);
    const { data: { user } } = await supabase.auth.getUser(authHeader.replace("Bearer ", ""));
    if (!user) return json({ error: "Unauthorized" }, 401);

    const body = await req.json().catch(() => null);

    if (typeof body?.benchmark === "string") {
      const ticker = body.benchmark.trim().toUpperCase();
      if (!BENCH_RE.test(ticker)) return json({ benchmark: null, error: "That benchmark ticker is not in a recognised format." });
      const bdates: string[] = Array.isArray(body?.dates) ? body.dates.filter((d: unknown) => typeof d === "string" && DATE_RE.test(d)).slice(0, 500) : [];
      if (!bdates.length) return json({ error: "dates are required" }, 400);
      const first = [...bdates].sort()[0];
      const from = Math.floor(new Date(`${first}T00:00:00Z`).getTime() / 1000) - 12 * 86400;
      try {
        const { currency, name, series } = await fetchTotalReturnCloses(ticker, from, Math.floor(Date.now() / 1000));
        if (!series.length) return json({ benchmark: null, error: "No prices were found for this benchmark over the fund's history." });
        const closes = body?.full === true ? Object.fromEntries(series.slice(-4000)) : pick(series, bdates);
        return json({ benchmark: { ticker, currency, name, closes } });
      } catch (e) {
        const busy = e instanceof Error && e.message === "price source busy";
        return json({ benchmark: null, error: busy ? "The price source was busy. Try again shortly." : "No listing was found under this benchmark ticker." });
      }
    }
    if (Array.isArray(body?.underlyings)) {
      const asOf = typeof body?.asOf === "string" && DATE_RE.test(body.asOf) ? body.asOf : null;
      if (!asOf) return json({ error: "asOf is required" }, 400);
      const list: Array<{ symbol: string; currency: string }> = body.underlyings
        .filter((u: { symbol?: unknown }) => typeof u?.symbol === "string" && SYMBOL_RE.test(u.symbol as string))
        .slice(0, 100)
        .map((u: { symbol: string; currency?: unknown }) => ({ symbol: u.symbol, currency: typeof u.currency === "string" && CCY_RE.test(u.currency) ? u.currency : "USD" }));
      const end = Math.floor(new Date(`${asOf}T00:00:00Z`).getTime() / 1000) + 86400;
      const start = end - 400 * 86400;
      const series: Record<string, Record<string, number>> = {};
      const errors: Record<string, string> = {};
      await inBatches(list, 5, async ({ symbol, currency }) => {
        for (const ticker of candidates(symbol, currency)) {
          try {
            const s = await fetchDailyCloses(ticker, start, end);
            if (s.length) { series[symbol] = Object.fromEntries(s.filter(([d]) => d <= asOf)); return; }
          } catch (e) {
            if (e instanceof Error && e.message === "price source busy") { errors[symbol] = "price source was busy; try again"; return; }
          }
        }
        errors[symbol] = "no listing found under this ticker";
      });
      return json({ series, errors });
    }
    const items: Array<{ symbol: string; currency: string }> = [];
    if (Array.isArray(body?.items)) {
      for (const it of body.items) {
        if (typeof it?.symbol === "string" && SYMBOL_RE.test(it.symbol)) {
          items.push({ symbol: it.symbol, currency: typeof it.currency === "string" && CCY_RE.test(it.currency) ? it.currency : "USD" });
        }
      }
    }
    if (Array.isArray(body?.symbols)) {
      for (const s of body.symbols) if (typeof s === "string" && SYMBOL_RE.test(s)) items.push({ symbol: s, currency: "USD" });
    }
    const fx: string[] = Array.isArray(body?.fx) ? body.fx.filter((c: unknown) => typeof c === "string" && CCY_RE.test(c) && c !== "USD").slice(0, 20) : [];
    const dates: string[] = Array.isArray(body?.dates) ? body.dates.filter((d: unknown) => typeof d === "string" && DATE_RE.test(d)).slice(0, 48) : [];
    const limited = items.slice(0, 200);
    if ((!limited.length && !fx.length) || !dates.length) return json({ error: "symbols and dates are required" }, 400);

    const sorted = [...dates].sort();
    const from = Math.floor(new Date(`${sorted[0]}T00:00:00Z`).getTime() / 1000) - 12 * 86400;
    const to = Math.floor(Date.now() / 1000);

    const prices: Record<string, Record<string, number>> = {};
    const tickers: Record<string, string> = {};
    const rates: Record<string, Record<string, number>> = {};
    const errors: Record<string, string> = {};

    await inBatches(limited, 5, async ({ symbol, currency }) => {
      let reason = "no listing found under this ticker";
      for (const ticker of candidates(symbol, currency)) {
        try {
          const series = await fetchDailyCloses(ticker, from, to);
          if (!series.length) { reason = "listed, but no prices for these dates"; continue; }
          prices[symbol] = pick(series, dates);
          tickers[symbol] = ticker;
          return;
        } catch (e) {
          if (e instanceof Error && e.message === "price source busy") reason = "price source was busy; try again";
        }
      }
      errors[symbol] = reason;
    });

    await inBatches(fx, 10, async (ccy) => {
      try {
        const series = await fetchDailyCloses(`${ccy}USD=X`, from, to);
        if (series.length) rates[ccy] = pick(series, dates);
        else errors[`FX:${ccy}`] = "no rate found";
      } catch {
        errors[`FX:${ccy}`] = "rate lookup failed";
      }
    });

    return json({ prices, tickers, rates, errors });
  } catch (e) {
    return json({ error: e instanceof Error ? e.message : "Price lookup failed" }, 500);
  }
});
