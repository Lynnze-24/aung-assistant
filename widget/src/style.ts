/*
 * Each site sets the --assistant-* colours; the fallbacks are a quiet dark theme. The --aa-* names are the
 * widget's own, because a site may well have its own --bg or --ink on the same element.
 */
export const css = /* css */ `
:host {
  --aa-bg: var(--assistant-bg, #16201c);
  --aa-raised: var(--assistant-raised, #1f2b26);
  --aa-ink: var(--assistant-ink, #ebe6da);
  --aa-soft: var(--assistant-soft, #b3ada0);
  --aa-line: var(--assistant-line, rgb(235 230 218 / 0.16));
  --aa-accent: var(--assistant-accent, #e9b46a);
  --aa-on-accent: var(--assistant-on-accent, #241a0c);
  --aa-hand: var(--assistant-cursor, pointer);
  position: fixed;
  right: max(1.25rem, env(safe-area-inset-right));
  bottom: max(1.25rem, env(safe-area-inset-bottom));
  z-index: 60;
  color: var(--aa-ink);
  font: 400 0.9375rem/1.55 var(--assistant-font, system-ui, sans-serif);
  letter-spacing: normal;
  text-align: start;
}
:host(:lang(my)) { line-height: 1.85; }
* { box-sizing: border-box; }
[hidden] { display: none !important; }
button, textarea { font: inherit; color: inherit; letter-spacing: inherit; }
button, a { cursor: var(--aa-hand); }
button { border: 0; background: none; padding: 0; }
svg { display: block; width: 1.25rem; height: 1.25rem; fill: none; stroke: currentColor; stroke-width: 1.8; stroke-linecap: round; stroke-linejoin: round; }
:focus-visible { outline: 2px solid var(--aa-accent); outline-offset: 2px; }

.launcher {
  display: flex;
  align-items: center;
  gap: 0.6rem;
  height: 3.25rem;
  padding: 0 1.25rem 0 1.05rem;
  border-radius: 99px;
  background: var(--aa-accent);
  color: var(--aa-on-accent);
  font-weight: 600;
  box-shadow: 0 10px 30px -10px rgb(0 0 0 / 0.55);
  transition: transform 0.2s ease;
}
.launcher:hover { transform: translateY(-2px); }

.panel {
  display: flex;
  flex-direction: column;
  width: 24rem;
  height: min(37rem, calc(100dvh - 2.5rem));
  overflow: hidden;
  border: 1px solid var(--aa-line);
  border-radius: 1.25rem;
  background: var(--aa-bg);
  box-shadow: 0 24px 70px -20px rgb(0 0 0 / 0.65);
}
.opening { animation: rise 0.25s ease-out; }
@keyframes rise { from { opacity: 0; transform: translateY(12px); } }

header {
  display: flex;
  align-items: center;
  gap: 0.5rem;
  padding: 0.9rem 0.75rem 0.9rem 1.15rem;
  border-bottom: 1px solid var(--aa-line);
}
header div { flex: 1; min-width: 0; }
h2 { margin: 0; font-size: 1rem; font-weight: 600; line-height: 1.4; }
header p, .note { margin: 0; color: var(--aa-soft); font-size: 0.8125rem; }
.icon { display: grid; place-items: center; width: 2.75rem; height: 2.75rem; border-radius: 50%; color: var(--aa-soft); }
.icon:hover { background: var(--aa-raised); color: var(--aa-ink); }

.log {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.7rem;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 1.1rem 1.15rem;
  scrollbar-width: thin;
  scrollbar-color: var(--aa-line) transparent;
}
.log > * { max-width: 88%; }
.says { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.bot { align-self: flex-start; }
.me { align-self: flex-end; padding: 0.5rem 0.9rem; border-radius: 1.1rem 1.1rem 0.3rem 1.1rem; background: var(--aa-raised); }
.says a { color: inherit; text-decoration: underline; text-underline-offset: 3px; }
.trouble { align-self: flex-start; color: var(--aa-soft); }
.trouble button { margin-inline-start: 0.4rem; min-height: 1.75rem; color: var(--aa-ink); font-weight: 600; text-decoration: underline; text-underline-offset: 3px; }
.ideas { display: flex; flex-direction: column; align-items: flex-start; gap: 0.5rem; margin-top: 0.3rem; }
.ideas button { min-height: 2.6rem; padding: 0.45rem 0.95rem; border: 1px solid var(--aa-line); border-radius: 1.3rem; text-align: start; }
.ideas button:hover { background: var(--aa-raised); }
.dots { display: flex; gap: 0.3rem; padding: 0.5rem 0; }
.dots i { width: 0.45rem; height: 0.45rem; border-radius: 50%; background: var(--aa-soft); animation: dot 1.2s infinite ease-in-out; }
.dots i:nth-child(2) { animation-delay: 0.15s; }
.dots i:nth-child(3) { animation-delay: 0.3s; }
@keyframes dot { 0%, 60%, 100% { opacity: 0.35; } 30% { opacity: 1; } }

footer { padding: 0.8rem 0.9rem 0.85rem; border-top: 1px solid var(--aa-line); }
form { display: flex; align-items: flex-end; gap: 0.5rem; }
textarea {
  flex: 1;
  min-width: 0;
  height: 2.75rem;
  max-height: 7.5rem;
  resize: none;
  padding: 0.5rem 0.95rem;
  scrollbar-width: thin;
  border: 1px solid var(--aa-line);
  border-radius: 1.4rem;
  background: var(--aa-raised);
  line-height: 1.5;
  cursor: text;
}
textarea::placeholder { color: var(--aa-soft); opacity: 1; }
textarea:focus-visible { outline-offset: 0; }
.send { flex: none; display: grid; place-items: center; width: 2.75rem; height: 2.75rem; border-radius: 50%; background: var(--aa-accent); color: var(--aa-on-accent); }
.send:disabled { opacity: 0.45; }
.row { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 0.35rem 0.8rem; margin-top: 0.55rem; padding-inline: 0.25rem; }
footer > .note { padding-inline: 0.25rem; }
.talk { display: inline-flex; align-items: center; gap: 0.45rem; min-height: 2.25rem; color: var(--aa-ink); font-weight: 600; font-size: 0.875rem; }
.talk:hover { text-decoration: underline; text-underline-offset: 4px; }
.talk svg { width: 1.1rem; height: 1.1rem; }

.call { flex: 1; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 0.45rem; padding: 1.5rem; text-align: center; }
.orb { position: relative; width: 6.5rem; height: 6.5rem; margin-bottom: 1.6rem; border-radius: 50%; background: var(--aa-accent); color: var(--aa-on-accent); display: grid; place-items: center; }
.orb::before { content: ''; position: absolute; inset: 0; border-radius: 50%; border: 2px solid var(--aa-accent); opacity: 0.55; transform: scale(calc(1.08 + var(--aa-level, 0) * 0.5)); transition: transform 0.12s linear; }
.orb svg { width: 2.2rem; height: 2.2rem; }
.connecting .orb { opacity: 0.6; }
.state { margin: 0; font-size: 1.0625rem; font-weight: 600; }
.time { margin: 0; color: var(--aa-soft); font-variant-numeric: tabular-nums; }
.buttons { display: flex; gap: 0.75rem; margin-top: 1.6rem; }
.pill { min-height: 2.9rem; padding: 0.4rem 1.35rem; border: 1px solid var(--aa-line); border-radius: 99px; font-weight: 600; }
.pill:hover { background: var(--aa-raised); }
.pill.main { border-color: transparent; background: var(--aa-accent); color: var(--aa-on-accent); }

.quiet { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }

@media (max-width: 40rem) {
  :host { right: max(0.75rem, env(safe-area-inset-right)); bottom: max(0.75rem, env(safe-area-inset-bottom)); }
  .launcher { width: 3.25rem; padding: 0; justify-content: center; }
  .launcher span { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); }
  .panel { position: fixed; inset: 0 0 auto; width: 100%; height: 100dvh; border: 0; border-radius: 0; padding-bottom: env(safe-area-inset-bottom); }
  header, footer { touch-action: none; }
  textarea { font-size: 1rem; touch-action: auto; }
}
@media (prefers-reduced-motion: reduce) {
  .opening, .dots i { animation: none; }
  .launcher, .orb::before { transition: none; }
}
@media print { :host { display: none; } }
`;
