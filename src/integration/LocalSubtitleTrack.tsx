import { useCallback, useRef } from 'react';
import { alignSubtitleTimeline } from './subtitles';

/** Track load is a native non-bubbling event; bind it directly to the element. */
export function LocalSubtitleTrack({ url, name, offset, active }: { url: string; name: string; offset: number; active: boolean }) {
  const aligned = useRef(new WeakSet<HTMLTrackElement>());
  const bind = useCallback((element: HTMLTrackElement | null) => {
    if (!element?.track) return;
    const loaded = () => {
      if (!aligned.current.has(element)) {
        alignSubtitleTimeline(element.track, offset);
        aligned.current.add(element);
      }
      element.track.mode = active ? 'showing' : 'disabled';
    };
    element.addEventListener('load', loaded);
    if (element.readyState === 2) loaded();
    // Hidden tracks load cues even when the user has captions switched off.
    else element.track.mode = 'hidden';
    return () => element.removeEventListener('load', loaded);
  }, [offset, active]);
  return <track ref={bind} src={url} kind="subtitles" label={name} default />;
}
