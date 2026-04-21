/**
 * Wildcard #2: Chart Diffing — captures two chart states and returns a structured diff
 * showing what changed (levels, indicators, price action, visual structure).
 */
import * as chart from './chart.js';
import * as data from './data.js';
import { captureScreenshot } from './capture.js';

async function captureState(label) {
  const [state, quote, ohlcv, lines, labels, values] = await Promise.all([
    chart.getState(),
    data.getQuote().catch(() => null),
    data.getOhlcv({ summary: true }).catch(() => null),
    data.getPineLines().catch(() => ({ studies: [] })),
    data.getPineLabels().catch(() => ({ studies: [] })),
    data.getStudyValues().catch(() => ({ studies: [] })),
  ]);

  const screenshot = await captureScreenshot({ region: 'chart', filename: `diff_${label}_${Date.now()}` }).catch(() => null);

  return {
    label,
    symbol: state.symbol,
    timeframe: state.resolution,
    chart_type: state.chartType,
    studies: (state.studies || []).map(s => s.name).sort(),
    price: quote ? { last: quote.last || quote.close, bid: quote.bid, ask: quote.ask } : null,
    ohlcv_summary: ohlcv,
    pine_levels: (lines.studies || []).flatMap(s => s.horizontal_levels || []).sort((a, b) => b - a),
    pine_labels: (labels.studies || []).flatMap(s => (s.labels || []).map(l => l.text)).filter(Boolean),
    indicator_values: (values.studies || []).reduce((acc, s) => { acc[s.name] = s.values; return acc; }, {}),
    screenshot_path: screenshot?.path || null,
  };
}

function diffArrays(a, b) {
  const setA = new Set(a);
  const setB = new Set(b);
  return {
    added: b.filter(x => !setA.has(x)),
    removed: a.filter(x => !setB.has(x)),
    unchanged: a.filter(x => setB.has(x)),
  };
}

function diffObjects(a, b) {
  const changes = {};
  const allKeys = new Set([...Object.keys(a || {}), ...Object.keys(b || {})]);
  for (const key of allKeys) {
    const va = a?.[key], vb = b?.[key];
    if (JSON.stringify(va) !== JSON.stringify(vb)) {
      changes[key] = { before: va ?? null, after: vb ?? null };
    }
  }
  return changes;
}

/** Snapshot current state, perform an action, snapshot again, and return the diff. */
export async function diffWithAction({ action_description, action_fn }) {
  const before = await captureState('before');

  if (action_fn) await action_fn();

  const after = await captureState('after');
  return buildDiff(before, after, action_description);
}

/** Snapshot current state, wait for user to make changes, then diff. */
export async function snapshotBefore() {
  const state = await captureState('before');
  return { success: true, snapshot_id: `snap_${Date.now()}`, state };
}

/** Compare a saved snapshot against the current state. */
export async function diffFromSnapshot({ snapshot }) {
  const after = await captureState('after');
  return buildDiff(snapshot, after, 'manual_comparison');
}

/** Compare two independently captured states. */
export async function diffStates({ before, after }) {
  return buildDiff(before, after, 'state_comparison');
}

function buildDiff(before, after, description) {
  const diff = {
    success: true,
    description: description || 'chart_diff',
    context_changed: before.symbol !== after.symbol || before.timeframe !== after.timeframe,
    symbol: { before: before.symbol, after: after.symbol, changed: before.symbol !== after.symbol },
    timeframe: { before: before.timeframe, after: after.timeframe, changed: before.timeframe !== after.timeframe },
    chart_type: { before: before.chart_type, after: after.chart_type, changed: before.chart_type !== after.chart_type },
    studies: diffArrays(before.studies, after.studies),
    price: {
      before: before.price?.last,
      after: after.price?.last,
      change: before.price?.last && after.price?.last
        ? Math.round((after.price.last - before.price.last) * 100) / 100
        : null,
    },
    pine_levels: diffArrays(before.pine_levels.map(String), after.pine_levels.map(String)),
    pine_labels: diffArrays(before.pine_labels, after.pine_labels),
    indicator_changes: diffObjects(before.indicator_values, after.indicator_values),
    screenshots: { before: before.screenshot_path, after: after.screenshot_path },
  };

  // Summary
  const changes = [];
  if (diff.symbol.changed) changes.push(`Symbol: ${diff.symbol.before} → ${diff.symbol.after}`);
  if (diff.timeframe.changed) changes.push(`Timeframe: ${diff.timeframe.before} → ${diff.timeframe.after}`);
  if (diff.chart_type.changed) changes.push(`Chart type: ${diff.chart_type.before} → ${diff.chart_type.after}`);
  if (diff.studies.added.length) changes.push(`Added studies: ${diff.studies.added.join(', ')}`);
  if (diff.studies.removed.length) changes.push(`Removed studies: ${diff.studies.removed.join(', ')}`);
  if (diff.pine_levels.added.length) changes.push(`New levels: ${diff.pine_levels.added.join(', ')}`);
  if (diff.pine_levels.removed.length) changes.push(`Removed levels: ${diff.pine_levels.removed.join(', ')}`);
  if (diff.price.change) changes.push(`Price moved: ${diff.price.change > 0 ? '+' : ''}${diff.price.change}`);
  diff.summary = changes.length > 0 ? changes : ['No significant changes detected'];

  return diff;
}
