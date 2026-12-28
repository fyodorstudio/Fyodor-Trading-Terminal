# Fyodor MT5 bridge

Local MT5 adapter serving Market Watch, OHLC, candle ticks, currency activity,
health, the Activity log, and economic-calendar transport at `127.0.0.1:8001`.
Native MetaTrader5 calls run in a supervised child process. The Entry Trade dock
uses the connected account for market orders, buy/sell limits, working limit
edits, and open-position stop edits. Enable Algo Trading in the MT5 toolbar and
allow trading through the external Python API in Tools → Options → Expert Advisors. Manual trades
inside MT5 can still work while these settings block Fyodor.
Fyodor stores local submission receipts in `storage/data/mt5-trade-receipts.sqlite3`
to check results after connection loss.

From the repository root:

```powershell
pnpm setup
pnpm dev:all
```

`bridge/.venv` contains the Python dependencies. Open each MT5 installation from
its own directory and use the footer to select the terminal for each browser
tab. Market Watch, charts, and Trade Entry use that terminal. The optional
`FYODOR_MT5_TERMINAL_PATH` sets the initial choice to its `terminal64.exe`.
Classic execution requires fresh MT5 ticks to confirm the server's seasonal clock offset.

Copy `mql5/Active/FyodorCalendarPublisherV2.ex5` into the terminal's
`MQL5/Experts` folder and attach it in each terminal that should provide
calendar data. Allow `http://127.0.0.1:8001` and `http://127.0.0.1:8002` in MT5's
WebRequest settings. When updating the EA, reattach it to load the new build.
The Activity dock shows **Live · partial** while MT5 is missing event metadata.
The publisher retries those lookups while valid events continue to arrive.

The publisher's build sources are in `mql5/source/`. Compile the `.mq5` with
its `.mqh` beside it and place the resulting `.ex5` in `mql5/Active/`.
Manual research exports, their presets, and older publishers are in `mql5/legacy/`.

See the [application README](../README.md) for services and commands.
