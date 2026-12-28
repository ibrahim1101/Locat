import { watch } from 'node:fs';
import { extname } from 'node:path';

const WATCHED_EXTENSIONS = new Set([
  '.mp4', '.m4v', '.mov', '.mkv', '.webm', '.avi',
  '.mp3', '.m4a', '.aac', '.flac', '.wav', '.ogg', '.opus',
  '.jpg', '.jpeg', '.png', '.webp', '.gif', '.bmp', '.avif',
]);

/**
 * Automatic media folder watcher (Node 24 built-in fs.watch).
 * Debounces bursts of filesystem events so copying large movies triggers
 * a single rescan instead of thrashing disk or CPU.
 */
export function createMediaWatcher(roots, onChange, { debounceMs = 1500 } = {}) {
  const watchers = [];
  let timer = null;
  let closed = false;

  const schedule = () => {
    if (closed) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      if (!closed) {
        try { onChange(); } catch {}
      }
    }, debounceMs);
    timer.unref?.();
  };

  for (const root of roots) {
    try {
      const watcher = watch(root, { recursive: process.platform === 'win32' || process.platform === 'darwin' }, (_event, filename) => {
        if (closed) return;
        if (typeof filename === 'string') {
          const base = filename.split(/[\\/]/).at(-1) ?? '';
          if (base.startsWith('.')) return;
          const ext = extname(base).toLowerCase();
          if (ext && !WATCHED_EXTENSIONS.has(ext)) return;
        }
        schedule();
      });
      watcher.on('error', () => {});
      watchers.push(watcher);
    } catch {
      // Missing or unwatchable folders are tolerated; manual refresh remains available.
    }
  }

  return {
    get active() { return watchers.length; },
    stop() {
      closed = true;
      if (timer) { clearTimeout(timer); timer = null; }
      for (const watcher of watchers) {
        try { watcher.close(); } catch {}
      }
      watchers.length = 0;
    },
  };
}
