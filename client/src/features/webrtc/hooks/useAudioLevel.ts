/**
 * ============================================================================
 * MODULE: CLIENT HOOKS - VOICE ACTIVITY DETECTION & AUDIO LEVEL MONITOR
 * ============================================================================
 * Tối ưu hiệu năng: chỉ cập nhật React state khi trạng thái `isSpeaking` thực sự thay đổi,
 * tránh gây re-render 60fps cho toàn bộ cây Room. Nếu caller cần thanh đo biên độ liên tục,
 * truyền callback `onLevel` để cập nhật trực tiếp DOM qua ref.
 */

import { useEffect, useState, useRef } from 'react';
import { SPEAKING_THRESHOLD_VOLUME } from '../../../constants/webrtc';

export function useAudioLevel(
  stream: MediaStream | null,
  enabled: boolean = true,
  onLevel?: (level: number) => void
) {
  const [isSpeaking, setIsSpeaking] = useState<boolean>(false);

  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const sourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const animFrameRef = useRef<number | null>(null);
  const lastSpeakingRef = useRef<boolean>(false);
  const onLevelRef = useRef(onLevel);
  onLevelRef.current = onLevel;

  useEffect(() => {
    if (!stream || !enabled || stream.getAudioTracks().length === 0) {
      if (lastSpeakingRef.current) {
        lastSpeakingRef.current = false;
        setIsSpeaking(false);
      }
      onLevelRef.current?.(0);
      return;
    }

    const audioTrack = stream.getAudioTracks()[0];
    if (!audioTrack || !audioTrack.enabled) {
      if (lastSpeakingRef.current) {
        lastSpeakingRef.current = false;
        setIsSpeaking(false);
      }
      onLevelRef.current?.(0);
      return;
    }

    let cancelled = false;

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new AudioCtx();
      audioContextRef.current = ctx;
      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {});
      }

      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.5;
      analyserRef.current = analyser;

      const source = ctx.createMediaStreamSource(stream);
      source.connect(analyser);
      sourceRef.current = source;

      const buffer = new Uint8Array(analyser.frequencyBinCount);

      const checkVolume = () => {
        if (cancelled || !analyserRef.current) return;

        analyserRef.current.getByteFrequencyData(buffer);

        let sum = 0;
        for (let i = 0; i < buffer.length; i++) {
          sum += buffer[i];
        }
        const avg = sum / buffer.length;
        const normalized = Math.min(100, Math.round((avg / 128) * 100));

        onLevelRef.current?.(normalized);

        const speaking = normalized > SPEAKING_THRESHOLD_VOLUME;
        if (speaking !== lastSpeakingRef.current) {
          lastSpeakingRef.current = speaking;
          setIsSpeaking(speaking);
        }

        animFrameRef.current = requestAnimationFrame(checkVolume);
      };

      animFrameRef.current = requestAnimationFrame(checkVolume);
    } catch (e) {
      console.warn('[MultiView Audio] Failed to initialize Web Audio analyser:', e);
    }

    return () => {
      cancelled = true;
      if (animFrameRef.current) cancelAnimationFrame(animFrameRef.current);
      if (sourceRef.current) {
        try {
          sourceRef.current.disconnect();
        } catch (_) {}
      }
      if (audioContextRef.current && audioContextRef.current.state !== 'closed') {
        try {
          audioContextRef.current.close();
        } catch (_) {}
      }
      if (lastSpeakingRef.current) {
        lastSpeakingRef.current = false;
        setIsSpeaking(false);
      }
      onLevelRef.current?.(0);
    };
  }, [stream, enabled]);

  return { isSpeaking };
}
