from time import time


CLASSIC_SERVER = "EGlobalTrade-Classic"
CLASSIC_LIVE_OFFSET = 3600
REFERENCE_PREFIXES = ("EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "BTCUSD")


class ClassicClock:
    """Confirm the observed current offset with advancing native ticks."""

    def __init__(self):
        self.previous: dict[str, int] = {}
        self.confirmed: set[str] = set()

    def observe(self, mt5):
        symbols = mt5.symbols_get() or ()
        stamps = {}
        for symbol in symbols:
            if not symbol.visible or not symbol.name.upper().startswith(REFERENCE_PREFIXES):
                continue
            tick = mt5.symbol_info_tick(symbol.name)
            if tick and 0 < tick.bid <= tick.ask:
                stamps[symbol.name] = tick.time_msc
        return self.check(stamps, time())

    def check(self, stamps, now):
        fresh = {name: stamp for name, stamp in stamps.items()
                 if -2 <= now + CLASSIC_LIVE_OFFSET - stamp / 1000 <= 5}
        self.confirmed.intersection_update(fresh)
        self.confirmed.update(name for name, stamp in fresh.items()
                              if name in self.previous and 0 < stamp - self.previous[name] <= 10000)
        self.previous = fresh
        return CLASSIC_LIVE_OFFSET if len(self.confirmed) >= 2 else None
