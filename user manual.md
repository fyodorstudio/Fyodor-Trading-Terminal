# User manual

## Charts

Select a symbol in Market Watch and choose a timeframe in the chart header.
Use **+** in the chart strip to open the symbol picker. Each result lists its MT5
broker. The **⋯** menu sets the number of visible charts and lists each chart's
symbol, timeframe, and broker. Click a pane to focus it. Each pane remembers its
MT5 terminal, symbol, and timeframe, including when you switch to a smaller
layout. Trade Entry shows the focused chart's account.

Use **All** in Market Watch to see broker groups together, or choose a broker
subtab to filter the list. Hover over or focus the monitor icon to see the MT5
connection count and broker names. Selecting a symbol updates the focused pane
to that symbol and terminal.

With Pepperstone-Demo connected, **Currency indices** includes synthetic
**GBPX**, **CHFX**, **CADX**, **AUDX**, and **NZDX** alongside the broker's
**USDX**, **EURX**, and **JPYX**. Each synthetic index tracks its currency
against the other seven majors with equal geometric weights. Its base is 100
at the broker session open on 6 January 2025. Recent candles use synchronized
one-minute opens and closes. Older D1 candles use the constituent daily opens
and closes, with wicks sampled from synchronized H4 observations where available.
With only daily data, the candle shows its open and close as a body.
Synthetic price alerts monitor the live index level
calculated from all seven constituent Bid quotes. Alerts wait when any quote is
missing or stale. Synthetic charts show quote activity in the Volume pane. Inspector icons follow
the chart's own currency, such as GBP releases on GBPX.
Inspector shows saved release dates with a blank Actual when the result is
unavailable. MFDI uses grey markers for past releases without an actual on
selected series. A last known schedule may differ from the final publication time.
The Inspector release heading shows the sources for its schedule and readings.
The MFDI box tooltip identifies the forecast provider and shows Actual minus Forecast.
Pan or zoom to browse history. **Refocus** returns to the latest candles.
**Refocus Multi-Pane** matches visible panes on the same broker server to the focused chart's
timeframe and date window. Each pane uses the same time slots, with gaps where
its symbol has no candle. The latest candle closed across all panes in that
window sets the vertical reference. Equal percentage moves from each symbol's
reference price occupy equal pixel distances. If the panes have no common
closed candle in view, the button aligns their dates and leaves each pane's
price scaling in effect.
Scroll over the chart to zoom time. Hold **Shift** to zoom price or **Ctrl** to
zoom both axes.
Timeframe changes retain the selected dates and price bounds in either direction.
Pairs remember their own price bounds; a new pair inherits proportional vertical
zoom and position in its own price units. The selected dates carry across pairs.
Very narrow views may temporarily widen at the chart's minimum candle span on a
higher timeframe; returning restores the original dates.
The drawing toolbar adds and edits chart drawings. Use the gear beside its drag
handle to reorder tools. Drag a tool's grip or focus it and press **Up** or
**Down**. Select **Rectangle**, **Trend line**, or **Zone Alert** to edit its
appearance. **Apply** saves the order and styles for existing and new drawings across all
charts. **Cancel** discards the preview.

**Inspector** opens calendar release details. **Show events** opens recent and
upcoming releases.
In **Settings → Candles**, choose a **Price line mode**. Set the **Close line**
color for the newest plotted candle’s close, or set separate **Bid line** and
**Ask line** colors for the live spread. The chart uses the Close line during
replay or when a live spread is unavailable. Colors are saved on this device.
**Initial candles** sets how many MT5 candles to request when a symbol or
timeframe loads. **Older candles per load** sets the size of the next history
request when you pan or zoom back. The defaults are 800 and 5,000 respectively.
Both settings are saved on this device.
Fyodor displays time in Jakarta (UTC+07:00) by default. Change the display clock
or theme in Settings. For brokers other than Pepperstone, Market Watch groups
visible instruments by their MT5 folders when the terminal provides them.
Open the **Symbol** (or **Name**) column menu to switch between **Symbol Code**
and **Instrument Name**. Names use the broker's instrument descriptions; hover
over a name to see the original symbol code. The choice is saved per broker.
Use the Market Watch column selector to switch between **Daily %** and
**Spread**. Daily % shows the largest signed move from the broker's D1 open
on the selected broker date. It uses that group's MT5 candles on brokers
with a configured clock. Spread shows the live Ask–Bid gap in whole MT5 points.
The selected column also controls the live value beside the focused symbol
above the chart.
To customize the bottom dock, open **Settings** and expand **Bottom dock
buttons** at the bottom. Choose a position for any button or use its eye icon to
hide or show it. Position 1 is leftmost. Changes apply immediately and are
saved on this device. If you hide Settings, open it with the gear beside
**Chart layout** in the chart tab strip. **Reset dock buttons** shows every
button in its original position.
The chart header’s **Event icons** button cycles through Off, Wildcards only,
Inspector only, All, and Special filter. It starts on Wildcards only and remembers
your choice. **Special filter** shows releases from all eight calendar currencies
on any chart, within the Inspector's date range. Use **Inspector → Filters → Special**
to edit event families on each currency tab. The tabs organize the filters, and
the chart shows events from every enabled currency together. Hover over
an Inspector event icon to see Actual, Forecast, and Previous. Releases at the
same time appear together. Click the icon to open Inspector details.

MFDI's currency tabs, Fit, lock and lane controls share one toolbar row.
Choose **A-P Delta** beside Series to compare filled actual and hollow forecast
markers with the release's reported Previous. Higher is green, lower is red,
and unchanged is gray.
**Invert unemployment and jobless claims in A-P Delta** in MFDI settings
makes lower values green for those series across all currencies. The release
tooltip shows the signed delta. Each box's color
continues along the following line until the next actual release. The lane after
the next forecast box is gray. Forecast markers without a comparison are gray.
**Custom Color** restores your saved styling.

## Daily Range

Open **Daily Range** from the chart header to see the focused symbol’s D1
high–low range in cash for a hypothetical lot size. Use the arrows to browse
broker weeks. Green means the candle closed up, red means it closed down, and
yellow marks the candle in progress. A dash means the candle or its estimate
is unavailable.

**Sizing account** uses the connected MT5 account’s lot specifications. Select
**$** or **CNT** when a matching account is connected and offers the instrument.
For forex pairs the panel shows the sizing symbol if the broker uses a different
suffix. Estimates use current conversion rates and exclude trading costs.

## News Flow

Click the newspaper button immediately right of **Heatmap Ranking** in the chart
header. The right panel lists collected headlines; click a title to open its
source. Drag its left edge to resize it. Escape or × closes it.
Left of the calendar, the provider button opens a checkbox list with All/None.
The search button to its left searches cached headlines within the selected
providers, date and checked classifications, including results beyond the current
page. Clear the search with ×. Provider visibility shares the Settings preference.
Each provider's whole row, including its name, toggles its checkbox. Related
feeds share publisher groups: Reuters, Federal Reserve, Bank of England, Bank of
Canada, RBA and EIA, when multiple feeds are configured. A group checkbox toggles
all its feeds; a mixed checkbox means some are selected. Expand the group to
change individual feeds. This also updates the providers used for sound alerts.
The calendar icon opens the date picker directly; the selected date's × clears
that filter.

The copy icon beside the right-panel paging buttons, and beside the date controls
in Extended View, opens **Copy headlines and links**. Choose Last 1 hour/day or a
custom number of hours/days, then Copy. The range ends now; a day means 24 hours.
It uses that view's provider, classification and search filters
across all matching pages, newest first. It replaces the calendar date with the
rolling range and copies collected news only; it does not fetch missing history.
The clipboard contains only each headline and its link, separated by blank lines.
Empty/failed exports leave the clipboard alone. If clipboard permission is denied,
select the provided text and copy manually. More than 10,000 matching headlines
requires a shorter range or narrower filters; results are never silently cut off.

The tag button opens **News Flow Extended View**, a wide centered modal with
**Browse providers / Settings** tabs. Named provider tabs replace the
dropdown and arrows. Browse has its own date and Recent control; it does not
change the combined right panel's date. Provider tabs scroll horizontally.

The expanded pack has 52 active default subscriptions, including targeted Reuters
FX/oil/equities/metals/Japan economic news, Kitco, RBNZ, SNB, regional economic
releases, Japan MOF and EIA. New public feeds add Bloomberg, WSJ, MarketWatch,
Barron's, Financial Times, CNBC, investingLive and Investing.com. Fetching
headlines is free; linked articles may have paywalls. All enabled sources merge
into the combined feed.
Some arrive directly by RSS/Atom; additions delivered through Google News say so
in their provider names. After restarting storage, the upgrade adds the new
sources while preserving your provider settings, cached headlines and keywords.
See the [source catalogue](storage/news_flow/SOURCES.md) for exact coverage.

**All / Priority / Included / Excluded** classify headlines in either reader. All shows
everything in the selected provider/date scope. **Trading relevance** in Global
settings is enabled by default. It focuses Included on eight currencies, Brent,
gold/silver and stock-index drivers. Broad terms such as Trump, Japan, earnings,
AI and stock need market context. Verified official policy/speech and economic
releases can qualify even without a keyword. Explicit Exclude always wins;
everything else is Excluded. Uncheck Trading relevance for literal matching.
Read the label on each headline for its reason; All/Excluded remain inspectable.
Included/excluded rows default to red/grey; Settings lets you choose both
colours. Text labels explain explicit exclusions versus No include match.
Colours represent relevance, not market direction.

Keywords appear as removable tags. Type a word/phrase and Enter, or paste a
comma-separated list; X removes a tag. Matching ignores case and uses word
boundaries, so AI does not match said/retail. Currency pairs such as EURUSD also
match USD/EUR tags. Each list supports 500 tags/16000 characters. A broad editable
market preset is added once to existing Include tags, covering currencies and
cross-asset drivers. Existing Exclude tags are preserved; new lists start empty.
Typing narrows the existing tags and flags duplicates. Moving to another setting
also saves a pending valid keyword. Japan matches Japanese; Democrat matches
Democrats/Democratic. These variants also apply to Exclude and sound alerts.

**P1** shows strong attention candidates and your manually starred links.
**P2** shows other relevant material with unknown importance; **Excluded**
shows irrelevant material. Check any combination to read the tiers together.
Check all three to see everything, or clear all to show nothing. A central-bank mention or
ordinary forecast does not automatically become Priority. A short label explains
why a headline was promoted. Explicit Exclude still wins. Priority is not a
prediction of volatility, direction or a suitable trade entry.

The compact toolbar includes sorting and the selected date's clear button.
Hover the information icon at the bottom for provider availability and retry details.

The sort selector offers **Newest collected / Oldest collected / Newest published /
Oldest published** on desktop and phone. Newest collected is the default so late
feed discoveries appear first. Repeated polling does not reset collection time.
Both timestamps remain visible; the calendar still means publication date, and
Wildcard drafts retain publication time. Missing/future dates use labelled fallback.
Copy's rolling window continues to use publication time, irrespective of sorting.

Settings has **Global** and **Providers** tabs. Global contains keywords,
colours and the single sound setting for all selected providers. Providers
contains provider editing, polling and visibility. The fetch interval defaults to **1 second** for every provider. Set an
individual provider to 60/120/180/300 seconds for 1/2/3/5 minutes, or another value
up to 3600 seconds, then Save provider. Rate-limit cooldowns remain respected
through Refresh, interval edits and restarts. Source errors identify retry times.
**Show this provider** affects the combined reader/alerts without stopping collection.

The **bell immediately right of Search** opens headline alarms and phone setup.
The same controls appear in Global. Choose **Off / Included headlines / All new
headlines**, Chime/Bell/Pulse and Preview / enable audio. Included headlines
covers both Priority and Included; All ignores keyword rules. Both use selected providers,
independent of displayed tab/date. New collection can alert even when publication
was earlier. Startup snapshots, first provider loads, historical imports, edits
and known URLs stay silent. Blocked audio is shown as waiting, with one coalesced
sound recoverable within one minute after a gesture; older sounds do not replay.
The bell retains matching links plus collection/publication times for the last
alert. Desktop sound works with the panel closed while the page stays open.

For Android, install **ntfy** from Google Play. `pnpm dev:all` also builds the
mobile reader and starts private local ntfy. The bell shows Server, Topic and a
concealed reader login: add your own server subscription in ntfy, allow Android
notifications and keep Instant delivery enabled. Choose the shared News alert trigger and Send
test notification, then confirm receipt on the handset. Open Phone news page in
the phone browser with the same login. It shares PC headlines and keyword rules;
phone browsing filters do not change PC alerts. Notifications continue when the
browser closes while PC/storage run. Home LAN only; no public hosting or paid API.
See [Android setup and troubleshooting](storage/news_flow/PHONE.md).

Provider settings also has **Fetch diagnostics**: recent minute summaries of
successful checks, unchanged responses, HTTP 429 and errors, plus collector
starts/heartbeats. Records are retained for 24 hours without response bodies.
It helps investigate future delays; earlier feed availability cannot be recreated.

The top-right star and **Add Wildcard** icons have hover tooltips. Relative ages
update even when the feed is unchanged. A publication-to-collection gap of at
least a minute shows **Published ... ago / Collected ... ago** separately (exact
times in dated views). Hover Collected to see the previous successful check when available.
Ordering still follows publication; collection does not claim the news is fresh.
Missing or future publication times show
**First collected … ago**, using when the terminal first saw the item. This age
does not reset on polling and is not the release time. Ordering and calendar
filters use this same timestamp. A time at least one minute beyond first
collection is treated as scheduled; the fallback remains stable after that
scheduled date passes. Hover to see the original feed-supplied time and the exact
first-collection time.

**Add Wildcard** opens the existing editor with title,
source link, available feed text and the timeline timestamp. Missing or scheduled
publication times use first collection, labelled Collected at; the draft details
retain an original scheduled timestamp when supplied. This is not
Google's indexing time or proof of the underlying event's release time.
Save to place the marker automatically on the containing candle, or nearest
real candle across a market gap; equal distances choose the earlier candle.
The original timestamp stays unchanged. Nearby weekend markers can use a chart
edge, but distant missing history never snaps to an unrelated candle. Marker
tooltips retain the original time. Return from the editor to the extended view
without losing its selected date/tab/scroll position. Existing manual entries
remain editable; there is no required chart-placement click for news drafts.

The calendar fetches older headlines on demand. Heatmap's daily **News for this
date** opens News Flow using broker-session boundaries, including DST. Manual
date edits return to the display timezone. Weekly/event-window shortcuts remain
disabled. Historical coverage may be incomplete; custom unsupported feeds report
cached-only results. Refresh/Retry respects provider cooldowns. Local cache and
Priority stars survive restarts and storage backups; browser preferences remain
browser-local. No article-version archive or per-headline price-return boxes.

## MFDI

Click MFDI beside RSI and Volume. Select a currency tab, then open **Series**.
The window title identifies the currency being edited. Each currency starts with
essential policy, inflation, labor and growth events and remembers later edits.
Use **Export selected series** in MFDI settings to save the selection across the
eight currencies for a calendar audit.
Use **Copy Prompt** beside Series to ask an agent to update upcoming MFDI releases
and forecasts for the next 14 days.

**+ Events** opens that currency's searchable calendar. Check or uncheck events
there; choose a destination category when adding a numerical series. Selected
speeches and announcements share the **Speeches / Wildcards** row with global
manual Wildcards. Missing catalog series are identified in the event picker.

Drag event handles within or between categories. Drag category handles to reorder
whole groups. Focused handles also support Up/Down keys. The vertical chart order
matches the Series list. The fold arrow folds only the list; a category's eye hides
its plotted rows while retaining individual event visibility choices. Click a
category name to select it. **Empty groups** reveals unused category drop targets.

Use **+ Category** for groups such as CFTC. A custom category's **⋯** button opens
Rename and Delete. Deleting a category moves its events to Uncategorized. Category
names and colors are shared across currency tabs; order, folding and hiding are
remembered separately for each currency.

Each numerical row has an eye, **F** for all forecasts, **N** for value text, a
color picker and **⋯** for line width/removal. A category color updates its events
across currency tabs; individual event colors remain editable. **All series**
visibility includes the shared text row. Its F/N controls apply to numerical rows.

**Lane view** uses straight rows with event names at the left. With the lock on,
drag vertically to scroll all lanes; the wheel and scrollbar use the same position.
The first and last rows remain reachable. **Lane spacing** adjusts spacing;
**Fit lanes** resets scrolling and fits as many readable lanes as possible.
Click blank space to turn the lock on and clear Series selection highlights.
Selecting an event or category turns it off. In numerical view, selecting an
event chooses its right axis; the lock links numerical-axis movement.
Resizing the pane changes its height without panning or zooming the price chart.
**Fit axis** and **Fit all axes** deliberately fit visible readings.

Actual rectangles are filled; forecasts are outlined. Dense views retain dots
where value boxes overlap. Hover for values and release time; click an actual to
open Inspector. Number arrows compare successive actual readings. Hover shared
text dots for their contents; click to keep their tooltip open.

The settings gear opens **Appearance**: value placement, value readout and line
width across all currencies. OK saves the draft; Cancel discards it. **Reset
appearance · all currencies** restores category colors, line widths and value
markers while retaining event selections and visibility. Series edits save
immediately. Working settings live in the browser profile; clearing browser data
removes them.

## MA

Click **MA** in the chart header to show or hide its lines on the active price chart.
Open the MA gear and click **Add line**. Choose **Simple** or **Exponential** and
set **Length**, **Timeframe**, **Color**, and **Thickness**. Changes apply as you
edit. Drag the panel by its title bar to move it. Its position, settings, and
visibility are saved across reloads.

**Chart timeframe** follows the active chart. A fixed timeframe calculates
from that timeframe's candles for the same symbol. For example, **EMA 800**
with **M1** uses one-minute closes on an M15 chart. Each chart candle shows the
latest source MA available by its close. During live or replay playback, a
forming chart candle only uses source candles that have already closed.

Open **Technical** in the bottom dock. It shows its own MA columns for every
symbol and timeframe in its watchlist. In **Edit**, type a symbol or description to search broker
Market Watch. Click a match to add it, or click **×** on a symbol row to remove it
across all timeframes. Add or remove timeframes in the **Timeframes** controls.
To add an MA, choose **EMA** or **SMA**, enter its period, and click **Add EMA** or **Add SMA**.
Use the arrows in additional MA column headers to move those columns and **×**
to remove them. The dock saves its watchlist and custom columns across reloads.

**ABOVE** and **BELOW** show the distance in pips from the latest candle price to
the MA. **CONSOLIDATING** means the last 12 completed candles changed sides at
least three times and the latest price is within 0.25 ATR(14) of the MA. Hover
over an **SMA 200** or **EMA 75** reading to see when a completed candle last
touched that average.

**Crossover** shows the live EMA 75 minus SMA 200 gap in pips and the last
confirmed cross. A positive gap puts EMA 75 above SMA 200. A cross confirms when
a candle closes on the opposite side, with equal values treated as a touch.
The cell shows the age and confirmation time in your selected time zone and
includes the date for earlier days. Click a row to open its symbol and timeframe
on the focused chart.

**SMA 200** and **EMA 75** follow the symbol and timeframe. Any additional
moving averages appear before **Crossover**, **Context**, and **Trend** on the right.
Click an MA header to sort by absolute distance in pips, **Farthest first** or
**Closest first**. **Crossover** starts with the newest confirmed cross and
reverses on the next click. Click **Context** or **Trend** to cycle which group
comes first.
The active header shows the sort order. Rows with no value for the selected
column stay at the bottom.

**Context** shows **Expanding** or **Contracting** if the absolute gap between
EMA 75 and SMA 200 widens or narrows over three completed candle intervals.
The average order must hold at every close in that span. A dash marks an
unchanged gap, a tie or crossover during the interval, or insufficient history.
Each Context sort group puts the largest changes relative to ATR(14) first.
Hover over a reading to see its gap change in ATR units.

**Trend** shows **Up** when the close is above EMA 75 and EMA 75 is above SMA
200 for the last three completed candles. **Down** requires the reverse order.
Both require fewer than two confirmed MA-to-MA crosses in the last 20 completed
candles. **Consolidation** means no confirmed trend, and a dash indicates
insufficient history. Enable **Trends only** to show **Up** and **Down** rows.
Open **How it’s calculated** beside **Alarm setting** for the formulas.

In **Edit**, use **Market Watch presets** to add one or more categories or
broker folders by their Market Watch names. Each preset adds every symbol in
that category. Remove a preset with its **×** button. Your selected timeframes
apply to the whole list, including symbols added individually.
Click **Exclude** next to a symbol to move it out of the main table across all
timeframes. Click **Include** under **Excluded symbols** to restore it. Adding
a preset includes all of its members. Saved exclusions apply to the table.
**Alarm setting** opens a popover for desktop notifications, sound, and alert
timeframes. Allow browser notifications when prompted and use **Test notification**
to check delivery. For sound, choose or upload a tone, preview it, and adjust
the volume. Either alert option keeps scanning while the terminal tab stays
open, including when another dock is selected. A scan groups fresh confirmed
crosses into one desktop notification and one chime when both options are enabled.
Loading history after a reload or reconnect does not trigger alarms.

## ATR, RSI and Volume

ATR, RSI and Volume can be shown independently and resized with their pane dividers.
Click **ATR**, immediately left of Volume in the chart header, to show or hide its pane.
The ATR gear opens settings for length, line color and thickness. ATR defaults to
14-period Wilder smoothing (RMA) of true range, including gaps from the previous
close. Values use price units and the active chart timeframe, and update with the
current candle. Hover over a candle for its ATR value. Visibility and settings
are saved across reloads and shared across symbols and timeframes.
RSI settings include period, smoothing and bands.

Volume supports Raw tick counts and Relative activity. **Bars**, **Relative** and
**Average** toggle its layers. In Raw mode, **Axis** selects the draggable scale.
Relative activity compares matching session candles from earlier days. Scrolling
left loads more history for comparison. Tick volume counts broker price updates.

Select **Tick Delta** in Volume settings, then turn on **Volume** in the chart header.
On a synthetic index, **Volume** opens Tick Delta directly in the pane below the
price chart. In the Bars view, upticks plot above zero and downticks below. Visible history loads
automatically as you pan.
Hover a candle to see its exact upticks, downticks and unchanged quotes. With the
pointer away from the chart, the readout follows the latest candle. Broker symbols
use the Bid/Ask midpoint. Synthetic indices use the basket's
Bid inputs and group updates that share a millisecond. These counts describe quote
movement. Trade sizes and aggressor sides are separate data.

Switch between **Uptick / Downtick Bars** and **Delta Line** in the pane. In
**Delta Line**, **Total Ticks** counts all observed updates, including unchanged
and unclassified ticks. Delta plots upticks minus downticks. Its dots use the
line colour except when positive delta meets a down candle or negative delta
meets an up candle. Both divergence colours default to yellow and can be set
independently in **Volume → Style**. The same tab has separate dot switches for
Delta and Total Ticks. Use the pane checkboxes to show and hide lines. Select a line
and drag the right y-axis to resize it.
Double-click the axis to return the selected line to the shared automatic scale.
With both count lines on the shared scale, crossings show where their counts
meet. The pane saves the visibility and axis selection. In
**Volume → Style → Candle delta numbers**, choose **Above candle** or
**Below candle** to see signed delta on the price chart, even with the Volume
pane hidden. Choose **Always** or **Only on hover** and set the positive and
negative colours separately.

On Pepperstone-Demo, **Currency Activity** ranks all eight major currencies by the
sum of broker ticks in each currency's seven FX pairs over the selected candle.
A pair's count contributes to both currencies. A currency with missing pair data
shows **Unavailable**.

Select **MSV2** to the left of **PCTL** to scan the visible time range for one
trendline that price broke and then retested from the other side. The line
appears after the retest confirms on closed candles. At the right edge the scan
follows new closes and a stronger confirmed setup can replace the displayed one.
Upper and lower parallel guides appear independently after two spaced swing
rejections on that side. **MSV2** pauses scanning while hidden. Zoom or pan the
chart to choose the range it scans when visible.
The floating MSV2 toolbar can be dragged. **Save** copies a line into your chart
drawings. **Alert** arms a live Trend Price Alert that follows the same slope
past the last candle. Saved drawings and alerts stay in place as MSV2 updates.

Select **PCTL** to the left of **VP** to show Parallel Channel Trend Lines on the
focused chart. Drag its **Swing strength** slider to redraw the channels in the
loaded history. A channel stays at the same angle and width when price crosses
it, so later visits from the other side can extend the same band.

With **MS** on, click **Swing strength** to switch the slider to **Lookback**.
Click **Lookback** to switch back. The lookback sets the maximum age of diagonal
trendline anchors and defaults to 500 candles. At a swing strength of 200, set
the lookback to at least 1,100 candles for major trendlines to qualify.

Select **VP** beside **MS** to show the Tick Volume Profile in each chart pane.
Select **M** (Manual) or **A** (Automatic) in the VP toolbar.
The **ROW RES** slider before **BOX SIZE** sets the target number of histogram
rows to 48, 96, or 192 across chart panes. Higher settings show finer price
bands where available and recalculate the chart's POC, HVNs, and LVNs.
The toolbar shows Box Size, POC, and the price distance to the nearest POC,
HVN, or LVN band. **Was at** shows the last band the toolbar observed price
leave, and **POC changed** shows minutes since the displayed POC last moved.
The **Band** and **POC** speaker checkboxes are saved separately for each pane.
Sounds play for the focused pane.
**Band** sounds when price enters a different band. **POC** sounds when the
displayed POC price changes. Both use the configured VP Alerts sound. Replay
seeks and rewinds establish a fresh, silent baseline.
Automatic follows the latest candle shown, including during replay. Its Box Size is independent of
Manual. In Manual, choose **Follow Camera** and draw a box to set its size and
position. Its right edge follows the candle nearest the selected position.
Zoom keeps the Box Size in chart minutes. At the ends of loaded history, the
whole box shifts onto the available candles so empty chart space does not
replace candles in the range.
Pan the chart to move candles through the box. The histogram updates
as its candle window changes and keeps the last profile visible while it loads.
Both moving boxes count chart minutes across session gaps and can be resized
from their left edge.
For **Fixed Range**, select **Draw range** and drag a box over the candles. Its
left and right edges set the time window. Right-click inside the box to clear it.
For **Vertical Line**, select **Place line** and click a candle. Choose **Left**
to calculate from the earliest loaded candle up to the line, or **Right** to
calculate from the marked candle through the latest loaded candle. The marked
candle belongs to the right side. Drag the line to move the boundary.

Use the gear beside **VP** to open **Inputs**, **Style**, and **Sensitivity**.
**Inputs** has the Manual tools, Automatic Box Size and POC-change timing.
**Style** controls histogram placement, line visibility, and colours. Use
**Show VAH line** and **Show VAL line** to toggle the Value Area boundaries.

**Exact Ticks** counts MT5 ticks in each price band. Bid-based charts use quote
ticks, including updates where Bid stays flat. Last-based charts use trade
ticks. Custom currency indices count changes reconstructed from the seven
constituent Bid feeds, grouped into one observation per millisecond.

**POC** marks the busiest band, while **HVN** and **LVN** mark prominent local
peaks and dips. The histogram numbers HVNs and LVNs separately from the POC.
The closest of each type above it is **1**, and the closest below is **-1**.
The count continues outward and includes nodes outside the visible price range.
**Value Area %** under **Sensitivity** defaults to 70% and applies immediately.
The Value Area expands from the displayed POC by adding the busier adjacent price
row until it covers the target share of total ticks. **VAH** and **VAL** mark the
upper and lower edges of that band.

Under **VP → Inputs**, preload the current symbol or all 36 instruments. Open
**View all 36 preload symbols** for the eight currency indices, seven USD majors,
and 21 crosses among the eight currencies. Set **Start date (broker time)** to
limit the preload, or leave it blank to use all available history. The bridge
processes broker history from newest to oldest. It saves exact
price counts by minute and day, so different historical windows can reuse the
same cache across symbol changes and restarts. Reopen settings to check
progress, pause, resume, or cancel. A bridge restart preserves the position
of a saved preload. Missing broker history appears as a coverage gap. **Retry**
rechecks it. The live end continues to refresh from MT5.
If MT5 times out during preload, open **Volume Profile settings → Inputs** and
set **Preload timeout (seconds)** under **Preload exact ticks**, then resume the
job. The timeout applies per MT5 call. Clear the field to use the bridge default.

Choose **Monitor this symbol** in Automatic mode or open **VP Alerts** beside
Market Watch and Price Alerts. Each monitor table shows its timeframe, Box Size,
current quote, confirmed POCs and nearest levels. Distances are measured to
the band edge in price units. The header shows the time since the last alert
in the current terminal session. Use the gear to open that symbol's alert
settings. Price-reach alerts trigger
when the live quote enters or crosses a selected band. POC-change alerts use
candle close by default. **VP → Inputs → POC-change timing** can switch them to
live POC moves. The terminal needs to stay open for monitors to run, and Manual
chart work leaves their Automatic profiles active.

With a monitored symbol in replay, enable **Test alerts in replay** in VP
Alerts. The card uses the chart timeframe and Automatic Box Size for the test.
It shows the current POC, the previous distinct POC and how many candle closes
ago that previous value last held. Playing or stepping forward can trigger a
**Replay test** toast and the alert sound. Seek or rewind to establish a fresh
baseline. Replay POC tests use completed candles, and price-reach tests compare
consecutive closes against the prior candle's profile. Live monitors continue
with their saved windows.

## Paper Trade

Open **Paper Trade** in the bottom dock. Choose **Show timeline** to reveal the
playhead and drag it to a completed candle, or press **⌖** and click a completed
candle to mark the start on the chart. Press
**Play** to start from there. Set **Jump by** to change how many candles the
arrow buttons and keyboard arrows step. A jump pauses at the destination.
On the live chart, focus the chart and use the left and right arrows to pan by
the same number of candles, even with Paper Trade hidden.
Press **Space** with the chart focused to play or pause. Choose **Special filter**
in the event icons button to see upcoming releases in the blank area ahead of
the playhead. Their hover cards show the schedule with Actual hidden until the
playhead reaches the release. Drawing tools work on the replay chart.
With no selection, **Play** starts near the end of
the loaded history. Use **Load earlier
candles** to extend the timeline and **Return to live** to leave replay.
**Candle speed** groups historical
**Tick** speeds in seconds per candle, **Standard** speeds in multiples, and
**Fast** speeds in completed candles per second. You can pan, zoom, and hover
while replay runs. Use **Refocus chart** to follow the playhead again. Candle indicators,
MFDI, and VP follow the playhead. Opening an MFDI release pauses replay for
inspection. Armed alerts keep monitoring the live market.

Open **Strategy** to configure paper trades and working orders. Valid edits reprice
trades in the active paper session. Manual stop and target edits override the
corresponding strategy levels for that trade. Use **Done** to close the popover.

**Maximum Loss** and **Maximum Profit** both start at
zero. Zero disables the corresponding price level. SL and SL+ share one unit
selector for dollars, CNT, or pips. TP has its own unit selector. For example,
enter 300 CNT for a $3 stop. Switching between dollars and CNT converts the
existing amounts, including milestone targets and repeat steps. Enable **P/L
CNT** in the table’s column picker to see the result in cents. Trades without
an initial SL show a dash in the **R** column.

Enable **Milestones** and use **+ Add milestone** to set as many SL+ moves as
you need. Each **When profit reaches** amount triggers a **Move stop to**
target measured from entry. A negative target sets a stop at a loss, zero uses
breakeven, and a positive target locks in profit. For example, set moves at $5,
$10, and $15 profit with targets of $0, $4.50, and $8. A zero trigger skips that
row. A move only takes effect if it tightens the stop.
Trail changes arm after the candle closes. Click an entry arrow to see its stop,
target, and reached levels in the strategy's selected units.

Below the milestone list, enable **Repeat after the last milestone** to use
**For each extra profit of** and **Tighten SL by**. The first repeat waits for
one full profit interval past the highest milestone trigger. Turning off
**Milestones** or setting all triggers to zero also pauses the repeat. Zero in
either repeat field pauses the trail. The form remembers the repeat settings.

Enable **Exit on MA crossover** under TP to close a long when the first average
crosses below the second, or a short when it crosses above. It starts with EMA 75
and SMA 200. Enable **Fixed timeframe** to choose the candle timeframe for
both averages and the exit. Otherwise the rule uses the chart timeframe.
The paper exit records the time and closing price of the candle that confirms
the crossover. In candle-by-candle replay, a cross inside a chart candle
appears when that candle is revealed. Price-level exits that occur before the
crossover take precedence. A crossover exit can run with the price target
set to zero.

**Special rules** defaults to **Force close one hour before New York rollover**.
The cutoff is 4:00 PM New York on trading weekdays, or 3:00 AM Jakarta during
New York daylight time and 4:00 AM during standard time, on the following day.
Paper Trade applies the setting to trades in the active session.
Open trades carried through the cutoff exit at the first available replay tick or quote. When
replay has candle data only, the simulated fill uses the next available candle
open at or after the cutoff.

For a paper market trade, select **Long** or **Short**, then choose the entry
candle. **Buy Limit** and **Sell Limit** create working orders. Set the price in
the ticket or drag its line. Blank limit stops use **Strategy**, and entering
zero removes the corresponding level. With one-click off, you review the order
before placement. Limits can fill from the next candle when price touches the
limit. In tick replay, they can fill as soon as a later candle's visible ticks
reach the price. With candle data, the fill is recorded at the limit and its
stops can trigger from the following candle.

**Edit order** opens an editor below the working limit. **Cancel order** removes
the limit from the working list. For a filled trade, use the row’s **Strategy**
popover to edit SL and TP in dollars, CNT, or pips. Typing updates the draft
line, and dragging updates the amount. Use **Apply** to save the selected
trade’s levels at the current replay point or **Cancel** to discard the draft.
Use **Remove SL** or **Remove TP** to disable a level. **Show entry** centers
the fill candle. **Close position** records a simulated exit and
**Delete** removes a closed trade from the session. Click any trade column
heading to choose displayed columns. Paper Trade saves its own column selection.

The chart axis shows the year at its right edge. Hover a candle to see its
abbreviated weekday, full date, and time in the display timezone. In the rightmost **Settings** popover,
**Session cursor** adds a dashed line for the hovered candle to the header's
Jakarta session timeline. The solid line marks the current time. **Session
breaks** adds regional opens and closes on intraday charts. Solid lines mark
opens and dashed lines mark closes. Both use the selected color for their session.

## Currency profiles

Open **Profile** just left of **Alert** in the bottom bar for the eight major
currency profiles. With Pepperstone-Demo connected, choose M15, M30, H1, H4,
D1, or W1 to see each index’s percentage change from the previous close.
The first tile shows the in-progress candle when available, followed by eight
closed candles, newest first. W1 uses Monday–Sunday broker weeks.

Choose **Compare** to read both profiles for AUD/JPY, EUR/USD, AUD/NZD, or
USD/CHF. Both histories use the selected timeframe and share candle columns.
A dash marks a period with no available reading for that currency.

## Heatmap

Open **Heatmap** in the bottom dock. Daily/Weekly shows one month at a time;
use the month picker or previous/next buttons to browse, or jump with Date.
Weekly columns retain the full weeks overlapping that month. Click a date header
to select a column and inspect its ranking. **Instruments** edits the watchlist and order.
**Visible fields** selects O/H/L/C. **Copy Details Only** exports selected readings
with the copy date and time, including seconds, in WIB (Asia/Jakarta, UTC+07:00).
**Copy Research Prompt** ranks potential incomplete-repricing opportunities across
all selected asset classes, preferring FX when setups are comparable, and adds
calculation context.
Click an instrument cell to select just that instrument/date. **Ctrl-click** adds
or removes individual cells, including scattered dates. **Shift-click** selects
whole date columns between the original selection and the clicked date.
**Clear** or **Escape** clears highlights. Dragging still scrolls the heatmap.
Highlights determine exactly which readings are copied; **Copy options** controls
fields and the default instruments used when no cells are highlighted.
**Copy range** also lets you enter date boundaries within the displayed month.
Changing months clears highlights. **Event window** provides
intraday views between selected times; highlights override its default summary
or candle-sequence export format.

Ranking offers **Details** (O/H/L/C), **Bars** (net C return), and **Note**, with the same
remembered choice in the bottom dock and standalone **Heatmap Ranking** panel.
In **Note**, click an instrument or basket to expand its text box. Notes save
automatically in this browser for the broker, instrument, and selected period.
Bars share a symmetric scale around zero. The default **Largest moves** sort ranks
gainers and losers by the size of their net percentage return, without a multiplier.
Other sort choices are remembered after this default is introduced.
Sorting by **Largest unusual moves**
keeps bars measured in return percent and shows unusualness separately in ×.
Ranking follows the active period and group, independently of highlighted cells;
**Copy displayed ranking** copies its visible fields in displayed order.
It adds one copy timestamp in UTC+7 and omits repeated per-instrument Baseline/Through dates.
Use the arrows beside the date in the standalone panel to pin the previous or
next day or week. Change the period mode and other ranking settings from the
bottom dock. Click a ranking block in either Details or Bars
to open that instrument's chart. Synthetic currency baskets open Market Watch
with the currency code already entered in its search and the category set to All.
Double-click a basket in Details or Bars to open its currency index chart
when the symbol is available in Market Watch. Shift+Enter also opens the chart.
Only the right panel flashes the whole instrument block when a displayed number
changes: gray in light mode and pale gray in dark mode, fading out in 450 ms.
Changing dates, filters, sort or view does not trigger flashes. Reduced-motion
settings disable these effects. The refresh frequency is unchanged.
**More** in the bottom dock contains news, Wildcards and
method controls. The **Wildcards** row shows the same global entries as the
Wildcards dock and chart icons. Click a wildcard cell to view, edit or add entries.

News Flow's Trading relevance preset contains 471 editable terms and shared
aliases for currencies, policy, macro, energy, metals, indices and systemic risks.
Broad terms require context. Official policy/speech and economic releases have
source-verified protection; explicit Exclude still wins. All and Excluded keep
rejected headlines inspectable. Uncheck Trading relevance for literal matching.
A one-time upgrade preserves custom tags and Off, backs up prior settings locally,
and changes enabled old All alerts to Included. You can choose All again afterward.
Provider settings can pause collection without deleting cached history.
Relevance is not a volatility or trade-direction prediction; free feeds can lag
or omit stories. See [filter details](storage/news_flow/RELEVANCE.md).

## Calendar and alarms

**Alert** displays releases for the selected date. Expand a row for details and
source links. A bell selects a reminder for a timed release package.
**Alarm Settings** controls delivery, pause, offset, sound and history.
The local worker and Windows must be running for delivery.
Price alerts and calendar reminders have separate controls.

In the left **Price Alerts** panel, choose **Horizontal** and click a chart
price, or choose **Trend** and drag between two chart points. For **MA Touch**,
choose the symbol, timeframe, SMA or EMA, and period, then click **Arm alert**.
For example, enter `CADCHF`, `M1`, `SMA`, and `175` (use the symbol as it appears
in your broker's Market Watch). The alert fires once when the live Bid reaches
or crosses the average in either direction. The forming candle contributes to
the average, so it can fire before the candle closes. You can view another chart
while the terminal monitors the alert. Click the alert row to open its chart.

Choose **Zone Alert** on the drawing toolbar or **Zone** in the Price Alerts
panel, then drag a rectangle. Its top and bottom edges set the monitored price
range. The alert row shows **Inside** or **Outside** and the time of the most
recent crossing, including how long ago it happened. Each entry or exit moves
the zone to the top of the Price Alerts panel and triggers its sound. Lighter
shading to the right of the rectangle shows where the price range continues.
Select the alert row or its rectangle to highlight the dashed border. Drag a
corner of the original box to resize the zone. The first fresh quote after
creating, resizing, resuming or reconnecting sets the starting position silently.
Manually paused zones appear in **Paused** at the top of the alert list. Open
the section to resume, inspect, or delete them.
Use a broker heading to collapse or expand all of its alerts, including its
paused zones. The connected broker starts expanded by default. The panel
remembers each broker's setting.

Select a **Trend Price Alert** on the chart to move the line or drag either
endpoint. An alert can be edited from another timeframe. Crossings still use the
candle spacing from the timeframe where the alert was created. Moving an endpoint
earlier may require loading more candles from that timeframe before the edit saves.

## Ledger and Detail

**Ledger** shows calendar readings in currency lanes. Dragging browses dates;
selecting a date changes the historical cutoff. **Today** restores the current
cutoff. Filters change visible events. Currency labels open Detail; release cards
open Inspector. Detail shows four categories of calendar readings for the selected currencies.

**Detail**, beside Show events, displays a Category / currency comparison table.
The four rows are Monetary policy, Inflation, Labor and Growth; values show the
previous reading and latest actual at the selected Ledger date.

In Detail, **Follow chart cursor** updates the four-category table as you hover
candles. Click a candle to pin its exact time; Escape stops following. **Today**
returns to current readings. Wildcards appear below the table: the selected day's
entries up to the cursor time while hovering, or the preceding seven days up to a
pinned candle. Entries after the selected time stay excluded.

## Wildcards

Wildcards are manual events shared globally across instruments and brokers.
Use **Add wildcard** in the dock, or **✦ Add wildcard** in the drawing toolbar and
click a candle. Enter a title, details and an optional source link, then Save.
Chart placement fills the candle's precise time; dock entries can have an optional
Jakarta time or remain date-only. Cancel leaves saved entries unchanged.

Click a chart wildcard icon or a Heatmap wildcard cell to view and edit the same
entries. Several entries can share a candle or day. **Edit / Delete** in the dock
opens the editor; deleting removes the entry from every view. Archived entries
remain accessible through **Include archived**. **All dates** and Search help browse
older entries. Existing manual News and wildcard notes migrate automatically.

## Trade Entry

Trade Entry places MT5 market and limit orders and shows the selected account’s trades.
Click any table heading to choose columns. Use **Open Trade / Closed Trade** to change views,
or open the **Trade Entry settings** gear to enable one-click market orders for that account.
The header shows MT5 balance, equity, margin, free margin, and margin level beside
the broker name. Successful trade confirmations appear beside **Strategy**. Use
**Show in header** in the gear to choose which figures and confirmations to display.

**Long** and **Short** place market orders. The clock opens a limit draft.
Drag the entry label or type a price below Bid for a Buy Limit or above Ask for a Sell Limit,
then review the entry and protection before placing it. Drag an inactive SL or TP label to
activate that level. Netting limit orders require both SL and TP. Cash estimates can change when MT5
updates tick values. The chart and order keep the same draft stop prices.
Moving a limit entry keeps SL and TP at their chart prices and updates the amounts
relative to the new entry. If either level ends up on the wrong side, adjust it before placing the order.
Change **Lots** inside the draft to compare cash risk and profit at the selected
entry, SL, and TP prices. The chart labels update as you size the order, and
**Place limit** uses the draft’s lot size.

The header’s **Strategy** saves SL, TP, milestone, MA crossover, MA price-touch and rollover defaults for new orders on that
MT5 account. The account currency sets the initial unit. USD accounts start in dollars and
CNT accounts start in cents. Each amount has its own dollar, CNT and pip selector.
Enter losses as negative amounts and profit targets as positive amounts.

Use a row’s **Strategy** or click an open position’s chart arrow to edit that trade.
The arrow tip marks the MT5 entry price on the candle where the position opened.
Changing an amount moves its draft line. Drag its label or grab an isolated line
to update the amount. Nearby draft labels stack so each one stays available.
An amount of zero sets breakeven at the entry price. Use each level’s **On/Off** button
to enable or disable it independently. MT5 requires limit-order protection away from entry.
A manually set Maximum Loss can lock in profit and shows a positive amount.
The SL and TP columns show each stop price and its estimated amount in USD or CNT when
MT5 provides cash tick values. The chart and order keep the original stop price.
**R:R** compares the estimated loss at S/L with the estimated gain at T/P.
A loss of 15 and gain of 36 display as **1:2.40**. The ratio appears when both
cash estimates are available and represent a loss and a gain. **P/L** displays
two decimal places in the account currency in both Open Trade and Closed Trade.
Drag the Strategy window by its title. Opening it preserves chart zoom. Use
**Fit levels on chart** if the lines are off-screen.

**SL+ Milestones** show a table of profit triggers and stop amounts. Reaching a
$20 trigger with a $15 stop arms that stop for a retracement to $15. Maximum Loss
is a separate broker stop. If you move it to $18 while the trade is above $18,
it triggers before the $15 milestone stop. In an open position’s Strategy,
select a milestone using its **Chart** button or either amount field. Drag the
solid trigger line or dashed stop line to change that amount. You can also
focus either chart handle and use the arrow keys. Use **Save Strategy** to apply
the draft. The blue steps show where the live SL+ stop armed or tightened.
Edits to future milestones keep an already armed SL+ stop when the reached
rules and units stay the same. Editing a reached rule can reset the armed stop.
While MT5 verifies a combined strategy and broker protection edit, an SL+ stop
already armed for that entry can still close the position.
Turning milestones off keeps the saved rows available.

The bridge and MT5 must be connected for SL+ and **Force close one hour before
New York rollover** to execute. Rollover applies to open positions and follows
New York daylight time. Hover over the question mark for the Jakarta times.
A filled limit carries its strategy to a new position. If an order fills into an
existing net position, manage its automated exit rules through that
position’s Strategy.
Use **Show entry** in **Actions** to find a position’s fill candle or a working
limit’s placement candle. A Buy Limit or Sell Limit arrow marks the working price.
If you edit the price, the arrow moves on the same placement candle. **Show entry**
adjusts the chart’s price range if needed to bring the limit into view. Use
**Close position** for filled positions and **Cancel limit** for working orders.

**Exit on MA crossover** uses closed candles on the fixed timeframe you select
or the chart timeframe saved with the order. A cross below exits a long and a
cross above exits a short while the bridge and MT5 are connected. Verified automated exits show the MT5 fill and fill
time. Closed Trade includes the opening source, exit time, price and reason.
Enable **Force close when price reach MA** and select **+** to add an SMA or EMA,
its period, and a fixed timeframe. For EMA 800 on M5, choose **EMA**, enter **800**,
and select **M5**. Each MA uses closed candles on its own timeframe. When a fresh
quote touches or crosses any configured MA, the bridge requests a market close.
It uses Bid for longs and Ask for shorts. The execution price comes from the
verified MT5 fill.
In **Closed Trade**, use a row’s **Show arrow** checkbox to mark its entry on the
chart. **Show entry** checks the box and jumps to the opening candle, switching
symbols or loading older candles if needed.
Click a closed-trade arrow to highlight it and show full-width **Entry** and
**Exit** price lines. Click elsewhere to clear the lines, or click another
closed-trade arrow to show its prices.

## News Flow notifications

Phone notifications show each headline once, without raw Google News URLs in the
body. Open article opens a single story; Open News Flow opens your authenticated
phone reader. Batches show a count and up to eight compact previews, with the rest
available in the reader. Publication and collection times use Jakarta/WIB with AM/PM; Android
notification urgency is separate from the market Priority label. Existing ntfy
subscriptions and credentials need no change. Old notification cards are unchanged.

News Flow alarms now have one **News alerts - desktop + phone** trigger. Off
stops both, **Priority 1 only** covers important headlines, **Priority 1 + Priority 2**
includes both tiers, and **All new headlines** covers every relevance level.
**Only alert on recent publications** defaults to 24 hours. Enter hours
or days, choose the sound and Windows popup preference, then use **Save settings**.
Older/unknown/scheduled publications stay
readable but silent; disabling the limit allows any age. Desktop sound selection
is local; ntfy/Android chooses the phone sound. Saved delivery cursors recover
unprocessed live collections from the last 15 minutes after restart, subject to
the trigger and age limit. Historical imports and consumed arrivals stay silent.
Use **Preview sound** to unlock browser audio. Expand **Phone connection and
delivery test** for ntfy setup and a phone test.

## Price alert delivery

Price alert crossings now retain pending sound until it starts, for up to five
minutes. Interaction can unlock browser audio; a notice remains visible outside
the dock when playback is pending or missed. Each row shows sound state. Silence
acknowledges delivery without rearming the price level. Missing custom sounds
fall back to Thin for actual alerts. Keep the terminal open with live quotes;
Windows/browser mute, sleep and audio-device settings still affect audibility.
