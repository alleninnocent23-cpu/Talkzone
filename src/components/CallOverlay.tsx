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
} from 'lucide-react';
import { Avatar } from './Avatar';

export interface ActiveCallSession {
  callLogId?: number;
  peerUserId: number;
  peerName: string;
  peerAvatar: string | null;
  isVideo: boolean;
  direction: 'outgoing' | 'incoming';
  incomingOffer?: RTCSessionDescriptionInit;
}

interface CallOverlayProps {
  call: ActiveCallSession;
  wsSend: (payload: Record<string, unknown>) => boolean;
  incomingSignal: Record<string, unknown> | null;
  onEnd: (durationSeconds: number, finalStatus: 'ended' | 'missed' | 'rejected') => void;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  wsSend,
  incomingSignal,
  onEnd,
}) => {
  const [status, setStatus] = useState<'ringing' | 'connecting' | 'connected'>('ringing');
  const [muted, setMuted] = useState(false);
  const [camOff, setCamOff] = useState(!call.isVideo);
  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [minimized, setMinimized] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const startedOfferRef = useRef(false);

  const cleanup = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
  };

  useEffect(() => {
    if (status !== 'connected') return;
    const t = window.setInterval(() => setElapsed((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [status]);

  const setupPeer = async (videoEnabled: boolean, facingMode: 'user' | 'environment') => {
    const pc = new RTCPeerConnection(RTC_CONFIG);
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
      if (remoteVideoRef.current && e.streams[0]) {
        remoteVideoRef.current.srcObject = e.streams[0];
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') setStatus('connected');
      if (pc.connectionState === 'disconnected' || pc.connectionState === 'failed') {
        setMediaError('Connection interrupted — attempting to recover…');
      }
    };

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: videoEnabled ? { facingMode } : false,
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    } catch {
      setMediaError('Microphone or camera access was denied.');
    }

    return pc;
  };

  // Start outgoing WebRTC offer immediately
  useEffect(() => {
    if (call.direction !== 'outgoing' || startedOfferRef.current) return;
    startedOfferRef.current = true;

    (async () => {
      wsSend({
        type: 'call:ring',
        toUserId: call.peerUserId,
        isVideo: call.isVideo,
      });
      const pc = await setupPeer(call.isVideo, facing);
      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        wsSend({
          type: 'call:offer',
          toUserId: call.peerUserId,
          isVideo: call.isVideo,
          offer,
        });
      } catch {
        setMediaError('Could not initiate call.');
      }
    })();

    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Handle incoming WebRTC signals from peer
  useEffect(() => {
    if (!incomingSignal) return;
    const type = String(incomingSignal['type'] || '');
    const fromId = Number(incomingSignal['fromUserId']);
    if (fromId !== call.peerUserId) return;

    if (type === 'call:answer' && incomingSignal['answer'] && pcRef.current) {
      pcRef.current
        .setRemoteDescription(new RTCSessionDescription(incomingSignal['answer'] as RTCSessionDescriptionInit))
        .then(() => setStatus('connected'))
        .catch(() => undefined);
    } else if (type === 'call:ice' && incomingSignal['candidate'] && pcRef.current) {
      pcRef.current
        .addIceCandidate(new RTCIceCandidate(incomingSignal['candidate'] as RTCIceCandidateInit))
        .catch(() => undefined);
    } else if (type === 'call:reject') {
      cleanup();
      onEnd(elapsed, 'rejected');
    } else if (type === 'call:hangup') {
      cleanup();
      onEnd(elapsed, 'ended');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSignal]);

  const handleAccept = async () => {
    setStatus('connecting');
    const pc = await setupPeer(call.isVideo, facing);
    try {
      if (call.incomingOffer) {
        await pc.setRemoteDescription(new RTCSessionDescription(call.incomingOffer));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        wsSend({
          type: 'call:answer',
          toUserId: call.peerUserId,
          answer,
        });
      }
      setStatus('connected');
    } catch {
      setMediaError('Could not connect call.');
    }
  };

  const handleReject = () => {
    wsSend({ type: 'call:reject', toUserId: call.peerUserId });
    cleanup();
    onEnd(0, 'rejected');
  };

  const handleHangup = () => {
    wsSend({ type: 'call:hangup', toUserId: call.peerUserId });
    cleanup();
    onEnd(elapsed, status === 'connected' ? 'ended' : 'missed');
  };

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => (t.enabled = !next));
  };

  const toggleCam = () => {
    const next = !camOff;
    setCamOff(next);
    localStreamRef.current?.getVideoTracks().forEach((t) => (t.enabled = !next));
  };

  const switchCamera = async () => {
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    setFacing(nextFacing);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: nextFacing } });
      const newTrack = stream.getVideoTracks()[0];
      const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
      if (sender && newTrack) await sender.replaceTrack(newTrack);
      localStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    } catch {
      setMediaError('Camera switch unavailable on this device.');
    }
  };

  const mm = String(Math.floor(elapsed / 60)).padStart(2, '0');
  const ss = String(elapsed % 60).padStart(2, '0');

  if (minimized) {
    return (
      <div className="fixed bottom-24 right-4 z-[90] w-44 rounded-2xl bg-[#181918]/95 border border-white/15 shadow-2xl p-3 flex items-center justify-between gap-2 backdrop-blur-2xl">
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
          className="w-8 h-8 rounded-full bg-white/10 text-white flex items-center justify-center"
        >
          <Maximize2 className="w-4 h-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="fixed inset-0 z-[90] bg-[#090a09] flex flex-col justify-between p-6 text-white">
      {call.isVideo && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 w-full h-full object-cover opacity-80"
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/30 to-black/85 pointer-events-none" />

      <div className="relative z-10 flex items-center justify-between">
        <button
          type="button"
          onClick={() => setMinimized(true)}
          aria-label="Minimize call"
          className="w-10 h-10 rounded-full bg-white/12 backdrop-blur-xl flex items-center justify-center"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
        <span className="text-[12px] text-zinc-300 font-medium">
          {call.isVideo ? 'Video call' : 'Voice call'}
        </span>
        <div className="w-10" />
      </div>

      <div className="relative z-10 flex flex-col items-center text-center">
        <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="xl" zoomGeneratedCircle={false} />
        <h2 className="text-[26px] font-semibold mt-5">{call.peerName}</h2>
        <p className="text-[14px] text-zinc-300 mt-1 tabular-nums">
          {status === 'connected'
            ? `${mm}:${ss}`
            : call.direction === 'incoming'
            ? 'Incoming call…'
            : status === 'connecting'
            ? 'Connecting…'
            : 'Ringing…'}
        </p>
        {mediaError && <p className="text-[12px] text-amber-300 mt-3 max-w-xs">{mediaError}</p>}
      </div>

      {call.isVideo && (
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className="absolute bottom-32 right-5 z-10 w-24 h-36 rounded-2xl object-cover border border-white/20 shadow-xl bg-black"
        />
      )}

      <div className="relative z-10 flex items-center justify-center gap-4 pb-6">
        {call.direction === 'incoming' && status === 'ringing' ? (
          <>
            <button
              type="button"
              onClick={handleReject}
              aria-label="Decline call"
              className="w-16 h-16 rounded-full bg-rose-500 hover:bg-rose-600 flex items-center justify-center shadow-xl"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
            <button
              type="button"
              onClick={handleAccept}
              aria-label="Accept call"
              className="w-16 h-16 rounded-full bg-[#22c55e] hover:bg-[#1fb355] text-[#09120b] flex items-center justify-center shadow-xl"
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
              className={`w-13 h-13 rounded-full flex items-center justify-center backdrop-blur-xl ${
                muted ? 'bg-white text-black' : 'bg-white/15 text-white'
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
                  className={`w-13 h-13 rounded-full flex items-center justify-center backdrop-blur-xl ${
                    camOff ? 'bg-white text-black' : 'bg-white/15 text-white'
                  }`}
                >
                  {camOff ? <VideoOff className="w-5 h-5" /> : <Video className="w-5 h-5" />}
                </button>
                <button
                  type="button"
                  onClick={switchCamera}
                  aria-label="Switch camera"
                  className="w-13 h-13 rounded-full bg-white/15 text-white flex items-center justify-center backdrop-blur-xl"
                >
                  <RefreshCw className="w-5 h-5" />
                </button>
              </>
            )}
            <button
              type="button"
              onClick={handleHangup}
              aria-label="End call"
              className="w-14 h-14 rounded-full bg-rose-500 hover:bg-rose-600 flex items-center justify-center shadow-xl"
            >
              <PhoneOff className="w-6 h-6" />
            </button>
          </>
        )}
      </div>
    </div>
  );
};
