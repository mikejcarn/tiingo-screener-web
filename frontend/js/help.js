// Shared keyboard-shortcuts help overlay — used by all pages.
// Call initHelp('chart' | 'tickers' | 'indicators' | 'scanner' | 'pipeline') once per page.

const _GLOBAL_ROWS = `
  <tr class="help-section help-section-global"><td colspan="2">Global — all pages</td></tr>
  <tr><td><kbd>/</kbd></td><td>Toggle light / dark theme</td></tr>
  <tr><td><kbd>\`</kbd> / <kbd>~</kbd></td><td>Cycle pages forward / backward (tickers → indicators → scanner → pipeline → chart)</td></tr>
  <tr><td>Ctrl+<kbd>\`</kbd></td><td>Jump straight back to tickers (the starting point), from any page</td></tr>
  <tr><td><kbd>T</kbd> / <kbd>I</kbd> / <kbd>S</kbd> / <kbd>P</kbd> / <kbd>C</kbd></td><td>Jump to tickers / indicators / scanner / pipeline / chart</td></tr>
  <tr><td><kbd>?</kbd></td><td>Toggle this help panel</td></tr>
  <tr><td><kbd>-</kbd> / <kbd>=</kbd> &nbsp;or&nbsp; <kbd>←</kbd> / <kbd>→</kbd> &nbsp;or&nbsp; <kbd>]</kbd> / <kbd>[</kbd></td><td>Cycle help tabs (in this panel)</td></tr>
  <tr><td><kbd>Escape</kbd></td><td>Close panel / blur any focused input</td></tr>
  <tr><td>Shift+<kbd>X</kbd> &nbsp;or&nbsp; <kbd>Ctrl+Z</kbd></td><td>Cancel — the same as Escape (close panel, leave the ticker box or any focused input, clear a search), but never leaves fullscreen. In a text box Shift+<kbd>X</kbd> still types an X, except in the ticker boxes; on the chart, with nothing to cancel, they undo instead</td></tr>`;

// TradingView attribution for the chart library (Lightweight Charts™,
// Apache 2.0, which asks for a link to tradingview.com on pages using it).
// Shown here instead of the library's on-chart logo (attributionLogo: false
// in chart.js) — same SVG mark the library itself draws.
const _ATTRIBUTION = `
  <a id="help-attribution" href="https://www.tradingview.com/" target="_blank" rel="noopener noreferrer"
     title="Charts by TradingView Lightweight Charts™">
    <svg xmlns="http://www.w3.org/2000/svg" width="35" height="19" fill="none" aria-hidden="true"><g fill-rule="evenodd" clip-rule="evenodd"><path fill="var(--tv-stroke)" d="M2 0H0v10h6v9h21.4l.5-1.3 6-15 1-2.7H23.7l-.5 1.3-.2.6a5 5 0 0 0-7-.9V0H2Zm20 17h4l5.2-13 .8-2h-7l-1 2.5-.2.5-1.5 3.8-.3.7V17Zm-.8-10a3 3 0 0 0 .7-2.7A3 3 0 1 0 16.8 7h4.4ZM14 7V2H2v6h6v9h4V7h2Z"/><path fill="var(--tv-fill)" d="M14 2H2v6h6v9h6V2Zm12 15h-7l6-15h7l-6 15Zm-7-9a3 3 0 1 0 0-6 3 3 0 0 0 0 6Z"/></g></svg>
    <span>Charts by TradingView Lightweight Charts™</span>
  </a>`;

const _PAGES = [
  {
    id: 'tickers',
    label: 'tickers',
    html: `<table class="help-table"><tbody>
      <tr class="help-section"><td colspan="2">Ticker Configs</td></tr>
      <tr><td><kbd>_</kbd> / <kbd>+</kbd></td><td>Next / previous ticker config (wraps around)</td></tr>
      <tr><td><kbd>-</kbd> / <kbd>=</kbd></td><td>Open / cycle the open config's Ticker List dropdown</td></tr>
      <tr><td><kbd>[</kbd> / <kbd>]</kbd></td><td>Focus next / previous Timeframe checkbox (wraps around)</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Toggle the focused Timeframe checkbox on/off</td></tr>
      <tr><td><kbd>N</kbd></td><td>New ticker config</td></tr>
      <tr><td><kbd>Shift+Enter</kbd></td><td>Focus config name input</td></tr>
      <tr><td><kbd>Ctrl+S</kbd></td><td>Save ticker config</td></tr>
      <tr><td><kbd>D</kbd></td><td>Delete ticker config</td></tr>
      <tr><td>▶ button &nbsp;or&nbsp; <kbd>Space</kbd></td><td>Add / remove open config from the run queue</td></tr>
      <tr><td><kbd>R</kbd></td><td>Run queued ticker configs</td></tr>
      <tr><td colspan="2" style="color:var(--t3);font-size:11px;">A ticker config pairs a ticker list with timeframes to fetch — save it once, reuse it here or from the Pipeline page. It is also a <b>dataset</b>: its Window (full history / last N bars / date range) and Warm-up decide which bars indicator runs and scans on it use (pick it beside ▶ Run on the Indicators / Scanner pages, or in the chart's list select). Fetching always downloads full history into the shared database; a ticker belongs to every list whose CSV names it. Windowed results are stored apart from full-history ones, so a test run never overwrites them, and the warm-up bars (computed before the window so lookbacks are formed) show on the chart too.</td></tr>

      <tr class="help-section"><td colspan="2">Single Ticker Search</td></tr>
      <tr><td>Type any letter</td><td>Search tickers in the Single Ticker box</td></tr>
      <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Navigate suggestions (while search box is focused)</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Add selected ticker to queue</td></tr>
      <tr><td><kbd>F</kbd></td><td>Fetch the queued single ticker(s)</td></tr>
      <tr><td><kbd>Escape</kbd></td><td>Clear search / close dropdown / cancel API key edit</td></tr>
      ${_GLOBAL_ROWS}
    </tbody></table>
    <div class="help-summary">The tickers page manages your local price database. Ticker configs (list + timeframes) are saved and reusable — queue several and run them in sequence, or reference one directly from the Pipeline page's Fetch stage. Individual tickers can still be added ad hoc via search. OHLCV data is stored per timeframe and feeds everything else — the chart and indicator pages both draw from here.</div>`,
  },
  {
    id: 'indicators',
    label: 'indicators',
    html: `<table class="help-table"><tbody>
      <tr class="help-section"><td colspan="2">Config List</td></tr>
      <tr><td><kbd>_</kbd> / <kbd>+</kbd></td><td>Next / previous config (wraps around)</td></tr>

      <tr class="help-section"><td colspan="2">Config Actions</td></tr>
      <tr><td><kbd>N</kbd></td><td>New config</td></tr>
      <tr><td><kbd>Ctrl+S</kbd></td><td>Save config</td></tr>
      <tr><td><kbd>D</kbd></td><td>Delete config</td></tr>
      <tr><td><kbd>R</kbd></td><td>Run queued configs — on the dataset chosen beside ▶ Run (a ticker config's list, timeframes and bar window), or all downloaded data, full history</td></tr>
      <tr><td><kbd>Shift+Enter</kbd></td><td>Focus config name input</td></tr>

      <tr class="help-section"><td colspan="2">Timeframes</td></tr>
      <tr><td><kbd>[</kbd> / <kbd>]</kbd></td><td>Next / previous timeframe tab (wraps around)</td></tr>

      <tr class="help-section"><td colspan="2">Indicator Cards</td></tr>
      <tr><td><kbd>-</kbd> / <kbd>=</kbd></td><td>Navigate indicator cards (always — even while a card is open)</td></tr>
      <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Cycle the open card's parameters, once it's open</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Toggle focused indicator on / off — or, if a parameter is focused, activate it (toggle checkbox, cycle dropdown, focus text field, expand/collapse a group)</td></tr>
      <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>Step the focused numeric parameter by its increment</td></tr>
      <tr><td><kbd>Space</kbd> / <kbd>\\</kbd></td><td>Add / remove open config from the run queue</td></tr>
      <tr><td>Any lowercase letter</td><td>Focus the indicator search box and start typing (uppercase is reserved for the N/D/R/... shortcuts above)</td></tr>
      ${_GLOBAL_ROWS}
    </tbody></table>
    <div class="help-summary">The indicators page configures and computes technical overlays. Each config pairs a set of indicators with one or more timeframes. Computed results are stored alongside OHLCV data and can be overlaid on the chart page.</div>`,
  },
  {
    id: 'scanner',
    label: 'scanner',
    html: `<table class="help-table"><tbody>
      <tr class="help-section"><td colspan="2">Scan Config List</td></tr>
      <tr><td><kbd>_</kbd> / <kbd>+</kbd></td><td>Next / previous scan config (wraps around)</td></tr>
      <tr><td><kbd>N</kbd></td><td>New scan config</td></tr>
      <tr><td><kbd>Shift+Enter</kbd></td><td>Focus config name input</td></tr>
      <tr><td><kbd>Ctrl+S</kbd></td><td>Save scan config</td></tr>
      <tr><td><kbd>D</kbd></td><td>Delete scan config</td></tr>
      <tr><td>▶ button &nbsp;or&nbsp; <kbd>Space</kbd> (no card focused)</td><td>Add / remove open config from the run queue</td></tr>
      <tr><td><kbd>R</kbd></td><td>Run queued scan configs — on the dataset chosen beside ▶ Run (its list's tickers, and its window's indicator results), or everything</td></tr>

      <tr class="help-section"><td colspan="2">Timeframes</td></tr>
      <tr><td><kbd>[</kbd> / <kbd>]</kbd></td><td>Next / previous timeframe tab (wraps around)</td></tr>
      <tr><td><kbd>;</kbd> / <kbd>'</kbd></td><td>Previous / next Indicator Configuration (skips configs with no computed data; shows which group — Indicator Configs vs Tickers Only — next to the dropdown)</td></tr>

      <tr class="help-section"><td colspan="2">Criteria Cards</td></tr>
      <tr><td><kbd>-</kbd> / <kbd>=</kbd></td><td>Focus next / previous criteria card (always — even while one is open)</td></tr>
      <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Cycle the focused card's parameters, once it's open</td></tr>
      <tr><td><kbd>Enter</kbd> (no param focused)</td><td>Select / deselect the focused criteria card (also opens / closes it)</td></tr>
      <tr><td><kbd>Enter</kbd> (param focused)</td><td>Activate the focused parameter (toggle checkbox, cycle dropdown, focus text/number field)</td></tr>
      <tr><td><kbd>Space</kbd> (card focused)</td><td>Select / deselect the focused criteria card — works whether or not a param is also focused</td></tr>
      <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>Step the focused numeric parameter by its increment</td></tr>
      <tr><td>Any lowercase letter</td><td>Focus the criteria search box and start typing (uppercase is reserved for the N/D/R/... shortcuts above)</td></tr>
      ${_GLOBAL_ROWS}
    </tbody></table>
    <div class="help-summary">The scanner page tests your ticker database against configurable criteria. Each scan config is linked to an indicator config, so criteria can reference both OHLCV data and computed indicators. Results can be opened directly in the chart page for bar-by-bar review.</div>`,
  },
  {
    id: 'pipeline',
    label: 'pipeline',
    html: `<table class="help-table"><tbody>
      <tr class="help-section"><td colspan="2">Pipeline List</td></tr>
      <tr><td><kbd>_</kbd> / <kbd>+</kbd></td><td>Next / previous pipeline (wraps around)</td></tr>
      <tr><td><kbd>N</kbd></td><td>New pipeline</td></tr>
      <tr><td><kbd>Shift+Enter</kbd></td><td>Focus config name input</td></tr>
      <tr><td><kbd>Ctrl+S</kbd></td><td>Save pipeline</td></tr>
      <tr><td><kbd>D</kbd></td><td>Delete pipeline</td></tr>
      <tr><td><kbd>Space</kbd></td><td>Add / remove open pipeline from the run queue</td></tr>
      <tr><td><kbd>R</kbd></td><td>Run queued pipelines</td></tr>

      <tr class="help-section"><td colspan="2">Stage Cards (Fetch / Indicators / Scan)</td></tr>
      <tr><td><kbd>-</kbd> / <kbd>=</kbd></td><td>Focus next / previous stage card (wraps around)</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Open the focused stage's config selector — arrow keys / typing change it directly</td></tr>

      <tr class="help-section"><td colspan="2">Schedule Card</td></tr>
      <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Cycle Enabled → Time → Mon...Sun → Set (wraps around)</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Activate the focused field — toggle Enabled/a day, open the Time picker, or click Set</td></tr>
      ${_GLOBAL_ROWS}
    </tbody></table>
    <div class="help-summary">The pipeline page chains Fetch, Indicators, and Scan into one run: fetch a ticker config (list + timeframes, from the Tickers page), compute an indicator config, then optionally run a scan filtered to that indicator config — reusing each stage's config from the other pages rather than redefining it. Several pipelines can be queued (▶ button or Space) and run in order; queued pipelines that reference the same ticker config only fetch once. The Schedule card below Pipeline Configuration is a single global timer, not per-pipeline — enable it, pick days and a time (server-local), hit Set, and it runs whatever's currently queued, in the same order the ▶ Run button would. Useful once the app is deployed and running continuously; it has no effect while the server isn't running.</div>`,
  },
  {
    id: 'chart',
    label: 'chart',
    html: `<table class="help-table"><tbody>
      <tr class="help-section"><td colspan="2">Playback</td></tr>
      <tr><td><kbd>Space</kbd></td><td>Play / pause (rewinds to start if at last bar)</td></tr>
      <tr><td><kbd>←</kbd> <kbd>→</kbd></td><td>Step one bar backward / forward</td></tr>
      <tr><td><kbd>Shift+←</kbd> <kbd>Shift+→</kbd></td><td>Jump 20 bars</td></tr>
      <tr><td><kbd>Home</kbd> <kbd>End</kbd> &nbsp;or&nbsp; <kbd>Ctrl+←</kbd> <kbd>Ctrl+→</kbd></td><td>First bar / last bar</td></tr>
      <tr><td><kbd>↑</kbd> <kbd>↓</kbd></td><td>Increase / decrease playback FPS</td></tr>
      <tr><td><kbd>Backspace</kbd></td><td>Toggle auto-fit (fits all candles in view)</td></tr>
      <tr><td>Shift+<kbd>V</kbd></td><td>Show / hide the volume pane below the price chart (same as the Volume row in the show/hide indicators panel, or the pane's own &#x2715;)</td></tr>
      <tr><td>Shift+<kbd>K</kbd></td><td>Cycle live candle coloring: standard → σ distance of each close from an aVWAP anchored at the candle under the mouse when you press it (mouse off the chart → latest stdev-band/manual anchor; pressing it over a different candle re-anchors there and restarts at σ): teal above / red below (bullish / bearish): the fill goes from empty at the aVWAP to solid at 1σ, then shades from teal / red to neon green / magenta at 2σ, solid neon / magenta beyond; borders and wicks grey within 1σ, teal / red at 1–2σ, neon green / magenta past 2σ (sliced: each price filled — and its wick colored — by its own distance, the body outlined in the close's border color) → relative volume within a range: from the candle under the mouse (as for σ) to the current bar, each bar's volume vs that range's average as the candle body — quiet bars fade toward grey and transparency, warming to opaque medium orange at the range average, solid volume orange at 2.5× (black only at zero volume); wicks keep teal/red for up/down ( the candle colors indicator's RelVolume covers the full chart) → HVN / LVN split: the profile's "Both" split from the Volume Profile of that range — orange where the close's level is above half the POC's volume, indigo below, stronger the further from that midpoint, yellow for closes at the POC level; borders and wicks in the same color at one steady opacity → volume pulse: the volume line style on the candles, from the candle under the mouse on — the body brighter the more the candle's volume spikes above the 20 before it (dim orange → full orange → white-hot for the biggest spikes), the border brighter orange when the broad volume level (roughly the last 10 bars against the last 100) is high; wicks keep teal/red for up/down → rejection vs acceptance: the <kbd>&lt;</kbd> profile's rejection vs acceptance mode for that range — only rejection is highlighted, as in the profile's bars: where the close's level takes a bigger share of the range's wick volume than of its total volume (price pushed away from there more than usual), with the profile's own filtering and emphasis: at a level with a long bar (more than half the longest) the candle shades from grey to bright, solid white the longer the bar; at a short (faded) bar's level it stays a faint grey; everywhere else, including the minor cuts the profile drops, the body is black; borders and wicks in the same color → liquidity vs volume: the <kbd>&lt;</kbd> profile's liquidity vs volume mode for that range — orange where the close's level ranks high on both volume and liquidity (a defended node), yellow where only liquidity does (hidden strength), both from translucent to solid the longer the level's bar; faded grey where only volume does (busy but not defended); black where the level has no bar; borders and wicks in the same color → QQEMOD: the candle_colors indicator's QQEMOD coloring from the candle under the mouse to the current bar, like the others (or the <kbd>,</kbd> range; the indicator itself is still computed over the full history): solid teal when QQE1 is above its upper band and QQE2 above the threshold and its trend line, lighter teal when QQE2 is below its trend line, faint teal for QQE2 above the threshold alone; the same in red for the bearish side; hollow when there's no signal → λ pullback quality: from the anchor (long from a valley, short from a peak — Alt+Shift+<kbd>K</kbd> flips it), each pullback bar compared with the push before it, by speed (price change per bar) and volume (per bar) over its last 4 bars: purple quiet (slower and lighter — a normal healthy pullback), teal absorbed (slower on heavier volume — buyers soaking up selling, the strongest), orange thin (faster on lighter volume — no bids, fragile), red selling pressure (faster and heavier — don't buy the level); push bars grey, the first pullback bars hollow light grey until there's enough to read, and everything after the anchor's low (high, for a short) is taken out hollow dark grey. Down bars solid, up bars lighter. The anchor's aVWAP is drawn dashed; a pullback bar touching it (low within ½ ATR, no close through it) switches to the bright colors: quiet → aqua, absorbed → neon green (the ideal pullback), thin → crimson, selling pressure → magenta (sliced: each price in the quadrant the bar would have had closing there — the edge inside the candle is where the pullback turns fast) → standard</td></tr>
      <tr><td>Shift+<kbd>J</kbd></td><td>The same candle colorings as Shift+<kbd>K</kbd> (same cycle, anchoring, <kbd>,</kbd> ranges and undo), drawn sliced: each candle drawn as a normal body box and wicks, filled price by price — σ by each price's distance from that bar's aVWAP, the HVN/LVN split, rejection vs acceptance and liquidity vs volume by each price level of a finer Volume Profile — so the levels show inside the candle. QQEMOD has one value per bar, so sliced it shows a what-if: each price inside the candle in the QQEMOD state the bar would have had if it had closed there (faint grey for no signal), the body outlined in the actual close's state — the color edges inside a candle are the prices where QQEMOD would have flipped. The volume pulse has one value per bar, so it looks the same here. Relative volume has no per-price values, so here it becomes the plain Volume Profile of that range inside the candles: each price in volume orange, faint at untraded levels and solid at the POC — next to the orange / indigo HVN / LVN split of the same profile. Shift+<kbd>K</kbd> / Shift+<kbd>J</kbd> on the same coloring switches between whole and sliced. Clearest zoomed in</td></tr>
      <tr><td><kbd>*</kbd></td><td>Save the chart as a PNG image (all panes and everything drawn on them, without the crosshair), named after the ticker and the current bar's date, e.g. AAPL_2026-09-11.png. It goes to your browser's downloads folder</td></tr>
      <tr><td>Alt+<kbd>H</kbd></td><td>aVWAP density profile from the candle under the mouse: take an aVWAP from every candle since then and see where each one is priced now. Each aVWAP is the average cost of everyone who traded from that candle on, so where many of them bunch up, many groups of buyers have about the same cost — a level that tends to act as support or resistance. Drawn like the <kbd>&lt;</kbd> volume profile (amber bars from that candle, longest where the aVWAPs are densest, with a beige line at the densest price), and it updates as you step through replay. The aVWAP from that candle itself is shown too, so you can see where the clusters sit against it: a dotted beige level across the profile in the bars and heatmap, and a faint dashed line over time in the moving heatmap. It starts as the plain distribution, every aVWAP counting the same. Press Alt+<kbd>H</kbd> again over the same candle to step it:
        <br>• <b>volume-weighted</b> — each aVWAP counts by the volume traded since its candle, so old aVWAPs that stand for many shares count more than the newest ones sitting right on the price;
        <br>• <b>direction</b> — the plain distribution again (every aVWAP counting once, so its levels stay clear), split by where its aVWAPs are heading (each one rising, falling or flat by its slope over the last 5 candles). The bars become a butterfly: rising aVWAPs to the right of a centre line, falling ones to the left, each side as long as how much is rising or falling at that price, its color how steep they are — rising from grey (nearly flat) through teal to neon green (climbing fast), falling from grey through red to magenta (dropping fast); bars on both sides at one price mean aVWAPs going opposite ways there, crossing — contested ground. The butterfly first sits still on its anchor candle (its centre line on that candle, a fixed size); a click lets it float (sized with the span like the other profiles), and the next clicks give the heatmaps. In the heatmaps each price takes its net slope's color at a steady strength (grey where rising and falling cancel out, as for flat ones), only the sparsest prices faded;
        <br>• <b>pair direction</b> — the same direction butterflies for the two groups of the high / low pair below: one from the highest-high candle since then and one from the lowest-low candle, each drawn from its own candle on its plain distribution, with its centre line and peak line in its color (red for the high, teal for the low; the bars keep the direction colors). The pinch with orientation: whether the high's aVWAPs are still falling (leaning left, toward magenta) into the low's rising ones (leaning right, toward neon green), and where their density zones meet;
        <br>• <b>high / low pair</b> — two profiles in its place, one from the highest-high candle since then (red, the top one) and one from the lowest-low candle (teal, the bottom one), each with its own peak and dotted aVWAP lines, moving to a new extreme when price makes one: where the buyers since the top and the buyers since the bottom have their costs, and how those two clusters close in on or pull away from each other (the aVWAP pinch, as densities — best in the moving heatmap); a click on either steps both views;
        <br>• <b>comparable pair</b> — the same pair on one scale: the two halves usually hold very different amounts of volume over different spans, so both get the same longest bar and each level is drawn as a share of its own half's volume — a longer bar means that group's costs are packed more tightly there, whichever group is bigger (the moving heatmap scales each candle's column to its own peak either way);
        <br>• <b>legs</b> — the move split into two legs that share no candles: from the earlier of the high and low to the later one (its aVWAPs as they stood when that leg ended), and from there to now, each in the color of the extreme it starts from, drawn on a true volume scale so a leg with half the volume looks half the size, with a small label giving the newer leg's volume as a multiple of the older one's and how much their price distributions overlap (0–100%): similar volume with a big overlap means the second leg is trading back through the first leg's costs, little overlap means it has built new value away from them;
        <br>• then off. Over another candle Alt+<kbd>H</kbd> adds another profile, so several can be shown at once, each cycled and clicked on its own. Click a profile to draw it as a heatmap instead (each price level a band across the whole span, brighter where the aVWAPs are denser). Click again for a moving heatmap: one column per candle since the anchor, showing the profile as it stood on that candle, with a soft line through each candle's densest price (left out where it jumps to another cluster) — so you can see clusters form, drift and break up over time, and whether price follows them. Click once more for bars</td></tr>
      <tr><td>Shift+<kbd>H</kbd></td><td>aVWAP pinch from the candle under the mouse — density, angle and volume together for the two groups since then: the buyers since the highest high and the buyers since the lowest low. Each group is a direction butterfly on its plain distribution (as Alt+<kbd>H</kbd>'s direction step — rising aVWAPs to the right of its centre line, falling to the left, grey → teal → neon / grey → red → magenta by steepness), sitting still on its extreme candle, with its density POC (where that group's aVWAPs bunch up most) running from its own extreme candle to now — dashed for the group from the more recent extreme (the shorter line), solid for the older one's — colored like the strips at that price: grey where rising and falling aVWAPs balance out (or they're flat), teal through neon green as rising takes over, red through magenta as falling does, more electric the steeper (each group's own color stays on its butterfly's centre line); plus the normal volume profile over the same span, from the earlier extreme to now, drawn in volume orange from the current candle rightward, into the empty space past it, its POC bar lit solid orange, the bars at the two density POCs' prices lit in those POC lines' colors (where two or three POCs share one price, that bar splits lengthwise into a segment each — volume orange, then the older group's color, then the more recent group's — so a coincidence shows as several colors on one bar), and its POC line ending at the current candle — where the shares actually traded, against where the two groups' costs sit. The two extreme candles are highlighted — the highest high magenta, the lowest low neon green — so the active range is easy to see; they (and the two groups) only move when price makes a new extreme. It opens on its main, compact view: only the three levels — the two density POCs and the volume POC — with the three distributions packed into thin vertical strips just right of the current candle instead of wide histograms: the high group's density, the low group's (each price shaded by how many aVWAPs sit there, colored by their direction and steepness like the butterflies) with the volume profile beside them at its normal size (orange, or purple / orange after a second press), the two density strips ordered by time (the group from the older extreme on the left, the more recent one on the right), each with a tick at its POC, and all three POC lines ending at the current candle while its bar in the mini histogram is lit solid orange with a bright tick there, so no candles are covered; click it for the same levels with each group's strip standing on its own extreme candle instead (the high's on the magenta candle, the low's on the neon one, a tick at its POC) and the volume profile back as bars; click again for everything (the full butterflies and volume bars); and once more to come back to the compact view. Shift+<kbd>H</kbd> again over the same candle swaps the volume profile for the purple / orange one (as the <kbd>&lt;</kbd> profile's both mode, drawn faint: orange where a price's volume is above half the POC's, indigo where it's below, each as long as how far past that midpoint — so the thin, low-volume prices stand out as much as the busy ones); again for the same without the indigo bars — only the orange side, the busy prices above half the POC's volume, with the density POCs' colored bars still lit (at least a sliver where little traded); again for liquidity vs volume (as the <kbd>&lt;</kbd> profile's 7th mode: each price ranked by its volume and by its liquidity — volume per ATR of bar range — and shown in whichever of three colors is strongest: yellow where liquidity outranks volume, a defended stand the volume profile undersells; orange where both are high and agree, heavily traded and heavily defended; faded grey where volume outranks liquidity, big only because price spent a long time there), the volume POC's bar outlined in orange so its own color shows inside, the density POCs' bars filled solid as in the other steps; once more removes it. Over another candle: if the pinch from there would have the same two extreme candles (the same highest high and lowest low), the one shown steps as above; if it would have new extremes, the one shown is redrawn from there (its volume profile back to the first step, its click layout kept) — one pinch at a time, never stacked; Shift+<kbd>X</kbd> / <kbd>Ctrl+Z</kbd> puts the previous one back</td></tr>
      <tr><td>Shift+<kbd>N</kbd></td><td>POC fan, from the candle under the mouse (or the <kbd>,</kbd> range). First press: just the anchor candle's own POC line, in yellow — the same POC as the <kbd>.</kbd> cycle's volume profile, followed along the aVWAP — with its value area around it (the faint band: the range around the POC where 70% of the volume traded; narrow means volume is packed tightly around the POC, wide means it's spread out). Click the line or band to add the 100%, 25% and 10% value areas too — the bands stack, so it gets brighter toward the POC; click again for the 70% one alone. Second press: the same POC line, now in solid orange, with every POC it had before (thin orange lines), each ending at the last bar it was the POC. Click to carry each old POC level on to the current bar: dashed orange from where it stopped being the POC, stronger and thicker the longer its orange line (from the anchor to where it stopped), and secondly the more candles in all that level was the POC — past volume peaks as levels price may come back to; click again to end them where they stopped. Third press: back to standard. A press with the mouse anywhere on the drawn distribution (its POC lines or value-area bands), or near its anchor candle, steps that same distribution to its next view instead of starting a new one; elsewhere it starts over from the candle under the mouse. Each line uses the POC as of the current bar, so new volume can move a whole line; a candle needs 5 bars after it before it has one. Candles keep their normal colors (the anchor's is yellow)</td></tr>
      <tr><td>Double-click chart</td><td>Jump to that bar</td></tr>

      <tr class="help-section"><td colspan="2">Annotations — growing-to-"now"</td></tr>
      <tr><td><kbd>.</kbd></td><td>Place a manually-anchored VWAP at the hovered candle (amber line, grows to "now", ephemeral; its anchor candle drawn solid yellow at every step of the cycle). Press <kbd>.</kbd> again over its anchor to cycle: aVWAP → aVWAP + ±1 / ±2 stdev bands (dashed, tightest band most visible; the σ candle coloring's preferred reference) → fan shape by stdev zone (the bands and the aVWAP line give way to a cloud filling the space between the lowest and highest of the aVWAPs anchored at every candle from it up to each bar — the outline of the Alt+<kbd>.</kbd> fan without drawing its lines — colored by the σ zone it falls in around the line: above it teal within 1σ, aqua at 1–2σ, neon green beyond 2σ; below it red, crimson, magenta) → σ-space volume profile, the line shown again as its centerline (each σ-space step's POC — the busiest step here, the strongest one in the steps after — is marked as a solid band in that step's own colors: yellow here, the liquidity class color in liquidity vs volume, pure white in the monochrome wick map and in rejection vs acceptance, full red / teal in the split wick map; a volume profile in the line's own moving frame instead of in price: each bar's range measured in σ from the aVWAP at that bar, its volume spread over that range in 0.1σ steps out to ±4σ — where, relative to fair value and its spread, the volume traded. Drawn as volume-orange bands following the line, each brighter the more volume traded that many σ from it — click the profile for the value area (on its aVWAP line, or on its brightest bands; with several profiles overlapping, a click on a line picks that line's profile, else the one brightest under the cursor): only the bands holding 70% of the volume (grown out from the POC) are kept, the rest dropped; click again for the POC band alone, and once more for every band); the first few bars, where σ is still near zero, are left out) → σ-space liquidity vs volume (the <kbd>&lt;</kbd> profile's liquidity vs volume mode on the same σ steps: orange where the volume and the liquidity — volume per unit of movement — at that σ distance both rank high, a defended distance from the line; yellow where only liquidity does, hidden strength; faded grey where only volume does; same bands, brighter the stronger) → σ-space wick map (the <kbd>&lt;</kbd> profile's wick map on the same σ steps: each candle's upper wick, lower wick and body measured in σ separately, the wicks carrying its volume × their share of its range, bodies nothing — bands brighter the more wick weight at that σ distance, colored by which wick dominates there: red where upper wicks do (sellers rejecting that distance from the line), teal where lower wicks do (buyers defending it), off-white where they're balanced — upper wicks piling up below the line read as resistance under fair value, lower wicks above it as support over it. Click the wick map — on its line or its bands — to cycle its view: monochrome (off-white, brighter the more wick weight; the first view) → the red / teal split just described → net wick imbalance (upper minus lower wick weight at each σ distance — each wick weighted by its candle's volume, so heavy-volume rejection counts more: red where upper wicks win, resistance; teal where lower wicks win, support; in pure color, no off-white, on one brightness scale shared by both sides, so the side with less imbalance is fainter — the strongest imbalances brightest, small ones pushed down and the tiniest dropped; no yellow POC band in this view) → back to monochrome) → σ-space rejection vs acceptance (the <kbd>&lt;</kbd> profile's rejection vs acceptance on the same σ steps: each step's share of all wick weight minus its share of all volume — off-white bands only where price is pushed away more than usual, brighter the stronger; the minor cuts dropped and the steps at half the strongest or less drawn faint, as in the profile. Click it — on its line or its bands — to cycle: this monochrome view → split by side (the same bands colored by which wick did the rejecting: red for upper wicks, resistance; teal for lower wicks, support; off-white where balanced) → rejection + acceptance (nothing cut or faded: off-white where price is pushed away, volume orange where it's accepted — bodies trade there more than usual — on one brightness scale for both) → detrended (drawn the same, but each σ step's wick share is compared with the steps within ±1σ of it instead of the whole profile's: wicks naturally get more common farther from the line, so the plain version leans rejection on the outside and acceptance near the line just from distance; this keeps only steps more wick-heavy (off-white) or body-heavy (orange) than their surroundings — the local levels; a zone wider than ±1σ fades in its middle, and the ±4σ edges are less reliable) → back to monochrome) → high / low pair (two σ-space volume profiles in place of the one, each along its own aVWAP: from the highest-high candle since the anchor in red and from the lowest-low candle in teal, POC bands solid — moving to a new extreme when price makes one) → off (removed)</td></tr>
      <tr><td>Shift+<kbd>.</kbd></td><td>Average aVWAP from the hovered candle, on its own (solid orange, grows to "now"; its anchor candle drawn solid yellow at every step of the cycle): at each bar, the mean of the aVWAPs anchored at every candle from the hovered one up to that bar — the same line as the <kbd>&lt;</kbd> / Shift+<kbd>M</kbd> dotted average. Press Shift+<kbd>.</kbd> again over its anchor to cycle: average aVWAP → plus dashed orange ±1 / ±2 stdev bands → fan shape by stdev zone (the bands and the line give way to a cloud filling the space between the lowest and highest of the average aVWAPs anchored at every candle from it up to each bar — the outline of a fan of average aVWAPs, one from every candle; this average is one of its lines, so it's always inside — colored by the σ zone it falls in around the average: above it teal within 1σ, aqua at 1–2σ, neon green beyond 2σ; below it red, crimson, magenta) → σ-space volume profile, the line shown again as its centerline (each σ-space step's POC — the busiest step here, the strongest one in the steps after — is marked as a solid band in that step's own colors: yellow here, the liquidity class color in liquidity vs volume, pure white in the monochrome wick map and in rejection vs acceptance, full red / teal in the split wick map; a volume profile in the line's own moving frame instead of in price: each bar's range measured in σ from the average aVWAP at that bar (its own σ), its volume spread over that range in 0.1σ steps out to ±4σ — where, relative to fair value and its spread, the volume traded. Drawn as volume-orange bands following the line, each brighter the more volume traded that many σ from it — click the profile for the value area (on its aVWAP line, or on its brightest bands; with several profiles overlapping, a click on a line picks that line's profile, else the one brightest under the cursor): only the bands holding 70% of the volume (grown out from the POC) are kept, the rest dropped; click again for the POC band alone, and once more for every band); the first few bars, where σ is still near zero, are left out) → σ-space liquidity vs volume (the <kbd>&lt;</kbd> profile's liquidity vs volume mode on the same σ steps: orange where the volume and the liquidity — volume per unit of movement — at that σ distance both rank high, a defended distance from the line; yellow where only liquidity does, hidden strength; faded grey where only volume does; same bands, brighter the stronger) → σ-space wick map (the <kbd>&lt;</kbd> profile's wick map on the same σ steps: each candle's upper wick, lower wick and body measured in σ separately, the wicks carrying its volume × their share of its range, bodies nothing — bands brighter the more wick weight at that σ distance, colored by which wick dominates there: red where upper wicks do (sellers rejecting that distance from the line), teal where lower wicks do (buyers defending it), off-white where they're balanced — upper wicks piling up below the line read as resistance under fair value, lower wicks above it as support over it. Click the wick map — on its line or its bands — to cycle its view: monochrome (off-white, brighter the more wick weight; the first view) → the red / teal split just described → net wick imbalance (upper minus lower wick weight at each σ distance — each wick weighted by its candle's volume, so heavy-volume rejection counts more: red where upper wicks win, resistance; teal where lower wicks win, support; in pure color, no off-white, on one brightness scale shared by both sides, so the side with less imbalance is fainter — the strongest imbalances brightest, small ones pushed down and the tiniest dropped; no yellow POC band in this view) → back to monochrome) → σ-space rejection vs acceptance (the <kbd>&lt;</kbd> profile's rejection vs acceptance on the same σ steps: each step's share of all wick weight minus its share of all volume — off-white bands only where price is pushed away more than usual, brighter the stronger; the minor cuts dropped and the steps at half the strongest or less drawn faint, as in the profile. Click it — on its line or its bands — to cycle: this monochrome view → split by side (the same bands colored by which wick did the rejecting: red for upper wicks, resistance; teal for lower wicks, support; off-white where balanced) → rejection + acceptance (nothing cut or faded: off-white where price is pushed away, volume orange where it's accepted — bodies trade there more than usual — on one brightness scale for both) → detrended (drawn the same, but each σ step's wick share is compared with the steps within ±1σ of it instead of the whole profile's: wicks naturally get more common farther from the line, so the plain version leans rejection on the outside and acceptance near the line just from distance; this keeps only steps more wick-heavy (off-white) or body-heavy (orange) than their surroundings — the local levels; a zone wider than ±1σ fades in its middle, and the ±4σ edges are less reliable) → back to monochrome) → high / low pair (two σ-space volume profiles in place of the one, each along its own average aVWAP: from the highest-high candle since the anchor in red and from the lowest-low candle in teal, POC bands solid — moving to a new extreme when price makes one) → off (removed). The bands are the σ of the prices the average is the mean of (every anchor's volume-weighted prices mixed equally): each aVWAP's own spread plus how far the aVWAPs fan out around their average — wide in trends, where old and new aVWAPs drift apart, tight in ranges</td></tr>
      <tr><td>Alt+<kbd>.</kbd></td><td>aVWAP fan — an aVWAP at every candle from the hovered one to the current bar, all growing to "now". Each line is weighted by its swing's significance (the largest swing window its candle is a peak/valley at): major peaks/valleys strong (top ones 2px), minor swings and in-between candles faint. Press Alt+<kbd>.</kbd> again over its first candle to cycle: amber → peaks red / valleys teal / in-between grey (min/max aVWAPs — highest peak, lowest valley — bright red / aqua) → every line grey at one flat opacity, only the min/max aVWAPs in color, plus the fan's average aVWAP (mean of all its lines at each bar) in solid amber (click the fan, between its lowest and highest line, to drop those special lines and keep only the grey ones; click again to bring them back) → every line colored by its own slope point by point (faint grey where it's flat, shading to teal as it rises and red as it falls, stronger the steeper) → off (removed; the next press starts over). Very long spans thin in-between candles first (peaks/valleys kept) to keep drawing fast. One Shift+<kbd>X</kbd> removes the whole fan</td></tr>
      <tr><td>Ctrl+<kbd>.</kbd></td><td>Ranked aVWAP fan — the same full aVWAP set as Alt+<kbd>.</kbd>, every line ranked by how it scores on one measure, with the strongest standing out and the rest kept as faint context. The top 5 are drawn solid and wide (#1 widest). Neighbouring candles draw near-identical lines, so each top pick is kept at least 3 bars (or 3% of the span) from the ones above it. Every other line shades from faint grey (weakest) toward the measure's color, more opaque the higher it ranks. Scores: each bar after a line's anchor whose high–low range the line passes through is a crossing, through the body or only a wick. Press Ctrl+<kbd>.</kbd> again over its first candle to cycle the measure: crossed volume (volume orange; the volume of every crossed bar, added up — favors older anchors) → crossed volume as a share of all volume since the anchor (volume orange too; lines with fewer than 10 bars after them rank last) → wick crossings minus body crossings (off-white, as the other wick views) → wicks as a share of all crossings (grey; fewer than 5 crossings rank last) → crossed liquidity (sky blue, as the <kbd>&lt;</kbd> profile's liquidity mode): each crossed bar's volume per unit of movement (its volume ÷ its range in ATR), added up over the bars the line crossed — the top lines are where price kept meeting heavy volume on narrow bars (absorption: a defended level). A wide breakout bar running through a line counts little here, unlike crossed volume; like crossed volume, it favors older anchors → crossed liquidity as a share of all liquidity since the anchor (sky blue too; lines with fewer than 10 bars after them rank last) — the dynamic one, where newer lines compete → the same six on the average aVWAPs: every candle draws its average aVWAP instead, scored and ranked as such — same colors → off (removed; the next press starts over). Click anywhere on the fan (between its lowest and highest line) to switch any step to support / resistance — sides applied to that step's measure: each line is support (teal) if more of the wicks through it are lower wicks (price dipped through it and closed back above), resistance (red) if more are upper wicks (price poked up through it and closed back below), neither if they're equal (left grey, never highlighted). The top 5 of each side by the step's own score are drawn bold — e.g. in crossed volume, the 5 most heavily traded support lines and the 5 most heavily traded resistance lines — the rest faint, shading toward their side's color by rank. Click again to switch back; it stays on as you cycle the steps. Re-ranked on every replay step. One Shift+<kbd>X</kbd> removes it</td></tr>
      <tr><td><kbd>&lt;</kbd></td><td>Volume Profile anchored at the hovered candle, growing to the current bar — the one-key form of <kbd>,</kbd> <kbd>,</kbd>. The profile only; Shift+<kbd>M</kbd> draws its aVWAPs. Press <kbd>&lt;</kbd> again over its anchor candle to cycle the mode (Shift+<kbd>X</kbd> removes it): normal (orange, POC line; click the profile — on its POC line, or on one of its bars inside the value area; with several profiles overlapping (σ-space ones included), a click on a line picks that line's profile, else the one brightest under the cursor — to show its value area — dashed lines around the band holding 70% of the volume, grown out from the POC, with the bars outside it dimmed; click again for the value-area and POC lines alone, without the bars (click one of those lines), and once more for the plain profile) → LVN (bars widest at the thinnest price levels, indigo) → both, a combined histogram (orange where a level's volume is above half the POC's, indigo where it's below — longer = further from that midpoint) → wick map: where price was rejected rather than where it traded. Each candle's upper wick (high down to its body) and lower wick (low up to its body) count its volume × that wick's share of its range, spread over the wick; bodies count nothing. One translucent off-white bar per level, its length all the wick weight there → rejection vs acceptance: the wick map's shape against the volume profile's — each level's share of all wick weight minus its share of all volume, which works out to the level's share of volume × how much its wick share is above or below the profile's average. Off-white bars mark levels where price is pushed away more than usual (relative rejection), longer = stronger, thinly traded levels staying short; levels where price holds more than usual get no bar. Only the relevant rejection zones are kept, value-area style: the biggest zones (by their total rejection) until they hold 70% of it, the minor cuts dropped — and of those, the levels at half the longest bar's length or less drawn faint, so the long ones stand out → liquidity: volume per unit of price movement at each level — sky-blue bars, longest where a lot of volume traded on narrow bars (absorption: big effort, little result), short where price moved through easily on little volume (a thin book). Each bar's volume is divided by its range in ATR(14), and a level takes the average of the bars that traded through it (weighted by how much of each bar's range covers it, levels touched only by a stray wick or two pulled toward the overall average); bars measured from the profile's 10th-percentile level, since liquidity varies much less between levels than volume does; a sky-blue POC line marks the most liquid level → liquidity vs volume: how the two profiles compare, by each level's rank in each — orange where both are in their top half and agree (heavily traded and heavily defended: the real nodes), faded grey where volume is in its top half and outranks liquidity (big only because price spent many bars there: volume without defense, an ordinary balance area), yellow where liquidity is in its top half and outranks volume (brief but heavy stands, every visit meeting size, that the volume profile undersells), longer = stronger, levels visited by only a bar or two faded → high / low pair (two normal volume profiles in place of the one: from the highest-high candle since the anchor in red, the top one, and from the lowest-low candle in teal, the bottom one, each with its POC line — moving to a new extreme when price makes one; where the volume since the top and since the bottom traded, and how the two close in on each other) → off (removed; the next press starts over)</td></tr>
      <tr><td>Alt+<kbd>,</kbd></td><td>High / low volume profile pair from the candle under the mouse: two <kbd>&lt;</kbd> volume profiles, one from the highest-high candle since then (red, the top one) and one from the lowest-low candle (teal, the bottom one), each with its POC line, moving to a new extreme when price makes one. Press Alt+<kbd>,</kbd> again over the same candle to step both through the <kbd>&lt;</kbd> profile's modes, each drawn in the pair's red and teal: normal → LVN → both (the below-midpoint side drawn fainter instead of indigo) → wick map → rejection vs acceptance → liquidity → liquidity vs volume (the volume-only levels fainter) → off. Shift+<kbd>X</kbd> removes it</td></tr>
      <tr><td>Ctrl+<kbd>,</kbd></td><td>The <kbd>&lt;</kbd> Volume Profile as a heatmap: each price level a band across the whole span (anchor → current bar), its value shown as opacity instead of bar length, faint enough for candles to read through. Same modes, cycled the same way — Ctrl+<kbd>,</kbd> again over its anchor candle: normal (orange, stronger at busier levels; click a band for the value area, as in the σ-space profile: only the bands holding 70% of the volume, grown out from the POC, are kept and the POC's band turns yellow; click again for every band; with profiles overlapping, the one brightest under the cursor is picked) → LVN (indigo, stronger at thinner levels) → both (orange above half the POC's volume, indigo below, stronger the further from that midpoint; click a band to drop the indigo levels and keep only the orange ones, with the POC line — click again for both) → wick map (off-white, stronger where more wick weight) → rejection vs acceptance (off-white, stronger the more rejection-heavy; minor cuts dropped as in the bars) → liquidity (sky blue, stronger the more volume per unit of movement) → liquidity vs volume (orange where both are high and agree, faded grey where volume outranks liquidity, yellow where liquidity outranks volume, stronger the bigger the agreement or the gap) → high / low pair (two normal volume heatmaps in place of the one: from the highest-high candle since the anchor in red, the top one, and from the lowest-low candle in teal, the bottom one — moving to a new extreme when price makes one; where the volume since the top and since the bottom traded, and how the two close in on each other) → off; no POC lines (the bands show the peaks). After <kbd>,</kbd>, across the marked range. Independent of <kbd>&lt;</kbd> and Shift+<kbd>M</kbd>, so they can be layered. Shift+<kbd>X</kbd> removes it</td></tr>
      <tr><td>Click a <kbd>.</kbd> / Shift+<kbd>.</kbd> / Alt+<kbd>.</kbd> anchor candle</td><td>Cycle the base color of that candle, its plain line and its stdev bands: default (yellow candle, amber or orange line) → grey → mid grey → light grey → blue → salmon → pastel green → very faded grey → default. On an Alt+<kbd>.</kbd> fan it colors its first candle and, in the amber coloring, all its lines (its other colorings keep their own colors). Kept through the whole cycle, and remembered: new anchors and fans start in the last color clicked to, also after a reload; if two share a candle, the newest one changes</td></tr>
      <tr><td>Click a <kbd>.</kbd> / Shift+<kbd>.</kbd> line</td><td>Cycle that line's style: plain → slope (teal rising, red falling, grey flat) → reaction (over the last 30 bars: white when price mostly bounced off it, orange when it mostly cut through, faint when it rarely got there) → volume (the market's pulse: thicker when the broad volume level — roughly the last 10 bars against the last 100 — is high; brighter the more the candle's own volume spikes above the 20 before it, from dim orange through full orange to white-hot for the biggest spikes) → plain. Each point uses only the bars up to it. Works on the line alone and with its stdev bands; the σ-space steps keep the style you picked (a click there changes the profile's view instead)</td></tr>
      <tr><td>Shift+click a profile</td><td>Developing view, on / off, for any aVWAP volume profile — a <kbd>.</kbd> / Shift+<kbd>.</kbd> σ-space step (any of them, in whichever click view it's in), a <kbd>&lt;</kbd> profile or a Ctrl+<kbd>,</kbd> heatmap (any mode: normal, LVN, both, wick map, rejection vs acceptance, liquidity, liquidity vs volume): instead of one profile across its whole span, each bar's column shows the profile as it stood at that bar — the same mode, computed from the anchor up to that bar, in the same colors, each column scaled to its own strongest level. A level stays empty until its volume (or wicks, rejection, liquidity…) first shows up, so each band starts where that began, and each column's POC (the mode's own, in its color — yellow for volume) traces how it moved as the profile built. Price profiles keep their final price levels and are drawn as heatmap columns (a <kbd>&lt;</kbd> profile's bars can't show time). It stays on as you change modes or click views (the value area view shows each column's own value area); plain clicks keep working as before. Rejection vs acceptance is drawn differently: each level the full profile shows is one band starting at the bar it became that level (usually the candle whose wick put it there) and running to the current candle, getting brighter each time another wick lands there (by its wick volume so far; acceptance levels by body volume)</td></tr>
      <tr><td>Shift+<kbd>M</kbd></td><td>The <kbd>&lt;</kbd> profile's aVWAPs without the profile: the hovered candle's aVWAP and its other-side aVWAP (anchored at the range's opposite extreme), growing to the current bar, coded by that range's Volume Profile — plus the span's average aVWAP as a dotted orange line (at each bar, the mean of the aVWAPs anchored at every candle from the anchor up to that bar — the Alt+<kbd>.</kbd> fan's average). After <kbd>,</kbd>, across the marked range (lines stop at its end). Shift+<kbd>M</kbd> and <kbd>&lt;</kbd> on the same candle give both together. The mode's peak levels are highlighted on the lines (a line takes the color wherever it crosses that level): the POC yellow, HVN peaks bright orange, LVN troughs electric violet. Press Shift+<kbd>M</kbd> again over its anchor candle to cycle the coding (Shift+<kbd>X</kbd> removes it): normal (orange; thicker and more opaque where more volume traded; every local volume peak highlighted) → LVN (indigo; thicker through thin levels; every trough highlighted) → both (orange above half the POC's volume, indigo below, thicker the stronger the node) → connected: the aVWAP and its other-side aVWAP each start at their anchor candle's wick tip (low for a valley, high for a peak) instead of mid-candle, and are joined at the end bar by a connector coded the same way → wick map (off-white, thicker through levels with more wick weight, pure white through its peaks) → rejection vs acceptance (off-white through levels where price is pushed away more than usual, orange where it holds; thicker the stronger; the strongest pure white / bright orange) → off (removed; the next press starts over)</td></tr>
      <tr><td>Shift+<kbd>X</kbd> &nbsp;or&nbsp; <kbd>Ctrl+Z</kbd></td><td>Undo the most recent in-chart addition — manual aVWAP anchor (bands/profile included), fan, Shift+<kbd>K</kbd> / Shift+<kbd>N</kbd> candle coloring/re-anchor (restores the coloring before it), or Alt+<kbd>H</kbd> density profile (removes the newest) — repeat to keep undoing, in order. While a panel, the help, a focused box, a <kbd>,</kbd> range mark, a measurement or a maximized pane is open they cancel that instead, like Escape</td></tr>

      <tr class="help-section"><td colspan="2">Annotations — fixed range (two candles)</td></tr>
      <tr><td><kbd>,</kbd></td><td>Mark the hovered candle as a range start (cursor turns into a crosshair); hover the far end, then use one of the rows below to finish it — Escape cancels instead</td></tr>
      <tr><td><kbd>,</kbd> then <kbd>.</kbd></td><td>Fixed-range aVWAP between the two marked candles; <kbd>.</kbd> again over its start or end steps it through the stdev bands, the fan by stdev zone, the σ-space volume profile, the σ-space liquidity vs volume, the σ-space wick map, the σ-space rejection vs acceptance, then removes it</td></tr>
      <tr><td><kbd>,</kbd> then Shift+<kbd>.</kbd></td><td>Average aVWAP across the marked range (aVWAPs from every candle from its start), stopping at its end; Shift+<kbd>.</kbd> again over its start or end steps it through its stdev bands, the fan by stdev zone, the σ-space volume profile, the σ-space liquidity vs volume, the σ-space wick map, the σ-space rejection vs acceptance, then removes it</td></tr>
      <tr><td><kbd>,</kbd> then Alt+<kbd>.</kbd></td><td>aVWAP fan across the marked range, each line stopping at the range's end</td></tr>
      <tr><td><kbd>,</kbd> then Ctrl+<kbd>.</kbd></td><td>Ranked aVWAP fan across the marked range (scored within the range), each line stopping at its end</td></tr>
      <tr><td><kbd>,</kbd> then Shift+<kbd>K</kbd></td><td>Candle coloring over the marked range only: each mode is computed from that range alone (σ from an aVWAP anchored at its start and ending at its end, relative volume vs the range's average, the HVN / LVN split from the range's own Volume Profile); candles outside it stay standard. Starts at σ; Shift+<kbd>K</kbd> with the mouse inside the range (or off the chart) keeps cycling it, over a candle outside it re-anchors there without a range</td></tr>
      <tr><td><kbd>,</kbd> then <kbd>,</kbd>, same candle</td><td>Volume Profile at that candle, growing to "now" — the same as <kbd>&lt;</kbd>; over an existing one it cycles its mode</td></tr>
      <tr><td><kbd>,</kbd> then <kbd>,</kbd> (or <kbd>&lt;</kbd>), different candle</td><td>Fixed-range Volume Profile between the two candles; <kbd>&lt;</kbd> again over either end cycles its mode</td></tr>
      <tr><td><kbd>,</kbd> then Shift+<kbd>M</kbd></td><td>The profile-coded aVWAPs across the marked range, stopping at its end; Shift+<kbd>M</kbd> again over either end cycles the coding. The other-side aVWAP starts from the range's opposite extreme: its lowest low when the anchor is a peak, its highest high when it's a valley — judged by the bars after the anchor, so a gap-up candle that price then holds above counts as a valley</td></tr>

      <tr class="help-section"><td colspan="2">Measurement</td></tr>
      <tr><td>Alt+Click &nbsp;or&nbsp; Alt+Space</td><td>Lock a measurement start point (Alt+Space uses the last mouse position over the chart); move the cursor to explore $ / % change live; repeat either, or press Escape, to dismiss</td></tr>
      <tr><td><kbd>Escape</kbd></td><td>Cancel a pending <kbd>,</kbd> range-start mark, or dismiss an active measurement</td></tr>

      <tr class="help-section"><td colspan="2">Oscillator Panes</td></tr>
      <tr><td>&#x2922; next to a pane's name</td><td>Maximize that pane to the whole chart area; click it again (&#x2921;) to restore</td></tr>
      <tr><td>&#x2715; at a pane's top right</td><td>Close that pane — bring it back by re-ticking it in the show/hide indicators panel (&#9776;)</td></tr>
      <tr><td><kbd>Escape</kbd></td><td>Restore a maximized pane. In fullscreen mode (<kbd>F</kbd>) the first press only restores the pane — press again (or hold) to leave fullscreen</td></tr>

      <tr class="help-section"><td colspan="2">Ticker Navigation</td></tr>
      <tr><td>Shift+<kbd>L</kbd> &nbsp;or&nbsp; &#9734; button</td><td>Flag / unflag the current ticker; &#9873; button opens the flagged-ticker panel (click a row to jump, &#10005; to unflag)</td></tr>
      <tr><td>Alt+<kbd>L</kbd></td><td>Toggle ticker cycling (<kbd>=</kbd> / <kbd>-</kbd>, prev/next buttons) to the flagged tickers only; toggle again to return to the previous list</td></tr>
      <tr><td><kbd>=</kbd> / <kbd>-</kbd></td><td>Previous / next ticker</td></tr>
      <tr><td><kbd>_</kbd> / <kbd>+</kbd></td><td>Previous / next ticker list</td></tr>
      <tr><td><kbd>[</kbd> / <kbd>]</kbd></td><td>Previous / next timeframe</td></tr>
      <tr><td><kbd>;</kbd> / <kbd>'</kbd></td><td>Previous / next indicator config (also clears the selected scan result, since it may no longer apply)</td></tr>
      <tr><td><kbd>{</kbd> / <kbd>}</kbd></td><td>Previous / next scan result</td></tr>
      <tr><td><kbd>Shift+↑</kbd> / <kbd>Shift+↓</kbd></td><td>Increase / decrease min bars filter by 100</td></tr>
      <tr><td>Any lowercase letter</td><td>Focus ticker search input</td></tr>

      <tr class="help-section"><td colspan="2">Jump Inputs</td></tr>
      <tr><td>Any digit key</td><td>Focus bar # input</td></tr>
      <tr><td>Bar # / Date input</td><td>Type value then Enter to jump</td></tr>

      <tr class="help-section"><td colspan="2">Load Position</td></tr>
      <tr><td><kbd>\\</kbd></td><td>Cycle the rule for where a ticker opens when loaded: start (first bar) → end (last bar) → bar (a specific bar #) → date (a specific date) → range (a start through an end bar/date) → recent (a number of bars back from the end)</td></tr>
      <tr><td><kbd>Enter</kbd></td><td>Focus the value field (bar / date / range / recent modes)</td></tr>

      <tr class="help-section"><td colspan="2">View</td></tr>
      <tr><td><kbd>F</kbd></td><td>Toggle fullscreen</td></tr>
      ${_GLOBAL_ROWS}
    </tbody></table>
    <div class="help-summary">The chart page displays price action with indicator overlays in a bar-by-bar replay format. Navigate your ticker list, switch timeframes and indicator configs, and step through history manually or at a set playback speed. Scanner results can be loaded to review matched tickers in sequence.</div>`,
  },
];

let _overlay = null;
let _body    = null;
let _activeIdx = 0;
let _btnHelp   = null;

function _createOverlay() {
  if (_overlay) return;

  const tabsHtml = _PAGES.map(p =>
    `<button class="help-tab" data-page="${p.id}">${p.label}</button>`
  ).join('');

  const el = document.createElement('div');
  el.id = 'help-overlay';
  el.innerHTML = `
    <div id="help-panel">
      <div id="help-header">
        <div id="help-tabs">${tabsHtml}</div>
        <span id="help-nav-hint"><kbd>-</kbd> / <kbd>=</kbd></span>
        <button id="help-close" title="Close (Escape)">&#x2715;</button>
      </div>
      <div id="help-body"></div>
    </div>`;
  document.body.appendChild(el);

  _overlay = el;
  _body    = el.querySelector('#help-body');

  el.addEventListener('click', (e) => { if (e.target === el) _hide(); });
  el.querySelector('#help-close').addEventListener('click', _hide);
  el.querySelectorAll('.help-tab').forEach((tab, i) => {
    tab.addEventListener('click', () => _switchTab(i));
  });
}

function _switchTab(idx) {
  _activeIdx = (idx + _PAGES.length) % _PAGES.length;
  // Attribution sits at the end of the scrolling content, under the page's
  // own text — not a fixed footer that stays visible while scrolling.
  _body.innerHTML = _PAGES[_activeIdx].html + `<div id="help-footer">${_ATTRIBUTION}</div>`;
  _overlay.querySelectorAll('.help-tab').forEach((t, i) => {
    t.classList.toggle('active', i === _activeIdx);
  });
}

function _show(startIdx) {
  _overlay.classList.add('visible');
  _btnHelp?.classList.add('active');
  _switchTab(startIdx ?? _activeIdx);
}

function _hide() {
  _overlay.classList.remove('visible');
  _btnHelp?.classList.remove('active');
}

function _toggle(startIdx) {
  if (_overlay.classList.contains('visible')) _hide();
  else _show(startIdx);
}

// Alternate cancel keys: Ctrl+Z and Shift+X act as Escape on every page —
// Escape itself also leaves fullscreen and is grabbed by the browser in
// other ways, these never are. The press is swallowed and a synthetic
// Escape keydown is sent to the focused element instead, so every page's
// own Escape handling runs unchanged. In a text box Shift+X keeps typing an
// X unless the box is marked data-x-cancels (the ticker boxes — tickers
// are uppercased anyway). A page that binds the keys itself (the chart's
// undo) calls claimCancelKeys(check): they then cancel only when something
// is open or focused, or check() says something is pending, and otherwise
// pass through to the page.
const _cancelChecks = [];
let _cancelKeysClaimed = false;
export function claimCancelKeys(check) { _cancelKeysClaimed = true; if (check) _cancelChecks.push(check); }

function _isCancelKey(e) {
  if (e.altKey) return false;
  if (e.key === 'X' && !e.ctrlKey && !e.metaKey) return true;
  return (e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z';
}

function _wireCancelKeys() {
  window.addEventListener('keydown', (e) => {
    if (!_isCancelKey(e)) return;
    const el = document.activeElement;
    const field = el && el !== document.body && el.matches('input, select, textarea, [contenteditable]');
    const text = field && (el.matches('textarea, [contenteditable]')
      || (el.tagName === 'INPUT' && !['checkbox', 'radio', 'button', 'submit', 'range', 'color', 'file'].includes(el.type)));
    if (text && e.key === 'X' && !el.hasAttribute('data-x-cancels')) return;   // typing an X
    const pending = field || isHelpVisible() || !!document.querySelector('[id$="-panel"].open')
      || _cancelChecks.some(f => f());
    if (_cancelKeysClaimed && !pending) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    (el || document.body).dispatchEvent(new KeyboardEvent('keydown',
      { key: 'Escape', code: 'Escape', bubbles: true, cancelable: true }));
  }, true);
}

export function initHelp(currentPage) {
  _createOverlay();
  _wireCancelKeys();

  const pageIdx = _PAGES.findIndex(p => p.id === currentPage);
  if (pageIdx >= 0) _activeIdx = pageIdx;

  _btnHelp = document.querySelector('.btn-help-nav');
  _btnHelp?.addEventListener('click', () => _toggle());

  document.addEventListener('keydown', (e) => {
    if (_overlay.classList.contains('visible')) {
      if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); e.stopPropagation(); _hide(); return; }
      if (e.key === 'ArrowLeft'  || e.key === '[' || e.key === '=') { e.preventDefault(); e.stopPropagation(); _switchTab(_activeIdx - 1); return; }
      if (e.key === 'ArrowRight' || e.key === ']' || e.key === '-') { e.preventDefault(); e.stopPropagation(); _switchTab(_activeIdx + 1); return; }
      e.stopPropagation(); // swallow all other keys while panel is open
      return;
    }
    if (e.key === '?') { e.preventDefault(); e.stopPropagation(); _toggle(); return; }
  }, true); // capture phase — runs before page-specific bubble handlers
}

// Allow external callers (browse.js) to toggle programmatically
export function toggleHelp(force) {
  if (!_overlay) return;
  if (force === false) _hide();
  else if (force === true) _show();
  else _toggle();
}
export function isHelpVisible() {
  return _overlay?.classList.contains('visible') ?? false;
}
