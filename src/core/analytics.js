/**
 * Wildcard #8: MCP Tool Usage Analytics — tracks tool calls, sequences, timing,
 * and error rates. Generates optimization reports after N calls.
 */
import { writeFileSync, readFileSync, existsSync, mkdirSync } from 'fs';
import { join, dirname } from 'path';
import { fileURLToPath } from 'url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ANALYTICS_PATH = join(__dirname, '..', '..', 'analytics');
const DATA_FILE = join(ANALYTICS_PATH, 'usage.json');

function ensureDir() {
  if (!existsSync(ANALYTICS_PATH)) mkdirSync(ANALYTICS_PATH, { recursive: true });
}

function loadData() {
  ensureDir();
  if (!existsSync(DATA_FILE)) return { calls: [], sessions: [], sequences: {} };
  try { return JSON.parse(readFileSync(DATA_FILE, 'utf8')); } catch { return { calls: [], sessions: [], sequences: {} }; }
}

function saveData(data) {
  ensureDir();
  // Keep last 10000 calls to prevent unbounded growth
  if (data.calls.length > 10000) data.calls = data.calls.slice(-10000);
  writeFileSync(DATA_FILE, JSON.stringify(data, null, 2));
}

/** Record a tool call with timing and result status. */
export function recordCall({ tool_name, args, duration_ms, success, error }) {
  const data = loadData();
  const call = {
    tool: tool_name,
    args_keys: args ? Object.keys(args) : [],
    duration_ms: duration_ms || 0,
    success: success !== false,
    error: error || null,
    timestamp: Date.now(),
  };
  data.calls.push(call);

  // Track sequences (tool A → tool B patterns)
  if (data.calls.length >= 2) {
    const prev = data.calls[data.calls.length - 2].tool;
    const key = `${prev} → ${tool_name}`;
    data.sequences[key] = (data.sequences[key] || 0) + 1;
  }

  saveData(data);
  return call;
}

/** Get usage analytics report. */
export function getReport({ period } = {}) {
  const data = loadData();
  const calls = data.calls;

  if (calls.length === 0) {
    return { success: true, message: 'No usage data yet. Analytics start tracking after first tool call.', total_calls: 0 };
  }

  // Filter by period
  let filtered = calls;
  if (period === 'today') {
    const today = new Date().setHours(0, 0, 0, 0);
    filtered = calls.filter(c => c.timestamp >= today);
  } else if (period === 'week') {
    const weekAgo = Date.now() - 7 * 24 * 60 * 60 * 1000;
    filtered = calls.filter(c => c.timestamp >= weekAgo);
  }

  // Tool frequency
  const frequency = {};
  for (const c of filtered) {
    frequency[c.tool] = (frequency[c.tool] || 0) + 1;
  }
  const sorted = Object.entries(frequency).sort((a, b) => b[1] - a[1]);

  // Error rates
  const errors = {};
  for (const c of filtered) {
    if (!errors[c.tool]) errors[c.tool] = { total: 0, errors: 0 };
    errors[c.tool].total++;
    if (!c.success) errors[c.tool].errors++;
  }
  const errorRates = Object.entries(errors)
    .filter(([, v]) => v.errors > 0)
    .map(([tool, v]) => ({ tool, error_rate: Math.round((v.errors / v.total) * 100) + '%', errors: v.errors, total: v.total }))
    .sort((a, b) => b.errors - a.errors);

  // Average duration per tool
  const durations = {};
  for (const c of filtered) {
    if (!durations[c.tool]) durations[c.tool] = [];
    durations[c.tool].push(c.duration_ms);
  }
  const avgDurations = Object.entries(durations)
    .map(([tool, durs]) => ({ tool, avg_ms: Math.round(durs.reduce((a, b) => a + b, 0) / durs.length), calls: durs.length }))
    .sort((a, b) => b.avg_ms - a.avg_ms)
    .slice(0, 10);

  // Top sequences
  const topSequences = Object.entries(data.sequences)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([seq, count]) => ({ sequence: seq, count }));

  // Workflow detection — find repeated 3+ tool patterns
  const workflows = detectWorkflows(filtered);

  // Optimization suggestions
  const suggestions = generateSuggestions({ sorted, errorRates, topSequences, workflows, avgDurations });

  return {
    success: true,
    period: period || 'all_time',
    total_calls: filtered.length,
    unique_tools: Object.keys(frequency).length,
    most_used: sorted.slice(0, 15).map(([tool, count]) => ({ tool, count })),
    error_rates: errorRates,
    slowest_tools: avgDurations,
    common_sequences: topSequences,
    detected_workflows: workflows,
    optimization_suggestions: suggestions,
    data_range: {
      first_call: new Date(filtered[0]?.timestamp).toISOString(),
      last_call: new Date(filtered[filtered.length - 1]?.timestamp).toISOString(),
    },
  };
}

/** Reset analytics data. */
export function resetAnalytics() {
  ensureDir();
  saveData({ calls: [], sessions: [], sequences: {} });
  return { success: true, message: 'Analytics data cleared.' };
}

function detectWorkflows(calls) {
  if (calls.length < 3) return [];

  // Look for repeated 3-tool sequences
  const trigrams = {};
  for (let i = 0; i < calls.length - 2; i++) {
    const key = `${calls[i].tool} → ${calls[i + 1].tool} → ${calls[i + 2].tool}`;
    trigrams[key] = (trigrams[key] || 0) + 1;
  }

  return Object.entries(trigrams)
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 5)
    .map(([workflow, count]) => ({ workflow, occurrences: count }));
}

function generateSuggestions({ sorted, errorRates, topSequences, workflows, avgDurations }) {
  const suggestions = [];

  // Suggest composite tools for common sequences
  if (workflows.length > 0) {
    const top = workflows[0];
    suggestions.push({
      type: 'composite_tool',
      message: `Your most common workflow is "${top.workflow}" (${top.occurrences}x). Consider using batch_run or a custom skill to combine these.`,
    });
  }

  // Flag high error rate tools
  for (const err of errorRates) {
    if (parseInt(err.error_rate) > 20) {
      suggestions.push({
        type: 'reliability',
        message: `${err.tool} has a ${err.error_rate} error rate (${err.errors}/${err.total}). Check if TradingView is properly connected.`,
      });
    }
  }

  // Suggest summary mode for heavy OHLCV usage
  const ohlcvUsage = sorted.find(([t]) => t === 'data_get_ohlcv');
  if (ohlcvUsage && ohlcvUsage[1] > 10) {
    suggestions.push({
      type: 'context_management',
      message: `You've called data_get_ohlcv ${ohlcvUsage[1]} times. Remember to use summary=true to reduce context usage.`,
    });
  }

  // Suggest screenshot over data pull if many data calls
  const dataCalls = sorted.filter(([t]) => t.startsWith('data_get_pine_')).reduce((sum, [, c]) => sum + c, 0);
  if (dataCalls > 20) {
    suggestions.push({
      type: 'efficiency',
      message: `${dataCalls} Pine graphics calls detected. Consider capture_screenshot for quick visual context instead.`,
    });
  }

  // Flag slow tools
  for (const slow of avgDurations.slice(0, 3)) {
    if (slow.avg_ms > 3000) {
      suggestions.push({
        type: 'performance',
        message: `${slow.tool} averages ${slow.avg_ms}ms. This may indicate chart loading delays — try waiting for chart_ready first.`,
      });
    }
  }

  return suggestions;
}

/** Middleware wrapper — wraps a tool handler to automatically record analytics. */
export function withAnalytics(toolName, handler) {
  return async (args) => {
    const start = Date.now();
    try {
      const result = await handler(args);
      recordCall({ tool_name: toolName, args, duration_ms: Date.now() - start, success: true });
      return result;
    } catch (err) {
      recordCall({ tool_name: toolName, args, duration_ms: Date.now() - start, success: false, error: err.message });
      throw err;
    }
  };
}
