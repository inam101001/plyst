// What src/ui/solar.ts uses of the scene, which is plain JavaScript.
type Rect = { left: number; right: number; top: number; bottom: number };

export const canvas: HTMLCanvasElement;
export const labels: HTMLDivElement;
export const box: { w: number; h: number; cx: number; cy: number; ref: number; clear: boolean; avoid?: Rect[] };
export const pace: { dpr: number; frames: number };
export const off: Set<string>;
export const solar: {
  spawn(options: { id: string; tier: "light" | "medium" | "strong" | "strongest" }): string | null;
  set(id: string, status: "working" | "waiting" | "idle"): boolean;
  finish(id: string): boolean;
  tell(id: string, name: string, task: string): void;
};
export function resize(): void;
export function home(): void;
export function step(seconds: number): void;
export function skip(seconds: number): void;
export function draw(): void;
export function quiet(): boolean;
export function calmFace(): boolean;
export function playing(): string;
export function wake(on: boolean): void;
export function hear(text: string): void;
export function words(say: () => HTMLInputElement | null, dock: () => HTMLElement | null): void;
