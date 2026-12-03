declare module "webvtt-parser" {
  class WebVTTParser {
    parse(s: string): {
      cues: Array<{ startTime: number; endTime: number; text: string }>;
    };
  }
  const api: { WebVTTParser: typeof WebVTTParser };
  export default api;
}

declare module "m3u8-parser" {
  export class Parser {
    manifest: unknown;
    push(input: string): void;
    end(): void;
  }
  export default Parser;
}

declare module "mpd-parser" {
  export function parse(
    manifest: string,
    options?: { manifestUri?: string },
  ): unknown;
}
