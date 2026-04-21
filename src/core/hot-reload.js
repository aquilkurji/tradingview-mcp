/**
 * Wildcard #3: Pine Script Hot Reload — watches a local .pine file for changes
 * and auto-injects + compiles on save. Like HMR for trading strategies.
 * Usage: tv hot-reload scripts/current.pine
 */
import { watchFile, readFileSync, existsSync } from 'fs';
import * as pine from './pine.js';

let watching = false;

/** Start watching a Pine file for changes — auto-compiles on every save. */
export async function startHotReload({ file_path, compile_mode }) {
  const filePath = file_path || 'scripts/current.pine';
  const mode = compile_mode || 'smart';

  if (!existsSync(filePath)) {
    throw new Error(`File not found: ${filePath}. Create it first or specify a different path.`);
  }

  if (watching) {
    throw new Error('Hot reload already active. Use hot_reload_stop first.');
  }

  // Initial compile
  const source = readFileSync(filePath, 'utf8');
  await pine.setSource({ source });
  const compileResult = mode === 'smart' ? await pine.smartCompile() : await pine.compile();

  watching = true;
  let lastContent = source;
  let compileCount = 1;

  // Poll for changes (watchFile is more reliable across platforms than fs.watch)
  const interval = setInterval(async () => {
    if (!watching) { clearInterval(interval); return; }
    try {
      const current = readFileSync(filePath, 'utf8');
      if (current !== lastContent) {
        lastContent = current;
        compileCount++;
        process.stderr.write(`[hot-reload] Change detected (#${compileCount}), compiling...\n`);

        await pine.setSource({ source: current });
        const result = mode === 'smart' ? await pine.smartCompile() : await pine.compile();

        if (result.has_errors) {
          const errors = await pine.getErrors();
          process.stderr.write(`[hot-reload] Compilation errors:\n`);
          for (const err of (errors.errors || [])) {
            process.stderr.write(`  Line ${err.line}: ${err.message}\n`);
          }
        } else {
          process.stderr.write(`[hot-reload] Compiled successfully (#${compileCount})\n`);
        }
      }
    } catch (err) {
      process.stderr.write(`[hot-reload] Error: ${err.message}\n`);
    }
  }, 1000);

  process.on('SIGINT', () => { watching = false; clearInterval(interval); });

  return {
    success: true,
    file: filePath,
    mode,
    initial_compile: {
      has_errors: compileResult.has_errors || false,
      button_clicked: compileResult.button_clicked,
    },
    message: `Hot reload active on ${filePath}. Save the file in any editor to auto-compile.`,
  };
}

/** Stop hot reload watching. */
export function stopHotReload() {
  if (!watching) return { success: true, message: 'Hot reload was not active.' };
  watching = false;
  return { success: true, message: 'Hot reload stopped.' };
}

/** Get hot reload status. */
export function hotReloadStatus() {
  return { success: true, active: watching };
}
