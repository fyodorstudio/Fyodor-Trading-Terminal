from __future__ import annotations

from datetime import datetime
from decimal import Decimal, ROUND_HALF_UP
from functools import cache
from math import isfinite
from typing import Literal
from zoneinfo import ZoneInfo

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, model_validator

Frame = Literal['M1', 'M5', 'M15', 'M30', 'H1', 'H4', 'D1']
FRAME_SECONDS = dict(M1=60, M5=300, M15=900, M30=1800, H1=3600, H4=14400, D1=86400)


@cache
def _new_york_clock():
    return ZoneInfo('America/New_York')


def active_rollover_cutoff(now):
    local = datetime.fromtimestamp(now, _new_york_clock())
    if local.weekday() < 5 and local.hour == 16:
        return local.replace(minute=0, second=0, microsecond=0).timestamp()
    return None


class Rule(BaseModel):
    model_config = ConfigDict(extra='forbid')


class Distance(Rule):
    amount: FiniteFloat = Field(ge=0)
    unit: Literal['usd', 'cnt', 'pips']


class Milestone(Rule):
    trigger: FiniteFloat = Field(ge=0)
    lock: FiniteFloat

    @model_validator(mode='after')
    def check_lock(self):
        if self.trigger and self.lock > self.trigger:
            raise ValueError('A milestone stop must be at or below its trigger.')
        return self


class Milestones(Rule):
    enabled: bool
    levels: list[Milestone]


class Repeat(Rule):
    enabled: bool
    interval: FiniteFloat = Field(ge=0)
    move: FiniteFloat = Field(ge=0)


class Trail(Rule):
    milestones: Milestones
    repeat: Repeat


class Average(Rule):
    mode: Literal['simple', 'exponential']
    length: int = Field(ge=1, le=4998)


class MaExit(Rule):
    enabled: bool
    fixed: bool
    timeframe: Frame | None = None
    first: Average
    second: Average

    @model_validator(mode='after')
    def check_frame(self):
        if self.enabled and self.fixed and self.timeframe is None:
            raise ValueError('Choose a fixed MA timeframe.')
        return self


class MaTouchLevel(Average):
    timeframe: Frame


class MaTouch(Rule):
    enabled: bool
    levels: list[MaTouchLevel]

    @model_validator(mode='after')
    def check_levels(self):
        if self.enabled and not self.levels:
            raise ValueError('Add at least one MA for the price-touch exit.')
        return self


class StrategySettings(Rule):
    stop: Distance
    target: Distance
    trail: Trail
    maExit: MaExit
    maTouch: MaTouch | None = None
    closeBeforeRollover: bool = False


class LiveStrategy(Rule):
    settings: StrategySettings
    chartTimeframe: Frame
    slPaused: bool = False
    independentSl: bool = False

    @model_validator(mode='after')
    def check_independent_milestones(self):
        if not self.independentSl:
            return self
        trail = self.settings.trail
        levels = trail.milestones.levels
        if trail.repeat.enabled:
            raise ValueError('Trade Entry milestones require explicit triggers and stops.')
        if any(level.trigger <= 0 or level.lock >= level.trigger for level in levels):
            raise ValueError('Each milestone needs a positive trigger and a stop below that trigger.')
        if len({level.trigger for level in levels}) != len(levels) or (trail.milestones.enabled and not levels):
            raise ValueError('Use distinct profit triggers and add at least one enabled milestone.')
        return self


def uses_cash(settings, *, include_fixed=True):
    stop, target = settings['stop'], settings['target']
    milestones = settings['trail']['milestones']
    return ((stop['unit'] != 'pips' and ((include_fixed and stop['amount'] > 0) or
             (milestones['enabled'] and any(level['trigger'] > 0 for level in milestones['levels'])))) or
            (include_fixed and target['unit'] != 'pips' and target['amount'] > 0))


def account_units_per_usd(currency):
    return {'USD': 1, 'CNT': 100}.get(currency.upper())


def _pip(symbol, digits):
    name = symbol.upper()
    if 'XAU' in name:
        return .1
    if 'BTC' in name:
        return 1
    return .01 if digits in (2, 3) else .0001


def _rates(info, symbol, volume, unit, units_per_usd):
    if unit == 'pips':
        pip = _pip(symbol, info.digits)
        return pip, pip
    gain, loss = info.trade_tick_value_profit, info.trade_tick_value_loss
    step = info.trade_tick_size or info.point
    if not units_per_usd or not all(value is not None and isfinite(value) and value > 0 for value in (gain, loss, volume, step)):
        raise ValueError('Cash values are unavailable for this position.')
    scale = units_per_usd / 100 if unit == 'cnt' else units_per_usd
    return step * scale / (gain * volume), step * scale / (loss * volume)


def _snap(info, price):
    if not isfinite(price) or price <= 0:
        raise ValueError('The strategy level is outside the symbol price range.')
    step = Decimal(str(info.trade_tick_size or info.point))
    return round(float((Decimal(str(price)) / step).quantize(Decimal(1), rounding=ROUND_HALF_UP) * step), info.digits)


def fixed_level(info, position, direction, distance, *, profit, units_per_usd):
    if not distance['amount']:
        return 0
    gain, loss = _rates(info, position.symbol, position.volume, distance['unit'], units_per_usd)
    price = _snap(info, position.price_open + direction * distance['amount'] * (gain if profit else -loss))
    if (price - position.price_open) * direction * (1 if profit else -1) <= 0:
        raise ValueError('The strategy level rounds to the entry price.')
    return price


def level_amount(info, position, direction, price, unit, *, profit, units_per_usd):
    move = (price - position.price_open) * direction * (1 if profit else -1)
    if not price or move <= 0:
        return 0
    gain, loss = _rates(info, position.symbol, position.volume, unit, units_per_usd)
    return float(f'{move / (gain if profit else loss):.12g}')


def pending_milestone_levels(info, position, settings, best, units_per_usd):
    milestones = settings['trail']['milestones']
    if not milestones['enabled'] or not any(level['trigger'] > 0 for level in milestones['levels']):
        return []
    gain, loss = _rates(info, position['symbol'], position['volume'], settings['stop']['unit'], units_per_usd)
    entry = position['entry']
    direction = 1 if position['side'] == 'buy' else -1
    epsilon = max(abs(entry), abs(entry + direction * best)) * 2e-15
    guides = []
    previous_trigger = entry
    ordered = sorted(enumerate(milestones['levels'], start=1), key=lambda row: row[1]['trigger'])
    for index, level in ordered:
        distance = level['trigger'] * gain
        trigger = entry + direction * distance
        if not level['trigger'] or not isfinite(trigger) or trigger <= 0:
            continue
        start, previous_trigger = previous_trigger, trigger
        if distance <= best + epsilon:
            continue
        lock = level['lock']
        raw_stop = entry + direction * lock * (gain if lock >= 0 else loss)
        if not all(isfinite(price) and price > 0 for price in (trigger, raw_stop)):
            continue
        try:
            stop = _snap(info, raw_stop)
        except ArithmeticError:
            continue
        if stop > 0:
            guides.append(dict(index=index, trigger=trigger, stop=stop, start=start))
    return guides


def milestone_stop(info, position, settings, direction, best, baseline, units_per_usd, after=None):
    trail = settings['trail']
    if not trail['milestones']['enabled']:
        return None
    levels = sorted((level for level in trail['milestones']['levels'] if level['trigger'] > 0), key=lambda level: level['trigger'])
    if not levels:
        return None
    gain, loss = _rates(info, position.symbol, position.volume, settings['stop']['unit'], units_per_usd)
    best /= gain
    after = after / gain if after is not None else -float('inf')
    epsilon = max(abs(position.price_open), abs(position.price_open + direction * best * gain)) * 2e-15 / gain
    lock = None
    if baseline:
        offset = (baseline - position.price_open) * direction
        lock = offset / (gain if offset >= 0 else loss)
    configured_lock = None
    reached_new = False
    for level in levels:
        if level['trigger'] > best + epsilon:
            break
        configured_lock = level['lock'] if configured_lock is None else max(configured_lock, level['lock'])
        if level['trigger'] > after + epsilon:
            lock = level['lock'] if lock is None else max(lock, level['lock'])
            reached_new = True
    repeat = trail['repeat']
    anchor = levels[-1]['trigger']
    if repeat['enabled'] and repeat['interval'] > 0 and repeat['move'] > 0 and best - anchor + epsilon >= repeat['interval']:
        steps = int((best - anchor + epsilon) / repeat['interval'])
        threshold = anchor + steps * repeat['interval']
        if threshold > after + epsilon and configured_lock is not None:
            origin = lock if after == -float('inf') else configured_lock
            repeated = min(threshold, origin + steps * repeat['move'])
            lock = repeated if lock is None or after == -float('inf') else max(lock, repeated)
            reached_new = True
    if lock is None or not reached_new:
        return None
    return _snap(info, position.price_open + direction * lock * (gain if lock >= 0 else loss))


def _reached_milestones(settings, entry, direction, best, gain):
    epsilon = max(abs(entry), abs(entry + direction * best)) * 2e-15
    return [level for level in settings['trail']['milestones']['levels'] if level['trigger'] * gain <= best + epsilon]


def _independent_stop(info, entry, direction, level, gain, loss):
    trigger_move = level['trigger'] * gain
    trigger_price = entry + direction * trigger_move
    if not isfinite(trigger_price) or trigger_price <= 0:
        raise ValueError('The SL+ trigger is outside the symbol price range.')
    amount = level['lock']
    stop = entry if amount == 0 else _snap(info, entry + direction * amount * (gain if amount > 0 else loss))
    epsilon = max(abs(entry), abs(trigger_price)) * 2e-15
    # A sub-tick gap between trigger and lock still needs room for a retracement.
    if amount and (stop - entry) * direction >= trigger_move - epsilon:
        stop = _snap(info, stop - direction * (info.trade_tick_size or info.point))
    if stop <= 0:
        raise ValueError('The SL+ stop is outside the symbol price range.')
    return stop


def validate_independent_prices(info, symbol, entry, volume, settings, direction, units_per_usd):
    milestones = settings['trail']['milestones']
    if not milestones['enabled']:
        return
    gain, loss = _rates(info, symbol, volume, settings['stop']['unit'], units_per_usd)
    for index, level in enumerate(milestones['levels'], start=1):
        try:
            _independent_stop(info, entry, direction, level, gain, loss)
        except (ValueError, ArithmeticError) as error:
            raise ValueError(f'Milestone {index} needs a trigger and stop within the symbol price range.') from error


def same_reached_milestones(info, position, old, new, direction, best, previous_trigger, units_per_usd):
    if (old['stop']['unit'] != new['stop']['unit'] or not old['trail']['milestones']['enabled'] or
            not new['trail']['milestones']['enabled']):
        return False
    gain, _ = _rates(info, position.symbol, position.volume, new['stop']['unit'], units_per_usd)
    # Keep previously armed rows in this comparison even if cash per tick has changed.
    best = max(best, previous_trigger * gain)
    entry = position.price_open
    before = _reached_milestones(old, entry, direction, best, gain)
    after = _reached_milestones(new, entry, direction, best, gain)
    return {level['trigger']: level['lock'] for level in before} == {level['trigger']: level['lock'] for level in after}


def independent_milestone(info, position, settings, direction, best, previous_trigger, units_per_usd):
    gain, loss = _rates(info, position.symbol, position.volume, settings['stop']['unit'], units_per_usd)
    entry = position.price_open
    reached = _reached_milestones(settings, entry, direction, best, gain)
    trigger = max((level['trigger'] for level in reached), default=0)
    if trigger <= previous_trigger:
        return None
    lock = max(reached, key=lambda level: level['lock'])
    return trigger, _independent_stop(info, entry, direction, lock, gain, loss)


def _average(closes, mode, length):
    if length == 1:
        yield from closes
        return
    total = sum(closes[:length])
    value = total / length
    yield value
    for index in range(length, len(closes)):
        if mode == 'exponential':
            value += 2 / (length + 1) * (closes[index] - value)
        else:
            total += closes[index] - closes[index - length]
            value = total / length
        yield value


def ma_crosses(rates, first, second, step):
    lengths = first['length'], second['length']
    start = max(lengths) - 1
    if len(rates) <= start:
        return []
    closes = [float(row['close']) for row in rates]
    averages = [_average(closes, rule['mode'], rule['length']) for rule in (first, second)]
    for average, length in zip(averages, lengths):
        for _ in range(start + 1 - length):
            next(average)
    previous = 0
    crosses = []
    for index, (a, b) in enumerate(zip(*averages), start):
        sign = (a > b) - (a < b)
        if sign:
            if previous and previous != sign:
                crosses.append((int(rates[index]['time']) + step, sign))
            previous = sign
    return crosses


def latest_ma(rates, rule):
    length = rule['length']
    if rates is None or len(rates) < length:
        return None
    value = None
    for value in _average([float(row['close']) for row in rates], rule['mode'], length):
        pass
    return value if value is not None and isfinite(value) else None
