// Dip-and-Ride Momentum Bot — btc-race-24h-20261201-1800.
//
// A slow-trend, long-only bot for Coinbase Wrapped BTC (cbBTC) on 1-minute bars.
// It rides the day's dominant move and sits out everything else.
//
// Why this shape (measured on the published 24h dev window, 1,440 bars):
//   - A full-size round trip costs ~26 bps (4 bps fee + 2 bps slippage + ~7 bps
//     price impact each way at this pool's depth), so 1-minute whipsaws bleed.
//     On the dev window the house EMA(8)/EMA(21) cross made 72 trades and lost
//     $107; slow signals with 2-6 trades a day win.
//   - BTC's 24h moves come in a few hours-long legs. A 4-hour momentum filter
//     plus a slow EMA trend filter catches the leg and ignores the chop.
//
// Rules (all-in / all-out, one position, no leverage, no shorts):
//   - Entry: the 240-minute (4h) return is above +30 bps AND the 60-bar EMA
//     is above the 180-bar EMA AND the close is above the 180-bar EMA.
//     The order fills at the next bar's open, so it rides the move after it
//     has shown itself, not before.
//   - Exit: the 60-bar EMA crosses back below the 180-bar EMA, OR the 4h
//     return falls under -20 bps, OR the close trails 1.5% below the highest
//     close since entry (trailing stop).
//   - Guardrail trade: if the bot has not traded at all by bar 1,200 (the
//     last 4 hours of the window) it buys with all cash and holds to the
//     flatten. A race entry with zero trades takes no prize even at $0 PnL,
//     so this buys eligibility; it never fires on a window where the bot
//     already traded, and it uses the same exits as a normal entry. On a
//     strongly down day (4h return under -100 bps) the fallback waits until
//     bar 1,380, so the forced buy has at most one hour to bleed instead of
//     four — the trailing stop still caps the loss.
//   - Every order caps its slippage at 100 bps from the latest close, so a
//     fill into a liquidity gap is refused and retried next bar instead of
//     filled for almost nothing.
//
// Determinism: pure float64 arithmetic on the closes the harness sends, no
// clock, no environment, no randomness. The same bars give the same orders
// on every run. Indicators update on every bar, warm-up bars included, but
// no order is sent while warming up.

import { runBars } from './vendor/makefun-bars.ts';
import type { BarsState, Batch, BuyInput, SellInput } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';
/** 4-hour momentum window, in bars. */
const MOM_WIN = 240;
/** Enter when the 4h return beats this, in bps. */
const ENTER_BPS = 30;
/** Exit when the 4h return falls under this, in bps. */
const EXIT_BPS = -20;
/** Trailing stop: exit when the close is this far under the peak since entry. */
const TRAIL_PCT = 0.015;
/** Slow trend filter spans, in bars. */
const EMA_FAST = 60;
const EMA_SLOW = 180;
/** Max slippage per order, in bps from the latest close. */
const MAX_SLIPPAGE_BPS = 100;
/** Guardrail trade: first buy at the latest by this many bars seen. */
const FALLBACK_BAR = 1200;
/** On a strongly down day (4h return under this, in bps) the fallback waits. */
const FALLBACK_DOWN_BPS = -100;
/** Latest fallback bar on a down day: at most one hour before the flatten. */
const FALLBACK_LATE_BAR = 1380;

// --- series state (built bar by bar, in order) ---------------------------
const closes: number[] = [];
let emaFast: number | null = null;
let emaSlow: number | null = null;
/** Highest close since the current entry; 0 while flat. */
let peak = 0;
/** True once any order of this run has filled. */
let traded = false;
/** CBBTC bars seen so far. */
let barsSeen = 0;
/** An order sent on the previous batch, not yet answered by a fill. */
let buyPending = false;
let sellPending = false;

function emaStep(prev: number | null, span: number, close: number): number {
  if (prev === null) return close;
  return prev + (2 / (span + 1)) * (close - prev);
}

/** The return over the last MOM_WIN bars, in bps; null until enough bars. */
function momReturn(): number | null {
  if (closes.length <= MOM_WIN) return null;
  const old = closes[closes.length - 1 - MOM_WIN];
  const now = closes[closes.length - 1];
  return ((now - old) / old) * 10000;
}

await runBars({
  onBatch(state: BarsState, batch: Batch): (BuyInput | SellInput)[] {
    // Settle the previous batch's orders: a fill (or a rejection) frees the
    // pending flag so the same signal can be sent again next bar.
    for (const f of batch.fills) {
      if (f.status === 'filled') traded = true;
      if (f.side === 'buy') buyPending = false;
      if (f.side === 'sell') sellPending = false;
    }

    const bar = batch.bars.find((b) => b.symbol === SYMBOL);
    if (bar === undefined) return [];
    const close = Number(bar.c);
    closes.push(close);
    barsSeen += 1;
    emaFast = emaStep(emaFast, EMA_FAST, close);
    emaSlow = emaStep(emaSlow, EMA_SLOW, close);
    if (state.warmingUp) return [];

    const held = state.positions.get(SYMBOL);
    const mom = momReturn();
    const orders: (BuyInput | SellInput)[] = [];

    if (held !== undefined) {
      if (close > peak) peak = close;
      const trendDown = emaFast !== null && emaSlow !== null && emaFast < emaSlow;
      const momOut = mom !== null && mom < EXIT_BPS;
      const stopped = peak > 0 && close < peak * (1 - TRAIL_PCT);
      if (!sellPending && (trendDown || momOut || stopped)) {
        orders.push({ side: 'sell', symbol: SYMBOL, qty: held.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        sellPending = true;
        peak = 0;
      }
      return orders;
    }

    // Flat: enter on a confirmed uptrend, or on the guardrail fallback.
    const uptrend =
      emaFast !== null && emaSlow !== null && emaFast > emaSlow && close > emaSlow;
    const enter = mom !== null && mom > ENTER_BPS && uptrend;
    const downDay = mom !== null && mom < FALLBACK_DOWN_BPS;
    const fallbackDue = barsSeen >= (downDay ? FALLBACK_LATE_BAR : FALLBACK_BAR);
    const fallback = !traded && fallbackDue;
    if (!buyPending && (enter || fallback)) {
      const room = state.weightRoom(SYMBOL);
      const size = state.cash < room ? state.cash : room;
      if (size >= BigInt(state.hello.fees.min_notional_quote_units)) {
        orders.push({ side: 'buy', symbol: SYMBOL, notional_quote_units: size, max_slippage_bps: MAX_SLIPPAGE_BPS });
        buyPending = true;
        peak = close;
      }
    }
    return orders;
  },
});
