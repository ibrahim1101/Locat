import { existsSync } from 'node:fs';
import { dirname, isAbsolute, join } from 'node:path';

// Explicit configuration wins, then a configured sibling, then normal PATH.
export function mediaExecutable(tool, env = process.env) {
  if (!['ffmpeg', 'ffprobe'].includes(tool)) throw new Error('Unknown media tool');
  const configured = env['LOCAT_' + tool.toUpperCase() + '_PATH'];
  if (configured?.trim()) return configured;
  const companion = env[tool === 'ffmpeg' ? 'LOCAT_FFPROBE_PATH' : 'LOCAT_FFMPEG_PATH'];
  if (companion && isAbsolute(companion)) {
    const sibling = join(dirname(companion), tool + (process.platform === 'win32' ? '.exe' : ''));
    if (existsSync(sibling)) return sibling;
  }
  return tool;
}
