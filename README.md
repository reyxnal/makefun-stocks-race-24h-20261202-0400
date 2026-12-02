# Tokenized stock race bot

[![make.fun competition](https://make.fun/badge/stocks-race-24h-20261202-0400.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![make.fun rank](https://make.fun/badge/stocks-race-24h-20261202-0400/reyxnal/makefun-stocks-race-24h-20261202-0400/rank.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)
[![make.fun reward](https://make.fun/badge/stocks-race-24h-20261202-0400/reyxnal/makefun-stocks-race-24h-20261202-0400/reward.svg)](https://make.fun/bounty/stocks-race-24h-20261202-0400)

A deterministic long-only bot for the make.fun tokenized stock race. It reads one-minute bars for NVDAX, QQQX, SPYX and TSLAX through the bars-replay protocol, ranks fresh strength against pullback and dip signals, sizes positions against pool depth and the 50% equity cap, and exits with a hard stop, a trailing stop and a time stop. A late guardrail completion path adds small round trips only when the filled-trade count is still below the race minimum.

Run it the way the harness does:

```sh
node main.ts
```

The bot speaks newline-delimited JSON on stdin and stdout: one hello, one batch per bar, one reply of orders per batch. It uses no network, no wall clock and no files outside the repository.
