import asyncio
from pathlib import Path
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.responses import FileResponse
from fastapi.middleware.cors import CORSMiddleware
from starlette.middleware.base import BaseHTTPMiddleware
import json

from backend.routers.data import router as data_router
from backend.routers.fetch import router as fetch_router
from backend.routers.indicators_router import router as indicators_router
from backend.routers.jobs import router as jobs_router
from backend.routers.ind_configs import router as ind_configs_router
from backend.routers.scanner import router as scanner_router
from backend.routers.pipeline import router as pipeline_router
from backend.routers.ticker_configs import router as ticker_configs_router
from backend.routers.flags import router as flags_router
from backend.core import database as db
from backend.core.scheduler import scheduler_loop
from backend.core.globals import TIMEFRAME_ALIASES
from backend.core.col_styles import col_styles_for_columns
from backend.core.indicator_groups import columns_by_indicator, segment_indicators
from backend.core.osc_panes import panes_for_columns, knots_panes, everex_panes
from backend.core.replay_events import extract_events
from backend.indicators.indicators import load_config_from_db

FRONTEND_DIR = Path(__file__).parent.parent / "frontend"

app = FastAPI(title="Tiingo Screener")

class NoCacheMiddleware(BaseHTTPMiddleware):
    async def dispatch(self, request, call_next):
        response = await call_next(request)
        if request.url.path.startswith("/static/"):
            response.headers["Cache-Control"] = "no-store"
        return response

@app.on_event("startup")
def startup():
    db.init_db()

@app.on_event("startup")
async def start_scheduler():
    asyncio.create_task(scheduler_loop())

app.add_middleware(NoCacheMiddleware)
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)
app.include_router(data_router)
app.include_router(fetch_router)
app.include_router(indicators_router)
app.include_router(jobs_router)
app.include_router(ind_configs_router)
app.include_router(scanner_router)
app.include_router(pipeline_router)
app.include_router(ticker_configs_router)
app.include_router(flags_router)


# ---------------------------------------------------------------------------
# Replay WebSocket
# ---------------------------------------------------------------------------

@app.websocket("/ws/replay/{ticker}/{timeframe}/{ind_conf}")
async def ws_replay(websocket: WebSocket, ticker: str, timeframe: str, ind_conf: int, win: str = ''):
    """
    Stream indicator data bar-by-bar for the replay view.

    Protocol:
      Server → client on connect:  {"type": "meta", "total": N, "columns": [...]}
      Client → server:             {"bar": N}   or   {"action": "ping"}
      Server → client per request: {"type": "bar", "index": N, "data": {...}}
      Server → client on error:    {"type": "error", "detail": "..."}
    """
    await websocket.accept()

    tf = TIMEFRAME_ALIASES.get(timeframe.lower())
    if tf is None:
        await websocket.send_text(json.dumps({"type": "error", "detail": f"Unknown timeframe '{timeframe}'"}))
        await websocket.close()
        return

    # win: a dataset's bar window (?win=last:300) — that window's results.
    df = db.load_indicators(ticker.upper(), tf, ind_conf, win=win)
    if df is None:
        # Fall back to raw OHLCV if no indicators computed yet
        df = db.load_ohlcv(ticker.upper(), tf)
    if df is None:
        await websocket.send_text(json.dumps({"type": "error", "detail": f"{ticker} {tf} not found"}))
        await websocket.close()
        return

    df['Date'] = df['Date'].astype(str)
    # pandas to_json so NaN → null (json.dumps would produce invalid bare NaN)
    import json as _json
    records = _json.loads(df.to_json(orient='records'))
    columns = list(df.columns)
    styles  = col_styles_for_columns(columns)

    indicator_list, ind_params = load_config_from_db(ind_conf, tf)
    indicator_columns = columns_by_indicator(indicator_list, columns, ind_params)
    # Oscillator panes (oscillators indicator) — layout per pane, see osc_panes.py.
    # Oscillator panes — the oscillators indicator's, then the divergence
    # indicator's own (its show_oscillator_panes). Layouts per osc_panes.py.
    params_ = ind_params or {}
    panes = []
    if 'oscillators' in (indicator_list or []):
        panes += panes_for_columns(columns, params_.get('oscillators', {}), 'oscillators')
    if 'divergence' in (indicator_list or []) and params_.get('divergence', {}).get('show_oscillator_panes'):
        panes += panes_for_columns(columns, params_['divergence'], 'divergence')
    if 'aVWAP_knots' in (indicator_list or []):
        panes += knots_panes(columns, params_.get('aVWAP_knots', {}))
    if 'everex' in (indicator_list or []):
        panes += everex_panes(columns, params_.get('everex', {}))
    seg_indicators = segment_indicators(indicator_columns)

    await websocket.send_text(json.dumps({
        "type": "meta",
        "ticker": ticker.upper(),
        "timeframe": tf,
        "ind_conf": ind_conf,
        "win": win,
        "total": len(records),
        "columns": columns,
        "styles": styles,
        "indicator_columns": indicator_columns,
        "segment_indicators": seg_indicators,
        "panes": panes,
    }))

    # Send all bars up-front so the client can load them in one shot
    await websocket.send_text(json.dumps({
        "type": "bars",
        "data": records,
    }))

    # Send dynamic replay events (peak/valley bars, QQEMOD anchor commitments)
    try:
        events = extract_events(df, ind_params or {})
        await websocket.send_text(json.dumps(events))
    except Exception:
        pass   # replay events are optional; chart still works without them

    try:
        while True:
            raw = await websocket.receive_text()
            msg = json.loads(raw)
            if msg.get("action") == "ping":
                await websocket.send_text(json.dumps({"type": "pong"}))
    except WebSocketDisconnect:
        pass


# ---------------------------------------------------------------------------
# Serve frontend
# ---------------------------------------------------------------------------

app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

@app.get("/")
def index():
    return FileResponse(str(FRONTEND_DIR / "index.html"))

@app.get("/dashboard")
def dashboard():
    return FileResponse(str(FRONTEND_DIR / "dashboard.html"))

@app.get("/fetch")
def fetch_page():
    return FileResponse(str(FRONTEND_DIR / "fetch.html"))

@app.get("/indicators")
def indicators_page():
    return FileResponse(str(FRONTEND_DIR / "indicators.html"))

@app.get("/scanner")
def scanner_page():
    return FileResponse(str(FRONTEND_DIR / "scanner.html"))

@app.get("/pipeline")
def pipeline_page():
    return FileResponse(str(FRONTEND_DIR / "pipeline.html"))
