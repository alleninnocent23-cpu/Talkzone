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
} from 'lucide-react';
import { Avatar } from './Avatar';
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
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' },
  ],
};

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
    try {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return;
      ctx = new Ctx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      timer = window.setInterval(() => {
        if (!alive) return;
        const track = stream.getAudioTracks()[0];
        if (!track || !track.enabled) {
          setSpeaking(false);
          return;
        }
        analyser.getByteFrequencyData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) sum += data[i];
        const avg = sum / Math.max(1, data.length);
        setSpeaking(avg > 22);
      }, 120);
    } catch {
      // audio analysis unavailable on this device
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
        className={`w-[3px] rounded-full transition-colors duration-200 ${
          active ? 'bg-[#4ade80] anim-wave-bar' : 'bg-white/25'
        }`}
        style={{
          height: `${active ? Math.round(h * 15) : 4}px`,
          animationDelay: `${idx * 85}ms`,
        }}
      />
    ))}
  </div>
);

const RemoteStreamView: React.FC<{
  peer: RemotePeerMedia;
  isVideo: boolean;
}> = ({ peer, isVideo }) => {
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

  return (
    <div
      className={`relative rounded-[26px] overflow-hidden flex flex-col items-center justify-center min-h-[160px] transition-[border-color,box-shadow,background] duration-200 ${
        isSpeaking
          ? 'bg-gradient-to-b from-emerald-950/75 via-[#111915] to-[#0a0f0c] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
          : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.1]'
      }`}
    >
      {isVideo && peer.stream ? (
        <video
          ref={videoRef}
          autoPlay
          playsInline
          className="w-full h-full object-cover"
          style={{ transform: 'translateZ(0)', backfaceVisibility: 'hidden' }}
        />
      ) : (
        <div className="flex flex-col items-center justify-center p-4 gap-2.5">
          <div
            className={`rounded-full transition-shadow duration-200 ${
              isSpeaking
                ? 'ring-2 ring-[#25d366] shadow-[0_0_24px_rgba(37,211,102,0.55)]'
                : 'ring-1 ring-white/15'
            }`}
          >
            <Avatar src={peer.avatarUrl || undefined} name={peer.name} size="md" />
          </div>
          {!isVideo && <VoiceWaveBars active={isSpeaking} />}
          <p className="text-[11.5px] text-zinc-300">
            {peer.stream ? (isSpeaking ? 'Speaking…' : 'Connected') : 'Connecting…'}
          </p>
        </div>
      )}
      {peer.stream && <audio ref={audioRef} autoPlay playsInline className="hidden" />}
      <div className="bg-black/45 backdrop-blur-md border border-white/[0.12] absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between px-3 py-1 rounded-full text-[11px] text-white">
        <span className="truncate font-medium">{peer.name}</span>
        {isSpeaking && <Mic className="w-3 h-3 text-[#4ade80] shrink-0" />}
      </div>
    </div>
  );
};

async function tuneVideoSender(pc: RTCPeerConnection): Promise<void> {
  try {
    const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
    if (!sender || !sender.getParameters || !sender.setParameters) return;
    const params = sender.getParameters();
    if (!params.encodings || params.encodings.length === 0) {
      params.encodings = [{}];
    }
    params.encodings[0].maxBitrate = 1_500_000;
    params.encodings[0].maxFramerate = 30;
    params.degradationPreference = 'maintain-framerate';
    await sender.setParameters(params);
  } catch {
    // browser does not support sender tuning
  }
}

export const CallOverlay: React.FC<CallOverlayProps> = ({
  call,
  wsSend,
  incomingSignal,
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
  const [elapsed, setElapsed] = useState(0);
  const [mediaError, setMediaError] = useState<string | null>(null);
  const [remotePeers, setRemotePeers] = useState<RemotePeerMedia[]>([]);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const canShareScreen =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const groupPcsRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const pendingGroupIceRef = useRef<Map<number, RTCIceCandidateInit[]>>(new Map());
  const remoteOfferRef = useRef<RTCSessionDescriptionInit | null>(call.incomingOffer ?? null);
  const acceptedRef = useRef(false);
  const answeringRef = useRef(false);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const startedOfferRef = useRef(false);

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

  const ensureLocalStream = async (videoEnabled: boolean, facingMode: 'user' | 'environment') => {
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = videoEnabled;
      });
      if (localVideoRef.current && videoEnabled) {
        localVideoRef.current.srcObject = localStreamRef.current;
        localVideoRef.current.play().catch(() => {});
      }
      return localStreamRef.current;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: videoEnabled
            ? {
                facingMode,
                width: { ideal: 1280 },
                height: { ideal: 720 },
                frameRate: { ideal: 30, max: 30 },
              }
            : false,
        });
      } catch {
        if (!videoEnabled) throw new Error('Audio denied');
        // Fallback to lighter smooth resolution if device rejects 720p
        stream = await navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
          video: {
            facingMode,
            width: { ideal: 640 },
            height: { ideal: 480 },
            frameRate: { ideal: 24, max: 30 },
          },
        });
      }
      stream.getVideoTracks().forEach((t) => {
        if ('contentHint' in t) {
          t.contentHint = 'motion';
        }
      });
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
          const audioOnly = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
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
    screenStreamRef.current?.getTracks().forEach((t) => t.stop());
    screenStreamRef.current = null;
    localStreamRef.current?.getTracks().forEach((t) => t.stop());
    localStreamRef.current = null;
    remoteStreamRef.current = null;
    setScreenSharing(false);
    setLocalMediaStream(null);
    setRemoteMediaStream(null);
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

  // Keep remote & local streams attached whenever elements mount, unminimize, or switch split/full view
  useEffect(() => {
    if (remoteStreamRef.current) {
      attachRemoteStream(remoteStreamRef.current);
    }
    if (localStreamRef.current && localVideoRef.current) {
      localVideoRef.current.srcObject = localStreamRef.current;
      localVideoRef.current.play().catch(() => {});
    }
  }, [minimized, status, splitScreen, remotePeers.length]);

  const setupPeer = async (videoEnabled: boolean, facingMode: 'user' | 'environment') => {
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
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
      const stream = e.streams[0];
      if (stream) {
        attachRemoteStream(stream);
      } else {
        const current = remoteStreamRef.current || new MediaStream();
        current.addTrack(e.track);
        attachRemoteStream(current);
      }
      setStatus('connected');
      setMediaError(null);
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setStatus('connected');
        setMediaError(null);
      } else if (pc.connectionState === 'failed') {
        setMediaError('Connection lost — trying to reconnect…');
        try {
          pc.restartIce();
        } catch {
          // ignore
        }
      }
    };

    const stream = await ensureLocalStream(videoEnabled, facingMode);
    if (stream) {
      stream.getTracks().forEach((track) => pc.addTrack(track, stream));
      if (videoEnabled) void tuneVideoSender(pc);
    }

    return pc;
  };

  const completeIncomingAnswer = async (offer: RTCSessionDescriptionInit) => {
    if (answeringRef.current) return;
    answeringRef.current = true;
    try {
      const pc = pcRef.current || (await setupPeer(call.isVideo, facing));
      if (pc.signalingState === 'stable' && pc.remoteDescription) {
        return;
      }
      await pc.setRemoteDescription(new RTCSessionDescription(offer));
      await flushPendingIce(pc);
      const answer = await pc.createAnswer({
        offerToReceiveAudio: true,
        offerToReceiveVideo: call.isVideo,
      });
      await pc.setLocalDescription(answer);
      wsSend({
        type: 'call:answer',
        toUserId: call.peerUserId,
        answer,
      });
    } catch {
      setMediaError('Could not establish secure call connection.');
    } finally {
      answeringRef.current = false;
    }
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
      if (call.isVideo) void tuneVideoSender(pc);
    }
    return pc;
  };

  // Start outgoing 1-to-1 or Group call immediately (App.tsx already emits call:ring)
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
        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: call.isVideo,
        });
        await pc.setLocalDescription(offer);
        const sent = wsSend({
          type: 'call:offer',
          toUserId: call.peerUserId,
          isVideo: call.isVideo,
          offer,
        });
        if (!sent) {
          window.setTimeout(() => {
            if (pcRef.current === pc && pc.signalingState !== 'closed') {
              wsSend({
                type: 'call:offer',
                toUserId: call.peerUserId,
                isVideo: call.isVideo,
                offer,
              });
            }
          }, 600);
        }
      } catch {
        setMediaError('Could not initiate call offer.');
      }
    })();

    return cleanup;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Ensure cleanup on unmount for incoming calls too, and auto-join when tapped from "Join Now" banner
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
            const offer = await pc.createOffer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: call.isVideo,
            });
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
            await flushPendingGroupIce(fromId, pc);
            const answer = await pc.createAnswer({
              offerToReceiveAudio: true,
              offerToReceiveVideo: call.isVideo,
            });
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
            .then(async () => {
              await flushPendingGroupIce(fromId, pc);
              setStatus('connected');
            })
            .catch(() => undefined);
        }
      } else if (type === 'call:group:ice' && incomingSignal['candidate'] && fromId) {
        const cand = incomingSignal['candidate'] as RTCIceCandidateInit;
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

    if (type === 'call:offer' && incomingSignal['offer']) {
      const offer = incomingSignal['offer'] as RTCSessionDescriptionInit;
      remoteOfferRef.current = offer;
      if (acceptedRef.current) {
        void completeIncomingAnswer(offer);
      }
    } else if (type === 'call:answer' && incomingSignal['answer'] && pcRef.current) {
      const pc = pcRef.current;
      pc.setRemoteDescription(
        new RTCSessionDescription(incomingSignal['answer'] as RTCSessionDescriptionInit)
      )
        .then(async () => {
          await flushPendingIce(pc);
          setStatus('connected');
        })
        .catch(() => undefined);
    } else if (type === 'call:ice' && incomingSignal['candidate']) {
      const cand = incomingSignal['candidate'] as RTCIceCandidateInit;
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSignal]);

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
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
  };

  const toggleCam = async () => {
    const nextCamOff = !camOff;
    setCamOff(nextCamOff);
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = !nextCamOff;
      });
    }
    if (!nextCamOff && !localStreamRef.current) {
      await ensureLocalStream(true, facing);
    }
  };

  const switchCamera = async () => {
    const nextFacing = facing === 'user' ? 'environment' : 'user';
    setFacing(nextFacing);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: {
          facingMode: nextFacing,
          width: { ideal: 1280 },
          height: { ideal: 720 },
          frameRate: { ideal: 30 },
        },
      });
      localStreamRef.current = stream;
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
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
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
      const displayStream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: { ideal: 30, max: 30 } },
        audio: false,
      });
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
          title: `Join ${call.peerName} on ChatHub`,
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
        }}
      >
      {!call.isGroup && call.isVideo && !splitScreen && (
        <video
          ref={remoteVideoRef}
          autoPlay
          playsInline
          className="absolute inset-0 w-full h-full object-cover bg-black transition-opacity duration-300"
          style={{ transform: 'translateZ(0)', backfaceVisibility: 'hidden' }}
        />
      )}
      {call.isGroup && call.isVideo && !useGroupSplitGrid && (
        groupFullVideoPeer?.stream ? (
          <video
            ref={remoteVideoRef}
            autoPlay
            playsInline
            className={`absolute inset-0 w-full h-full object-cover bg-black transition-all duration-300 ${
              groupFullPeerSpeaking ? 'ring-4 ring-inset ring-[#25d366]/80' : ''
            }`}
            style={{ transform: 'translateZ(0)', backfaceVisibility: 'hidden' }}
          />
        ) : (
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className={`absolute inset-0 w-full h-full object-cover bg-black transition-opacity duration-200 ${
              camOff && !screenSharing ? 'opacity-0' : 'opacity-100'
            }`}
            style={{
              transform:
                facing === 'user' && !screenSharing
                  ? 'scaleX(-1) translateZ(0)'
                  : 'translateZ(0)',
              backfaceVisibility: 'hidden',
            }}
          />
        )
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/20 to-black/85 pointer-events-none" />

      <div className="relative z-10 flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setMinimized(true)}
          aria-label="Minimize call"
          className="w-10 h-10 rounded-full liquid-glass-btn flex items-center justify-center active:scale-95 transition-transform"
        >
          <Minimize2 className="w-4 h-4" />
        </button>
        <span className="bg-black/45 backdrop-blur-md border border-white/[0.12] px-3.5 py-1.5 rounded-full text-[12px] text-zinc-100 font-medium flex items-center gap-1.5">
          {call.isGroup && <Users className="w-3.5 h-3.5 text-[#4ade80]" />}
          {call.isGroup
            ? call.isVideo
              ? useGroupSplitGrid
                ? 'Group video · Split'
                : 'Group video call'
              : 'Group voice · Split'
            : call.isVideo
            ? splitScreen
              ? 'Video · Split screen'
              : 'HD Video call'
            : splitScreen
            ? 'Voice · Split screen'
            : 'Voice call'}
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

      {useGroupSplitGrid ? (
        <div className="relative z-10 flex-1 min-h-0 my-3 flex flex-col gap-2.5 overflow-y-auto no-scrollbar">
          <div className="text-center shrink-0">
            <h2 className="text-[19px] font-semibold truncate px-2">{call.peerName}</h2>
            <p className="text-[12px] text-zinc-300 tabular-nums">
              {status === 'connected' ? `${mm}:${ss}` : call.direction === 'incoming' && status === 'ringing' ? 'Incoming group call…' : 'Waiting for members…'} · {groupTotalCount} in call
            </p>
          </div>
          <div
            className={`flex-1 min-h-0 grid gap-2.5 transition-all duration-300 ease-out ${
              remotePeers.length === 0
                ? 'grid-rows-1'
                : remotePeers.length === 1
                ? 'grid-rows-2'
                : 'grid-cols-2 auto-rows-fr'
            }`}
          >
            {remotePeers.map((peer) => (
              <RemoteStreamView key={peer.userId} peer={peer} isVideo={call.isVideo} />
            ))}
            <div
              className={`relative rounded-[26px] overflow-hidden flex flex-col items-center justify-center min-h-[160px] transition-[border-color,box-shadow,background] duration-200 ${
                localSpeaking
                  ? 'bg-gradient-to-b from-emerald-950/75 via-[#111915] to-[#0a0f0c] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
                  : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.12]'
              }`}
            >
              {call.isVideo ? (
                <>
                  <video
                    ref={localVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className={`w-full h-full object-cover transition-opacity duration-200 ${camOff && !screenSharing ? 'opacity-0' : 'opacity-100'}`}
                    style={{
                      transform:
                        facing === 'user' && !screenSharing
                          ? 'scaleX(-1) translateZ(0)'
                          : 'translateZ(0)',
                      backfaceVisibility: 'hidden',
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
                    className={`w-14 h-14 rounded-full flex items-center justify-center border transition-shadow duration-200 ${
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
              <div className="bg-black/45 backdrop-blur-md border border-white/[0.12] absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between px-3 py-1 rounded-full text-[11px] text-white">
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
          <div className="flex-1 min-h-0 grid grid-rows-2 gap-2.5 transition-all duration-300 ease-out">
            {/* Top half: remote voice tile */}
            <div
              className={`relative rounded-[28px] overflow-hidden flex flex-col items-center justify-center gap-3 shadow-xl transition-[border-color,box-shadow,background] duration-200 ${
                remoteSpeaking
                  ? 'bg-gradient-to-b from-emerald-950/80 via-[#101914] to-[#090e0b] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_28px_rgba(37,211,102,0.45)]'
                  : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.12]'
              }`}
            >
              <div
                className={`rounded-full transition-shadow duration-200 ${
                  remoteSpeaking
                    ? 'ring-3 ring-[#25d366] shadow-[0_0_28px_rgba(37,211,102,0.55)]'
                    : 'ring-1 ring-white/15'
                }`}
              >
                <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="lg" zoomGeneratedCircle={false} />
              </div>
              <VoiceWaveBars active={remoteSpeaking} barCount={7} />
              <div className="bg-black/45 backdrop-blur-md border border-white/[0.12] absolute bottom-3 left-3 flex items-center gap-2 px-3.5 py-1 rounded-full text-[11.5px] text-white max-w-[85%]">
                <span className="truncate font-medium">{call.peerName}</span>
                <span className="text-[#4ade80] tabular-nums shrink-0">
                  {status === 'connected' ? `${mm}:${ss}` : status === 'connecting' ? 'Connecting…' : 'Ringing…'}
                </span>
              </div>
            </div>

            {/* Bottom half: local voice tile */}
            <div
              className={`relative rounded-[28px] overflow-hidden flex flex-col items-center justify-center gap-3 shadow-xl transition-[border-color,box-shadow,background] duration-200 ${
                localSpeaking && !muted
                  ? 'bg-gradient-to-b from-emerald-950/80 via-[#101914] to-[#090e0b] border border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_28px_rgba(37,211,102,0.45)]'
                  : 'bg-gradient-to-b from-[#171b18] to-[#0d110e] border border-white/[0.12]'
              }`}
            >
              <div
                className={`w-16 h-16 rounded-full flex items-center justify-center border transition-shadow duration-200 ${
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
              <div className="bg-black/45 backdrop-blur-md border border-white/[0.12] absolute bottom-3 left-3 flex items-center gap-2 px-3.5 py-1 rounded-full text-[11.5px] text-white">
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
          <div className="flex-1 min-h-0 grid grid-rows-2 gap-2.5 transition-all duration-300 ease-out">
            {/* Top half: remote peer */}
            <div
              className={`relative rounded-[28px] overflow-hidden bg-[#141714] border shadow-xl transition-[border-color,box-shadow] duration-200 ${
                remoteSpeaking
                  ? 'border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
                  : 'border-white/[0.14]'
              }`}
            >
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="w-full h-full object-cover"
                style={{ transform: 'translateZ(0)', backfaceVisibility: 'hidden' }}
              />
              {status !== 'connected' && (
                <div className="absolute inset-0 bg-[#0d100d]/80 backdrop-blur-sm flex flex-col items-center justify-center p-4 text-center">
                  <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="lg" zoomGeneratedCircle={false} />
                  <h2 className="text-[20px] font-semibold mt-3">{call.peerName}</h2>
                  <p className="text-[13px] text-zinc-300 mt-1 tabular-nums">
                    {call.direction === 'incoming' ? 'Incoming video call…' : status === 'connecting' ? 'Connecting…' : 'Ringing…'}
                  </p>
                </div>
              )}
              <div className="bg-black/45 backdrop-blur-md border border-white/[0.12] absolute bottom-3 left-3 flex items-center gap-2 px-3 py-1 rounded-full text-[11.5px] text-white max-w-[85%]">
                <span className="truncate font-medium">{call.peerName}</span>
                {status === 'connected' && (
                  <span className="text-[#4ade80] tabular-nums shrink-0">{mm}:{ss}</span>
                )}
                {remoteSpeaking && <Mic className="w-3 h-3 text-[#4ade80] shrink-0" />}
              </div>
            </div>

            {/* Bottom half: local self-view */}
            <div
              className={`relative rounded-[28px] overflow-hidden bg-[#141714] border shadow-xl transition-[border-color,box-shadow] duration-200 ${
                localSpeaking
                  ? 'border-[#25d366] ring-2 ring-[#25d366]/80 shadow-[0_0_26px_rgba(37,211,102,0.45)]'
                  : 'border-white/[0.14]'
              }`}
            >
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className={`w-full h-full object-cover transition-opacity duration-200 ${camOff && !screenSharing ? 'opacity-0' : 'opacity-100'}`}
                style={{
                  transform:
                    facing === 'user' && !screenSharing
                      ? 'scaleX(-1) translateZ(0)'
                      : 'translateZ(0)',
                  backfaceVisibility: 'hidden',
                }}
              />
              {camOff && !screenSharing && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-[#141714]">
                  <VideoOff className="w-7 h-7 text-zinc-400" />
                  <span className="text-[12.5px] text-zinc-400">Camera off</span>
                </div>
              )}
              <div className="bg-black/45 backdrop-blur-md border border-white/[0.12] absolute bottom-3 left-3 flex items-center gap-1.5 px-3 py-1 rounded-full text-[11.5px] text-white">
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
          {!groupFullVideoPeer?.stream && (
            <>
              <Avatar src={call.peerAvatar || undefined} name={call.peerName} size="xl" zoomGeneratedCircle={false} />
              <h2 className="text-[24px] font-semibold mt-4 truncate max-w-full">{call.peerName}</h2>
            </>
          )}
          <div className="liquid-glass-subtle mt-3 px-4 py-1.5 rounded-full text-[13px] text-zinc-100 tabular-nums flex items-center gap-2">
            {groupFullVideoPeer?.stream && (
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
                className={`rounded-full transition-shadow duration-200 ${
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

      {call.isVideo && ((!call.isGroup && !splitScreen) || Boolean(groupFullVideoPeer?.stream)) && (
        <div
          className={`anim-pop-in absolute bottom-28 right-5 z-20 w-32 h-44 rounded-2xl overflow-hidden border-2 shadow-2xl bg-black transition-[border-color,box-shadow] duration-200 ${
            localSpeaking
              ? 'border-[#25d366] shadow-[0_0_24px_rgba(37,211,102,0.6)]'
              : 'border-white/25'
          }`}
        >
          <video
            ref={localVideoRef}
            autoPlay
            muted
            playsInline
            className={`w-full h-full object-cover transition-opacity duration-200 ${camOff && !screenSharing ? 'opacity-0' : 'opacity-100'}`}
            style={{
              transform:
                facing === 'user' && !screenSharing
                  ? 'scaleX(-1) translateZ(0)'
                  : 'translateZ(0)',
              backfaceVisibility: 'hidden',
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
        <div className="bg-black/55 backdrop-blur-md border border-white/[0.14] shadow-[0_18px_48px_rgba(0,0,0,0.6)] rounded-full p-2.5 flex items-center justify-center gap-3">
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
