import type { JoinedCall } from './call';
import { strings, type Lang, type Site } from './strings';
import { css } from './style';

/*
 * <aung-assistant data-api="https://…" data-site="portfolio" lang="en">
 * One element for both websites: a button in the corner that opens a chat, with a voice call inside it.
 * data-site also decides what the assistant knows: about Aung on the portfolio, about the studio on Astrid.
 */

type Entry = { who: 'me' | 'bot'; text: string };
type Trouble = { text: string; retry?: string };
type CallState = { phase: 'connecting' | 'live'; muted: boolean; startedAt: number; speaking: boolean };
type ApiError = 'too_many' | 'full' | 'unavailable' | 'bad_request' | 'not_allowed';

const MAX_TEXT = 1000;
const SAVED = 'aung-assistant';

const ICONS = {
  chat: '<path d="M20 11.5a7.5 7.5 0 0 1-10.9 6.7L4 20l1.8-5.1A7.5 7.5 0 1 1 20 11.5Z"/>',
  close: '<path d="m6 6 12 12M18 6 6 18"/>',
  send: '<path d="M12 19V5m-6 6 6-6 6 6"/>',
  mic: '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>',
};

function icon(name: keyof typeof ICONS) {
  const span = document.createElement('span');
  span.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return span.firstElementChild!;
}

type Props = Record<string, string | boolean | ((e: any) => void)>;
/** Small element builder. Text always goes in as text, never as HTML. */
function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Node | string | null)[]) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (typeof value === 'function') el.addEventListener(key, value);
    else if (typeof value === 'boolean') el.toggleAttribute(key, value);
    else el.setAttribute(key, value);
  }
  el.append(...children.filter((c) => c !== null));
  return el;
}

/** Turns web addresses into links and leaves everything else as text. */
function linked(text: string) {
  return text.split(/(https?:\/\/[^\s<>"'）)】」]+)/).map((part, i) => {
    if (i % 2 === 0) return part;
    const url = part.replace(/[.,;:!?။၊。，]+$/, '');
    const a = h('a', { href: url, target: '_blank', rel: 'noopener noreferrer' }, url.replace(/^https?:\/\//, ''));
    const both = document.createDocumentFragment();
    both.append(a, part.slice(url.length));
    return both;
  });
}

class ApiFailure extends Error {
  constructor(readonly code: ApiError) {
    super(code);
  }
}

class AungAssistant extends HTMLElement {
  static observedAttributes = ['lang'];

  #root = this.attachShadow({ mode: 'open' });
  #open = false;
  #busy = false;
  #log: Entry[] = [];
  /** how many of them are on screen */
  #shown = 0;
  #sessionId?: string;
  #trouble?: Trouble;
  #draft = '';
  #phone: string | null = null;
  #asked = false;

  #call?: CallState;
  #callNo = 0;
  #callId?: string;
  #joined?: JoinedCall;
  #mic?: MediaStream;
  #clock?: ReturnType<typeof setInterval>;
  #lastHeard = 0;
  #speaker = Object.assign(document.createElement('audio'), { autoplay: true });

  get #site(): Site {
    return this.dataset.site === 'astrid' ? 'astrid' : 'portfolio';
  }
  get #lang(): Lang {
    const lang = this.lang.slice(0, 2);
    return lang in strings ? (lang as Lang) : 'en';
  }
  get #t() {
    return strings[this.#lang];
  }

  connectedCallback() {
    // the site's smooth scrolling must leave the chat's own scrolling alone
    this.setAttribute('data-lenis-prevent', '');
    this.#restore();
    this.#render();
    addEventListener('pagehide', this.#leavePage);
    window.visualViewport?.addEventListener('resize', this.#fit);
    window.visualViewport?.addEventListener('scroll', this.#fit);
  }

  disconnectedCallback() {
    removeEventListener('pagehide', this.#leavePage);
    window.visualViewport?.removeEventListener('resize', this.#fit);
    window.visualViewport?.removeEventListener('scroll', this.#fit);
    this.#endCall();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.#render();
  }

  /** For a button on the page, such as "Try it live". */
  open() {
    if (!this.#open) this.#toggle(true);
  }

  // ── what is on screen ─────────────────────────────────────────────

  #render() {
    const t = this.#t;
    const body = !this.#open
      ? h('button', { class: 'launcher', type: 'button', 'aria-haspopup': 'dialog', click: () => this.#toggle(true) }, icon('chat'), h('span', {}, t.open))
      : h(
          'section',
          { class: 'panel', role: 'dialog', 'aria-label': t.title, keydown: (e: KeyboardEvent) => e.key === 'Escape' && !e.isComposing && this.#toggle(false) },
          h(
            'header',
            {},
            h('div', {}, h('h2', {}, t.title), h('p', {}, t.about[this.#site])),
            h('button', { class: 'icon', type: 'button', 'aria-label': t.close, click: () => this.#toggle(false) }, icon('close')),
          ),
          ...(this.#call ? [this.#callView(this.#call)] : [this.#logView(), this.#writeView()]),
        );
    this.#shown = 0;
    this.#root.replaceChildren(h('style', {}, css), body);
    this.#fit();
    this.#update();
  }

  /** Adds what is new to the conversation, and leaves the rest (and a half-written message) alone. */
  #update() {
    const log = this.#$('.log');
    if (!log) return;
    const t = this.#t;
    log.querySelector('.last')?.remove();
    for (const e of this.#log.slice(this.#shown)) log.append(h('p', { class: `says ${e.who}` }, ...(e.who === 'bot' ? linked(e.text) : [e.text])));
    this.#shown = this.#log.length;

    let last: HTMLElement | undefined;
    if (this.#busy) last = h('div', { class: 'dots', role: 'status', 'aria-label': t.thinking }, h('i'), h('i'), h('i'));
    else if (this.#trouble) {
      const { text, retry } = this.#trouble;
      last = h('p', { class: 'says trouble' }, text, retry ? h('button', { type: 'button', click: () => this.#ask(retry) }, t.retry) : null);
    } else if (!this.#log.length) {
      last = h('div', { class: 'ideas' }, ...t.ideas[this.#site].map((idea) => h('button', { type: 'button', click: () => this.#ask(idea) }, idea)));
    }
    if (last) {
      last.classList.add('last');
      log.append(last);
    }
    log.scrollTop = log.scrollHeight;

    this.#$<HTMLButtonElement>('.send')!.disabled = this.#busy || !this.#draft.trim();
    const talk = this.#$<HTMLButtonElement>('.talk');
    if (talk) talk.disabled = this.#busy;
  }

  #$<T extends HTMLElement = HTMLElement>(selector: string) {
    return this.#root.querySelector<T>(selector);
  }

  #logView() {
    const t = this.#t;
    return h('div', { class: 'log', role: 'log', tabindex: '0', 'aria-label': t.title }, h('p', { class: 'says bot' }, t.hello[this.#site]));
  }

  #writeView() {
    const t = this.#t;
    const field = h('textarea', { rows: '1', maxlength: String(MAX_TEXT), placeholder: t.placeholder, 'aria-label': t.placeholder, enterkeyhint: 'send' });
    const send = h('button', { class: 'send', type: 'submit', 'aria-label': t.send }, icon('send'));
    field.value = this.#draft;
    field.addEventListener('input', () => {
      this.#draft = field.value;
      send.disabled = this.#busy || !field.value.trim();
      field.style.height = 'auto';
      field.style.height = `${field.scrollHeight + 2}px`;
    });
    field.addEventListener('keydown', (e) => {
      // while a Burmese, Japanese or Chinese keyboard is composing, Enter picks a word
      if (e.key !== 'Enter' || e.shiftKey || e.isComposing) return;
      e.preventDefault();
      void this.#ask(field.value);
    });
    const submit = (e: Event) => {
      e.preventDefault();
      void this.#ask(field.value);
    };
    const canCall = !!navigator.mediaDevices?.getUserMedia;
    const callNote = [this.#lang === 'en' ? '' : t.english, this.#phone ? t.phone.replace('{number}', this.#phone) : ''].filter(Boolean).join(' ');
    return h(
      'footer',
      {},
      h('form', { submit }, field, send),
      h(
        'div',
        { class: 'row' },
        canCall ? h('button', { class: 'talk', type: 'button', click: () => this.#startCall() }, icon('mic'), t.talk) : null,
        callNote ? h('span', { class: 'note' }, callNote) : null,
      ),
      h('p', { class: 'note' }, t.note),
    );
  }

  #callView({ phase, muted }: CallState) {
    const t = this.#t;
    const live = phase === 'live';
    return h(
      'div',
      { class: `call ${phase}` },
      h('div', { class: 'orb' }, icon('mic')),
      h('p', { class: 'state' }, live ? (muted ? t.muted : t.listening) : t.connecting),
      h('p', { class: 'time' }, live ? '0:00' : ''),
      this.#lang === 'en' ? null : h('p', { class: 'note' }, t.english),
      h(
        'div',
        { class: 'buttons' },
        live ? h('button', { class: 'pill mute', type: 'button', click: () => this.#mute() }, muted ? t.unmute : t.mute) : null,
        h('button', { class: 'pill main', type: 'button', click: () => this.#endCall() }, t.hangUp),
      ),
    );
  }

  /** On phones, the panel fills exactly what is visible: above the keyboard, and never wider than the screen. */
  #fit = () => {
    const panel = this.#$('.panel');
    const view = window.visualViewport;
    // someone zooming in to read should get a bigger panel, not a refitted one
    if (!panel || !view || view.scale > 1.01) return;
    const phone = matchMedia('(max-width: 40rem)').matches;
    const { style } = panel;
    [style.width, style.height, style.top, style.left] = phone ? [view.width, view.height, view.offsetTop, view.offsetLeft].map((n) => `${n}px`) : ['', '', '', ''];
  };

  #toggle(open: boolean) {
    if (!open) this.#endCall();
    this.#open = open;
    this.#render();
    if (open) {
      this.#$('.panel')?.classList.add('opening');
      this.#focusField();
      void this.#getConfig();
    } else this.#$('.launcher')?.focus();
  }

  /** Not on touch screens, where focusing would cover the chat with a keyboard. */
  #focusField() {
    if (matchMedia('(hover: hover)').matches) this.#$('textarea')?.focus();
    else this.#$('.icon')?.focus();
  }

  // ── writing ───────────────────────────────────────────────────────

  async #ask(raw: string) {
    const text = raw.trim();
    if (!text || this.#busy) return;
    // trying again repeats a question that is already on screen
    if (this.#trouble?.retry !== text) this.#log.push({ who: 'me', text });
    this.#trouble = undefined;
    this.#draft = '';
    this.#busy = true;
    const field = this.#$<HTMLTextAreaElement>('textarea');
    if (field) {
      field.value = '';
      field.style.height = '';
    }
    this.#update();
    // a field in use keeps its keyboard on a phone
    if (this.#root.activeElement?.tagName !== 'TEXTAREA') this.#focusField();
    try {
      const { sessionId, reply } = await this.#post<{ sessionId: string; reply: string }>('/chat', { text, sessionId: this.#sessionId });
      this.#sessionId = sessionId;
      this.#log.push({ who: 'bot', text: reply });
      this.#save();
    } catch (e) {
      const code = e instanceof ApiFailure ? e.code : 'unavailable';
      const { errors } = this.#t;
      this.#trouble = code === 'too_many' || code === 'full' ? { text: errors[code] } : { text: errors.failed, retry: text };
    }
    this.#busy = false;
    this.#update();
  }

  async #post<T>(path: string, body: object, keepalive = false): Promise<T> {
    const res = await fetch(this.dataset.api + path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ site: this.#site, lang: this.#lang, tz: Intl.DateTimeFormat().resolvedOptions().timeZone, ...body }),
      keepalive,
      signal: keepalive ? undefined : AbortSignal.timeout(32_000),
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new ApiFailure(data.error ?? 'unavailable');
    return data;
  }

  /** Asked once, when the chat first opens: is there a phone number to show? */
  async #getConfig() {
    if (this.#asked) return;
    this.#asked = true;
    try {
      const { phoneNumber } = await (await fetch(`${this.dataset.api}/config`)).json();
      if (!phoneNumber) return;
      this.#phone = phoneNumber;
      if (this.#open && !this.#call) {
        this.#render();
        this.#focusField();
      }
    } catch {
      // no number to show
    }
  }

  // The conversation survives a reload or a change of language, and goes when the tab closes.
  #save() {
    try {
      sessionStorage.setItem(SAVED, JSON.stringify({ id: this.#sessionId, log: this.#log.slice(-40) }));
    } catch {
      // storage is blocked; the chat still works
    }
  }
  #restore() {
    try {
      const { id, log } = JSON.parse(sessionStorage.getItem(SAVED) ?? '{}');
      if (id && Array.isArray(log)) [this.#sessionId, this.#log] = [id, log];
    } catch {
      // start fresh
    }
  }

  // ── talking ───────────────────────────────────────────────────────

  async #startCall() {
    if (this.#call) return;
    const no = ++this.#callNo;
    const cancelled = () => no !== this.#callNo;
    this.#trouble = undefined;
    this.#call = { phase: 'connecting', muted: false, startedAt: 0, speaking: false };
    this.#render();
    this.#$<HTMLButtonElement>('.pill.main')?.focus();

    let mic: MediaStream;
    try {
      // asked first, so a blocked microphone doesn't use up a call
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      if (!cancelled()) this.#endCall(this.#t.noMic);
      return;
    }
    if (cancelled()) return stop(mic);
    this.#mic = mic;

    try {
      const [call, { join }] = await Promise.all([
        this.#post<{ callId: string; meeting: unknown; attendee: { AttendeeId: string }; maxCallSeconds: number }>('/call', {}),
        import('./call'),
      ]);
      if (cancelled()) return this.#tellEnded(call.callId);
      this.#callId = call.callId;
      const joined = await join(call, mic, this.#speaker, {
        live: () => !cancelled() && this.#live(call.maxCallSeconds),
        ended: () => !cancelled() && this.#endCall(this.#call?.phase === 'live' ? this.#t.ended : this.#t.callFailed),
        volume: (who, level) => !cancelled() && this.#volume(who, level),
      });
      if (cancelled()) joined.leave();
      else this.#joined = joined;
    } catch (e) {
      if (cancelled()) return;
      const limited = e instanceof ApiFailure && (e.code === 'too_many' || e.code === 'full');
      this.#endCall(limited ? this.#t.callLimit : this.#t.callFailed);
    }
  }

  #live(maxSeconds: number) {
    if (!this.#call || this.#call.phase === 'live') return;
    this.#call = { ...this.#call, phase: 'live', startedAt: Date.now() };
    this.#render();
    this.#$<HTMLButtonElement>('.pill.main')?.focus();
    this.#clock = setInterval(() => {
      const call = this.#call;
      if (!call) return;
      const s = Math.floor((Date.now() - call.startedAt) / 1000);
      const time = this.#$('.time');
      if (time) time.textContent = `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
      if (call.speaking && Date.now() - this.#lastHeard > 900) this.#showSpeaking(false);
      // the assistant says goodbye at the limit; this is only in case it can't
      if (s > maxSeconds + 45) this.#endCall(this.#t.ended);
    }, 500);
  }

  #volume(who: 'visitor' | 'assistant', level: number) {
    this.#$('.orb')?.style.setProperty('--aa-level', String(Math.min(1, level * 1.6)));
    if (who === 'assistant' && level > 0.03) {
      this.#lastHeard = Date.now();
      this.#showSpeaking(true);
    }
  }

  #showSpeaking(on: boolean) {
    if (!this.#call || this.#call.muted || this.#call.speaking === on) return;
    this.#call.speaking = on;
    const state = this.#$('.state');
    if (state) state.textContent = on ? this.#t.speaking : this.#t.listening;
  }

  #mute() {
    if (!this.#call) return;
    this.#call.muted = !this.#call.muted;
    this.#call.speaking = false;
    this.#joined?.mute(this.#call.muted);
    const { muted } = this.#call;
    this.#$('.state')!.textContent = muted ? this.#t.muted : this.#t.listening;
    this.#$('.mute')!.textContent = muted ? this.#t.unmute : this.#t.mute;
  }

  #endCall(say?: string) {
    if (!this.#call) return;
    this.#callNo++;
    this.#call = undefined;
    clearInterval(this.#clock);
    this.#joined?.leave();
    this.#joined = undefined;
    if (this.#mic) stop(this.#mic);
    this.#mic = undefined;
    if (this.#callId) this.#tellEnded(this.#callId);
    this.#callId = undefined;
    if (say) this.#trouble = { text: say };
    if (this.isConnected) {
      this.#render();
      if (this.#open) this.#focusField();
    }
  }

  /** Makes sure the call stops on Amazon's side too, so it stops costing money. */
  #tellEnded(callId: string) {
    void this.#post('/call/end', { callId }, true).catch(() => {});
  }

  #leavePage = () => {
    if (this.#callId) this.#tellEnded(this.#callId);
  };
}

function stop(mic: MediaStream) {
  for (const track of mic.getTracks()) track.stop();
}

if (!customElements.get('aung-assistant')) customElements.define('aung-assistant', AungAssistant);
