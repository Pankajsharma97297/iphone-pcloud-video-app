export type VideoPlaybackStatus = "supported" | "caution" | "unsupported";

export type VideoPlaybackAssessment = {
  status: VideoPlaybackStatus;
  extension: string;
  label: string;
  guidance: string | null;
};

const EXTENSION_LABELS: Record<string, string> = {
  mp4: "MP4",
  m4v: "M4V",
  mov: "MOV",
  webm: "WebM",
  ogv: "OGV",
  mkv: "MKV",
  avi: "AVI",
  wmv: "WMV",
  flv: "FLV",
  ts: "TS",
  mts: "MTS",
  m2ts: "M2TS",
  mpeg: "MPEG",
  mpg: "MPG",
  "3gp": "3GP",
  "3g2": "3G2",
};

const UNIVERSAL_MP4_ADVICE =
  "For reliable playback across iPhone (iOS), Android, and Windows browsers without a transcoding server, convert or remux the file to H.264 + AAC MP4 (faststart).";

export function getVideoExtension(fileName?: string): string {
  if (!fileName) return "";
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1].toLowerCase() : "";
}

export function isIOSDevice(userAgent?: string, platform?: string, maxTouchPoints: number = 0): boolean {
  const ua = userAgent ?? "";
  if (/iPhone|iPad|iPod/i.test(ua)) return true;
  if (platform === "MacIntel" && maxTouchPoints > 1) return true;
  return false;
}

export function assessVideoPlayback(
  fileName?: string,
  contentType?: string,
  options?: { isIOS?: boolean; canPlayType?: (mime: string) => string },
): VideoPlaybackAssessment {
  const ext = getVideoExtension(fileName);
  const label = EXTENSION_LABELS[ext] ?? (ext ? ext.toUpperCase() : "VIDEO");
  const isIOS = options?.isIOS ?? false;
  const canPlay = options?.canPlayType;

  if (ext === "mp4" || ext === "m4v" || ext === "mov" || (!ext && contentType?.toLowerCase().includes("mp4"))) {
    return { status: "supported", extension: ext || "mp4", label, guidance: null };
  }

  if (ext === "webm") {
    if (isIOS && canPlay && canPlay("video/webm") === "") {
      return {
        status: "unsupported",
        extension: ext,
        label,
        guidance: `This iOS browser cannot play .webm natively. ${UNIVERSAL_MP4_ADVICE}`,
      };
    }
    return { status: "supported", extension: ext, label, guidance: null };
  }

  if (ext === "mkv") {
    if (isIOS) {
      return {
        status: "unsupported",
        extension: ext,
        label,
        guidance: `iPhone / iOS browsers cannot play .mkv containers natively. ${UNIVERSAL_MP4_ADVICE}`,
      };
    }
    return {
      status: "caution",
      extension: ext,
      label,
      guidance: `.mkv only plays in desktop/Android browsers if it uses H.264/VP9 video with AAC/Opus audio (HEVC, AC3, or DTS tracks will fail). ${UNIVERSAL_MP4_ADVICE}`,
    };
  }

  if (ext && ["avi", "wmv", "flv", "ts", "mts", "m2ts", "mpeg", "mpg", "ogv", "3gp", "3g2"].includes(ext)) {
    const canPlayContainer = canPlay && contentType ? canPlay(contentType) !== "" : false;
    if (!canPlayContainer) {
      return {
        status: "unsupported",
        extension: ext,
        label,
        guidance: `.${ext} files are not natively supported across mobile and desktop browsers. ${UNIVERSAL_MP4_ADVICE}`,
      };
    }
  }

  return { status: "supported", extension: ext, label, guidance: null };
}

export function describeVideoPlaybackError(options: {
  errorCode?: number;
  compatibility: VideoPlaybackAssessment;
  serverMessage?: string | null;
}): string {
  if (options.serverMessage) {
    return options.serverMessage;
  }
  if (options.errorCode === 2) {
    return "The stream was interrupted by a network or pCloud timeout. Tap Retry to resume.";
  }
  if (options.errorCode === 3 || options.errorCode === 4) {
    if (options.compatibility.guidance) {
      return options.compatibility.guidance;
    }
    return `This browser could not decode this ${options.compatibility.label} file (common causes: HEVC/H.265 video, AC3/DTS audio, or missing faststart metadata). ${UNIVERSAL_MP4_ADVICE}`;
  }
  return options.compatibility.guidance ?? "Could not stream this video from pCloud. Check your connection and try Retry.";
}
