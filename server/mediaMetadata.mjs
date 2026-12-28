import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, dirname, extname, join } from 'node:path';
import { mediaExecutable } from './mediaExecutables.mjs';

const exec = promisify(execFile);

let cachedHwEncoders = null;

/**
 * Probes FFmpeg once for available hardware H.264 encoders.
 * Never throws: falls back cleanly to software libx264 when unavailable.
 */
export async function detectHardwareEncoders(executable = mediaExecutable('ffmpeg')) {
  if (cachedHwEncoders) return cachedHwEncoders;
  try {
    const { stdout } = await exec(executable, ['-hide_banner', '-encoders'], {
      timeout: 5000,
      maxBuffer: 1024 * 1024,
      windowsHide: true,
    });
    const available = [];
    if (/\bh264_nvenc\b/.test(stdout)) available.push('h264_nvenc');
    if (/\bh264_qsv\b/.test(stdout)) available.push('h264_qsv');
    if (/\bh264_vaapi\b/.test(stdout)) available.push('h264_vaapi');
    if (/\bh264_amf\b/.test(stdout)) available.push('h264_amf');
    cachedHwEncoders = {
      available,
      recommended: 'libx264', // Safe default until runtime GPU probe succeeds on actual device
      softwareFallback: 'libx264',
    };
  } catch {
    cachedHwEncoders = { available: [], recommended: 'libx264', softwareFallback: 'libx264' };
  }
  return cachedHwEncoders;
}

/**
 * Plex-style filename metadata parser for movies and TV episodes.
 * Pure function: zero filesystem or network I/O.
 */
export function parseMediaMetadata(fileName) {
  const base = basename(String(fileName ?? ''), extname(String(fileName ?? '')));
  const cleaned = base.replace(/[._]+/g, ' ').replace(/\s+/g, ' ').trim();

  // Quality & codec tags
  const resolution = /\b(2160p|4k|uhd)\b/i.test(cleaned)
    ? '4K'
    : /\b1080p\b/i.test(cleaned)
      ? '1080p'
      : /\b720p\b/i.test(cleaned)
        ? '720p'
        : /\b480p\b/i.test(cleaned)
          ? '480p'
          : null;
  const hdr = /\b(hdr10\+?|dolby[\s.-]?vision|dv)\b/i.test(cleaned);
  const codec = /\b(hevc|h\.?265|x265)\b/i.test(cleaned)
    ? 'HEVC'
    : /\b(av1)\b/i.test(cleaned)
      ? 'AV1'
      : /\b(h\.?264|x264|avc)\b/i.test(cleaned)
        ? 'H.264'
        : null;

  // TV episode pattern: S01E02 or 1x02
  const tv = /^(.*?)\s+(?:S(\d{1,2})\s*E(\d{1,3})|(\d{1,2})x(\d{1,3}))(?:\s+[-–:]?\s*(.*))?$/i.exec(cleaned);
  if (tv) {
    const show = tv[1].replace(/\s*[-–(]\s*$/, '').trim();
    const season = Number(tv[2] ?? tv[4]);
    const episode = Number(tv[3] ?? tv[5]);
    const rest = (tv[6] ?? '').replace(/\b(2160p|1080p|720p|480p|4k|uhd|hdr10\+?|dv|hevc|x265|h265|x264|h264|av1|bluray|web-?dl|webrip|remux|aac|dts|truehd|atmos).*$/i, '').trim();
    if (show && Number.isInteger(season) && Number.isInteger(episode)) {
      return {
        type: 'episode',
        title: rest || `Episode ${episode}`,
        seriesTitle: show,
        season,
        episode,
        year: null,
        resolution,
        hdr,
        codec,
      };
    }
  }

  // Movie pattern: Title (2024) or Title 2024 ...
  const movie = /^(.*?)\s*[\[(]?((?:19|20)\d{2})[\])]?(?:\s+.*)?$/.exec(cleaned);
  if (movie && movie[1].trim().length >= 1) {
    const year = Number(movie[2]);
    const title = movie[1].replace(/\s*[-–]\s*$/, '').trim();
    return {
      type: 'movie',
      title,
      seriesTitle: null,
      season: null,
      episode: null,
      year: year >= 1900 && year <= 2100 ? year : null,
      resolution,
      hdr,
      codec,
    };
  }

  const stripped = cleaned.replace(/\b(2160p|1080p|720p|480p|4k|uhd|hdr10\+?|dv|hevc|x265|h265|x264|h264|av1|bluray|web-?dl|webrip|remux|aac|dts|truehd|atmos).*$/i, '').trim();
  return {
    type: 'video',
    title: stripped || cleaned || base,
    seriesTitle: null,
    season: null,
    episode: null,
    year: null,
    resolution,
    hdr,
    codec,
  };
}

/**
 * Matches sidecar subtitle filenames in the same directory as a video file.
 * Strictly compares normalized basenames and allows only .vtt / .srt.
 */
export function matchSidecarSubtitles(videoPath, siblingNames) {
  const dir = dirname(videoPath);
  const stem = basename(videoPath, extname(videoPath)).toLowerCase();
  const matches = [];
  for (const name of siblingNames) {
    if (name.startsWith('.') || name.includes('/') || name.includes('\\')) continue;
    const ext = extname(name).toLowerCase();
    if (ext !== '.vtt' && ext !== '.srt') continue;
    const subStem = basename(name, ext).toLowerCase();
    if (subStem === stem || subStem.startsWith(stem + '.')) {
      const lang = subStem === stem ? 'und' : subStem.slice(stem.length + 1).split('.')[0].slice(0, 12) || 'und';
      matches.push({ name, file: join(dir, name), format: ext.slice(1), language: lang });
    }
  }
  return matches.slice(0, 16);
}

/** Server-side SRT to XSS-safe WebVTT converter (escapes HTML markup). */
export function serverSrtToWebVtt(input) {
  const blocks = String(input ?? '').replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim().split(/\n[ \t]*\n/);
  if (blocks.length > 20000) throw Object.assign(new Error('Subtitle file contains too many cues'), { status: 413 });
  const cues = [];
  for (const block of blocks) {
    const [num, timing, ...lines] = block.split('\n');
    const m = /^(\d{2,3}:[0-5]\d:[0-5]\d,\d{3})[ \t]+-->[ \t]+(\d{2,3}:[0-5]\d:[0-5]\d,\d{3})[ \t]*$/.exec(timing ?? '');
    if (!/^\d+$/.test(num ?? '') || !m || !lines.some(l => l.trim())) continue;
    const escaped = lines.join('\n').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
    cues.push(`${m[1].replace(',', '.')} --> ${m[2].replace(',', '.')}\n${escaped}`);
  }
  return `WEBVTT\n\n${cues.join('\n\n')}\n`;
}
