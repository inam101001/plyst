type Frame = Record<string, number>;
type Clip = { ms: number; at(t: number, frame: Frame): void };

export const REST: Readonly<Frame>;
export const GESTURES: Record<string, Clip>;
export const SHOWS: Record<string, Clip>;
export function frameOf(clip: Clip | null, t: number, keep?: number): Frame;
