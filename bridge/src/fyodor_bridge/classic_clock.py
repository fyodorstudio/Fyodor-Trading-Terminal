from time import time


CLASSIC_SERVER = "EGlobalTrade-Classic"
REFERENCE_PREFIXES = ("EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "BTCUSD")


class ClassicClock:
    """Confirm the observed current offset with advancing native ticks."""

    def __init__(self):
        self.offset: int | None = None
        self.previous: dict[str, int] = {}
        self.confirmed: set[str] = set()

    def observe(self, mt5, expected_offset):
        symbols = mt5.symbols_get() or ()
        stamps = {}
        for symbol in symbols:
            if not symbol.visible or not symbol.name.upper().startswith(REFERENCE_PREFIXES):
                continue
            tick = mt5.symbol_info_tick(symbol.name)
            if tick and 0 < tick.bid <= tick.ask:
                stamps[symbol.name] = tick.time_msc
        return self.check(stamps, time(), expected_offset)

    def check(self, stamps, now, expected_offset):
        if expected_offset != self.offset:
            self.offset = expected_offset
            self.previous.clear()
            self.confirmed.clear()
        fresh = {name: stamp for name, stamp in stamps.items()
                 if -2 <= now + expected_offset - stamp / 1000 <= 5}
        self.confirmed.intersection_update(fresh)
        self.confirmed.update(name for name, stamp in fresh.items()
                              if name in self.previous and 0 < stamp - self.previous[name] <= 10000)
        self.previous = fresh
        return expected_offset if len(self.confirmed) >= 2 else None
