/**
 * MCP tool wrappers for all Wildcard features — natural language commands, chart diffing,
 * hot reload, voice commands, strategy DNA, market regime detection, replay annotation + trade chat,
 * and usage analytics.
 */
import { z } from 'zod';
import { jsonResult } from './_format.js';
import * as nl from '../core/natural-language.js';
import * as chartDiff from '../core/chart-diff.js';
import * as dna from '../core/strategy-dna.js';
import * as regime from '../core/regime-detector.js';
import * as annotator from '../core/replay-annotator.js';
import * as analytics from '../core/analytics.js';
import * as hotReload from '../core/hot-reload.js';
import * as voice from '../core/voice-command.js';

export function registerWildcardTools(server) {

  // ── Wildcard #1: Natural Language Chart Commands ──

  server.tool('chart_do', 'Execute a natural language chart command (e.g., "switch to ES1! 5min heikinashi with RSI and MACD")', {
    command: z.string().describe('Natural language command, e.g., "show me NQ daily", "add bollinger bands", "zoom to last week"'),
  }, async ({ command }) => {
    try { return jsonResult(await nl.execute({ command })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  // ── Wildcard #2: Chart Diffing ──

  server.tool('chart_diff_snapshot', 'Take a "before" snapshot of the chart state for later comparison', {}, async () => {
    try { return jsonResult(await chartDiff.snapshotBefore()); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('chart_diff_compare', 'Compare current chart state against a saved snapshot to see what changed', {
    snapshot: z.any().describe('The snapshot object returned by chart_diff_snapshot'),
  }, async ({ snapshot }) => {
    try { return jsonResult(await chartDiff.diffFromSnapshot({ snapshot })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  // ── Wildcard #3: Pine Script Hot Reload ──

  server.tool('hot_reload_start', 'Start watching a Pine file for changes — auto-compiles on save (like HMR for strategies)', {
    file_path: z.string().optional().describe('Path to .pine file to watch (default: scripts/current.pine)'),
    compile_mode: z.enum(['smart', 'basic']).optional().describe('Compile mode: smart (auto-detect button) or basic (default: smart)'),
  }, async ({ file_path, compile_mode }) => {
    try { return jsonResult(await hotReload.startHotReload({ file_path, compile_mode })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('hot_reload_stop', 'Stop the Pine file watcher', {}, async () => {
    try { return jsonResult(hotReload.stopHotReload()); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('hot_reload_status', 'Check if hot reload is active', {}, async () => {
    return jsonResult(hotReload.hotReloadStatus());
  });

  // ── Wildcard #4: Voice-to-Chart Pipeline ──

  server.tool('voice_command', 'Process a voice transcription into chart commands (for hands-free trading via external STT)', {
    transcript: z.string().describe('Transcribed speech text from any STT service (Whisper, etc.)'),
    replay_active: z.boolean().optional().describe('Set true if replay mode is active — enables trade action phrases (buy, sell, close)'),
  }, async ({ transcript, replay_active }) => {
    try { return jsonResult(await voice.processVoiceCommand({ transcript, context: { replay_active } })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('voice_commands_list', 'List all recognized voice commands and their mappings', {}, async () => {
    return jsonResult(voice.getVoiceCommands());
  });

  // ── Wildcard #5: Strategy DNA Fingerprinting ──

  server.tool('strategy_dna_generate', 'Generate a compact DNA fingerprint for a trading strategy (e.g., MR-VWAP+RSI-RTH-ES-5m-SL20)', {
    type: z.string().describe('Strategy type: mean_reversion, momentum, breakout, trend_following, scalping, swing, gap, range, hybrid'),
    indicators: z.array(z.string()).optional().describe('Primary indicators used (e.g., ["vwap", "rsi", "ema"])'),
    session: z.string().optional().describe('Trading session: rth, eth, globex, london, asian, ny, all'),
    symbol: z.string().optional().describe('Target symbol (e.g., "ES1!")'),
    timeframe: z.string().optional().describe('Timeframe (e.g., "5m", "15m", "D")'),
    stop_loss: z.coerce.number().optional().describe('Stop loss in ticks/points'),
    take_profit: z.coerce.number().optional().describe('Take profit in ticks/points'),
    params: z.record(z.any()).optional().describe('Key strategy parameters as {name: value}'),
  }, async (args) => {
    try {
      const result = dna.generateDNA(args);
      return jsonResult({ success: true, dna: result, parsed: dna.parseDNA(result) });
    } catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('strategy_dna_compare', 'Compare two strategy DNA strings for similarity (0.0 = unrelated, 1.0 = identical)', {
    dna1: z.string().describe('First DNA string'),
    dna2: z.string().describe('Second DNA string'),
  }, async ({ dna1, dna2 }) => {
    try {
      const score = dna.similarity(dna1, dna2);
      return jsonResult({ success: true, dna1, dna2, similarity: score, parsed_1: dna.parseDNA(dna1), parsed_2: dna.parseDNA(dna2) });
    } catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('strategy_dna_lineage', 'Build a family tree from strategies with parent DNA references', {
    strategies: z.array(z.object({
      dna: z.string(), generation: z.number().optional(), parent_dna: z.string().optional(), score: z.number().optional(),
    })).describe('Array of {dna, generation?, parent_dna?, score?}'),
  }, async ({ strategies }) => {
    try { return jsonResult(dna.buildLineage(strategies)); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  // ── Wildcard #6: Market Regime Detector ──

  server.tool('market_regime_detect', 'Analyze current chart to classify market regime: trending_up/down, range_bound, volatile, quiet, transitional', {
    lookback: z.coerce.number().optional().describe('Number of bars to analyze (default: 50, min: 10)'),
  }, async ({ lookback }) => {
    try { return jsonResult(await regime.detectRegime({ lookback })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  // ── Wildcard #7: Replay + AI Annotation + Trade Chat ──

  server.tool('replay_annotate_start', 'Start an annotated replay session with AI trade journal', {
    date: z.string().optional().describe('Start date (YYYY-MM-DD)'),
    symbol: z.string().optional().describe('Symbol being replayed'),
    strategy_description: z.string().optional().describe('Brief description of the strategy being tested'),
  }, async ({ date, symbol, strategy_description }) => {
    try { return jsonResult(await annotator.startAnnotatedReplay({ date, symbol, strategy_description })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('replay_annotate_step', 'Advance one bar in annotated replay with optional observation and level drawing', {
    observation: z.string().optional().describe('Your observation about this bar (e.g., "Price rejected at VWAP", "Volume spike on breakout")'),
    draw_levels: z.boolean().optional().describe('Auto-draw Pine indicator levels on chart (default: false)'),
  }, async ({ observation, draw_levels }) => {
    try { return jsonResult(await annotator.annotateStep({ observation, draw_levels })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('replay_annotate_trade', 'Execute a trade in annotated replay with reasoning — draws entry/exit markers and records to journal', {
    action: z.string().describe('Trade action: buy, sell, or close'),
    reasoning: z.string().describe('Why you are taking this trade (e.g., "RSI oversold at VWAP support, expecting bounce")'),
    confidence: z.enum(['high', 'medium', 'low']).optional().describe('Confidence level in this trade'),
    setup_type: z.string().optional().describe('Setup classification (e.g., "VWAP bounce", "breakout", "fade")'),
  }, async ({ action, reasoning, confidence, setup_type }) => {
    try { return jsonResult(await annotator.annotateTrade({ action, reasoning, confidence, setup_type })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('replay_annotate_observe', 'Add an observation to the journal without advancing bars', {
    observation: z.string().describe('What you observe (e.g., "Market structure shift — lower high formed")'),
    category: z.string().optional().describe('Category: pattern, level, structure, volume, indicator, sentiment, general'),
    importance: z.enum(['high', 'medium', 'low']).optional().describe('How significant is this observation'),
  }, async ({ observation, category, importance }) => {
    try { return jsonResult(await annotator.addObservation({ observation, category, importance })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('replay_annotate_stop', 'Stop annotated replay and generate session summary', {}, async () => {
    try { return jsonResult(await annotator.stopAnnotatedReplay()); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('trade_journal_query', 'Chat with the trade journal — ask about specific trades, search by keyword, review reasoning', {
    journal_id: z.string().optional().describe('Journal ID (omit to use active session)'),
    query_type: z.enum(['trade', 'bar_range', 'observations', 'search', 'summary', 'reasoning', 'list_journals'])
      .describe('What to query: trade (specific trade), bar_range, observations, search (keyword), summary, reasoning (all trade rationale), list_journals'),
    trade_number: z.coerce.number().optional().describe('For query_type=trade: which trade number to look up'),
    bar_range: z.string().optional().describe('For query_type=bar_range: "start-end" (e.g., "10-25")'),
    keyword: z.string().optional().describe('For query_type=search or observations: search term'),
  }, async ({ journal_id, query_type, trade_number, bar_range, keyword }) => {
    try { return jsonResult(await annotator.queryJournal({ journal_id, query_type, trade_number, bar_range, keyword })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  // ── Wildcard #8: MCP Tool Usage Analytics ──

  server.tool('analytics_report', 'Get tool usage analytics — most used tools, common workflows, error rates, optimization suggestions', {
    period: z.enum(['today', 'week', 'all_time']).optional().describe('Time period to analyze (default: all_time)'),
  }, async ({ period }) => {
    try { return jsonResult(analytics.getReport({ period })); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });

  server.tool('analytics_reset', 'Clear all analytics data', {}, async () => {
    try { return jsonResult(analytics.resetAnalytics()); }
    catch (err) { return jsonResult({ success: false, error: err.message }, true); }
  });
}
