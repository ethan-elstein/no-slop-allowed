/**
 * Process-wide cost ledger for one run: fal (priced from fal's pricing API)
 * and Claude (priced from token usage). Estimates, not invoices.
 */

export interface CostEntry {
  step: string;
  provider: "fal" | "anthropic";
  model: string;
  usd: number;
  basis: string;
}

const entries: CostEntry[] = [];
const falPrices = new Map<string, { unit_price: number; unit: string }>();

/** $ per 1M tokens (input, output, cache read) */
const CLAUDE_PRICES: Record<string, [number, number, number]> = {
  "claude-opus-5-5": [4, 20, 0.2],
  "claude-sonnet-5-5": [2, 10, 0.1],
  "claude-haiku-5-5": [0.1, 0.5, 0.01],
};
const WEB_SEARCH_PER_CALL = 0.01;

export function ledger() {
  const total = entries.reduce((a, e) => a + e.usd, 0);
  const by = (p: CostEntry["provider"]) => entries.filter((e) => e.provider === p).reduce((a, e) => a + e.usd, 0);
  return { total_usd: round(total), fal_usd: round(by("fal")), anthropic_usd: round(by("anthropic")), entries };
}

export function resetLedger() {
  entries.length = 0;
}

function round(n: number) {
  return Math.round(n * 10000) / 10000;
}

export async function loadFalPrices(endpoints: string[]) {
  const missing = endpoints.filter((e) => !falPrices.has(e));
  if (!missing.length || !process.env.FAL_KEY) return;
  const q = missing.map((e) => `endpoint_id=${encodeURIComponent(e)}`).join("&");
  try {
    const res = await fetch(`https://api.fal.ai/v1/models/pricing?${q}`, {
      headers: { Authorization: `Key ${process.env.FAL_KEY}` },
    });
    if (!res.ok) return;
    const data = (await res.json()) as { prices: { endpoint_id: string; unit_price: number; unit: string }[] };
    for (const p of data.prices ?? []) falPrices.set(p.endpoint_id, { unit_price: p.unit_price, unit: p.unit });
  } catch {
    // Pricing is best-effort; missing prices are logged as 0 with basis "unknown".
  }
}

/** Estimate a fal call's cost from its input/output. */
export function recordFal(step: string, endpoint: string, input: Record<string, unknown>, output: any): number {
  const p = falPrices.get(endpoint);
  let qty = 1;
  let basis = "unknown price";
  if (p) {
    const unit = p.unit.toLowerCase();
    if (unit.startsWith("image") || unit === "units") {
      qty = Number(input.num_images ?? output?.images?.length ?? 1) || 1;
    } else if (unit.startsWith("megapixel")) {
      const imgs: any[] = output?.images ?? [];
      const mp = imgs.reduce((a, im) => a + ((im.width ?? 1024) * (im.height ?? 1024)) / 1e6, 0);
      qty = mp || 1;
    } else if (unit.startsWith("second")) {
      qty = Number(output?.video?.duration ?? input.duration ?? 5) || 5;
    } else if (unit.startsWith("minute")) {
      const secs = input.duration ? Number(input.duration) : input.music_length_ms ? Number(input.music_length_ms) / 1000 : 30;
      qty = (secs || 30) / 60;
    } else if (unit.includes("1000 char")) {
      qty = String(input.text ?? input.prompt ?? "").length / 1000;
    }
    basis = `${round(qty)} ${p.unit} × $${p.unit_price}`;
  }
  const usd = p ? qty * p.unit_price : 0;
  entries.push({ step, provider: "fal", model: endpoint, usd: round(usd), basis });
  return round(usd);
}

export function recordClaude(step: string, model: string, usage: any): number {
  const [pin, pout, pcache] = CLAUDE_PRICES[model] ?? CLAUDE_PRICES["claude-opus-5-5"];
  const inTok = (usage?.input_tokens ?? 0) + (usage?.cache_creation_input_tokens ?? 0) * 1.25;
  const cacheTok = usage?.cache_read_input_tokens ?? 0;
  const outTok = usage?.output_tokens ?? 0;
  const searches = usage?.server_tool_use?.web_search_requests ?? 0;
  const usd = (inTok * pin + cacheTok * pcache + outTok * pout) / 1e6 + searches * WEB_SEARCH_PER_CALL;
  entries.push({
    step,
    provider: "anthropic",
    model,
    usd: round(usd),
    basis: `${Math.round(inTok)} in / ${cacheTok} cached / ${outTok} out tokens, ${searches} searches`,
  });
  return round(usd);
}
