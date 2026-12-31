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
export const named: Promise<void>;
export function resize(): void;
/** The angle and distance the scene is seen from. */
export function eye(): [number, number];
export function step(seconds: number): void;
export function skip(seconds: number): void;
export function draw(): void;
export function quiet(): boolean;
export function calmFace(): boolean;
export function playing(): string;
export function wake(on: boolean): void;
export function onPick(heard: (id: string) => void): void;
export function hear(text: string): void;
export function words(say: () => HTMLInputElement | null, dock: () => HTMLElement | null): void;
