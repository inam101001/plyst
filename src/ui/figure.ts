// plyst's own figure: eight points and 24 lines turning in four dimensions, with two lit eyes.

const POINTS = [0, 1, 2, 3].flatMap((i) => [1, -1].map((s) => [0, 1, 2, 3].map((j) => (j === i ? s : 0))));

export const figure = (awake: boolean) =>
  `<svg class="figure" viewBox="-150 -150 300 300" aria-hidden="true"><path class="w near"/><path class="w"/><path class="w far"/>${POINTS.map(() => '<circle class="v" r="3.4"/>').join("")}${[-31, 31]
    .map((x) => (awake ? `<ellipse class="eye" cx="${x}" cy="-4" rx="5" ry="7"/>` : `<path class="lid" d="M${x - 9} -6q9 7 18 0"/>`))
    .join("")}</svg>`;

/** Draws the figure as it stands `time` milliseconds into its turn, and circles the helpers round it. */
export function turn(root: ParentNode, time: number): void {
  const svg = root.querySelector(".figure");
  if (!svg) return;
  const a = 0.5 + time * 2e-4;
  const z = 0.62 + time * 1.3e-4;
  const { cos, sin } = Math;
  const points = POINTS.map((v) => {
    const [v0, v1, v2, v3] = v as [number, number, number, number];
    const x = v0 * cos(a) - v3 * sin(a);
    const w = v0 * sin(a) + v3 * cos(a);
    const q = v2 * cos(z) - w * sin(z);
    const u = v2 * sin(z) + w * cos(z);
    const X = x * cos(0.5) + q * sin(0.5);
    const Q = q * cos(0.5) - x * sin(0.5);
    const Y = v1 * cos(0.3) - Q * sin(0.3);
    const Z = v1 * sin(0.3) + Q * cos(0.3);
    const k = 330 / (3.1 + Z - u * 0.55);
    return [X * k, Y * k, Z] as const;
  });
  const lines = ["", "", ""];
  for (let i = 0; i < 8; i++) {
    for (let j = i + 1; j < 8; j++) {
      if (i >> 1 === j >> 1) continue;
      const depth = points[i]![2] + points[j]![2];
      lines[depth < -0.5 ? 0 : depth < 0.5 ? 1 : 2] += `M${points[i]![0].toFixed(1)} ${points[i]![1].toFixed(1)}L${points[j]![0].toFixed(1)} ${points[j]![1].toFixed(1)}`;
    }
  }
  svg.querySelectorAll("path.w").forEach((path, i) => path.setAttribute("d", lines[i]!));
  svg.querySelectorAll<SVGCircleElement>("circle.v").forEach((dot, i) => {
    dot.setAttribute("cx", String(points[i]![0]));
    dot.setAttribute("cy", String(points[i]![1]));
    dot.style.opacity = points[i]![2] < 0 ? "1" : "0.6";
  });
  root.querySelectorAll<HTMLElement>(".helper").forEach((helper, i, all) => {
    const angle = (i / all.length) * 2 * Math.PI + 0.55 + time * 4e-5;
    helper.style.left = `${50 + 44 * cos(angle)}%`;
    helper.style.top = `${50 + 44 * sin(angle)}%`;
  });
}
