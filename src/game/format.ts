export function formatTime(ms: number): string {
  const total = Math.max(0, ms) / 1000;
  const minutes = Math.floor(total / 60);
  const seconds = total - minutes * 60;
  const whole = Math.floor(seconds);
  const tenth = Math.min(9, Math.floor((seconds - whole) * 10));
  return `${minutes}:${String(whole).padStart(2, "0")}.${tenth}`;
}
