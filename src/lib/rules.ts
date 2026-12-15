export function round2(val: number): number {
  return Math.round(val * 100) / 100;
}

export function clampRating(val: number): number {
  return Math.max(0, Math.min(5, round2(val)));
}

export function getCapForTarget(targetPoints: number): number {
  if (targetPoints === 21) return 30;
  if (targetPoints === 15) return 21;
  if (targetPoints === 11) return 15;
  return targetPoints + 6;
}

export function checkMatchWinner(
  scoreA: number,
  scoreB: number,
  targetPoints: number,
  winByTwo: boolean
): "A" | "B" | null {
  const cap = getCapForTarget(targetPoints);
  const maxScore = Math.max(scoreA, scoreB);
  const diff = Math.abs(scoreA - scoreB);

  if (maxScore < targetPoints) return null;

  if (!winByTwo || maxScore >= cap || diff >= 2) {
    return scoreA > scoreB ? "A" : "B";
  }
  return null;
}

export function hadComeback(
  history: ("A" | "B")[],
  winner: "A" | "B",
  minDeficit = 5
): boolean {
  let a = 0;
  let b = 0;
  let maxDeficit = 0;
  for (const point of history) {
    if (point === "A") a += 1;
    else b += 1;
    const deficit = winner === "A" ? b - a : a - b;
    if (deficit > maxDeficit) maxDeficit = deficit;
  }
  return maxDeficit >= minDeficit;
}
