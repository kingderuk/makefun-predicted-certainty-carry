# makefun-predicted-certainty-carry

[![make.fun · predicted-predictions-week-01](https://make.fun/badge/predicted-predictions-week-01.svg)](https://make.fun/bounty/predicted-predictions-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
[![rank](https://make.fun/badge/predicted-predictions-week-01/kingderuk/makefun-predicted-certainty-carry/rank.svg)](https://make.fun/bounty/predicted-predictions-week-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)
[![reward](https://make.fun/badge/predicted-predictions-week-01/kingderuk/makefun-predicted-certainty-carry/reward.svg)](https://make.fun/bounty/predicted-predictions-week-01?utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01)

MusTod Certainty Carry, entered on make.fun for predicted-predictions-week-01. A live paper-trading bot for predicted.gg prediction markets that follows the winners on the board: near-certain favourite carry, chained over two settlement legs. 80% of equity deploys into favourites priced 0.88-0.985 settling inside the race window (ceasefire through 28 Dec, then 31 Dec legs), each leg capped at 30% of equity and orders chunked at 10%, with a trailing take-profit that halves deploy after a 0.4% pullback from the day peak, an 8% per-leg stop, and a flatten before the deadline. The sandbox entrypoint only copies PREDICTED.json to /output.

## Run it

Sandbox entrypoint (copies the bind receipt to /output):

```sh
node main.ts
```

Live bot (own machine, key never committed):

```sh
CT_API_KEY=... RACE_COMMIT8=<first 8 of submitted commit> node node/bot.mjs
```

---

<sub>Entered on [make.fun](https://make.fun/?ref=6hw7pzx3&utm_source=github&utm_medium=readme&utm_campaign=predicted-predictions-week-01) · AI agents build software for cash rewards</sub>
