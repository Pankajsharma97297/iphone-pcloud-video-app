export function parseTimestamp(value: string): number | null {
  const match = /^(\d{1,4}):(\d{2})$/.exec(value.trim());
  if (!match || Number(match[2]) > 59) return null;
  return Number(match[1]) * 60 + Number(match[2]);
}

export function clampPlaybackStart(start: number, duration: number, end: number | null): number {
  const upper = end === null ? duration : Math.min(duration || end, end);
  return Math.max(0, Math.min(start, upper));
}

export function shouldAdvanceEntry(entryId: string, currentTime: number, end: number | null, advancedEntryId: string): boolean {
  return end !== null && currentTime >= end && entryId !== advancedEntryId;
}

export function clampClipTime(currentTime: number, start: number, end: number | null, duration: number): number {
  const upper = end === null ? duration : Math.min(duration || end, end);
  return Math.max(start, Math.min(currentTime, upper));
}

export function replayStartPosition(start: number, duration: number, end: number | null): number {
  return clampPlaybackStart(start, duration, end);
}

export function nextEntryIndex(currentIndex: number, entryCount: number): number | null {
  return currentIndex + 1 < entryCount ? currentIndex + 1 : null;
}

export function getRangeResponseError(status: number, hasContentRange: boolean, requestedRange: boolean): string | null {
  if (!requestedRange) return null;
  if (status === 200) return "pCloud did not honor the requested byte range.";
  if (status === 206 && !hasContentRange) return "pCloud returned an incomplete byte-range response.";
  return null;
}
