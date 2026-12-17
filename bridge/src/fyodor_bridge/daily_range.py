from datetime import datetime, timezone
from math import isfinite

from .market_data import _last_error
from .trading import _aligned, _symbol_info

DAY = 86400
WEEK = 7 * DAY
FIRST_MONDAY = 4 * DAY  # 5 January 1970 in broker wall time.


def _forex_pair(mt5, info):
    if info and getattr(info, 'trade_calc_mode', None) in (mt5.SYMBOL_CALC_MODE_FOREX, mt5.SYMBOL_CALC_MODE_FOREX_NO_LEVERAGE):
        return info.currency_base, info.currency_profit
    return None


def read_daily_ranges(mt5, account, symbol, week_start):
    info = _symbol_info(mt5, account, symbol)
    if info is None:
        raise RuntimeError(f"Daily Range is unavailable for {symbol} on this chart account.")
    start = datetime.fromtimestamp(week_start, timezone.utc)
    end = datetime.fromtimestamp(week_start + 5 * DAY - 1, timezone.utc)
    rates = mt5.copy_rates_range(symbol, mt5.TIMEFRAME_D1, start, end)
    if rates is None:
        raise _last_error(mt5, f"Unable to read {symbol} D1 history")

    days = {}
    for rate in rates:
        day = int(rate['time']) // DAY * DAY
        if not week_start <= day < week_start + 5 * DAY:
            continue
        low, high, open_, close = (float(rate[field]) for field in ('low', 'high', 'open', 'close'))
        if all(isfinite(price) for price in (low, high, open_, close)) and low <= min(open_, close) <= max(open_, close) <= high:
            direction = 'up' if close > open_ else 'down' if close < open_ else 'flat'
            days[day] = {'day': day, 'low': low, 'high': high, 'direction': direction}
    return {'ranges': [days[day] for day in sorted(days)], 'forex_pair': _forex_pair(mt5, info)}


def estimate_daily_ranges(mt5, account, symbol, lots, ranges, forex_pair=None):
    currency = account.currency.upper()
    info = _symbol_info(mt5, account, symbol)
    if forex_pair and _forex_pair(mt5, info) != forex_pair:
        # A cent account may list the same forex pair under a broker suffix.
        pair_name = ''.join(forex_pair)
        candidates = [candidate for candidate in mt5.symbols_get(group=f'{pair_name}*') or ()
                      if _forex_pair(mt5, candidate) == forex_pair]
        info = next((candidate for candidate in candidates if candidate.name == pair_name),
                    candidates[0] if len(candidates) == 1 else None)
    if info is None:
        raise RuntimeError(f"{symbol} is unavailable on the {currency} sizing account.")
    sizing_symbol = info.name
    minimum, maximum, step = info.volume_min, info.volume_max, info.volume_step
    if not all(isfinite(value) for value in (minimum, maximum, step)) or not 0 < minimum <= maximum or step <= 0:
        raise RuntimeError(f"{symbol} lot specifications are unavailable on the {currency} sizing account.")

    valid = minimum <= lots <= maximum and _aligned(lots - minimum, step)
    days = []
    for row in ranges:
        amount = None
        if valid:
            low, high = row['low'], row['high']
            if low == high:
                amount = 0.0
            elif row['direction'] == 'down':
                amount = mt5.order_calc_profit(mt5.ORDER_TYPE_SELL, sizing_symbol, lots, high, low)
            else:
                amount = mt5.order_calc_profit(mt5.ORDER_TYPE_BUY, sizing_symbol, lots, low, high)
            if amount is not None and not isfinite(amount):
                amount = None
        days.append({'day': row['day'], 'direction': row['direction'], 'amount': amount})
    return {'currency': currency, 'sizing_symbol': sizing_symbol, 'volume_min': minimum, 'volume_max': maximum,
            'volume_step': step, 'volume_valid': valid, 'days': days}
