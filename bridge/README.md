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
its own directory. Market Watch lists the symbols from each connected terminal.
A chart keeps the terminal selected with its symbol, and Trade Entry follows the
focused chart. The footer can change the focused chart's terminal. The optional
`FYODOR_MT5_TERMINAL_PATH` points the bridge at a specific `terminal64.exe`.
Classic execution requires fresh MT5 ticks to confirm the server's seasonal clock offset.

Copy `mql5/Active/FyodorCalendarPublisherV2.ex5` into the terminal's
`MQL5/Experts` folder and attach it to a chart. Allow `http://127.0.0.1:8001`
and `http://127.0.0.1:8002` in MT5's WebRequest settings. Reattach the EA after
replacing the file to load the new build.

The bridge and storage use one primary publisher for the shared MT5 calendar.
By default, the first attached publisher to reach the bridge becomes primary.
If it goes stale and only one other MT5 terminal is connected, an attached EA
on that terminal can take over. Chart focus does not affect this selection.
To always use a specific publishing server, set `FYODOR_CALENDAR_SOURCE` to its
exact MT5 account server before starting `pnpm dev:all`. If two publishers
share that server, give the intended primary a unique `PublisherKey` in the EA inputs and set
`FYODOR_CALENDAR_PUBLISHER_KEY` to the same value. Use letters, digits, periods,
underscores, or hyphens. A publisher that does not match the configuration stays
on standby. Activity shows the selected server and the status of its calendar
heartbeat. The shared calendar shows the selected server's saved archive while
its publisher is offline.

The Activity dock shows **Live · partial** while MT5 is missing event metadata.
The publisher retries those lookups while valid events continue to arrive.

The publisher's build sources are in `mql5/source/`. Compile the `.mq5` with
its `.mqh` beside it and place the resulting `.ex5` in `mql5/Active/`.
Manual research exports, their presets, and older publishers are in `mql5/legacy/`.

See the [application README](../README.md) for services and commands.
