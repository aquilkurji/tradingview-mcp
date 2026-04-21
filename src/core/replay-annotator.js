/**
 * Wildcard #7: Replay + AI Annotation + Trade Chat — annotates the chart during replay
 * with entry/exit signals, key levels, and reasoning. Records a trade journal that can
 * be queried conversationally after the session.
 *
 * The journal records every action, observation, and annotation with context so the
 * user can chat about any trade: "Why did you buy at bar 42?" → agent looks up journal.
 */
import { evaluate, getChartApi, KNOWN_PATHS } from '../connection.js';
import * as replay from './replay.js';
import * as data from './data.js';
import * as drawing from './drawing.js';
import { captureScreenshot } from './capture.js';
import { detectRegime } from './regime-detector.js';

const BARS_PATH = KNOWN_PATHS.mainSeriesBars;
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const JOURNAL_DIR = join(__dirname, '..', '..', 'journals');

let activeJournal = null;

function ensureJournalDir() {
  if (!existsSync(JOURNAL_DIR)) mkdirSync(JOURNAL_DIR, { recursive: true });
}

function getJournalPath(id) {
  return join(JOURNAL_DIR, `${id}.json`);
}

/** Start an annotated replay session — enters replay mode and initializes the trade journal. */
export async function startAnnotatedReplay({ date, symbol, strategy_description }) {
  const replayResult = await replay.start({ date });

  const journalId = `journal_${Date.now()}`;
  const quote = await data.getQuote().catch(() => null);
  const ohlcv = await data.getOhlcv({ count: 20, summary: true }).catch(() => null);

  let regime = null;
  try { regime = await detectRegime({ lookback: 30 }); } catch {}

  activeJournal = {
    id: journalId,
    created: new Date().toISOString(),
    symbol: quote?.symbol || symbol || 'unknown',
    start_date: date || 'first_available',
    strategy_description: strategy_description || null,
    initial_regime: regime ? { classification: regime.classification, confidence: regime.confidence } : null,
    initial_price: quote?.last || quote?.close || null,
    entries: [],
    trades: [],
    annotations: [],
    observations: [],
    summary: null,
  };

  addJournalEntry('session_start', {
    message: `Annotated replay started at ${date || 'first available date'}`,
    price: activeJournal.initial_price,
    regime: activeJournal.initial_regime,
    ohlcv_summary: ohlcv,
  });

  ensureJournalDir();
  saveJournal();

  return {
    success: true,
    journal_id: journalId,
    replay: replayResult,
    regime: activeJournal.initial_regime,
    message: 'Annotated replay started. Use replay_annotate_step to advance with analysis, replay_annotate_trade to execute trades with reasoning.',
  };
}

/** Advance one bar and annotate the chart with observations. */
export async function annotateStep({ observation, draw_levels }) {
  if (!activeJournal) throw new Error('No active annotated replay. Use replay_annotate_start first.');

  const stepResult = await replay.step();
  const quote = await data.getQuote().catch(() => null);
  const price = quote?.last || quote?.close;

  // Gather context
  let values = {};
  try {
    const studyData = await data.getStudyValues();
    for (const s of (studyData.studies || [])) {
      values[s.name] = s.values;
    }
  } catch {}

  // Get Pine levels if available
  let levels = [];
  try {
    const lineData = await data.getPineLines();
    levels = (lineData.studies || []).flatMap(s => (s.horizontal_levels || []).map(l => ({ price: l, source: s.name })));
  } catch {}

  // Draw levels on chart if requested
  const drawnAnnotations = [];
  if (draw_levels && levels.length > 0) {
    for (const level of levels.slice(0, 5)) {
      try {
        const barTime = await evaluate(`
          (function() {
            var bars = ${BARS_PATH};
            return bars.valueAt(bars.lastIndex())[0];
          })()
        `).catch(() => Math.floor(Date.now() / 1000));

        await drawing.drawShape({
          shape: 'horizontal_line',
          point: { time: barTime, price: level.price },
          overrides: { linecolor: '#FFD700', linewidth: 1, linestyle: 2 },
        });
        drawnAnnotations.push({ type: 'level', price: level.price, source: level.source });
      } catch {}
    }
  }

  const entry = addJournalEntry('step', {
    message: observation || 'Bar advanced',
    price,
    indicator_values: values,
    nearby_levels: levels.slice(0, 10),
    annotations_drawn: drawnAnnotations,
    current_date: stepResult.current_date,
  });

  saveJournal();

  return {
    success: true,
    step: stepResult,
    bar_number: activeJournal.entries.length,
    price,
    observation: observation || null,
    annotations_drawn: drawnAnnotations.length,
    levels_nearby: levels.slice(0, 5),
  };
}

/** Execute a trade with reasoning — annotates the chart with entry/exit markers and records rationale. */
export async function annotateTrade({ action, reasoning, confidence, setup_type }) {
  if (!activeJournal) throw new Error('No active annotated replay. Use replay_annotate_start first.');

  const quote = await data.getQuote().catch(() => null);
  const price = quote?.last || quote?.close;

  // Execute the trade
  const tradeResult = await replay.trade({ action });

  // Get current bar time for annotation placement
  const barTime = await evaluate(`
    (function() {
      try {
        var bars = window.TradingViewApi._activeChartWidgetWV.value()._chartWidget.model().mainSeries().bars();
        return bars.valueAt(bars.lastIndex())[0];
      } catch(e) { return ${Math.floor(Date.now() / 1000)}; }
    })()
  `);

  // Draw entry/exit annotation on chart
  const colors = { buy: '#00E676', sell: '#FF1744', close: '#FFD740' };
  const symbols = { buy: '▲ BUY', sell: '▼ SELL', close: '■ CLOSE' };
  const color = colors[action] || '#FFFFFF';
  const label = symbols[action] || action.toUpperCase();

  try {
    await drawing.drawShape({
      shape: 'text',
      point: { time: barTime, price },
      text: `${label} @ ${price}`,
      overrides: { color, fontsize: 10, bold: true },
    });
  } catch {}

  // Take screenshot for the journal
  const screenshot = await captureScreenshot({
    region: 'chart',
    filename: `trade_${action}_${activeJournal.trades.length + 1}`,
  }).catch(() => null);

  // Get regime context at time of trade
  let regime = null;
  try { regime = await detectRegime({ lookback: 20 }); } catch {}

  // Gather indicator values at trade time
  let indicators = {};
  try {
    const studyData = await data.getStudyValues();
    for (const s of (studyData.studies || [])) {
      indicators[s.name] = s.values;
    }
  } catch {}

  const trade = {
    trade_number: activeJournal.trades.length + 1,
    action,
    price,
    time: barTime,
    bar_number: activeJournal.entries.length,
    reasoning: reasoning || 'No reasoning provided',
    confidence: confidence || null,
    setup_type: setup_type || null,
    regime_at_entry: regime ? { classification: regime.classification, confidence: regime.confidence } : null,
    indicators_at_entry: indicators,
    position_after: tradeResult.position,
    realized_pnl: tradeResult.realized_pnl,
    screenshot: screenshot?.path || null,
    timestamp: new Date().toISOString(),
  };

  activeJournal.trades.push(trade);

  addJournalEntry('trade', {
    message: `${label} @ ${price} — ${reasoning || 'no reason given'}`,
    ...trade,
  });

  saveJournal();

  return {
    success: true,
    trade,
    journal_id: activeJournal.id,
    total_trades: activeJournal.trades.length,
  };
}

/** Add an observation without advancing bars — for noting patterns, levels, or market structure. */
export async function addObservation({ observation, category, importance }) {
  if (!activeJournal) throw new Error('No active annotated replay. Use replay_annotate_start first.');

  const quote = await data.getQuote().catch(() => null);
  const price = quote?.last || quote?.close;

  const obs = {
    observation,
    category: category || 'general',
    importance: importance || 'medium',
    price,
    bar_number: activeJournal.entries.length,
    timestamp: new Date().toISOString(),
  };

  activeJournal.observations.push(obs);
  addJournalEntry('observation', { message: observation, ...obs });
  saveJournal();

  return { success: true, observation: obs, total_observations: activeJournal.observations.length };
}

/** Stop the annotated replay and generate a session summary. */
export async function stopAnnotatedReplay() {
  if (!activeJournal) throw new Error('No active annotated replay.');

  const replayStop = await replay.stop();
  const screenshot = await captureScreenshot({ region: 'chart', filename: `session_final_${activeJournal.id}` }).catch(() => null);

  // Generate summary
  const trades = activeJournal.trades;
  const wins = trades.filter(t => t.realized_pnl > 0).length;
  const losses = trades.filter(t => t.realized_pnl < 0).length;
  const totalPnl = trades.reduce((sum, t) => sum + (t.realized_pnl || 0), 0);

  activeJournal.summary = {
    total_bars_reviewed: activeJournal.entries.length,
    total_trades: trades.length,
    wins,
    losses,
    win_rate: trades.length > 0 ? Math.round((wins / trades.length) * 100) : 0,
    total_pnl: totalPnl,
    total_observations: activeJournal.observations.length,
    total_annotations: activeJournal.annotations.length,
    final_screenshot: screenshot?.path || null,
    ended: new Date().toISOString(),
  };

  addJournalEntry('session_end', { message: 'Annotated replay ended', summary: activeJournal.summary });
  saveJournal();

  const result = {
    success: true,
    journal_id: activeJournal.id,
    journal_path: getJournalPath(activeJournal.id),
    summary: activeJournal.summary,
    replay: replayStop,
  };

  activeJournal = null;
  return result;
}

/** Query the trade journal — look up specific trades, observations, or patterns for conversational review. */
export async function queryJournal({ journal_id, query_type, trade_number, bar_range, keyword }) {
  const jid = journal_id || activeJournal?.id;
  if (!jid) throw new Error('No journal ID provided and no active session. Specify journal_id.');

  let journal;
  if (activeJournal && activeJournal.id === jid) {
    journal = activeJournal;
  } else {
    const path = getJournalPath(jid);
    if (!existsSync(path)) throw new Error(`Journal not found: ${jid}`);
    journal = JSON.parse(readFileSync(path, 'utf8'));
  }

  switch (query_type) {
    case 'trade': {
      if (trade_number) {
        const trade = journal.trades.find(t => t.trade_number === trade_number);
        if (!trade) throw new Error(`Trade #${trade_number} not found. Total trades: ${journal.trades.length}`);
        // Get context: entries around this trade's bar number
        const context = journal.entries
          .filter(e => Math.abs(e.bar_number - trade.bar_number) <= 3)
          .map(e => ({ bar: e.bar_number, type: e.type, message: e.data?.message }));
        return { success: true, trade, surrounding_context: context };
      }
      return { success: true, trades: journal.trades, count: journal.trades.length };
    }

    case 'bar_range': {
      const [start, end] = (bar_range || '0-999999').split('-').map(Number);
      const entries = journal.entries.filter(e => e.bar_number >= start && e.bar_number <= end);
      return { success: true, bar_range: { start, end }, entries, count: entries.length };
    }

    case 'observations': {
      let obs = journal.observations;
      if (keyword) obs = obs.filter(o => o.observation.toLowerCase().includes(keyword.toLowerCase()));
      return { success: true, observations: obs, count: obs.length };
    }

    case 'search': {
      if (!keyword) throw new Error('keyword required for search query');
      const kw = keyword.toLowerCase();
      const matches = journal.entries.filter(e =>
        (e.data?.message || '').toLowerCase().includes(kw) ||
        (e.data?.reasoning || '').toLowerCase().includes(kw)
      );
      return { success: true, keyword, matches: matches.slice(0, 20), total_matches: matches.length };
    }

    case 'summary':
      return { success: true, summary: journal.summary, trades: journal.trades.length, observations: journal.observations.length };

    case 'reasoning': {
      // Get all trade reasoning for review
      const reasoning = journal.trades.map(t => ({
        trade_number: t.trade_number,
        action: t.action,
        price: t.price,
        reasoning: t.reasoning,
        confidence: t.confidence,
        setup_type: t.setup_type,
        regime: t.regime_at_entry?.classification,
        pnl: t.realized_pnl,
      }));
      return { success: true, trade_reasoning: reasoning };
    }

    case 'list_journals': {
      ensureJournalDir();
      const { readdirSync } = await import('fs');
      const files = readdirSync(JOURNAL_DIR).filter(f => f.endsWith('.json'));
      const journals = files.map(f => {
        try {
          const j = JSON.parse(readFileSync(join(JOURNAL_DIR, f), 'utf8'));
          return { id: j.id, symbol: j.symbol, date: j.start_date, trades: j.trades?.length || 0, created: j.created };
        } catch { return { id: f.replace('.json', ''), error: 'parse_failed' }; }
      });
      return { success: true, journals, count: journals.length };
    }

    default:
      return {
        success: false,
        error: `Unknown query_type: ${query_type}. Use: trade, bar_range, observations, search, summary, reasoning, list_journals`,
      };
  }
}

// --- Internal helpers ---

function addJournalEntry(type, entryData) {
  const entry = {
    bar_number: activeJournal.entries.length,
    type,
    timestamp: new Date().toISOString(),
    data: entryData,
  };
  activeJournal.entries.push(entry);
  return entry;
}

function saveJournal() {
  if (!activeJournal) return;
  ensureJournalDir();
  writeFileSync(getJournalPath(activeJournal.id), JSON.stringify(activeJournal, null, 2));
}
