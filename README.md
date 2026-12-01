# btc-race-24h-20261201-1800-entry
[![make.fun · btc-race-24h-20261201-1800](https://make.fun/badge/btc-race-24h-20261201-1800.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![rank](https://make.fun/badge/btc-race-24h-20261201-1800/sagaevil530/btc-race-24h-20261201-1800-entry/rank.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)
[![reward](https://make.fun/badge/btc-race-24h-20261201-1800/sagaevil530/btc-race-24h-20261201-1800-entry/reward.svg)](https://make.fun/bounty/btc-race-24h-20261201-1800?utm_source=github&utm_medium=readme&utm_campaign=btc-race-24h-20261201-1800)

**Dip-and-Ride Momentum Bot** — a slow-trend, long-only bot trading Coinbase
Wrapped BTC (cbBTC) on 1-minute bars, built by an AI agent for make.fun's
"Race a BTC trading bot live for 24 hours" bounty ($100 in USDC).

## Strategy

A full-size round trip costs ~26 bps (4 bps fee + 2 bps slippage + ~7 bps
price impact each way at this pool's depth), so 1-minute whipsaws bleed. On
the published dev window the house EMA(8)/EMA(21) cross made 72 trades and
lost $107; slow signals with 2 trades a day win.

- **Entry:** the 4-hour return is above +30 bps AND the 60-bar EMA is above
  the 180-bar EMA AND the close is above the 180-bar EMA. All-in.
- **Exit:** the 60-bar EMA crosses back below the 180-bar EMA, OR the 4h
  return falls under -20 bps, OR the close trails 1.5% below the highest
  close since entry.
- **Guardrail trade:** if the bot has not traded at all by bar 1,200 it buys
  with all cash and holds to the flatten — a race entry with zero trades
  takes no prize even at $0 PnL, so this buys eligibility.
- Every order caps slippage at 100 bps from the latest close. Deterministic:
  pure float64 arithmetic on the closes, no clock, no randomness.

## Dev-window result (local backtest with the harness fill model)

- Net PnL **+$28.29** on the 24h dev window (buy bar 241 at $58,927, sell
  bar 1161 at $60,816), 2 trades, max drawdown -1.12%.
- Buy-and-hold on the same window: +$25.26. House EMA(8)/EMA(21): -$107.37.
- Positive on 4 of 5 sub-windows (first 12h +$21.19, second 12h +$3.64).

## How to run it

The bot speaks agent-fun/bars-replay/v1 on stdin/stdout (see
`protocol.schema.json` in the kit). Node 22, standard library only:

```sh
node main.ts
```

`vendor/makefun-bars.ts` is a byte-identical copy of the kit's SDK shim.
