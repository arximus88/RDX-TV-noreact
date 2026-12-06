/** Мінімальні типи Samsung Tizen Web API, які використовує застосунок. */

export interface AvPlayListener {
  onbufferingstart?(): void;
  onbufferingprogress?(percent: number): void;
  onbufferingcomplete?(): void;
  oncurrentplaytime?(ms: number): void;
  onstreamcompleted?(): void;
  onevent?(type: string, data: string): void;
  onerror?(type: string): void;
  onsubtitlechange?(duration: number, text: string): void;
}

export type AvPlayState = "NONE" | "IDLE" | "READY" | "PLAYING" | "PAUSED";

export interface AvPlay {
  open(url: string): void;
  close(): void;
  prepareAsync(onSuccess: () => void, onError: (err: unknown) => void): void;
  play(): void;
  pause(): void;
  stop(): void;
  seekTo(ms: number, onSuccess?: () => void, onError?: (err: unknown) => void): void;
  jumpForward(ms: number, onSuccess?: () => void, onError?: (err: unknown) => void): void;
  jumpBackward(ms: number, onSuccess?: () => void, onError?: (err: unknown) => void): void;
  setDisplayRect(x: number, y: number, w: number, h: number): void;
  setDisplayMethod(method: string): void;
  setListener(listener: AvPlayListener): void;
  setStreamingProperty?(type: string, value: string): void;
  getDuration(): number;
  getCurrentTime(): number;
  getState(): AvPlayState;
  setSpeed(speed: number): void;
  suspend(): void;
  restore(url?: string, resumeTimeMs?: number, prepare?: boolean): void;
  setSilentSubtitle?(on: boolean): void;
  setExternalSubtitlePath?(path: string): void;
}

declare global {
  interface Window {
    webapis?: { avplay?: AvPlay; productinfo?: { getFirmware?(): string; getModel?(): string } };
    tizen?: {
      tvinputdevice?: {
        registerKey(name: string): void;
        registerKeyBatch?(names: string[], ok?: () => void, err?: (e: unknown) => void): void;
      };
      application?: {
        getCurrentApplication(): { exit(): void; hide(): void; appInfo: { packageId: string; version: string } };
        launchAppControl(
          control: unknown,
          appId: string,
          ok?: () => void,
          err?: (e: { message: string }) => void,
        ): void;
      };
      ApplicationControl?: new (operation: string) => unknown;
    };
  }
}
