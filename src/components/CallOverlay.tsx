import React, { useEffect, useRef, useState } from 'react';
import {
  PhoneOff,
  Phone,
  Mic,
  MicOff,
  Video,
  VideoOff,
  RefreshCw,
  Minimize2,
  Maximize2,
  Columns2,
  Users,
  Link2,
  Check,
  MonitorUp,
  MonitorOff,
  Globe,
  Sparkles,
  Hand,
  Leaf,
} from 'lucide-react';
import { Avatar } from './Avatar';
import { api } from '../lib/api';
import { buildCallLink } from '../lib/callLinks';

export interface GroupCallParticipant {
  userId: number;
  displayName: string;
  avatarUrl: string | null;
}

export interface ActiveCallSession {
  callLogId?: number;
  peerUserId: number;
  peerName: string;
  peerAvatar: string | null;
  isVideo: boolean;
  direction: 'outgoing' | 'incoming';
  incomingOffer?: RTCSessionDescriptionInit;
  isGroup?: boolean;
  conversationId?: number;
  participants?: GroupCallParticipant[];
  autoJoin?: boolean;
}

interface CallOverlayProps {
  call: ActiveCallSession;
  wsSend: (payload: Record<string, unknown>) => boolean;
  wsBufferedAmount?: () => number;
  subscribeSignals: (handler: (sig: Record<string, unknown>) => void) => () => void;
  onEnd: (durationSeconds: number, finalStatus: 'ended' | 'missed' | 'rejected') => void;
}

interface RemotePeerMedia {
  userId: number;
  name: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
  relayFrameUrl?: string | null;
}

const DATA_SAVER_STORAGE_KEY = 'vc_call_data_saver';

function loadSavedDataSaver(): boolean {
  try {
    return localStorage.getItem(DATA_SAVER_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  { urls: 'stun:stun.nextcloud.com:443' },
];

const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: FALLBACK_ICE_SERVERS,
  iceCandidatePoolSize: 10,
  iceTransportPolicy: 'all',
  bundlePolicy: 'max-bundle',
  rtcpMuxPolicy: 'require',
};

let cachedClientRtcConfig: { config: RTCConfiguration; expiresAt: number } | null = null;

async function getGlobalRtcConfig(): Promise<RTCConfiguration> {
  const now = Date.now();
  if (cachedClientRtcConfig && now < cachedClientRtcConfig.expiresAt) {
    return cachedClientRtcConfig.config;
  }
  try {
    const res = await Promise.race([
      api.getIceServers(),
      new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 1800)),
    ]);
    if (res && Array.isArray(res.iceServers) && res.iceServers.length > 0) {
      const cfg: RTCConfiguration = {
        iceServers: res.iceServers,
        iceCandidatePoolSize: 10,
        iceTransportPolicy: 'all',
        bundlePolicy: 'max-bundle',
        rtcpMuxPolicy: 'require',
      };
      cachedClientRtcConfig = { config: cfg, expiresAt: now + 15 * 60 * 1000 };
      return cfg;
    }
  } catch {
    // Use global STUN fallback
  }
  return DEFAULT_RTC_CONFIG;
}

function optimizeSdpForDistance(sdp?: string, dataSaver = false): string | undefined {
  if (!sdp) return sdp;
  const lines = sdp.split('\r\n');
  let opusPayload: string | null = null;
  for (const line of lines) {
    const match = line.match(/^a=rtpmap:(\d+)\s+opus\/48000/i);
    if (match) {
      opusPayload = match[1];
      break;
    }
  }
  if (!opusPayload) return sdp;
  const targetAudioBps = dataSaver ? 18000 : 28000;
  const setParam = (line: string, key: string, value: string): string => {
    const re = new RegExp(`(^|[;\\s])${key}=[^;\\s]+`, 'i');
    if (re.test(line)) {
      return line.replace(re, `$1${key}=${value}`);
    }
    return `${line};${key}=${value}`;
  };
  const fmtpPrefix = `a=fmtp:${opusPayload} `;
  let updatedFmtp = false;
  const nextLines = lines.map((line) => {
    if (line.startsWith(fmtpPrefix)) {
      updatedFmtp = true;
      let next = line;
      next = setParam(next, 'minptime', '10');
      next = setParam(next, 'useinbandfec', '1');
      next = setParam(next, 'usedtx', '1');
      next = setParam(next, 'stereo', '0');
      next = setParam(next, 'sprop-stereo', '0');
      next = setParam(next, 'cbr', '0');
      next = setParam(next, 'maxplaybackrate', '48000');
      next = setParam(next, 'maxaveragebitrate', String(targetAudioBps));
      return next;
    }
    return line;
  });
  if (!updatedFmtp) {
    const idx = nextLines.findIndex((l) => l.startsWith(`a=rtpmap:${opusPayload} `));
    if (idx !== -1) {
      nextLines.splice(
        idx + 1,
        0,
        `a=fmtp:${opusPayload} minptime=10;useinbandfec=1;usedtx=1;stereo=0;sprop-stereo=0;cbr=0;maxplaybackrate=48000;maxaveragebitrate=${targetAudioBps}`
      );
    }
  }
  return nextLines.join('\r\n');
}

function preferEfficientVideoCodecs(pc: RTCPeerConnection, dataSaver = false): void {
  if (typeof RTCRtpSender === 'undefined' || typeof RTCRtpSender.getCapabilities !== 'function') {
    return;
  }
  try {
    const caps = RTCRtpSender.getCapabilities('video');
    if (!caps?.codecs?.length) return;
    const rank = (mime: string): number => {
      const m = mime.toLowerCase();
      if (dataSaver) {
        if (m === 'video/av1') return 0;
        if (m === 'video/vp9') return 1;
        if (m === 'video/h264') return 2;
        if (m === 'video/vp8') return 3;
      } else {
        if (m === 'video/vp9') return 0;
        if (m === 'video/h264') return 1;
        if (m === 'video/av1') return 2;
        if (m === 'video/vp8') return 3;
      }
      if (m.includes('rtx') || m.includes('red') || m.includes('ulpfec')) return 10;
      return 5;
    };
    const sorted = [...caps.codecs].sort((a, b) => rank(a.mimeType) - rank(b.mimeType));
    for (const t of pc.getTransceivers()) {
      const kind = t.sender?.track?.kind || t.receiver?.track?.kind;
      if (kind === 'video' && typeof t.setCodecPreferences === 'function') {
        t.setCodecPreferences(sorted);
      }
    }
  } catch {
    // Browser doesn't support codec reordering — continue safely with defaults
  }
}

function floatToInt16Base64(float32: Float32Array): string {
  const bytes = new Uint8Array(float32.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < float32.length; i++) {
    const clamped = Math.max(-1, Math.min(1, float32[i]));
    view.setInt16(i * 2, clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff, true);
  }
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

function base64ToFloat32(b64: string): Float32Array {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const view = new DataView(bytes.buffer);
  const count = Math.floor(bytes.length / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 0x8000;
  }
  return out;
}

async function tuneMediaSenders(
  pc: RTCPeerConnection,
  opts?: {
    maxBitrate?: number;
    maxFramerate?: number;
    scaleResolutionDownBy?: number;
    audioBitrate?: number;
    playoutDelaySec?: number;
  }
): Promise<void> {
  const maxBitrate = opts?.maxBitrate ?? 900_000;
  const maxFramerate = opts?.maxFramerate ?? 30;
  const scaleResolutionDownBy = opts?.scaleResolutionDownBy ?? 1;
  const audioBitrate = opts?.audioBitrate ?? 28_000;
  const playoutDelaySec = opts?.playoutDelaySec ?? 0.06;

  for (const sender of pc.getSenders()) {
    if (!sender.track || !sender.getParameters || !sender.setParameters) continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      const enc = params.encodings[0] as RTCRtpEncodingParameters & {
        priority?: RTCPriorityType;
        networkPriority?: RTCPriorityType;
      };
      if (sender.track.kind === 'video') {
        enc.maxBitrate = maxBitrate;
        enc.maxFramerate = maxFramerate;
        if (scaleResolutionDownBy >= 1) {
          enc.scaleResolutionDownBy = scaleResolutionDownBy;
        }
        enc.priority = 'medium';
        enc.networkPriority = 'low';
        params.degradationPreference = 'maintain-framerate';
      } else if (sender.track.kind === 'audio') {
        enc.maxBitrate = audioBitrate;
        enc.priority = 'high';
        enc.networkPriority = 'high';
      }
      await sender.setParameters(params);
    } catch {
      // Browser/device limits ignore unsupported parameter fields
    }
  }

  for (const receiver of pc.getReceivers()) {
    try {
      const r = receiver as RTCRtpReceiver & {
        playoutDelayHint?: number;
        jitterBufferTarget?: number;
      };
      if ('playoutDelayHint' in r) {
        r.playoutDelayHint = playoutDelaySec;
      }
      if ('jitterBufferTarget' in r && receiver.track?.kind === 'audio') {
        r.jitterBufferTarget = Math.round(playoutDelaySec * 1000);
      }
    } catch {
      // ignore
    }
  }
}

function useIsSpeaking(stream: MediaStream | null, enabled = true): boolean {
  const [speaking, setSpeaking] = useState(false);

  useEffect(() => {
    if (!enabled || !stream || stream.getAudioTracks().length === 0) {
      setSpeaking(false);
      return;
    }
    let alive = true;
    let ctx: AudioContext | null = null;
    let timer: number | null = null;
    let lastState = false;
    let silentTicks = 0;

    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      ctx = new Ctx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 128;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      timer = window.setInterval(() => {
        if (!alive) return;
        const track = stream.getAudioTracks()[0];
        if (!track || !track.enabled) {
          if (lastState) {
            lastState = false;
            setSpeaking(false);
          }
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / Math.max(1, data.length);
        const nowActive = avg > 20;
        if (nowActive) {
          silentTicks = 0;
          if (!lastState) {
            lastState = true;
            setSpeaking(true);
          }
        } else {
          silentTicks += 1;
          if (lastState && silentTicks >= 2) {
            lastState = false;
            setSpeaking(false);
          }
        }
      }, 110);
    } catch {
      // Audio analysis unavailable on this device
    }
    return () => {
      alive = false;
      if (timer !== null) clearInterval(timer);
      ctx?.close().catch(() => {});
    };
  }, [stream, enabled]);

  return speaking;
}

const VoiceWaveBars: React.FC<{ active: boolean; barCount?: number }> = ({
  active,
  barCount = 5,
}) => (
  <div className="flex items-center gap-[3px] h-4" aria-hidden="true">
    {[0.42, 0.92, 0.68, 1, 0.54, 0.82, 0.48].slice(0, barCount).map((h, idx) => (
      <span
        key={idx}
        className={`w-[3px] rounded-full transition-colors duration-150 ${
          active ? 'bg-[#4ade80] anim-wave-bar' : 'bg-white/25'
        }`}
        style={{
          height: `${active ? Math.round(h * 15) : 4}px`,
          animationDelay: `${idx * 85}ms`,
          willChange: active ? 'transform' : 'auto',
        }}
      />
    ))}
  </div>
);

const RemoteStreamView: React.FC<{
  peer: RemotePeerMedia;
  isVideo: boolean;
  handRaised?: boolean;
  isSpotlight?: boolean;
  onSelect?: () => void;
}> = ({ peer, isVideo, handRaised, isSpotlight, onSelect }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const isSpeaking = useIsSpeaking(peer.stream, Boolean(peer.stream));

  useEffect(() => {
    if (isVideo && videoRef.current && peer.stream) {
      videoRef.current.srcObject = peer.stream;
      videoRef.current.play().catch(() => {});
    }
    if (audioRef.current && peer.stream) {
      audioRef.current.srcObject = peer.stream;
      audioRef.current.play().catch(() => {});
    }
  }, [peer.stream, isVideo]);

  const hasLiveVideoTrack = Boolean(
    isVideo && peer.stream && peer.stream.getVideoTracks().some((t) => t.readyState === 'live')
  );

  return (
    <div
      onClick={onSelect}
      className={`relative rounded-[26px] overflow-hidden flex flex-col items-center justify-center min-h-[160px] transition-[border-color,box-shadow] duration-150 ${
        onSelect ? 'cursor-pointer' : ''
      } ${
        handRaised
          ? 'bg-[#1a180d] border border-amber-400 ring-2 ring-amber-400/70'
          : isSpeaking || isSpotlight
          ? 'bg-[#0f1712] border border-[#25d366] ring-2 ring-[#25d366]/80'
          : 'bg-[#131614] border border-white/[0.1]'
      }`}
      style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
    >
      {handRaised && (
        <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400 text-[#1a1302] text-[10.5px] font-bold shadow-lg">
          <Hand className="w-3 h-3" />
          <span>Hand raised</span>
        </div>
      )}
      {hasLiveVideoTrack ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          className="w-full h-full object-cover"
          style={{
            transform: 'translate3d(0,0,0)',
            backfaceVisibility: 'hidden',
            willChange: 'transform',
          }}
        />
      ) : isVideo && peer.relayFrameUrl ? (
        <img
          src={peer.relayFrameUrl}
          alt={peer.name}
          className="w-full h-full object-cover"
          style={{
            transform: 'translate3d(0,0,0)',
            backfaceVisibility: 'hidden',
            willChange: 'transform',
          }}
        />
      ) : (
        <div className="flex flex-col items-center justify-center p-4 gap-2.5">
          <div
            className={`rounded-full transition-[border-color] duration-150 ${
              isSpeaking
                ? 'ring-2 ring-[#25d366]'
                : 'ring-1 ring-white/15'
            }`}
          >
            <Avatar src={peer.avatarUrl || undefined} name={peer.name} size="md" />
          </div>
          {!isVideo && <VoiceWaveBars active={isSpeaking} />}
          <p className="text-[11.5px] text-zinc-300">
            {peer.stream || peer.relayFrameUrl
              ? isSpeaking
                ? 'Speaking…'
                : 'Connected'
              : 'Connecting…'}
          </p>
        </div>
      )}
      {peer.stream && <audio ref={audioRef} autoPlay playsInline className="hidden" />}
      <div className="bg-black/68 border border-white/[0.14] absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between px-3 py-1 rounded-full text-[11px] text-white">
        <span className="truncate font-medium">{peer.name}</span>
        {isSpeaking && <Mic className="w-3 h-3 text-[#4ade80] shrink-0" />}
      </div>
    </div>
  );
};

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  wsSend,
  wsBufferedAmount,
  subscribeSignals,
  onEnd,
}) => {
  const [status, setStatus] = useState<'ringing' | 'connecting' | 'connected'>(
    call.direction === 'outgoing' ? 'connecting' : 'ringing'
  );
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(!call.isVideo);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [minimized, setMinimized] = useState(false);
  const [splitScreen, setSplitScreen] = useState(false);
  const [screenSharing, setScreenSharing] = useState(false);
  const [linkCopied, setLinkCopied] = useState(false);
  const [localMediaStream, setLocalMediaStream] = useState<MediaStream | null>(null);
  const [remoteMediaStream, setRemoteMediaStream] = useState<MediaStream | null>(null);
  const [relayRemoteFrame, setRelayRemoteFrame] = useState<string | null>(null);
  const [relayMode, setRelayMode] = useState(false);
  const [dataSaver, setDataSaver] = useState<boolean>(() => loadSavedDataSaver());
  const dataSaverRef = useRef(dataSaver);
  dataSaverRef.current = dataSaver;
  const prevPacketStatsRef = useRef<Map<RTCPeerConnection, { lost: number; sent: number }>>(new Map());
  const [networkBadge, setNetworkBadge] = useState<string>(() =>
    loadSavedDataSaver()
      ? 'Data Saver'
      : call.isVideo
      ? 'Smooth'
      : 'HD Voice'
  );
  const [elapsed, setElapsed] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerMedia[]>([]);
  const [handRaised, setHandRaised] = useState(false);
  const [raisedHands, setRaisedHands] = useState<Map<number, string>>(() => new Map());
  const [handNotice, setHandNotice] = useState<string | null>(null);
  const [spotlightMode, setSpotlightMode] = useState(false);
  const [spotlightPeerId, setSpotlightPeerId] = useState<number | null>(null);
  const handNoticeTimerRef = useRef<number | null>(null);

  const screenStreamRef = useRef<MediaStream | null>(null);
  const canShareScreen =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const rawCameraStreamRef = useRef<MediaStream | null>(null);
  const switchingCamRef = useRef(false);
  const activeVideoDeviceIdRef = useRef<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const groupPcsRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingGroupIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const remoteOfferRef = useRef<RTCSessionDescriptionInit | null>(call.incomingOffer ?? null);
  const acceptedRef = useRef(call.direction === 'outgoing' || Boolean(call.autoJoin));
  const answeringRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const startedOfferRef = useRef(false);
  const statusRef = useRef(status);
  statusRef.current = status;
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const camOffRef = useRef(camOff);
  camOffRef.current = camOff;

  // Relay engine refs (activates automatically if P2P/TURN fails on strict carrier CGNAT/firewalls)
  const relayActiveRef = useRef(false);
  const relayAudioCtxRef = useRef<AudioContext | null>(null);
  const relayProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const relaySourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const relayPlayCtxRef = useRef<AudioContext | null>(null);
  const relayPlayCursorRef = useRef<Map<number, number>>(new Map());
  const relayVideoRafRef = useRef<number | null>(null);
  const relayCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const relayCaptureVideoRef = useRef<HTMLVideoElement | null>(null);
  const iceFailCountRef = useRef(0);
  const makingOfferRef = useRef(false);

  const attachRemoteStream = (stream: MediaStream) => {
    remoteStreamRef.current = stream;
    setRemoteMediaStream(stream);
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = stream;
      remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = stream;
      remoteAudioRef.current.play().catch(() => {});
    }
  };

  const stopRelayTransport = () => {
    relayActiveRef.current = false;
    setRelayMode(false);
    if (relayVideoRafRef.current !== null) {
      cancelAnimationFrame(relayVideoRafRef.current);
      relayVideoRafRef.current = null;
    }
    try {
      relayProcessorRef.current?.disconnect();
      relaySourceRef.current?.disconnect();
    } catch {
      // ignore
    }
    relayProcessorRef.current = null;
    relaySourceRef.current = null;
    relayAudioCtxRef.current?.close().catch(() => {});
    relayAudioCtxRef.current = null;
    if (relayCaptureVideoRef.current) {
      relayCaptureVideoRef.current.srcObject = null;
      relayCaptureVideoRef.current = null;
    }
  };

  const playRelayedAudioChunk = (fromUserId: number, b64: string, sampleRate: number) => {
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      if (!relayPlayCtxRef.current || relayPlayCtxRef.current.state === 'closed') {
        relayPlayCtxRef.current = new Ctx({ sampleRate: sampleRate || 24000 });
      }
      const ctx = relayPlayCtxRef.current;
      if (ctx.state === 'suspended') {
        void ctx.resume();
      }
      const samples = base64ToFloat32(b64);
      if (samples.length === 0) return;
      const buf = ctx.createBuffer(1, samples.length, sampleRate || 24000);
      buf.getChannelData(0).set(samples);
      const src = ctx.createBufferSource();
      src.buffer = buf;
      src.connect(ctx.destination);

      const now = ctx.currentTime;
      const prevCursor = relayPlayCursorRef.current.get(fromUserId) ?? now + 0.04;
      const startAt = prevCursor < now || prevCursor > now + 0.35 ? now + 0.045 : prevCursor;
      src.start(startAt);
      relayPlayCursorRef.current.set(fromUserId, startAt + buf.duration);
    } catch {
      // Ignore transient audio decode error
    }
  };

  const startRelayTransport = () => {
    if (relayActiveRef.current) return;
    relayActiveRef.current = true;
    setRelayMode(true);
    setStatus('connected');
    setMediaError(null);
    setNetworkBadge('Global Cloud Relay');

    if (call.isGroup && call.conversationId) {
      wsSend({ type: 'call:relay:ready', conversationId: call.conversationId });
    } else {
      wsSend({ type: 'call:relay:ready', toUserId: call.peerUserId });
    }

    // Audio PCM streaming over wss:// port 443 (16 kHz wideband + silence gate cuts data ~60%)
    const stream = localStreamRef.current;
    if (stream && stream.getAudioTracks().length > 0) {
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx({ sampleRate: 16000 });
          relayAudioCtxRef.current = ctx;
          const audioOnly = new MediaStream(stream.getAudioTracks());
          const source = ctx.createMediaStreamSource(audioOnly);
          const processor = ctx.createScriptProcessor(1024, 1, 1);
          relaySourceRef.current = source;
          relayProcessorRef.current = processor;

          let silentFrames = 0;
          processor.onaudioprocess = (ev) => {
            if (!relayActiveRef.current || mutedRef.current) return;
            if ((wsBufferedAmount?.() ?? 0) > 100_000) return;
            const input = ev.inputBuffer.getChannelData(0);
            // Simple RMS silence gate (DTX) — skip near-silent frames to save mobile data
            let sumSq = 0;
            for (let i = 0; i < input.length; i += 4) {
              sumSq += input[i] * input[i];
            }
            const rms = Math.sqrt(sumSq / Math.max(1, input.length / 4));
            if (rms < 0.004) {
              silentFrames += 1;
              if (silentFrames > 3) return;
            } else {
              silentFrames = 0;
            }
            const pcm = floatToInt16Base64(input);
            if (call.isGroup && call.conversationId) {
              wsSend({
                type: 'call:relay:audio',
                conversationId: call.conversationId,
                pcm,
                sr: ctx.sampleRate,
              });
            } else {
              wsSend({
                type: 'call:relay:audio',
                toUserId: call.peerUserId,
                pcm,
                sr: ctx.sampleRate,
              });
            }
          };
          source.connect(processor);
          processor.connect(ctx.destination);
        }
      } catch {
        // Fallback audio relay unavailable
      }
    }

    // Video frame relay loop paced by requestAnimationFrame + socket backpressure
    if (call.isVideo) {
      const hiddenVid = document.createElement('video');
      hiddenVid.muted = true;
      hiddenVid.playsInline = true;
      hiddenVid.autoplay = true;
      relayCaptureVideoRef.current = hiddenVid;
      if (!relayCanvasRef.current) {
        relayCanvasRef.current = document.createElement('canvas');
      }

      let lastSentAt = 0;
      const pumpVideo = (nowMs: number) => {
        if (!relayActiveRef.current) return;
        relayVideoRafRef.current = requestAnimationFrame(pumpVideo);

        if (camOffRef.current && !screenStreamRef.current) return;
        const activeVidStream = screenStreamRef.current || localStreamRef.current;
        if (!activeVidStream || activeVidStream.getVideoTracks().length === 0) return;
        if (hiddenVid.srcObject !== activeVidStream) {
          hiddenVid.srcObject = activeVidStream;
          hiddenVid.play().catch(() => {});
        }
        if (hiddenVid.readyState < 2 || hiddenVid.videoWidth === 0) return;

        // Low-data smooth pacing (~10-16fps on relay depending on socket queue & saver mode)
        const buffered = wsBufferedAmount?.() ?? 0;
        const saver = dataSaverRef.current;
        const minInterval = buffered > 60_000 || saver ? 110 : 62;
        if (nowMs - lastSentAt < minInterval || buffered > 140_000) return;
        lastSentAt = nowMs;

        const canvas = relayCanvasRef.current!;
        const targetW = buffered > 60_000 || saver ? 280 : 360;
        const ratio = hiddenVid.videoHeight / Math.max(1, hiddenVid.videoWidth);
        const targetH = Math.max(158, Math.round(targetW * ratio));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(hiddenVid, 0, 0, targetW, targetH);
        const q = buffered > 60_000 || saver ? 0.48 : 0.58;
        let frame = '';
        try {
          frame = canvas.toDataURL('image/webp', q);
          if (!frame.startsWith('data:image/webp')) {
            frame = canvas.toDataURL('image/jpeg', q);
          }
        } catch {
          frame = canvas.toDataURL('image/jpeg', q);
        }
        if (call.isGroup && call.conversationId) {
          wsSend({
            type: 'call:relay:video',
            conversationId: call.conversationId,
            frame,
          });
        } else {
          wsSend({
            type: 'call:relay:video',
            toUserId: call.peerUserId,
            frame,
          });
        }
      };
      relayVideoRafRef.current = requestAnimationFrame(pumpVideo);
    }
  };

  const flushPendingIce = async (pc: RTCPeerConnection) => {
    const queued = pendingIceRef.current.splice(0);
    for (const candidate of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidate
      }
    }
  };

  const flushPendingGroupIce = async (peerId: number, pc: RTCPeerConnection) => {
    const list = pendingGroupIceRef.current.get(peerId);
    if (!list || list.length === 0) return;
    pendingGroupIceRef.current.delete(peerId);
    for (const candidate of list) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(candidate));
      } catch {
        // ignore stale candidate
      }
    }
  };

  const getCameraStreamWithLadder = async (
    videoEnabled: boolean,
    facingMode: 'user' | 'environment'
  ): Promise<MediaStream> => {
    const audioConstraints: MediaTrackConstraints = {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      sampleRate: { ideal: 48000 },
      channelCount: { ideal: 1 },
    };

    if (!videoEnabled) {
      return navigator.mediaDevices.getUserMedia({ audio: audioConstraints, video: false });
    }

    const saver = dataSaverRef.current;
    const ladders: MediaTrackConstraints[] = saver
      ? [
          {
            facingMode,
            width: { ideal: 480 },
            height: { ideal: 360 },
            frameRate: { ideal: 24, max: 24 },
          },
          {
            facingMode,
            width: { ideal: 320 },
            height: { ideal: 240 },
            frameRate: { ideal: 20, max: 24 },
          },
        ]
      : [
          {
            facingMode,
            width: { ideal: 960 },
            height: { ideal: 540 },
            frameRate: { ideal: 30, min: 20, max: 30 },
          },
          {
            facingMode,
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 30, max: 30 },
          },
        ];

    let lastErr: unknown;
    for (const vConstraints of ladders) {
      try {
        return await navigator.mediaDevices.getUserMedia({
          audio: audioConstraints,
          video: vConstraints,
        });
      } catch (err) {
        lastErr = err;
      }
    }
    throw lastErr || new Error('Camera unavailable');
  };

  const ensureLocalStream = async (videoEnabled: boolean, facingMode: 'user' | 'environment') => {
    if (rawCameraStreamRef.current) {
      rawCameraStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = videoEnabled;
      });
      localStreamRef.current?.getVideoTracks().forEach((t) => {
        t.enabled = videoEnabled;
      });
      if (localVideoRef.current && videoEnabled && localStreamRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
        localVideoRef.current.play().catch(() => {});
      }
      return localStreamRef.current || rawCameraStreamRef.current;
    }
    try {
      const stream = await getCameraStreamWithLadder(videoEnabled, facingMode);
      stream.getVideoTracks().forEach((t) => {
        if ('contentHint' in t) {
          t.contentHint = 'motion';
        }
      });
      rawCameraStreamRef.current = stream;
      localStreamRef.current = stream;
      setLocalMediaStream(stream);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = stream;
        localVideoRef.current.play().catch(() => {});
      }
      setMediaError(null);
      return stream;
    } catch {
      if (videoEnabled) {
        try {
          const audioOnly = await getCameraStreamWithLadder(false, facingMode);
          rawCameraStreamRef.current = audioOnly;
          localStreamRef.current = audioOnly;
          setCamOff(true);
          setMediaError('Camera unavailable — continuing with voice only.');
          return audioOnly;
        } catch {
          setMediaError('Microphone or camera access was denied or unavailable.');
          return null;
        }
      }
      setMediaError('Microphone access was denied or unavailable.');
      return null;
    }
  };

  const cleanup = () => {
    stopRelayTransport();
    relayPlayCtxRef.current?.close().catch(() => {});
    relayPlayCtxRef.current = null;
    relayPlayCursorRef.current.clear();

    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    rawCameraStreamRef.current?.getTracks().forEach((t) => t.stop());
    rawCameraStreamRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    setScreenSharing(false);
    setLocalMediaStream(null);
    setRemoteMediaStream(null);
    setRelayRemoteFrame(null);
    pendingIceRef.current = [];
    pendingGroupIceRef.current.clear();
    prevPacketStatsRef.current.clear();
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    for (const pc of groupPcsRef.current.values()) {
      pc.close();
    }
    groupPcsRef.current.clear();
  };

  useEffect(() => {
    if (status !== 'connected') return;
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [status]);

  // Toggle low-data mode live during an active call
  const toggleDataSaver = async () => {
    const next = !dataSaverRef.current;
    setDataSaver(next);
    try {
      localStorage.setItem(DATA_SAVER_STORAGE_KEY, next ? '1' : '0');
    } catch {
      // ignore storage errors
    }
    const stream = rawCameraStreamRef.current;
    if (stream && call.isVideo) {
      for (const track of stream.getVideoTracks()) {
        try {
          await track.applyConstraints(
            next
              ? { width: { ideal: 480 }, height: { ideal: 360 }, frameRate: { ideal: 24, max: 24 } }
              : { width: { ideal: 960 }, height: { ideal: 540 }, frameRate: { ideal: 30, max: 30 } }
          );
        } catch {
          // device may ignore dynamic constraint changes
        }
      }
    }
    const pcs = call.isGroup
      ? Array.from(groupPcsRef.current.values())
      : pcRef.current
      ? [pcRef.current]
      : [];
    for (const pc of pcs) {
      await tuneMediaSenders(
        pc,
        next
          ? {
              maxBitrate: 280_000,
              maxFramerate: 24,
              scaleResolutionDownBy: 1.5,
              audioBitrate: 18_000,
              playoutDelaySec: 0.08,
            }
          : {
              maxBitrate: 900_000,
              maxFramerate: 30,
              scaleResolutionDownBy: 1,
              audioBitrate: 28_000,
              playoutDelaySec: 0.06,
            }
      );
    }
    setNetworkBadge(next ? 'Data Saver' : call.isVideo ? 'Smooth' : 'HD Voice');
  };

  // Adaptive network quality monitor (delta packet-loss, RTT & jitter buffer tuning across continents)
  useEffect(() => {
    if (status !== 'connected' || relayActiveRef.current) return;
    const timer = window.setInterval(async () => {
      const pcs = call.isGroup
        ? Array.from(groupPcsRef.current.values())
        : pcRef.current
        ? [pcRef.current]
        : [];
      for (const pc of pcs) {
        if (pc.connectionState !== 'connected') continue;
        try {
          const stats = await pc.getStats();
          let rttMs = 0;
          let totalLost = 0;
          let totalSent = 0;
          let availOutBps = 0;
          stats.forEach((report) => {
            if (report.type === 'candidate-pair' && report.state === 'succeeded') {
              if (typeof report.currentRoundTripTime === 'number') {
                rttMs = Math.round(report.currentRoundTripTime * 1000);
              }
              if (typeof report.availableOutgoingBitrate === 'number') {
                availOutBps = report.availableOutgoingBitrate;
              }
            } else if (
              report.type === 'remote-inbound-rtp' &&
              typeof report.packetsLost === 'number'
            ) {
              totalLost += Math.max(0, report.packetsLost);
            } else if (
              report.type === 'outbound-rtp' &&
              typeof report.packetsSent === 'number'
            ) {
              totalSent += Math.max(0, report.packetsSent);
            }
          });

          const prev = prevPacketStatsRef.current.get(pc) || { lost: totalLost, sent: totalSent };
          const dLost = Math.max(0, totalLost - prev.lost);
          const dSent = Math.max(0, totalSent - prev.sent);
          prevPacketStatsRef.current.set(pc, { lost: totalLost, sent: totalSent });
          const lossPct = dSent + dLost >= 10 ? (dLost / (dSent + dLost)) * 100 : 0;

          if (dataSaverRef.current) {
            const saverVideoBps = rttMs > 280 || lossPct >= 5 ? 180_000 : 280_000;
            const saverAudioBps = rttMs > 280 || lossPct >= 5 ? 16_000 : 18_000;
            await tuneMediaSenders(pc, {
              maxBitrate: saverVideoBps,
              maxFramerate: rttMs > 280 || lossPct >= 5 ? 18 : 24,
              scaleResolutionDownBy: rttMs > 280 || lossPct >= 5 ? 2 : 1.5,
              audioBitrate: saverAudioBps,
              playoutDelaySec: lossPct >= 3 || rttMs > 220 ? 0.12 : 0.08,
            });
            setNetworkBadge(rttMs > 0 ? `Saver · ${rttMs}ms` : 'Data Saver');
          } else if (rttMs > 260 || lossPct >= 5 || (availOutBps > 0 && availOutBps < 320_000)) {
            await tuneMediaSenders(pc, {
              maxBitrate: 220_000,
              maxFramerate: 18,
              scaleResolutionDownBy: 2,
              audioBitrate: 16_000,
              playoutDelaySec: 0.14,
            });
            setNetworkBadge(rttMs > 0 ? `Low Data · ${rttMs}ms` : 'Low Data');
          } else if (rttMs > 120 || lossPct >= 2 || (availOutBps > 0 && availOutBps < 750_000)) {
            await tuneMediaSenders(pc, {
              maxBitrate: 480_000,
              maxFramerate: 24,
              scaleResolutionDownBy: 1.25,
              audioBitrate: 24_000,
              playoutDelaySec: 0.09,
            });
            setNetworkBadge(rttMs > 0 ? `Balanced · ${rttMs}ms` : 'Balanced');
          } else {
            await tuneMediaSenders(pc, {
              maxBitrate: 900_000,
              maxFramerate: 30,
              scaleResolutionDownBy: 1,
              audioBitrate: 28_000,
              playoutDelaySec: 0.06,
            });
            setNetworkBadge(
              call.isVideo
                ? rttMs > 0
                  ? `Smooth · ${rttMs}ms`
                  : 'Smooth'
                : rttMs > 0
                ? `HD Voice · ${rttMs}ms`
                : 'HD Voice'
            );
          }
          break;
        } catch {
          // ignore stats read error
        }
      }
    }, 1500);
    return () => clearInterval(timer);
  }, [status, call.isGroup, call.isVideo, relayMode]);

  // Automatic seamless ICE recovery when switching Wi-Fi / mobile data or reconnecting
  useEffect(() => {
    if (status === 'ringing') return;
    const triggerRecovery = () => {
      const pc = pcRef.current;
      if (!pc || pc.signalingState === 'closed' || relayActiveRef.current) return;
      if (pc.iceConnectionState === 'disconnected' || pc.iceConnectionState === 'failed') {
        try {
          pc.restartIce();
          if (call.direction === 'outgoing') {
            void sendOfferOverPeer(pc, true);
          }
        } catch {
          // fallback handled by state listener
        }
      }
    };
    window.addEventListener('online', triggerRecovery);
    const navConn = (navigator as Navigator & { connection?: EventTarget }).connection;
    navConn?.addEventListener?.('change', triggerRecovery);
    return () => {
      window.removeEventListener('online', triggerRecovery);
      navConn?.removeEventListener?.('change', triggerRecovery);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, call.direction]);

  // Keep remote & local streams attached whenever elements mount, unminimize, or switch view
  useEffect(() => {
    if (remoteStreamRef.current) {
      attachRemoteStream(remoteStreamRef.current);
    }
    if (localStreamRef.current && localVideoRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
  }, [minimized, status, splitScreen, remotePeers.length, relayMode]);

  const sendOfferOverPeer = async (pc: RTCPeerConnection, iceRestart = false) => {
    if (makingOfferRef.current || pc.signalingState === 'closed') return;
    makingOfferRef.current = true;
    try {
      const offer = await pc.createOffer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: call.isVideo,
        ...(iceRestart ? { iceRestart: true } : {}),
      });
      preferEfficientVideoCodecs(pc, dataSaverRef.current);
      const tunedSdp = optimizeSdpForDistance(offer.sdp, dataSaverRef.current);
      const nextOffer: RTCSessionDescriptionInit = tunedSdp
        ? { type: offer.type, sdp: tunedSdp }
        : offer;
      await pc.setLocalDescription(nextOffer);
      const sent = wsSend({
        type: 'call:offer',
        toUserId: call.peerUserId,
        isVideo: call.isVideo,
        offer: nextOffer,
      });
      if (!sent) {
        window.setTimeout(() => {
          if (pcRef.current === pc && pc.signalingState !== 'closed') {
            wsSend({
              type: 'call:offer',
              toUserId: call.peerUserId,
              isVideo: call.isVideo,
              offer: pc.localDescription || nextOffer,
            });
          }
        }, 650);
      }
    } finally {
      makingOfferRef.current = false;
    }
  };

  const setupPeer = async (videoEnabled: boolean, facingMode: 'user' | 'environment') => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    const rtcCfg = await getGlobalRtcConfig();
    const pc = new RTCPeerConnection(rtcCfg);
    pcRef.current = pc;

    pc.onicecandidate = (e) => {
      if (e.candidate) {
        wsSend({
          type: 'call:ice',
          toUserId: call.peerUserId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      const stream = e.streams[0];
      if (stream) {
        attachRemoteStream(stream);
      } else {
        const current = remoteStreamRef.current || new MediaStream();
        current.addTrack(e.track);
        attachRemoteStream(current);
      }
      if (relayActiveRef.current) {
        stopRelayTransport();
      }
      setStatus('connected');
      setMediaError(null);
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'connected' || pc.iceConnectionState === 'completed') {
        iceFailCountRef.current = 0;
        if (relayActiveRef.current) {
          stopRelayTransport();
        }
        setStatus('connected');
        setMediaError(null);
      } else if (pc.iceConnectionState === 'failed') {
        iceFailCountRef.current += 1;
        if (iceFailCountRef.current >= 2) {
          startRelayTransport();
        } else {
          try {
            pc.restartIce();
            if (call.direction === 'outgoing') {
              void sendOfferOverPeer(pc, true);
            }
          } catch {
            startRelayTransport();
          }
        }
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        iceFailCountRef.current = 0;
        if (relayActiveRef.current) {
          stopRelayTransport();
        }
        setStatus('connected');
        setMediaError(null);
      } else if (pc.connectionState === 'failed') {
        startRelayTransport();
      }
    };

    const stream = await ensureLocalStream(videoEnabled, facingMode);
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      preferEfficientVideoCodecs(pc, dataSaverRef.current);
      void tuneMediaSenders(
        pc,
        dataSaverRef.current
          ? {
              maxBitrate: 280_000,
              maxFramerate: 24,
              scaleResolutionDownBy: 1.5,
              audioBitrate: 18_000,
              playoutDelaySec: 0.08,
            }
          : undefined
      );
    }

    return pc;
  };

  const completeIncomingAnswer = async (offer: RTCSessionDescriptionInit) => {
    if (answeringRef.current) return;
    answeringRef.current = true;
    try {
      const pc = pcRef.current || (await setupPeer(call.isVideo, facing));
      // Accept fresh offers smoothly including ICE restart re-offers from remote peers
      if (pc.signalingState === 'have-local-offer') {
        await pc.setLocalDescription({ type: 'rollback' }).catch(() => {});
      }
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushPendingIce(pc);
      const answer = await pc.createAnswer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: call.isVideo,
      });
      preferEfficientVideoCodecs(pc, dataSaverRef.current);
      const tunedSdp = optimizeSdpForDistance(answer.sdp, dataSaverRef.current);
      const nextAnswer: RTCSessionDescriptionInit = tunedSdp
        ? { type: answer.type, sdp: tunedSdp }
        : answer;
      await pc.setLocalDescription(nextAnswer);
      wsSend({
        type: 'call:answer',
        toUserId: call.peerUserId,
        answer: nextAnswer,
      });
    } catch {
      setMediaError('Switching to cloud relay…');
      startRelayTransport();
    } finally {
      answeringRef.current = false;
    }
  };

  const createGroupPeerConnection = async (peerId: number, peerName: string) => {
    const existing = groupPcsRef.current.get(peerId);
    if (existing) existing.close();

    const rtcCfg = await getGlobalRtcConfig();
    const pc = new RTCPeerConnection(rtcCfg);
    groupPcsRef.current.set(peerId, pc);

    const participantInfo = call.participants?.find((p) => p.userId === peerId);
    setRemotePeers((prev) => {
      if (prev.some((p) => p.userId === peerId)) return prev;
      return [
        ...prev,
        {
          userId: peerId,
          name: participantInfo?.displayName || peerName || `Member ${peerId}`,
          avatarUrl: participantInfo?.avatarUrl ?? null,
          stream: null,
        },
      ];
    });

    pc.onicecandidate = (e) => {
      if (e.candidate && call.conversationId) {
        wsSend({
          type: 'call:group:ice',
          conversationId: call.conversationId,
          toUserId: peerId,
          candidate: e.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (e) => {
      const incomingStream = e.streams[0];
      setRemotePeers((prev) =>
        prev.map((p) => {
          if (p.userId !== peerId) return p;
          if (incomingStream) return { ...p, stream: incomingStream };
          const next = p.stream || new MediaStream();
          next.addTrack(e.track);
          return { ...p, stream: next };
        })
      );
      if (relayActiveRef.current) {
        stopRelayTransport();
      }
      setStatus('connected');
    };

    pc.oniceconnectionstatechange = () => {
      if (pc.iceConnectionState === 'failed') {
        startRelayTransport();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        if (relayActiveRef.current) {
          stopRelayTransport();
        }
        setStatus('connected');
      } else if (pc.connectionState === 'failed') {
        startRelayTransport();
      }
    };

    const stream = await ensureLocalStream(call.isVideo, facing);
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      preferEfficientVideoCodecs(pc, dataSaverRef.current);
      void tuneMediaSenders(
        pc,
        dataSaverRef.current
          ? {
              maxBitrate: 280_000,
              maxFramerate: 24,
              scaleResolutionDownBy: 1.5,
              audioBitrate: 18_000,
              playoutDelaySec: 0.08,
            }
          : undefined
      );
    }
    return pc;
  };

  // Start outgoing 1-to-1 or Group call immediately
  useEffect(() => {
    if (call.direction !== 'outgoing' || startedOfferRef.current) return;
    startedOfferRef.current = true;

    if (call.isGroup && call.conversationId) {
      (async () => {
        await ensureLocalStream(call.isVideo, facing);
        wsSend({
          type: 'call:group:ring',
          conversationId: call.conversationId,
          conversationName: call.peerName,
          isVideo: call.isVideo,
        });
        setStatus('connecting');
      })();
      return cleanup;
    }

    (async () => {
      const pc = await setupPeer(call.isVideo, facing);
      try {
        await sendOfferOverPeer(pc, false);
      } catch {
        setMediaError('Could not initiate call offer.');
      }
    })();

    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ensure cleanup on unmount for incoming calls too, and auto-join group calls when tapped from banner
  useEffect(() => {
    if (call.direction !== 'incoming') return;
    if (call.isGroup && call.conversationId && call.autoJoin && !acceptedRef.current) {
      acceptedRef.current = true;
      setStatus('connecting');
      (async () => {
        await ensureLocalStream(call.isVideo, facing);
        wsSend({
          type: 'call:group:join',
          conversationId: call.conversationId,
          isVideo: call.isVideo,
        });
      })();
    }
    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Automatic fair-distance ICE recovery & WebSocket Cloud Relay fallback once call is accepted/connecting
  useEffect(() => {
    if (status !== 'connecting') return;
    const iceTimer = window.setTimeout(() => {
      if (statusRef.current !== 'connecting' || relayActiveRef.current) return;
      if (!call.isGroup && pcRef.current && call.direction === 'outgoing') {
        try {
          pcRef.current.restartIce();
          void sendOfferOverPeer(pcRef.current, true);
        } catch {
          // ignore
        }
      }
    }, 4200);

    const relayTimer = window.setTimeout(() => {
      if (statusRef.current !== 'connecting' || relayActiveRef.current) return;
      // Don't start relay if group call has nobody else joined yet
      if (call.isGroup && groupPcsRef.current.size === 0) return;
      startRelayTransport();
    }, 8500);

    return () => {
      clearTimeout(iceTimer);
      clearTimeout(relayTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, call.isGroup, call.direction]);

  // Lossless FIFO WebSocket signal listener (zero dropped ICE candidates / answers / relay frames)
  useEffect(() => {
    return subscribeSignals((signal) => {
      const type = String(signal['type'] || '');
      const fromId = Number(signal['fromUserId']);
      const fromName = String(signal['fromName'] || `User ${fromId}`);
      const fromAvatar = (signal['fromAvatar'] as string | null) ?? null;

      if (call.isGroup && call.conversationId) {
        const convId = Number(signal['conversationId']);
        if (convId !== call.conversationId) return;

        if (type === 'call:hand' && fromId) {
          const isRaised = Boolean(signal['raised']);
          setRaisedHands((prev) => {
            const next = new Map(prev);
            if (isRaised) next.set(fromId, fromName);
            else next.delete(fromId);
            return next;
          });
          if (isRaised) {
            if (handNoticeTimerRef.current) window.clearTimeout(handNoticeTimerRef.current);
            setHandNotice(`${fromName} raised their hand`);
            handNoticeTimerRef.current = window.setTimeout(() => setHandNotice(null), 3500);
          }
          return;
        }

        if (type === 'call:relay:ready' && fromId) {
          setRemotePeers((prev) => {
            if (prev.some((p) => p.userId === fromId)) return prev;
            return [
              ...prev,
              { userId: fromId, name: fromName, avatarUrl: fromAvatar, stream: null },
            ];
          });
          if (!relayActiveRef.current && acceptedRef.current) {
            startRelayTransport();
          }
          return;
        }
        if (type === 'call:relay:audio' && fromId) {
          if (typeof signal['pcm'] === 'string') {
            playRelayedAudioChunk(fromId, signal['pcm'], Number(signal['sr']) || 24000);
            if (statusRef.current !== 'connected') setStatus('connected');
          }
          return;
        }
        if (type === 'call:relay:video' && fromId) {
          const frame = typeof signal['frame'] === 'string' ? signal['frame'] : null;
          if (frame) {
            setRemotePeers((prev) => {
              const exists = prev.some((p) => p.userId === fromId);
              if (!exists) {
                return [
                  ...prev,
                  {
                    userId: fromId,
                    name: fromName,
                    avatarUrl: fromAvatar,
                    stream: null,
                    relayFrameUrl: frame,
                  },
                ];
              }
              return prev.map((p) =>
                p.userId === fromId ? { ...p, relayFrameUrl: frame } : p
              );
            });
            if (statusRef.current !== 'connected') setStatus('connected');
          }
          return;
        }

        if (type === 'call:group:join' && fromId) {
          (async () => {
            const pc = await createGroupPeerConnection(fromId, fromName);
            try {
              const offer = await pc.createOffer({
                offerToReceiveAudio: true,
                offerToReceiveVideo: call.isVideo,
              });
              const tunedSdp = optimizeSdpForDistance(offer.sdp);
              const nextOffer: RTCSessionDescriptionInit = tunedSdp
                ? { type: offer.type, sdp: tunedSdp }
                : offer;
              await pc.setLocalDescription(nextOffer);
              wsSend({
                type: 'call:group:offer',
                conversationId: call.conversationId,
                toUserId: fromId,
                isVideo: call.isVideo,
                offer: nextOffer,
              });
            } catch {
              // ignore offer failure
            }
          })();
        } else if (type === 'call:group:offer' && signal['offer'] && fromId) {
          (async () => {
            const pc = await createGroupPeerConnection(fromId, fromName);
            try {
              await pc.setRemoteDescription(
                new RTCSessionDescription(signal['offer'] as RTCSessionDescriptionInit)
              );
              await flushPendingGroupIce(fromId, pc);
              const answer = await pc.createAnswer({
                offerToReceiveAudio: true,
                offerToReceiveVideo: call.isVideo,
              });
              const tunedSdp = optimizeSdpForDistance(answer.sdp);
              const nextAnswer: RTCSessionDescriptionInit = tunedSdp
                ? { type: answer.type, sdp: tunedSdp }
                : answer;
              await pc.setLocalDescription(nextAnswer);
              wsSend({
                type: 'call:group:answer',
                conversationId: call.conversationId,
                toUserId: fromId,
                answer: nextAnswer,
              });
              setStatus('connected');
            } catch {
              // ignore
            }
          })();
        } else if (type === 'call:group:answer' && signal['answer'] && fromId) {
          const pc = groupPcsRef.current.get(fromId);
          if (pc) {
            pc.setRemoteDescription(
              new RTCSessionDescription(signal['answer'] as RTCSessionDescriptionInit)
            )
              .then(async () => {
                await flushPendingGroupIce(fromId, pc);
                setStatus('connected');
              })
              .catch(() => undefined);
          }
        } else if (type === 'call:group:ice' && signal['candidate'] && fromId) {
          const cand = signal['candidate'] as RTCIceCandidateInit;
          const pc = groupPcsRef.current.get(fromId);
          if (pc && pc.remoteDescription) {
            pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
          } else {
            const list = pendingGroupIceRef.current.get(fromId) || [];
            list.push(cand);
            pendingGroupIceRef.current.set(fromId, list);
          }
        } else if (type === 'call:group:leave' && fromId) {
          const pc = groupPcsRef.current.get(fromId);
          if (pc) {
            pc.close();
            groupPcsRef.current.delete(fromId);
          }
          pendingGroupIceRef.current.delete(fromId);
          setRemotePeers((prev) => prev.filter((p) => p.userId !== fromId));
        }
        return;
      }

      if (fromId !== call.peerUserId) return;

      if (type === 'call:relay:ready') {
        if (!relayActiveRef.current && acceptedRef.current) {
          startRelayTransport();
        }
      } else if (type === 'call:relay:audio' && typeof signal['pcm'] === 'string') {
        if (acceptedRef.current) {
          playRelayedAudioChunk(fromId, signal['pcm'], Number(signal['sr']) || 24000);
          if (statusRef.current !== 'connected') setStatus('connected');
        }
      } else if (type === 'call:relay:video' && typeof signal['frame'] === 'string') {
        if (acceptedRef.current) {
          setRelayRemoteFrame(signal['frame']);
          if (statusRef.current !== 'connected') setStatus('connected');
        }
      } else if (type === 'call:offer' && signal['offer']) {
        const offer = signal['offer'] as RTCSessionDescriptionInit;
        remoteOfferRef.current = offer;
        if (acceptedRef.current) {
          void completeIncomingAnswer(offer);
        }
      } else if (type === 'call:answer' && signal['answer'] && pcRef.current) {
        const pc = pcRef.current;
        pc.setRemoteDescription(
          new RTCSessionDescription(signal['answer'] as RTCSessionDescriptionInit)
        )
          .then(async () => {
            await flushPendingIce(pc);
            setStatus('connected');
          })
          .catch(() => undefined);
      } else if (type === 'call:ice' && signal['candidate']) {
        const cand = signal['candidate'] as RTCIceCandidateInit;
        const pc = pcRef.current;
        if (pc && pc.remoteDescription) {
          pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => undefined);
        } else {
          pendingIceRef.current.push(cand);
        }
      } else if (type === 'call:reject') {
        cleanup();
        onEnd(elapsed, 'rejected');
      } else if (type === 'call:hangup') {
        cleanup();
        onEnd(elapsed, 'ended');
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribeSignals, call.isGroup, call.conversationId, call.peerUserId]);

  const handleAccept = async () => {
    acceptedRef.current = true;
    setStatus('connecting');
    if (call.isGroup && call.conversationId) {
      await ensureLocalStream(call.isVideo, facing);
      wsSend({
        type: 'call:group:join',
        conversationId: call.conversationId,
        isVideo: call.isVideo,
      });
      return;
    }

    await setupPeer(call.isVideo, facing);
    if (remoteOfferRef.current) {
      await completeIncomingAnswer(remoteOfferRef.current);
    }
  };

  const handleReject = () => {
    if (call.isGroup && call.conversationId) {
      wsSend({ type: 'call:group:leave', conversationId: call.conversationId });
    } else {
      wsSend({ type: 'call:reject', toUserId: call.peerUserId });
    }
    cleanup();
    onEnd(0, 'rejected');
  };

  const handleHangup = () => {
    if (call.isGroup && call.conversationId) {
      wsSend({ type: 'call:group:leave', conversationId: call.conversationId });
    } else {
      wsSend({ type: 'call:hangup', toUserId: call.peerUserId });
    }
    cleanup();
    onEnd(elapsed, status === 'connected' ? 'ended' : 'missed');
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    rawCameraStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
  };

  const toggleCam = async () => {
    const nextCamOff = !camOff;
    setCamOff(nextCamOff);
    rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextCamOff;
    });
    localStreamRef.current?.getVideoTracks().forEach((t) => {
      t.enabled = !nextCamOff;
    });
    if (!nextCamOff && !rawCameraStreamRef.current) {
      await ensureLocalStream(true, facing);
    }
  };

  const openCameraVideoOnly = async (
    targetFacing: 'user' | 'environment',
    preferredDeviceId?: string
  ): Promise<MediaStream | null> => {
    const saver = dataSaverRef.current;
    const baseVideo: MediaTrackConstraints = saver
      ? {
          width: { ideal: 480 },
          height: { ideal: 360 },
          frameRate: { ideal: 24, max: 24 },
        }
      : {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 30, max: 30 },
        };

    const attempts: MediaTrackConstraints[] = [];
    if (preferredDeviceId) {
      attempts.push({ ...baseVideo, deviceId: { exact: preferredDeviceId } });
    }
    attempts.push({ ...baseVideo, facingMode: { exact: targetFacing } });
    attempts.push({ ...baseVideo, facingMode: targetFacing });
    attempts.push(
      preferredDeviceId
        ? { deviceId: { exact: preferredDeviceId } }
        : { facingMode: { exact: targetFacing } }
    );
    attempts.push({ facingMode: targetFacing });

    for (const vConstraint of attempts) {
      try {
        return await navigator.mediaDevices.getUserMedia({ audio: false, video: vConstraint });
      } catch {
        // Try next constraint strategy
      }
    }
    return null;
  };

  const switchCamera = async () => {
    if (switchingCamRef.current || screenSharing) return;
    switchingCamRef.current = true;
    const prevFacing = facing;
    const nextFacing: 'user' | 'environment' = prevFacing === 'user' ? 'environment' : 'user';
    setMediaError(null);

    try {
      const existingAudio = rawCameraStreamRef.current?.getAudioTracks() || [];
      const currentVideoTrack = rawCameraStreamRef.current?.getVideoTracks()[0];
      const currentDeviceId =
        currentVideoTrack?.getSettings?.().deviceId || activeVideoDeviceIdRef.current || null;

      // Release the active hardware camera first (required on many Android/iOS devices)
      rawCameraStreamRef.current?.getVideoTracks().forEach((t) => {
        try {
          t.stop();
        } catch {
          // ignore
        }
      });

      // Tiny yield lets mobile camera HAL fully release before reopening opposite sensor
      await new Promise((r) => window.setTimeout(r, 80));

      let pickedDeviceId: string | undefined;
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        const cams = devices.filter((d) => d.kind === 'videoinput');
        if (cams.length > 1) {
          const otherCams = cams.filter((d) => d.deviceId && d.deviceId !== currentDeviceId);
          const wantedPattern =
            nextFacing === 'environment'
              ? /back|rear|environment|world/i
              : /front|user|facetime|selfie/i;
          const labelMatch = otherCams.find((d) => wantedPattern.test(d.label));
          pickedDeviceId = (labelMatch || otherCams[0])?.deviceId;
        }
      } catch {
        // ignore enumerate failure
      }

      let newVideoStream = await openCameraVideoOnly(nextFacing, pickedDeviceId);
      if (!newVideoStream && pickedDeviceId) {
        newVideoStream = await openCameraVideoOnly(nextFacing);
      }
      if (!newVideoStream) {
        // Fallback: re-open previous camera so user never gets stuck on black video
        const restoreStream = await openCameraVideoOnly(prevFacing);
        if (restoreStream) {
          const restoreTrack = restoreStream.getVideoTracks()[0];
          const restored = new MediaStream([...existingAudio, ...restoreStream.getVideoTracks()]);
          rawCameraStreamRef.current = restored;
          localStreamRef.current = restored;
          setLocalMediaStream(restored);
          if (restoreTrack) {
            restoreTrack.enabled = !camOffRef.current;
            activeVideoDeviceIdRef.current = restoreTrack.getSettings?.().deviceId || null;
            await replaceOutboundVideoTrack(restoreTrack);
          }
          if (localVideoRef.current) {
            localVideoRef.current.srcObject = restored;
            localVideoRef.current.play().catch(() => {});
          }
        }
        setMediaError('No second camera available on this device.');
        return;
      }

      const newTrack = newVideoStream.getVideoTracks()[0];
      if (newTrack) {
        newTrack.enabled = !camOffRef.current;
        if ('contentHint' in newTrack) {
          newTrack.contentHint = 'motion';
        }
        const settings = newTrack.getSettings?.();
        if (settings?.deviceId) {
          activeVideoDeviceIdRef.current = settings.deviceId;
        }
        if (settings?.facingMode === 'environment' || settings?.facingMode === 'user') {
          setFacing(settings.facingMode);
        } else {
          setFacing(nextFacing);
        }
      } else {
        setFacing(nextFacing);
      }

      const nextRaw = new MediaStream([...existingAudio, ...newVideoStream.getVideoTracks()]);
      rawCameraStreamRef.current = nextRaw;
      localStreamRef.current = nextRaw;
      setLocalMediaStream(nextRaw);
      if (newTrack) {
        await replaceOutboundVideoTrack(newTrack);
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = nextRaw;
        localVideoRef.current.play().catch(() => {});
      }
    } catch {
      setMediaError('Camera switch unavailable on this device.');
    } finally {
      switchingCamRef.current = false;
    }
  };

  const replaceOutboundVideoTrack = async (nextTrack: MediaStreamTrack | null) => {
    const pcs = call.isGroup
      ? Array.from(groupPcsRef.current.values())
      : pcRef.current
      ? [pcRef.current]
      : [];
    for (const pc of pcs) {
      const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && nextTrack) {
        try {
          await sender.replaceTrack(nextTrack);
        } catch {
          // ignore if peer closed
        }
      }
    }
  };

  const stopScreenShare = async () => {
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    setScreenSharing(false);
    const camTrack = localStreamRef.current?.getVideoTracks()[0] || null;
    if (camTrack) {
      camTrack.enabled = !camOff;
      await replaceOutboundVideoTrack(camTrack);
    }
    if (localVideoRef.current && localStreamRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
  };

  const toggleScreenShare = async () => {
    if (screenSharing) {
      await stopScreenShare();
      return;
    }
    if (!canShareScreen) {
      setMediaError('Screen sharing is not supported on this browser or device.');
      return;
    }
    if (!call.isVideo) {
      setMediaError('Start a video call to share your screen.');
      return;
    }
    try {
      let displayStream: MediaStream;
      try {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 120, max: 120 } },
          audio: false,
        });
      } catch {
        displayStream = await navigator.mediaDevices.getDisplayMedia({
          video: { frameRate: { ideal: 60, max: 60 } },
          audio: false,
        });
      }
      const screenTrack = displayStream.getVideoTracks()[0];
      if (!screenTrack) return;
      if ('contentHint' in screenTrack) {
        screenTrack.contentHint = 'detail';
      }
      screenStreamRef.current = displayStream;
      setScreenSharing(true);
      setMediaError(null);
      await replaceOutboundVideoTrack(screenTrack);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
        localVideoRef.current.play().catch(() => {});
      }
      screenTrack.onended = () => {
        void stopScreenShare();
      };
    } catch {
      // user cancelled or device denied screen capture
    }
  };

  const shareCallLink = async () => {
    const convId = call.conversationId || 0;
    if (!convId) return;
    const link = buildCallLink(convId, call.isVideo, call.peerName);
    try {
      if (navigator.share) {
        await navigator.share({
          title: `Join ${call.peerName} on VibeChat`,
          text: `Tap to join my ${call.isVideo ? 'video' : 'voice'} call: ${call.peerName}`,
          url: link,
        });
        return;
      }
    } catch {
      // fall through to clipboard
    }
    try {
      await navigator.clipboard.writeText(link);
      setLinkCopied(true);
      window.setTimeout(() => setLinkCopied(false), 2200);
    } catch {
      setMediaError('Could not copy call link.');
    }
  };

  const localSpeaking = useIsSpeaking(localMediaStream, !muted && status !== 'ringing');
  const remoteSpeaking = useIsSpeaking(remoteMediaStream, !call.isGroup && status === 'connected');

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  const groupTotalCount = remotePeers.length + 1;
  const groupFullVideoPeer =
    call.isGroup && call.isVideo && remotePeers.length === 1 ? remotePeers[0] : null;
  const useGroupSplitGrid = call.isGroup && (!call.isVideo || groupTotalCount >= 3);
  const groupFullPeerSpeaking = useIsSpeaking(
    groupFullVideoPeer?.stream ?? null,
    Boolean(groupFullVideoPeer?.stream)
  );

  const hasRemoteRtcVideo = Boolean(
    remoteMediaStream && remoteMediaStream.getVideoTracks().some((t) => t.readyState === 'live')
  );

  // Keep group single-peer stream attached when switching between full-screen and 3+ grid
  useEffect(() => {
    if (!groupFullVideoPeer) return;
    if (remoteVideoRef.current && groupFullVideoPeer.stream) {
      remoteVideoRef.current.srcObject = groupFullVideoPeer.stream;
      remoteVideoRef.current.play().catch(() => {});
    }
    if (remoteAudioRef.current && groupFullVideoPeer.stream) {
      remoteAudioRef.current.srcObject = groupFullVideoPeer.stream;
      remoteAudioRef.current.play().catch(() => {});
    }
  }, [groupFullVideoPeer, groupFullVideoPeer?.stream, minimized]);

  const audioElement = !call.isGroup || Boolean(groupFullVideoPeer) ? (
    <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />
  ) : null;

  if (minimized) {
    return (
      <>
        {audioElement}
        <div
          className="bg-black/82 border border-white/[0.14] shadow-2xl fixed bottom-24 right-4 z-[90] w-44 rounded-2xl p-3 flex items-center justify-between gap-2"
          style={{ transform: 'translate3d(0,0,0)' }}
        >
          <div className="min-w-0">
            <p className="text-[12.5px] font-semibold text-white truncate">{call.peerName}</p>
            <p className="text-[11px] text-[#25d366] tabular-nums">
              {status === 'connected' ? `${mm}:${ss}` : status}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setMinimized(false)}
            aria-label="Expand call"
            className="w-8 h-8 rounded-full bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-white flex items-center justify-center"
          >
            <Maximize2 className="w-4 h-4" />
          </button>
        </div>
      </>
    );
  }

  return (
    <>
      {audioElement}
      <div
        className="fixed inset-0 z-[90] flex flex-col justify-between p-4 sm:p-6 text-white overflow-hidden bg-[#0a0c0b]"
        style={{
          transform: 'translate3d(0,0,0)',
          contain: 'layout style paint',
        }}
      >
      {!call.isGroup && call.isVideo && !splitScreen && (
        <>
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={`absolute inset-0 w-full h-full object-cover bg-black transition-opacity duration-200 ${
              !hasRemoteRtcVideo && relayRemoteFrame ? 'opacity-0' : 'opacity-100'
            }`}
            style={{
              transform: 'translate3d(0,0,0)',
              backfaceVisibility: 'hidden',
              willChange: 'transform, opacity',
            }}
          />
          {!hasRemoteRtcVideo && relayRemoteFrame && (
            <img
              src={relayRemoteFrame}
              alt={call.peerName}
              className="absolute inset-0 w-full h-full object-cover bg-black"
              style={{
                transform: 'translate3d(0,0,0)',
                backfaceVisibility: 'hidden',
                willChange: 'transform',
              }}
            />
          )}
        </>
      )}
      {call.isGroup && call.isVideo && !useGroupSplitGrid && (
        groupFullVideoPeer?.stream ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={`absolute inset-0 w-full h-full object-cover bg-black transition-all duration-200 ${
              groupFullPeerSpeaking ? 'ring-4 ring-inset ring-[#25d366]/80' : ''
            }`}
            style={{
              transform: 'translate3d(0,0,0)',
              backfaceVisibility: 'hidden',
              willChange: 'transform',
            }}
          />
        ) : groupFullVideoPeer?.relayFrameUrl ? (
          <img
            src={groupFullVideoPeer.relayFrameUrl}
            alt={groupFullVideoPeer.name}
            className="absolute inset-0 w-full h-full object-cover bg-black"
            style={{
              transform: 'translate3d(0,0,0)',
              backfaceVisibility: 'hidden',
            }}
          />
        ) : (
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className={`absolute inset-0 w-full h-full object-cover bg-black transition-opacity duration-150 ${
              camOff && !screenSharing ? 'opacity-0' : 'opacity-100'
            }`}
            style={{
              transform:
                facing === 'user' && !screenSharing
                  ? 'scaleX(-1) translate3d(0,0,0)'
                  : 'translate3d(0,0,0)',
              backfaceVisibility: 'hidden',
              willChange: 'transform, opacity',
            }}
          />
        )
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/15 to-black/80 pointer-events-none" />

      <div className="relative z-10 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setMinimized(true)}
          aria-label="Minimize call"
          className="w-10 h-10 rounded-full bg-zinc-800 hover:bg-zinc-700 border border-white/10 flex items-center justify-center active:scale-95 transition-transform"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
        <span className="bg-black/68 border border-white/[0.14] px-3.5 py-1.5 rounded-full text-[11.5px] text-zinc-100 font-medium flex items-center gap-1.5">
          {call.isGroup ? (
            <Users className="w-3.5 h-3.5 text-[#4ade80]" />
          ) : (
            <Globe className="w-3.5 h-3.5 text-[#4ade80]" />
          )}
          <span>
            {call.isGroup
              ? call.isVideo
                ? useGroupSplitGrid
                  ? 'Group video · Split'
                  : 'Group video'
                : 'Group voice · Split'
              : call.isVideo
              ? splitScreen
                ? 'Video · Split'
                : 'Video call'
              : splitScreen
              ? 'Voice · Split'
              : 'Voice call'}
          </span>
          {status === 'connected' && (
            <span className="text-[#4ade80] font-semibold">· {networkBadge}</span>
          )}
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => void toggleDataSaver()}
            aria-label={dataSaver ? 'Turn off Data Saver' : 'Turn on Data Saver'}
            title={dataSaver ? 'Data Saver ON (low data)' : 'Enable Data Saver'}
            className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-95 transition-all ${
              dataSaver
                ? 'bg-[#25d366] text-[#07130a]'
                : 'bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-white'
            }`}
          >
            <Leaf className="w-4 h-4" />
          </button>
          {call.conversationId ? (
            <button
              type="button"
              onClick={() => void shareCallLink()}
              aria-label="Share call link"
              title={linkCopied ? 'Link copied!' : 'Share call link'}
              className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-95 transition-all ${
                linkCopied
                  ? 'bg-[#25d366] text-[#07130a]'
                  : 'bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-white'
              }`}
            >
              {linkCopied ? <Check className="w-4 h-4" /> : <Link2 className="w-4 h-4" />}
            </button>
          ) : null}
          {call.isGroup && (
            <button
              type="button"
              onClick={() => {
                setSpotlightMode((v) => {
                  const next = !v;
                  if (!next) setSpotlightPeerId(null);
                  return next;
                });
              }}
              aria-label={spotlightMode ? 'Exit spotlight view' : 'Speaker spotlight view'}
              title={spotlightMode ? 'Grid view' : 'Speaker spotlight'}
              className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-95 transition-all ${
                spotlightMode
                  ? 'bg-[#25d366] text-[#07130a]'
                  : 'bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-white'
              }`}
            >
              {spotlightMode ? <Columns2 className="w-4 h-4" /> : <Sparkles className="w-4 h-4" />}
            </button>
          )}
          {!call.isGroup ? (
            <button
              type="button"
              onClick={() => setSplitScreen((v) => !v)}
              aria-label={splitScreen ? 'Switch to full screen view' : 'Switch to split screen view'}
              title={splitScreen ? 'Full screen' : 'Split screen'}
              className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-95 transition-all ${
                splitScreen
                  ? 'bg-[#25d366] text-[#07130a]'
                  : 'bg-zinc-800 hover:bg-zinc-700 border border-white/10 text-white'
              }`}
            >
              {splitScreen ? <Maximize2 className="w-4 h-4" /> : <Columns2 className="w-4 h-4" />}
            </button>
          ) : !call.conversationId ? (
            <div className="w-10" />
          ) : null}
        </div>
      </div>
      {handNotice && (
        <div className="relative z-20 mx-auto mt-1 flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-amber-400 text-[#1a1302] text-[12px] font-semibold shadow-lg">
          <Hand className="w-3.5 h-3.5" />
          <span>{handNotice}</span>
        </div>
      )}

      {useGroupSplitGrid ? (
        <div className="relative z-10 flex-1 min-h-0 my-3 flex flex-col gap-2.5 overflow-y-auto no-scrollbar">
          <div className="text-center shrink-0">
            <h2 className="text-[19px] font-semibold truncate px-2">{call.peerName}</h2>
            <p className="text-[12px] text-zinc-300 tabular-nums">
              {status === 'connected' ? `${mm}:${ss}` : call.direction === 'incoming' && status === 'ringing' ? 'Incoming group call…' : 'Waiting for members…'} · {groupTotalCount} in call
            </p>
          </div>
          <div
            className={`flex-1 min-h-0 gap-2.5 transition-all duration-200 ease-out ${
              spotlightMode && remotePeers.length > 0
                ? 'flex flex-col'
                : `grid ${
                    remotePeers.length === 0
                      ? 'grid-rows-1'
                      : remotePeers.length === 1
                      ? 'grid-rows-2'
                      : 'grid-cols-2 auto-rows-fr'
                  }`
            }`}
          >
            {(() => {
              const spotPeer =
                spotlightMode && remotePeers.length > 0
                  ? remotePeers.find((p) => p.userId === spotlightPeerId) || remotePeers[0]
                  : null;
              if (spotPeer) {
                const restPeers = remotePeers.filter((p) => p.userId !== spotPeer.userId);
                return (
                  <>
                    <div className="flex-1 min-h-[240px] flex flex-col">
                      <RemoteStreamView
                        peer={spotPeer}
                        isVideo={call.isVideo}
                        handRaised={raisedHands.has(spotPeer.userId)}
                        isSpotlight
                      />
                    </div>
                    {restPeers.length > 0 && (
                      <div className="flex gap-2 overflow-x-auto no-scrollbar h-[120px] shrink-0">
                        {restPeers.map((peer) => (
                          <div key={peer.userId} className="w-[120px] h-full shrink-0 [&>div]:min-h-0 [&>div]:h-full">
                            <RemoteStreamView
                              peer={peer}
                              isVideo={call.isVideo}
                              handRaised={raisedHands.has(peer.userId)}
                              onSelect={() => setSpotlightPeerId(peer.userId)}
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </>
                );
              }
              return remotePeers.map((peer) => (
                <RemoteStreamView
                  key={peer.userId}
                  peer={peer}
                  isVideo={call.isVideo}
                  handRaised={raisedHands.has(peer.userId)}
                  onSelect={() => {
                    setSpotlightPeerId(peer.userId);
                    setSpotlightMode(true);
                  }}
                />
              ));
            })()}
            <div
              className={`relative rounded-[26px] overflow-hidden flex flex-col items-center justify-center ${
                spotlightMode && remotePeers.length > 0 ? 'h-[112px] shrink-0' : 'min-h-[160px]'
              } transition-[border-color,box-shadow] duration-150 ${
                handRaised
                  ? 'bg-[#1a180d] border border-amber-400 ring-2 ring-amber-400/70'
                  : localSpeaking
                  ? 'bg-[#0f1712] border border-[#25d366] ring-2 ring-[#25d366]/80'
                  : 'bg-[#131614] border border-white/[0.12]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              {handRaised && (
                <div className="absolute top-2.5 right-2.5 z-10 flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-400 text-[#1a1302] text-[10.5px] font-bold shadow-lg">
                  <Hand className="w-3 h-3" />
                  <span>Hand raised</span>
                </div>
              )}
              {call.isVideo ? (
                <>
                  <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full h-full object-cover transition-opacity duration-150 ${camOff && !screenSharing ? 'opacity-0' : 'opacity-100'}`}
                    style={{
                      transform:
                        facing === 'user' && !screenSharing
                          ? 'scaleX(-1) translate3d(0,0,0)'
                          : 'translate3d(0,0,0)',
                      backfaceVisibility: 'hidden',
                      willChange: 'transform, opacity',
                    }}
                  />
                  {camOff && !screenSharing && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#141714]">
                      <VideoOff className="w-6 h-6 text-zinc-400" />
                      <span className="text-[12px] text-zinc-400">Camera off</span>
                    </div>
                  )}
                </>
              ) : (
                <div className="flex flex-col items-center justify-center p-4 gap-2.5">
                  <div
                    className={`w-14 h-14 rounded-full flex items-center justify-center border transition-shadow duration-150 ${
                      muted
                        ? 'bg-white/10 border-white/15 text-zinc-300'
                        : localSpeaking
                        ? 'bg-[#25d366]/20 border-[#25d366] text-[#4ade80]'
                        : 'bg-[#25d366]/12 border-[#25d366]/40 text-[#4ade80]'
                    }`}
                  >
                    {muted ? <MicOff className="w-6 h-6" /> : <Mic className="w-6 h-6" />}
                  </div>
                  <VoiceWaveBars active={localSpeaking && !muted} />
                  <p className="text-[11.5px] text-zinc-300">
                    {muted ? 'Muted' : localSpeaking ? 'Speaking…' : 'In call'}
                  </p>
                </div>
              )}
              <div className="bg-black/68 border border-white/[0.14] absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between px-3 py-1 rounded-full text-[11px] text-white">
                <span className="truncate font-medium">
                  {screenSharing ? 'You · Sharing screen' : 'You'}
                </span>
                {muted ? (
                  <MicOff className="w-3 h-3 text-zinc-300 shrink-0" />
                ) : localSpeaking ? (
                  <Mic className="w-3 h-3 text-[#4ade80] shrink-0" />
                ) : null}
              </div>
            </div>
          </div>
          {mediaError && <p className="text-[12px] text-amber-300 text-center shrink-0">{mediaError}</p>}
        </div>
      ) : !call.isVideo && !call.isGroup && splitScreen ? (
        <div className="relative z-10 flex-1 min-h-0 my-3 flex flex-col gap-2">
          <div className="flex-1 min-h-0 grid grid-rows-2 gap-2.5 transition-all duration-200 ease-out">
            <div
              className={`relative rounded-[28px] overflow-hidden flex flex-col items-center justify-center gap-3 shadow-xl transition-[border-color,box-shadow] duration-150 ${
                remoteSpeaking
                  ? 'bg-[#0f1712] border border-[#25d366] ring-2 ring-[#25d366]/80'
                  : 'bg-[#131614] border border-white/[0.12]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              <div
                className={`rounded-full transition-[border-color] duration-150 ${
                  remoteSpeaking
                    ? 'ring-2 ring-[#25d366]'
                    : 'ring-1 ring-white/15'
                }`}
              >
                <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="lg" zoomGeneratedCircle={false} />
              </div>
              <VoiceWaveBars active={remoteSpeaking} barCount={7} />
              <div className="bg-black/68 border border-white/[0.14] absolute bottom-3 left-3 flex items-center gap-2 px-3.5 py-1 rounded-full text-[11.5px] text-white max-w-[85%]">
                <span className="truncate font-medium">{call.peerName}</span>
                <span className="text-[#4ade80] tabular-nums shrink-0">
                  {status === 'connected' ? `${mm}:${ss}` : status === 'connecting' ? 'Connecting…' : 'Ringing…'}
                </span>
              </div>
            </div>

            <div
              className={`relative rounded-[28px] overflow-hidden flex flex-col items-center justify-center gap-3 shadow-xl transition-[border-color,box-shadow] duration-150 ${
                localSpeaking && !muted
                  ? 'bg-[#0f1712] border border-[#25d366] ring-2 ring-[#25d366]/80'
                  : 'bg-[#131614] border border-white/[0.12]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center border transition-colors duration-150 ${
                  muted
                    ? 'bg-white/10 border-white/15 text-zinc-300'
                    : localSpeaking
                    ? 'bg-[#25d366]/20 border-[#25d366] text-[#4ade80]'
                    : 'bg-[#25d366]/12 border-[#25d366]/40 text-[#4ade80]'
                }`}
              >
                {muted ? <MicOff className="w-7 h-7" /> : <Mic className="w-7 h-7" />}
              </div>
              <VoiceWaveBars active={localSpeaking && !muted} barCount={7} />
              <div className="bg-black/68 border border-white/[0.14] absolute bottom-3 left-3 flex items-center gap-2 px-3.5 py-1 rounded-full text-[11.5px] text-white">
                <span className="font-medium">You</span>
                <span className="text-zinc-300">
                  {muted ? 'Muted' : localSpeaking ? 'Speaking' : 'Ready'}
                </span>
              </div>
            </div>
          </div>
          {mediaError && <p className="text-[12px] text-amber-300 text-center shrink-0">{mediaError}</p>}
        </div>
      ) : call.isVideo && splitScreen ? (
        <div className="relative z-10 flex-1 min-h-0 my-3 flex flex-col gap-2">
          <div className="flex-1 min-h-0 grid grid-rows-2 gap-2.5 transition-all duration-200 ease-out">
            <div
              className={`relative rounded-[28px] overflow-hidden bg-[#141714] border shadow-xl transition-[border-color,box-shadow] duration-150 ${
                remoteSpeaking
                  ? 'border-[#25d366] ring-2 ring-[#25d366]/80'
                  : 'border-white/[0.14]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className={`w-full h-full object-cover ${
                  !hasRemoteRtcVideo && relayRemoteFrame ? 'opacity-0' : 'opacity-100'
                }`}
                style={{
                  transform: 'translate3d(0,0,0)',
                  backfaceVisibility: 'hidden',
                  willChange: 'transform',
                }}
              />
              {!hasRemoteRtcVideo && relayRemoteFrame && (
                <img
                  src={relayRemoteFrame}
                  alt={call.peerName}
                  className="absolute inset-0 w-full h-full object-cover"
                  style={{ transform: 'translate3d(0,0,0)', backfaceVisibility: 'hidden' }}
                />
              )}
              {status !== 'connected' && (
                <div className="absolute inset-0 bg-[#0d100d]/85 flex flex-col items-center justify-center p-4 text-center">
                  <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="lg" zoomGeneratedCircle={false} />
                  <h2 className="text-[20px] font-semibold mt-3">{call.peerName}</h2>
                  <p className="text-[13px] text-zinc-300 mt-1 tabular-nums">
                    {call.direction === 'incoming' ? 'Incoming video call…' : status === 'connecting' ? 'Connecting…' : 'Ringing…'}
                  </p>
                </div>
              )}
              <div className="bg-black/68 border border-white/[0.14] absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1 rounded-full text-[11.5px] text-white max-w-[85%]">
                <span className="truncate font-medium">{call.peerName}</span>
                {status === 'connected' && (
                  <span className="text-[#4ade80] tabular-nums shrink-0">{mm}:{ss}</span>
                )}
                {remoteSpeaking && <Mic className="w-3 h-3 text-[#4ade80] shrink-0" />}
              </div>
            </div>

            <div
              className={`relative rounded-[28px] overflow-hidden bg-[#141714] border shadow-xl transition-[border-color,box-shadow] duration-150 ${
                localSpeaking
                  ? 'border-[#25d366] ring-2 ring-[#25d366]/80'
                  : 'border-white/[0.14]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`w-full h-full object-cover transition-opacity duration-150 ${camOff && !screenSharing ? 'opacity-0' : 'opacity-100'}`}
                style={{
                  transform:
                    facing === 'user' && !screenSharing
                      ? 'scaleX(-1) translate3d(0,0,0)'
                      : 'translate3d(0,0,0)',
                  backfaceVisibility: 'hidden',
                  willChange: 'transform, opacity',
                }}
              />
              {camOff && !screenSharing && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#141714]">
                  <VideoOff className="w-7 h-7 text-zinc-400" />
                  <span className="text-[12.5px] text-zinc-400">Camera off</span>
                </div>
              )}
              <div className="bg-black/68 border border-white/[0.14] absolute bottom-3 left-3 flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] text-white">
                <span className="font-medium">
                  {screenSharing ? 'You · Sharing screen' : 'You'}
                </span>
                {muted ? (
                  <MicOff className="w-3 h-3 text-zinc-300" />
                ) : localSpeaking ? (
                  <Mic className="w-3 h-3 text-[#4ade80]" />
                ) : null}
              </div>
            </div>
          </div>
          {mediaError && <p className="text-[12px] text-amber-300 text-center shrink-0">{mediaError}</p>}
        </div>
      ) : call.isGroup && call.isVideo ? (
        <div className="relative z-10 flex flex-col items-center text-center my-auto px-4">
          {!groupFullVideoPeer?.stream && !groupFullVideoPeer?.relayFrameUrl && (
            <>
              <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="xl" zoomGeneratedCircle={false} />
              <h2 className="text-[24px] font-semibold mt-4 truncate max-w-full">{call.peerName}</h2>
            </>
          )}
          <div className="bg-black/68 border border-white/[0.14] mt-3 px-4 py-1.5 rounded-full text-[13px] text-zinc-100 tabular-nums flex items-center gap-2">
            {(groupFullVideoPeer?.stream || groupFullVideoPeer?.relayFrameUrl) && (
              <span className="font-semibold truncate max-w-[160px]">{groupFullVideoPeer.name}</span>
            )}
            <span>
              {status === 'connected'
                ? `${mm}:${ss}`
                : call.direction === 'incoming' && status === 'ringing'
                ? 'Incoming group video call…'
                : groupFullVideoPeer
                ? 'Connecting…'
                : 'Waiting for members to join…'}
            </span>
            <span className="text-zinc-400">· {groupTotalCount}</span>
          </div>
          {mediaError && <p className="text-[12px] text-amber-300 mt-3 max-w-xs">{mediaError}</p>}
        </div>
      ) : (
        <div className="relative z-10 flex flex-col items-center text-center my-auto gap-3">
          {(!call.isVideo || status !== 'connected') && (
            <>
              <div
                className={`rounded-full transition-[border-color] duration-150 ${
                  remoteSpeaking
                    ? 'ring-2 ring-[#25d366]'
                    : 'ring-1 ring-white/15'
                }`}
              >
                <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="xl" zoomGeneratedCircle={false} />
              </div>
              <h2 className="text-[26px] font-semibold mt-2">{call.peerName}</h2>
            </>
          )}
          {!call.isVideo && status === 'connected' && (
            <VoiceWaveBars active={remoteSpeaking} barCount={7} />
          )}
          <p className="text-[13.5px] text-[#4ade80] tabular-nums drop-shadow">
            {status === 'connected'
              ? `${mm}:${ss}`
              : call.direction === 'incoming'
              ? 'Incoming call…'
              : status === 'connecting'
              ? 'Connecting…'
              : 'Ringing…'}
          </p>
          {mediaError && <p className="text-[12px] text-amber-300 mt-1 max-w-xs">{mediaError}</p>}
        </div>
      )}

      {call.isVideo && ((!call.isGroup && !splitScreen) || Boolean(groupFullVideoPeer?.stream || groupFullVideoPeer?.relayFrameUrl)) && (
        <div
          className={`anim-pop-in absolute bottom-28 right-5 z-20 w-32 h-44 rounded-2xl overflow-hidden border-2 bg-black transition-[border-color] duration-150 ${
            localSpeaking
              ? 'border-[#25d366]'
              : 'border-white/25'
          }`}
          style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
        >
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover transition-opacity duration-150 ${camOff && !screenSharing ? 'opacity-0' : 'opacity-100'}`}
            style={{
              transform:
                facing === 'user' && !screenSharing
                  ? 'scaleX(-1) translate3d(0,0,0)'
                  : 'translate3d(0,0,0)',
              backfaceVisibility: 'hidden',
              willChange: 'transform, opacity',
            }}
          />
          {camOff && !screenSharing && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-1 bg-[#141714]">
              <VideoOff className="w-5 h-5 text-zinc-400" />
              <span className="text-[10.5px] text-zinc-400">Camera off</span>
            </div>
          )}
        </div>
      )}

      <div className="relative z-10 flex items-center justify-center pb-5">
        <div className="bg-zinc-950/92 border border-white/[0.14] rounded-full p-2.5 flex items-center justify-center gap-3">
          {call.direction === 'incoming' && status === 'ringing' ? (
            <>
              <button
                type="button"
                onClick={handleReject}
                aria-label="Decline call"
                className="w-15 h-15 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center active:scale-95 transition-transform"
              >
                <PhoneOff className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={handleAccept}
                aria-label="Accept call"
                className="w-15 h-15 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#07130a] flex items-center justify-center active:scale-95 transition-transform"
              >
                <Phone className="w-6 h-6" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={toggleMute}
                aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
                className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
                  muted ? 'bg-white text-black' : 'bg-zinc-800 hover:bg-zinc-700 text-white border border-white/10'
                }`}
              >
                {muted ? <MicOff className="w-5 h-5" /> : <Mic className="w-5 h-5" />}
              </button>
              {call.isVideo && (
                <>
                  <button
                    type="button"
                    onClick={toggleCam}
                    aria-label={camOff ? 'Turn camera on' : 'Turn camera off'}
                    className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
                      camOff ? 'bg-white text-black' : 'bg-zinc-800 hover:bg-zinc-700 text-white border border-white/10'
                    }`}
                  >
                    {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                  </button>
                  <button
                    type="button"
                    onClick={() => void switchCamera()}
                    disabled={screenSharing}
                    aria-label={facing === 'user' ? 'Switch to back camera' : 'Switch to front camera'}
                    title={facing === 'user' ? 'Switch to back camera' : 'Switch to front camera'}
                    className="w-13 h-13 rounded-full bg-zinc-800 hover:bg-zinc-700 text-white border border-white/10 flex items-center justify-center disabled:opacity-45 active:scale-95 transition-transform"
                  >
                    <RefreshCw className="w-5 h-5" />
                  </button>
                  {canShareScreen && (
                    <button
                      type="button"
                      onClick={() => void toggleScreenShare()}
                      aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
                      title={screenSharing ? 'Stop sharing screen' : 'Share screen'}
                      className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
                        screenSharing
                          ? 'bg-[#25d366] text-[#07130a]'
                          : 'bg-zinc-800 hover:bg-zinc-700 text-white border border-white/10'
                      }`}
                    >
                      {screenSharing ? <MonitorOff className="w-5 h-5" /> : <MonitorUp className="w-5 h-5" />}
                    </button>
                  )}
                </>
              )}
              {call.isGroup && (
                <button
                  type="button"
                  onClick={() => {
                    const next = !handRaised;
                    setHandRaised(next);
                    if (call.conversationId) {
                      wsSend({
                        type: 'call:hand',
                        conversationId: call.conversationId,
                        raised: next,
                      });
                    }
                  }}
                  aria-label={handRaised ? 'Lower hand' : 'Raise hand'}
                  title={handRaised ? 'Lower hand' : 'Raise hand'}
                  className={`w-13 h-13 rounded-full flex items-center justify-center transition-colors ${
                    handRaised
                      ? 'bg-amber-400 text-[#1a1302]'
                      : 'bg-zinc-800 hover:bg-zinc-700 text-white border border-white/10'
                  }`}
                >
                  <Hand className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                onClick={handleHangup}
                aria-label="End call"
                className="w-14 h-14 rounded-full bg-rose-500 hover:bg-rose-600 text-white flex items-center justify-center active:scale-95 transition-transform"
              >
                <PhoneOff className="w-6 h-6" />
              </button>
            </>
          )}
        </div>
      </div>
      </div>
    </>
  );
};
