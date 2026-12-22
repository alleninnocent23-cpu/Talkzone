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
  Aperture,
  Sparkles,
  Hand,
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

const FALLBACK_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun2.l.google.com:19302' },
  { urls: 'stun:stun3.l.google.com:19302' },
  { urls: 'stun:stun4.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  { urls: 'stun:global.stun.twilio.com:3478' },
];

const DEFAULT_RTC_CONFIG: RTCConfiguration = {
  iceServers: FALLBACK_ICE_SERVERS,
  iceCandidatePoolSize: 6,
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
        iceCandidatePoolSize: 8,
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

function optimizeSdpForDistance(sdp?: string): string | undefined {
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
  const fmtpPrefix = `a=fmtp:${opusPayload} `;
  let updatedFmtp = false;
  const nextLines = lines.map((line) => {
    if (line.startsWith(fmtpPrefix)) {
      updatedFmtp = true;
      let next = line;
      if (!next.includes('useinbandfec=1')) next += ';useinbandfec=1';
      if (!next.includes('maxaveragebitrate=')) next += ';maxaveragebitrate=64000';
      if (!next.includes('minptime=')) next += ';minptime=10';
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
        `a=fmtp:${opusPayload} minptime=10;useinbandfec=1;maxaveragebitrate=64000`
      );
    }
  }
  return nextLines.join('\r\n');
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
  opts?: { maxBitrate?: number; maxFramerate?: number; scaleResolutionDownBy?: number }
): Promise<void> {
  const maxBitrate = opts?.maxBitrate ?? 3_500_000;
  const maxFramerate = opts?.maxFramerate ?? 120;
  const scaleResolutionDownBy = opts?.scaleResolutionDownBy ?? 1;

  for (const sender of pc.getSenders()) {
    if (!sender.track || !sender.getParameters || !sender.setParameters) continue;
    try {
      const params = sender.getParameters();
      if (!params.encodings || params.encodings.length === 0) {
        params.encodings = [{}];
      }
      if (sender.track.kind === 'video') {
        params.encodings[0].maxBitrate = maxBitrate;
        params.encodings[0].maxFramerate = maxFramerate;
        if (scaleResolutionDownBy >= 1) {
          params.encodings[0].scaleResolutionDownBy = scaleResolutionDownBy;
        }
        params.degradationPreference = 'maintain-framerate';
      } else if (sender.track.kind === 'audio') {
        params.encodings[0].maxBitrate = 64_000;
      }
      await sender.setParameters(params);
    } catch {
      // Browser/device limits ignore unsupported parameter fields
    }
  }

  for (const receiver of pc.getReceivers()) {
    try {
      const r = receiver as RTCRtpReceiver & { playoutDelayHint?: number };
      if ('playoutDelayHint' in r) {
        r.playoutDelayHint = 0.04;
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
          ? 'bg-gradient-to-b from-amber-950/60 via-[#151713] to-[#0a0f0c] border border-amber-400/80 ring-2 ring-amber-400/60 shadow-[0_0_24px_rgba(251,191,36,0.3)]'
          : isSpeaking || isSpotlight
          ? 'bg-gradient-to-b from-emerald-950/75 via-[#111915] to-[#0a0f0c] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
          : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.1]'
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
            className={`rounded-full transition-shadow duration-150 ${
              isSpeaking
                ? 'ring-2 ring-[#25d366] shadow-[0_0_24px_rgba(37,211,102,0.55)]'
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
  const [networkBadge, setNetworkBadge] = useState<string>(call.isVideo ? '120fps' : 'HD Voice');
  const [elapsed, setElapsed] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerMedia[]>([]);
  const [bgBlurOn, setBgBlurOn] = useState(false);
  const [beautyLightOn, setBeautyLightOn] = useState(false);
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
  const processedStreamRef = useRef<MediaStream | null>(null);
  const effectVideoRef = useRef<HTMLVideoElement | null>(null);
  const effectCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const blurWorkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const fgWorkCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const effectRafRef = useRef<number | null>(null);
  const bgBlurRef = useRef(false);
  bgBlurRef.current = bgBlurOn;
  const beautyLightRef = useRef(false);
  beautyLightRef.current = beautyLightOn;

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

    // Audio PCM streaming over wss:// port 443
    const stream = localStreamRef.current;
    if (stream && stream.getAudioTracks().length > 0) {
      try {
        const Ctx =
          window.AudioContext ||
          (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx) {
          const ctx = new Ctx({ sampleRate: 24000 });
          relayAudioCtxRef.current = ctx;
          const audioOnly = new MediaStream(stream.getAudioTracks());
          const source = ctx.createMediaStreamSource(audioOnly);
          const processor = ctx.createScriptProcessor(1024, 1, 1);
          relaySourceRef.current = source;
          relayProcessorRef.current = processor;

          processor.onaudioprocess = (ev) => {
            if (!relayActiveRef.current || mutedRef.current) return;
            if ((wsBufferedAmount?.() ?? 0) > 120_000) return;
            const input = ev.inputBuffer.getChannelData(0);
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

        // Pace smoothly at ~20-30fps on relay depending on socket queue
        const buffered = wsBufferedAmount?.() ?? 0;
        const minInterval = buffered > 70_000 ? 90 : 38;
        if (nowMs - lastSentAt < minInterval || buffered > 180_000) return;
        lastSentAt = nowMs;

        const canvas = relayCanvasRef.current!;
        const targetW = buffered > 60_000 ? 320 : 440;
        const ratio = hiddenVid.videoHeight / Math.max(1, hiddenVid.videoWidth);
        const targetH = Math.max(180, Math.round(targetW * ratio));
        if (canvas.width !== targetW || canvas.height !== targetH) {
          canvas.width = targetW;
          canvas.height = targetH;
        }
        const ctx = canvas.getContext('2d');
        if (!ctx) return;
        ctx.drawImage(hiddenVid, 0, 0, targetW, targetH);
        const frame = canvas.toDataURL('image/jpeg', buffered > 60_000 ? 0.56 : 0.7);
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

    const ladders: MediaTrackConstraints[] = [
      {
        facingMode,
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 120, min: 30, max: 120 },
      },
      {
        facingMode,
        width: { ideal: 1280 },
        height: { ideal: 720 },
        frameRate: { ideal: 60, min: 24, max: 60 },
      },
      {
        facingMode,
        width: { ideal: 640 },
        height: { ideal: 480 },
        frameRate: { ideal: 30, max: 60 },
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

  const stopCameraEffectsPipeline = () => {
    if (effectRafRef.current !== null) {
      cancelAnimationFrame(effectRafRef.current);
      effectRafRef.current = null;
    }
    if (effectVideoRef.current) {
      effectVideoRef.current.srcObject = null;
    }
    if (processedStreamRef.current) {
      // Only stop generated canvas video tracks; never stop shared hardware mic audio tracks
      processedStreamRef.current.getVideoTracks().forEach((t) => t.stop());
      processedStreamRef.current = null;
    }
  };

  const cleanup = () => {
    stopRelayTransport();
    stopCameraEffectsPipeline();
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
    setBgBlurOn(false);
    setBeautyLightOn(false);
    setLocalMediaStream(null);
    setRemoteMediaStream(null);
    setRelayRemoteFrame(null);
    pendingIceRef.current = [];
    pendingGroupIceRef.current.clear();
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

  // Adaptive network distance monitor (auto-scales bitrate & framerate across continents via getStats)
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
          let lost = 0;
          stats.forEach((report) => {
            if (
              report.type === 'candidate-pair' &&
              report.state === 'succeeded' &&
              typeof report.currentRoundTripTime === 'number'
            ) {
              rttMs = Math.round(report.currentRoundTripTime * 1000);
            } else if (
              report.type === 'remote-inbound-rtp' &&
              typeof report.packetsLost === 'number'
            ) {
              lost += Math.max(0, report.packetsLost);
            }
          });
          if (rttMs > 240 || lost > 30) {
            await tuneMediaSenders(pc, {
              maxBitrate: 950_000,
              maxFramerate: 60,
              scaleResolutionDownBy: 1.5,
            });
            setNetworkBadge(rttMs > 0 ? `60fps · ${rttMs}ms` : '60fps · Global');
          } else if (rttMs > 110) {
            await tuneMediaSenders(pc, {
              maxBitrate: 1_900_000,
              maxFramerate: 90,
              scaleResolutionDownBy: 1,
            });
            setNetworkBadge(rttMs > 0 ? `90fps · ${rttMs}ms` : '90fps');
          } else {
            await tuneMediaSenders(pc, {
              maxBitrate: 3_500_000,
              maxFramerate: 120,
              scaleResolutionDownBy: 1,
            });
            setNetworkBadge(
              call.isVideo
                ? rttMs > 0
                  ? `120fps · ${rttMs}ms`
                  : '120fps HD'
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
    }, 2000);
    return () => clearInterval(timer);
  }, [status, call.isGroup, call.isVideo, relayMode]);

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
      const tunedSdp = optimizeSdpForDistance(offer.sdp);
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
      void tuneMediaSenders(pc);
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
      const tunedSdp = optimizeSdpForDistance(answer.sdp);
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
      void tuneMediaSenders(pc);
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

  const applyCameraEffectsPipeline = async (nextBlur: boolean, nextBeauty: boolean) => {
    const rawStream = rawCameraStreamRef.current;
    if (!rawStream || rawStream.getVideoTracks().length === 0) return;

    stopCameraEffectsPipeline();

    if (!nextBlur && !nextBeauty) {
      localStreamRef.current = rawStream;
      setLocalMediaStream(rawStream);
      const rawVideoTrack = rawStream.getVideoTracks()[0] || null;
      if (rawVideoTrack) rawVideoTrack.enabled = !camOffRef.current;
      if (!screenStreamRef.current) {
        await replaceOutboundVideoTrack(rawVideoTrack);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = rawStream;
          localVideoRef.current.play().catch(() => {});
        }
      }
      return;
    }

    if (!effectVideoRef.current) {
      const v = document.createElement('video');
      v.muted = true;
      v.playsInline = true;
      v.autoplay = true;
      effectVideoRef.current = v;
    }
    const srcVideo = effectVideoRef.current;
    srcVideo.srcObject = rawStream;
    await srcVideo.play().catch(() => {});

    if (!effectCanvasRef.current) {
      effectCanvasRef.current = document.createElement('canvas');
    }
    if (!blurWorkCanvasRef.current) {
      blurWorkCanvasRef.current = document.createElement('canvas');
    }
    if (!fgWorkCanvasRef.current) {
      fgWorkCanvasRef.current = document.createElement('canvas');
    }

    const outCanvas = effectCanvasRef.current;
    outCanvas.width = 720;
    outCanvas.height = 960;

    const renderFrame = () => {
      if (!bgBlurRef.current && !beautyLightRef.current) return;
      effectRafRef.current = requestAnimationFrame(renderFrame);

      if (srcVideo.readyState < 2 || srcVideo.videoWidth === 0) return;
      const maxEdge = 720;
      const scale = Math.min(1, maxEdge / Math.max(srcVideo.videoWidth, srcVideo.videoHeight));
      const w = Math.max(2, Math.round(srcVideo.videoWidth * scale));
      const h = Math.max(2, Math.round(srcVideo.videoHeight * scale));
      if (outCanvas.width !== w || outCanvas.height !== h) {
        outCanvas.width = w;
        outCanvas.height = h;
      }

      const ctx = outCanvas.getContext('2d');
      if (!ctx) return;

      const blurActive = bgBlurRef.current;
      const beautyActive = beautyLightRef.current;
      const beautyFilter = beautyActive
        ? 'brightness(1.17) contrast(1.06) saturate(1.1)'
        : 'none';

      if (blurActive) {
        // Step 1: Softly blurred room layer (downscaled pass + CSS blur for smooth GPU bokeh)
        const blurCanvas = blurWorkCanvasRef.current!;
        const bw = Math.max(64, Math.round(w / 6));
        const bh = Math.max(64, Math.round(h / 6));
        if (blurCanvas.width !== bw || blurCanvas.height !== bh) {
          blurCanvas.width = bw;
          blurCanvas.height = bh;
        }
        const bctx = blurCanvas.getContext('2d');
        if (bctx) {
          bctx.drawImage(srcVideo, 0, 0, bw, bh);
        }
        ctx.save();
        if ('filter' in ctx) {
          ctx.filter = beautyActive ? 'blur(9px) brightness(1.05)' : 'blur(10px)';
        }
        ctx.imageSmoothingEnabled = true;
        ctx.drawImage(blurCanvas, 0, 0, w, h);
        ctx.restore();

        // Step 2: Crisp centered feathered portrait silhouette cutout
        const fgCanvas = fgWorkCanvasRef.current!;
        if (fgCanvas.width !== w || fgCanvas.height !== h) {
          fgCanvas.width = w;
          fgCanvas.height = h;
        }
        const fctx = fgCanvas.getContext('2d');
        if (fctx) {
          fctx.clearRect(0, 0, w, h);
          fctx.save();
          if ('filter' in fctx) fctx.filter = beautyFilter;
          fctx.drawImage(srcVideo, 0, 0, w, h);
          fctx.restore();

          fctx.save();
          fctx.globalCompositeOperation = 'destination-in';
          fctx.translate(w * 0.5, h * 0.48);
          fctx.scale(1, (h * 0.48) / Math.max(1, w * 0.36));
          const rad = w * 0.42;
          const grad = fctx.createRadialGradient(0, 0, rad * 0.56, 0, 0, rad);
          grad.addColorStop(0, 'rgba(0,0,0,1)');
          grad.addColorStop(0.75, 'rgba(0,0,0,0.88)');
          grad.addColorStop(1, 'rgba(0,0,0,0)');
          fctx.fillStyle = grad;
          fctx.beginPath();
          fctx.arc(0, 0, rad, 0, Math.PI * 2);
          fctx.fill();
          fctx.restore();

          ctx.drawImage(fgCanvas, 0, 0, w, h);
        }
      } else {
        // Low-light & Beauty illumination pass without background blur
        ctx.save();
        if ('filter' in ctx) {
          ctx.filter = beautyFilter;
        }
        ctx.drawImage(srcVideo, 0, 0, w, h);
        ctx.restore();
      }

      if (beautyActive) {
        // Subtle warm ring-light radiance lift
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        ctx.globalAlpha = 0.08;
        ctx.fillStyle = '#fff3e0';
        ctx.fillRect(0, 0, w, h);
        ctx.restore();
      }
    };

    effectRafRef.current = requestAnimationFrame(renderFrame);

    const canvasCapture = outCanvas.captureStream(60);
    const outVideoTrack = canvasCapture.getVideoTracks()[0];
    if (outVideoTrack) {
      outVideoTrack.enabled = !camOffRef.current;
      if ('contentHint' in outVideoTrack) {
        outVideoTrack.contentHint = 'motion';
      }
    }
    const processed = new MediaStream([
      ...rawStream.getAudioTracks(),
      ...canvasCapture.getVideoTracks(),
    ]);
    processedStreamRef.current = processed;
    localStreamRef.current = processed;
    setLocalMediaStream(processed);
    if (!screenStreamRef.current && outVideoTrack) {
      await replaceOutboundVideoTrack(outVideoTrack);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = processed;
        localVideoRef.current.play().catch(() => {});
      }
    }
  };

  const toggleBackgroundBlur = () => {
    const next = !bgBlurOn;
    setBgBlurOn(next);
    bgBlurRef.current = next;
    void applyCameraEffectsPipeline(next, beautyLightRef.current);
  };

  const toggleBeautyLight = () => {
    const next = !beautyLightOn;
    setBeautyLightOn(next);
    beautyLightRef.current = next;
    void applyCameraEffectsPipeline(bgBlurRef.current, next);
  };

  const switchCamera = async () => {
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    setFacing(nextFacing);
    try {
      const stream = await getCameraStreamWithLadder(true, nextFacing);
      const oldVideoTracks = rawCameraStreamRef.current?.getVideoTracks() || [];
      oldVideoTracks.forEach((t) => t.stop());
      // Keep original audio track intact so voice never drops during camera flip
      const existingAudio = rawCameraStreamRef.current?.getAudioTracks() || [];
      let nextRaw: MediaStream;
      if (existingAudio.length > 0) {
        stream.getAudioTracks().forEach((t) => t.stop());
        nextRaw = new MediaStream([...existingAudio, ...stream.getVideoTracks()]);
      } else {
        nextRaw = stream;
      }
      rawCameraStreamRef.current = nextRaw;
      const newTrack = nextRaw.getVideoTracks()[0];
      if (newTrack && 'contentHint' in newTrack) {
        newTrack.contentHint = 'motion';
      }
      if (bgBlurRef.current || beautyLightRef.current) {
        await applyCameraEffectsPipeline(bgBlurRef.current, beautyLightRef.current);
      } else {
        localStreamRef.current = nextRaw;
        setLocalMediaStream(nextRaw);
        if (newTrack) await replaceOutboundVideoTrack(newTrack);
        if (localVideoRef.current) {
          localVideoRef.current.srcObject = nextRaw;
          localVideoRef.current.play().catch(() => {});
        }
      }
    } catch {
      setMediaError('Camera switch unavailable on this device.');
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
            className="w-8 h-8 rounded-full liquid-glass-btn text-white flex items-center justify-center"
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
        className="fixed inset-0 z-[90] flex flex-col justify-between p-4 sm:p-6 text-white overflow-hidden"
        style={{
          background:
            'radial-gradient(circle at 50% 30%, rgba(16,185,129,0.22) 0%, #0b110e 52%, #060807 100%)',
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
          className="w-10 h-10 rounded-full liquid-glass-btn flex items-center justify-center active:scale-95 transition-transform"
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
          {call.conversationId ? (
            <button
              type="button"
              onClick={() => void shareCallLink()}
              aria-label="Share call link"
              title={linkCopied ? 'Link copied!' : 'Share call link'}
              className={`w-10 h-10 rounded-full flex items-center justify-center active:scale-95 transition-all ${
                linkCopied ? 'liquid-glass-green text-[#07130a]' : 'liquid-glass-btn text-white'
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
                spotlightMode ? 'liquid-glass-green text-[#07130a]' : 'liquid-glass-btn text-white'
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
                splitScreen ? 'liquid-glass-green text-[#07130a]' : 'liquid-glass-btn text-white'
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
                  ? 'bg-gradient-to-b from-amber-950/60 via-[#151713] to-[#0a0f0c] border border-amber-400/80 ring-2 ring-amber-400/60 shadow-[0_0_24px_rgba(251,191,36,0.3)]'
                  : localSpeaking
                  ? 'bg-gradient-to-b from-emerald-950/75 via-[#111915] to-[#0a0f0c] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
                  : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.12]'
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
                        ? 'bg-[#25d366]/25 border-[#25d366] text-[#4ade80] shadow-[0_0_22px_rgba(37,211,102,0.55)]'
                        : 'bg-[#25d366]/15 border-[#25d366]/45 text-[#4ade80]'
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
                  ? 'bg-gradient-to-b from-emerald-950/80 via-[#101914] to-[#090e0b] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_28px_rgba(37,211,102,0.45)]'
                  : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.12]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              <div
                className={`rounded-full transition-shadow duration-150 ${
                  remoteSpeaking
                    ? 'ring-3 ring-[#25d366] shadow-[0_0_28px_rgba(37,211,102,0.55)]'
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
                  ? 'bg-gradient-to-b from-emerald-950/80 via-[#101914] to-[#090e0b] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_28px_rgba(37,211,102,0.45)]'
                  : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.12]'
              }`}
              style={{ transform: 'translate3d(0,0,0)', contain: 'layout style paint' }}
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center border transition-shadow duration-150 ${
                  muted
                    ? 'bg-white/10 border-white/15 text-zinc-300'
                    : localSpeaking
                    ? 'bg-[#25d366]/25 border-[#25d366] text-[#4ade80] shadow-[0_0_24px_rgba(37,211,102,0.55)]'
                    : 'bg-[#25d366]/15 border-[#25d366]/45 text-[#4ade80]'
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
                  ? 'border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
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
                  ? 'border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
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
                className={`rounded-full transition-shadow duration-150 ${
                  remoteSpeaking
                    ? 'ring-4 ring-[#25d366] shadow-[0_0_36px_rgba(37,211,102,0.55)]'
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
          className={`anim-pop-in absolute bottom-28 right-5 z-20 w-32 h-44 rounded-2xl overflow-hidden border-2 shadow-2xl bg-black transition-[border-color,box-shadow] duration-150 ${
            localSpeaking
              ? 'border-[#25d366] shadow-[0_0_24px_rgba(37,211,102,0.6)]'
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

      {call.isVideo && !screenSharing && !camOff && (status === 'connecting' || status === 'connected') && (
        <div className="absolute bottom-28 left-5 z-20 flex flex-col gap-2">
          <button
            type="button"
            onClick={toggleBackgroundBlur}
            aria-label={bgBlurOn ? 'Disable background blur' : 'Enable background blur'}
            className={`min-h-[44px] px-3.5 rounded-full flex items-center gap-2 text-[12px] font-semibold whitespace-nowrap active:scale-95 transition-all ${
              bgBlurOn
                ? 'liquid-glass-green text-[#07130a]'
                : 'bg-black/68 border border-white/[0.16] text-white'
            }`}
          >
            <Aperture className="w-4 h-4 shrink-0" />
            <span>Blur</span>
          </button>
          <button
            type="button"
            onClick={toggleBeautyLight}
            aria-label={beautyLightOn ? 'Disable low-light filter' : 'Enable low-light beauty filter'}
            className={`min-h-[44px] px-3.5 rounded-full flex items-center gap-2 text-[12px] font-semibold whitespace-nowrap active:scale-95 transition-all ${
              beautyLightOn
                ? 'liquid-glass-green text-[#07130a]'
                : 'bg-black/68 border border-white/[0.16] text-white'
            }`}
          >
            <Sparkles className="w-4 h-4 shrink-0" />
            <span>Glow</span>
          </button>
        </div>
      )}

      <div className="relative z-10 flex items-center justify-center pb-5">
        <div className="bg-black/72 border border-white/[0.14] shadow-[0_18px_48px_rgba(0,0,0,0.6)] rounded-full p-2.5 flex items-center justify-center gap-3">
          {call.direction === 'incoming' && status === 'ringing' ? (
            <>
              <button
                type="button"
                onClick={handleReject}
                aria-label="Decline call"
                className="w-15 h-15 rounded-full liquid-glass-danger flex items-center justify-center active:scale-95 transition-transform"
              >
                <PhoneOff className="w-6 h-6" />
              </button>
              <button
                type="button"
                onClick={handleAccept}
                aria-label="Accept call"
                className="w-15 h-15 rounded-full liquid-glass-green text-[#07130a] flex items-center justify-center"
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
                className={`w-13 h-13 rounded-full flex items-center justify-center ${
                  muted ? 'liquid-glass-active text-black' : 'liquid-glass-btn text-white'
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
                    className={`w-13 h-13 rounded-full flex items-center justify-center ${
                      camOff ? 'liquid-glass-active text-black' : 'liquid-glass-btn text-white'
                    }`}
                  >
                    {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                  </button>
                  <button
                    type="button"
                    onClick={switchCamera}
                    disabled={screenSharing}
                    aria-label="Switch camera"
                    className="w-13 h-13 rounded-full liquid-glass-btn text-white flex items-center justify-center disabled:opacity-45"
                  >
                    <RefreshCw className="w-5 h-5" />
                  </button>
                  {canShareScreen && (
                    <button
                      type="button"
                      onClick={() => void toggleScreenShare()}
                      aria-label={screenSharing ? 'Stop sharing screen' : 'Share screen'}
                      title={screenSharing ? 'Stop sharing screen' : 'Share screen'}
                      className={`w-13 h-13 rounded-full flex items-center justify-center ${
                        screenSharing ? 'liquid-glass-green text-[#07130a]' : 'liquid-glass-btn text-white'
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
                      ? 'bg-amber-400 text-[#1a1302] shadow-[0_0_18px_rgba(251,191,36,0.45)]'
                      : 'liquid-glass-btn text-white'
                  }`}
                >
                  <Hand className="w-5 h-5" />
                </button>
              )}
              <button
                type="button"
                onClick={handleHangup}
                aria-label="End call"
                className="w-14 h-14 rounded-full liquid-glass-danger flex items-center justify-center active:scale-95 transition-transform"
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
