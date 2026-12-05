// Optional host API present when the page runs embedded inside Claude.
// Everything here may be absent; always feature-detect.

export interface ClaudeDownloads {
  save(file: { filename: string; data: Blob }): Promise<void>;
}

export interface ClaudeHost {
  use(capability: "downloads"): Promise<ClaudeDownloads>;
}

declare global {
  interface Window {
    claude?: ClaudeHost;
  }
  /** Injected at build time from package.json. */
  const __APP_VERSION__: string;
}
