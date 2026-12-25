import {
  ConsoleLogger,
  DefaultDeviceController,
  DefaultMeetingSession,
  LogLevel,
  MeetingSessionConfiguration,
  type AudioVideoObserver,
} from 'amazon-chime-sdk-js';

/* Joins a call Amazon Connect has started. Loaded only when someone calls, because the library is large. */

export type CallEvents = {
  live: () => void;
  ended: () => void;
  /** loudness from 0 to 1 */
  volume: (who: 'visitor' | 'assistant', level: number) => void;
};

export type JoinedCall = { mute: (on: boolean) => void; leave: () => void };

/**
 * Lex goes deaf for a turn after perfect silence, which is what a muted microphone or noise-cancelling software sends.
 * A hiss too faint to notice, running all the time, keeps it listening.
 */
function withFaintNoise(mic: MediaStream) {
  const audio = new AudioContext();
  const noise = audio.createBuffer(1, audio.sampleRate * 2, audio.sampleRate);
  const samples = noise.getChannelData(0);
  for (let i = 0; i < samples.length; i++) samples[i] = (Math.random() * 2 - 1) * 0.003;

  const mixed = audio.createMediaStreamDestination();
  const hiss = audio.createBufferSource();
  hiss.buffer = noise;
  hiss.loop = true;
  hiss.connect(mixed);
  hiss.start();
  audio.createMediaStreamSource(mic).connect(mixed);
  void audio.resume();
  return { stream: mixed.stream, close: () => void audio.close().catch(() => {}) };
}

export async function join(
  { meeting, attendee }: { meeting: unknown; attendee: { AttendeeId: string } },
  mic: MediaStream,
  speaker: HTMLAudioElement,
  on: CallEvents,
): Promise<JoinedCall> {
  const logger = new ConsoleLogger('assistant', LogLevel.ERROR);
  const session = new DefaultMeetingSession(new MeetingSessionConfiguration(meeting, attendee), logger, new DefaultDeviceController(logger));
  const { audioVideo } = session;
  const me = attendee.AttendeeId;

  const outgoing = withFaintNoise(mic);

  let over = false;
  const finish = () => {
    if (over) return;
    over = true;
    audioVideo.removeObserver(observer);
    audioVideo.unbindAudioElement();
    void audioVideo.stopAudioInput().catch(() => {});
    outgoing.close();
    on.ended();
  };
  const observer: AudioVideoObserver = { audioVideoDidStart: on.live, audioVideoDidStop: finish };
  audioVideo.addObserver(observer);

  const heard = new Set<string>();
  audioVideo.realtimeSubscribeToAttendeeIdPresence((id, present) => {
    if (!present || heard.has(id)) return;
    heard.add(id);
    audioVideo.realtimeSubscribeToVolumeIndicator(id, (_, level) => {
      if (level !== null) on.volume(id === me ? 'visitor' : 'assistant', level);
    });
  });

  await audioVideo.bindAudioElement(speaker);
  await audioVideo.startAudioInput(outgoing.stream);
  audioVideo.start();

  return {
    mute: (on) => mic.getAudioTracks().forEach((track) => (track.enabled = !on)),
    leave: () => {
      audioVideo.stop();
      finish();
    },
  };
}
