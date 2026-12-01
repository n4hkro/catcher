declare module "webvtt-parser" {
  class WebVTTParser {
    parse(s: string): {
      cues: Array<{ startTime: number; endTime: number; text: string }>;
    };
  }
  const api: { WebVTTParser: typeof WebVTTParser };
  export default api;
}
