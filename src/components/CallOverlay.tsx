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
  Users,
} from 'lucide-react';
import { Avatar } from './Avatar';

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
}

interface CallOverlayProps {
  call: ActiveCallSession;
  wsSend: (payload: Record<string, unknown>) => boolean;
  incomingSignal: Record<string, unknown> | null;
  onEnd: (durationSeconds: number, finalStatus: 'ended' | 'missed' | 'rejected') => void;
}

interface RemotePeerMedia {
  userId: number;
  name: string;
  avatarUrl: string | null;
  stream: MediaStream | null;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

const RemoteStreamView: React.FC<{
  peer: RemotePeerMedia;
  isVideo: boolean;
}> = ({ peer, isVideo }) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);

  useEffect(() => {
    if (isVideo && videoRef.current) {
      videoRef.current.srcObject = peer.stream;
    }
    if (!isVideo && audioRef.current) {
      audioRef.current.srcObject = peer.stream;
    }
  }, [peer.stream, isVideo]);

  return (
    <div className="relative rounded-2xl overflow-hidden bg-[#171917] border border-white/[0.1] flex flex-col items-center justify-center min-h-[150px]">
      {isVideo && peer.stream ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          className="w-full h-full object-cover"
        />
      ) : (
        <div className="flex flex-col items-center justify-center p-4 gap-2">
          <Avatar src={peer.avatarUrl || undefined} name={peer.name} size="md" />
          <p className="text-[12px] text-zinc-300">
            {peer.stream ? 'Connected' : 'Connecting…'}
          </p>
        </div>
      )}
      {!isVideo && peer.stream && <audio ref={audioRef} autoPlay playsInline className="hidden" />}
      <div className="liquid-glass-subtle absolute bottom-2 left-2 right-2 flex items-center justify-between px-2.5 py-1 rounded-full text-[11px] text-white">
        <span className="truncate">{peer.name}</span>
      </div>
    </div>
  );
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
  const [remotePeers, setRemotePeers] = useState<RemotePeerMedia[]>([]);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const groupPcsRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const localStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const startedOfferRef = useRef(false);

  const ensureLocalStream = async (videoEnabled: boolean, facingMode: 'user' | 'environment') => {
    if (localStreamRef.current) return localStreamRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: videoEnabled ? { facingMode } : false,
      });
      localStreamRef.current = stream;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
      return stream;
    } catch {
      setMediaError('Microphone or camera access was denied.');
      return null;
    }
  };

  const cleanup = () => {
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    pcRef.current?.close();
    pcRef.current = null;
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

    const stream = await ensureLocalStream(videoEnabled, facingMode);
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
    }

    return pc;
  };

  const createGroupPeerConnection = async (peerId: number, peerName: string) => {
    const existing = groupPcsRef.current.get(peerId);
    if (existing) existing.close();

    const pc = new RTCPeerConnection(RTC_CONFIG);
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
      const stream = e.streams[0] || null;
      if (!stream) return;
      setRemotePeers((prev) =>
        prev.map((p) => (p.userId === peerId ? { ...p, stream } : p))
      );
      setStatus('connected');
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setStatus('connected');
      }
    };

    const stream = await ensureLocalStream(call.isVideo, facing);
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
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

  // Handle incoming WebRTC signals (1-to-1 and Group mesh)
  useEffect(() => {
    if (!incomingSignal) return;
    const type = String(incomingSignal['type'] || '');
    const fromId = Number(incomingSignal['fromUserId']);
    const fromName = String(incomingSignal['fromName'] || `User ${fromId}`);

    if (call.isGroup && call.conversationId) {
      const convId = Number(incomingSignal['conversationId']);
      if (convId !== call.conversationId) return;

      if (type === 'call:group:join' && fromId) {
        (async () => {
          const pc = await createGroupPeerConnection(fromId, fromName);
          try {
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
            wsSend({
              type: 'call:group:offer',
              conversationId: call.conversationId,
              toUserId: fromId,
              isVideo: call.isVideo,
              offer,
            });
          } catch {
            // ignore offer failure
          }
        })();
      } else if (type === 'call:group:offer' && incomingSignal['offer'] && fromId) {
        (async () => {
          const pc = await createGroupPeerConnection(fromId, fromName);
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription(incomingSignal['offer'] as RTCSessionDescriptionInit)
            );
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            wsSend({
              type: 'call:group:answer',
              conversationId: call.conversationId,
              toUserId: fromId,
              answer,
            });
            setStatus('connected');
          } catch {
            // ignore
          }
        })();
      } else if (type === 'call:group:answer' && incomingSignal['answer'] && fromId) {
        const pc = groupPcsRef.current.get(fromId);
        if (pc) {
          pc.setRemoteDescription(
            new RTCSessionDescription(incomingSignal['answer'] as RTCSessionDescriptionInit)
          )
            .then(() => setStatus('connected'))
            .catch(() => undefined);
        }
      } else if (type === 'call:group:ice' && incomingSignal['candidate'] && fromId) {
        const pc = groupPcsRef.current.get(fromId);
        if (pc) {
          pc.addIceCandidate(
            new RTCIceCandidate(incomingSignal['candidate'] as RTCIceCandidateInit)
          ).catch(() => undefined);
        }
      } else if (type === 'call:group:leave' && fromId) {
        const pc = groupPcsRef.current.get(fromId);
        if (pc) {
          pc.close();
          groupPcsRef.current.delete(fromId);
        }
        setRemotePeers((prev) => prev.filter((p) => p.userId !== fromId));
      }
      return;
    }

    if (fromId !== call.peerUserId) return;

    if (type === 'call:answer' && incomingSignal['answer'] && pcRef.current) {
      pcRef.current
        .setRemoteDescription(
          new RTCSessionDescription(incomingSignal['answer'] as RTCSessionDescriptionInit)
        )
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
    if (call.isGroup && call.conversationId) {
      await ensureLocalStream(call.isVideo, facing);
      wsSend({
        type: 'call:group:join',
        conversationId: call.conversationId,
        isVideo: call.isVideo,
      });
      return;
    }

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
      if (call.isGroup) {
        for (const pc of groupPcsRef.current.values()) {
          const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
          if (sender && newTrack) await sender.replaceTrack(newTrack);
        }
      } else {
        const sender = pcRef.current?.getSenders().find((s) => s.track?.kind === 'video');
        if (sender && newTrack) await sender.replaceTrack(newTrack);
      }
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
      <div className="liquid-glass-menu fixed bottom-24 right-4 z-[90] w-44 rounded-2xl p-3 flex items-center justify-between gap-2">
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
    );
  }

  return (
    <div className="fixed inset-0 z-[90] bg-[#090a09] flex flex-col justify-between p-6 text-white">
      {!call.isGroup && call.isVideo && (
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
          className="w-10 h-10 rounded-full liquid-glass-btn flex items-center justify-center"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
        <span className="liquid-glass-subtle px-3.5 py-1.5 rounded-full text-[12px] text-zinc-100 font-medium flex items-center gap-1.5">
          {call.isGroup && <Users className="w-3.5 h-3.5 text-[#25d366]" />}
          {call.isGroup
            ? call.isVideo
              ? 'Group video call'
              : 'Group voice call'
            : call.isVideo
            ? 'Video call'
            : 'Voice call'}
        </span>
        <div className="w-10" />
      </div>

      {call.isGroup && remotePeers.length > 0 ? (
        <div className="relative z-10 flex-1 my-4 flex flex-col justify-center gap-3 overflow-y-auto no-scrollbar">
          <div className="text-center">
            <h2 className="text-[20px] font-semibold">{call.peerName}</h2>
            <p className="text-[12.5px] text-zinc-300 tabular-nums">
              {status === 'connected' ? `${mm}:${ss}` : 'Connecting…'} · {remotePeers.length + 1} in call
            </p>
          </div>
          <div
            className={`grid gap-2.5 ${
              remotePeers.length === 1 ? 'grid-cols-1' : 'grid-cols-2'
            }`}
          >
            {remotePeers.map((peer) => (
              <RemoteStreamView key={peer.userId} peer={peer} isVideo={call.isVideo} />
            ))}
          </div>
          {mediaError && <p className="text-[12px] text-amber-300 text-center">{mediaError}</p>}
        </div>
      ) : (
        <div className="relative z-10 flex flex-col items-center text-center">
          <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="xl" zoomGeneratedCircle={false} />
          <h2 className="text-[26px] font-semibold mt-5">{call.peerName}</h2>
          <p className="text-[14px] text-zinc-300 mt-1 tabular-nums">
            {status === 'connected'
              ? `${mm}:${ss}`
              : call.direction === 'incoming'
              ? call.isGroup
                ? 'Incoming group call…'
                : 'Incoming call…'
              : status === 'connecting'
              ? call.isGroup
                ? 'Waiting for group members to join…'
                : 'Connecting…'
              : 'Ringing…'}
          </p>
          {mediaError && <p className="text-[12px] text-amber-300 mt-3 max-w-xs">{mediaError}</p>}
        </div>
      )}

      {call.isVideo && (
        <video
          ref={localVideoRef}
          autoPlay
          muted
          playsInline
          className="absolute bottom-32 right-5 z-10 w-24 h-36 rounded-2xl object-cover border border-white/20 shadow-xl bg-black"
        />
      )}

      <div className="relative z-10 flex items-center justify-center pb-5">
        <div className="liquid-glass-dock rounded-full p-2.5 flex items-center justify-center gap-3">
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
                    aria-label="Switch camera"
                    className="w-13 h-13 rounded-full liquid-glass-btn text-white flex items-center justify-center"
                  >
                    <RefreshCw className="w-5 h-5" />
                  </button>
                </>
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
  );
};
