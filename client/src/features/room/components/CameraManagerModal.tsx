/**
 * ============================================================================
 * MODULE: ROOM COMPONENTS - MULTI-CAMERA MANAGER MODAL
 * ============================================================================
 */

import React, { useEffect, useState } from 'react';
import { CameraSource } from '../../../types';
import {
  X,
  Camera,
  Monitor,
  RefreshCw,
  Loader2,
  AlertTriangle,
  Info
} from 'lucide-react';

interface CameraManagerModalProps {
  isOpen: boolean;
  onClose: () => void;
  availableDevices: MediaDeviceInfo[];
  activeCameras: CameraSource[];
  isMultiCamLockedByOther: boolean;
  multiCamOwnerName: string | null;
  onTogglePhysicalCamera: (deviceId: string) => Promise<void>;
  onToggleScreenShare: () => Promise<void>;
  onRefreshDevices: () => Promise<MediaDeviceInfo[]>;
}

export const CameraManagerModal: React.FC<CameraManagerModalProps> = ({
  isOpen,
  onClose,
  availableDevices,
  activeCameras,
  isMultiCamLockedByOther,
  multiCamOwnerName,
  onTogglePhysicalCamera,
  onToggleScreenShare,
  onRefreshDevices
}) => {
  const [loadingDeviceId, setLoadingDeviceId] = useState<string | null>(null);
  const [cameraError, setCameraError] = useState<{ deviceId: string; message: string; details?: string } | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const isPhysicalActive = (deviceId: string) => {
    return activeCameras.some(c => c.deviceId === deviceId || c.id === `physical-${deviceId}`);
  };

  const isScreenShareActive = activeCameras.some(c => c.type === 'screen');
  const activePhysicalCount = activeCameras.filter(c => c.type === 'physical').length;

  const handleTogglePhysical = async (deviceId: string) => {
    try {
      setLoadingDeviceId(deviceId);
      setCameraError(null);
      await onTogglePhysicalCamera(deviceId);
    } catch (err: any) {
      console.error('[MultiView CameraManager] Failed to toggle camera:', err);
      let message = 'Unable to activate this camera';
      let details = err?.message || '';

      if (
        err?.name === 'NotReadableError' ||
        details.includes('Could not start video source') ||
        details.includes('hardware conflict')
      ) {
        message = 'USB bandwidth conflict or camera in use (NotReadableError)';
        details =
          'Two USB webcams on the same USB 2.0 controller can exceed bus bandwidth, or another app (Zoom, Teams, Camera) is holding the device. Try moving one webcam to a USB 3.0 port or closing other video apps.';
      } else if (err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError') {
        message = 'Camera permission denied';
        details = 'Allow camera access in your browser site settings and try again.';
      } else if (err?.name === 'OverconstrainedError') {
        message = 'Unsupported camera resolution (OverconstrainedError)';
        details = 'This hardware device does not support the requested video constraints.';
      }

      setCameraError({ deviceId, message, details });
    } finally {
      setLoadingDeviceId(null);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="camera-manager-title"
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-ink-primary/35 backdrop-blur-[2px] animate-fade-in"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-2xl max-h-[90dvh] flex flex-col rounded-2xl bg-surface border border-line-subtle shadow-card overflow-hidden animate-scale-in"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-line-subtle bg-surface">
          <div>
            <h3 id="camera-manager-title" className="text-base font-semibold text-ink-primary flex items-center gap-2.5">
              <span>Video sources</span>
              <span className="text-xs px-2 py-0.5 rounded-lg bg-surface-subtle border border-line-subtle text-ink-secondary font-mono font-normal tabular-nums">
                {activeCameras.length} active
              </span>
            </h3>
            <p className="text-xs text-ink-secondary mt-0.5">
              Stream multiple hardware cameras and screen feeds simultaneously
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            title="Close (Esc)"
            aria-label="Close video sources dialog"
            className="p-1.5 rounded-lg text-ink-secondary hover:text-ink-primary hover:bg-surface-muted transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <X className="w-4 h-4" strokeWidth={1.75} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-6 space-y-6 bg-surface-subtle">
          {cameraError && (
            <div
              role="alert"
              className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-red-800 text-xs animate-fade-in space-y-1.5"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="flex items-center gap-2 font-semibold text-red-700">
                  <AlertTriangle className="w-4 h-4 text-red-600 shrink-0" strokeWidth={1.75} />
                  <span>{cameraError.message}</span>
                </div>
                <button
                  type="button"
                  onClick={() => setCameraError(null)}
                  aria-label="Dismiss error"
                  className="p-1 rounded-lg text-red-600 hover:bg-red-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-red-600"
                >
                  <X className="w-3.5 h-3.5" strokeWidth={1.75} />
                </button>
              </div>
              {cameraError.details && (
                <p className="text-red-700/90 leading-relaxed text-[11px]">
                  {cameraError.details}
                </p>
              )}
            </div>
          )}

          {/* Section 1: Physical Cameras */}
          <div>
            <div className="flex items-center justify-between mb-3">
              <h4 className="text-xs font-semibold text-ink-secondary">
                Hardware cameras ({availableDevices.length})
              </h4>
              <button
                type="button"
                onClick={() => onRefreshDevices()}
                className="inline-flex items-center gap-1.5 text-xs text-accent hover:text-accent-hover font-medium transition-colors rounded focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <RefreshCw className="w-3.5 h-3.5" strokeWidth={1.75} />
                <span>Rescan devices</span>
              </button>
            </div>

            {isMultiCamLockedByOther && (
              <div className="mb-3 flex items-start gap-2 px-3 py-2.5 rounded-xl bg-accent-soft border border-accent-border text-xs text-ink-primary">
                <Info className="w-4 h-4 text-accent shrink-0 mt-0.5" strokeWidth={1.75} />
                <span className="leading-relaxed">
                  Multi-camera mode is active for{' '}
                  <span className="font-semibold">{multiCamOwnerName || 'your peer'}</span>. You can stream one webcam at a time. Choosing another camera switches automatically.
                </span>
              </div>
            )}

            {availableDevices.length === 0 ? (
              <div className="p-5 rounded-xl bg-surface border border-line-subtle text-center">
                <p className="text-xs text-ink-secondary">
                  No webcams detected. Check your USB connection or browser camera permissions.
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                {availableDevices.map((dev, idx) => {
                  const active = isPhysicalActive(dev.deviceId);
                  const isLoading = loadingDeviceId === dev.deviceId;
                  return (
                    <div
                      key={dev.deviceId || idx}
                      className={`flex items-center justify-between gap-3 p-3.5 rounded-xl border transition-colors ${
                        active
                          ? 'bg-accent-soft border-accent-border'
                          : 'bg-surface border-line-subtle hover:border-line-strong'
                      }`}
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <div
                          className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                            active
                              ? 'bg-accent border-accent text-white'
                              : 'bg-surface-subtle border-line-subtle text-ink-secondary'
                          }`}
                        >
                          <Camera className="w-4 h-4" strokeWidth={1.75} />
                        </div>
                        <div className="min-w-0">
                          <div className="text-sm font-medium text-ink-primary flex items-center gap-2 truncate">
                            <span className="truncate">{dev.label || `Camera ${idx + 1}`}</span>
                            {active && (
                              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent shrink-0">
                                <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                                Active
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-ink-muted font-mono truncate">
                            {dev.deviceId ? `${dev.deviceId.slice(0, 22)}...` : 'Default device'}
                          </div>
                        </div>
                      </div>

                      <button
                        type="button"
                        disabled={isLoading}
                        onClick={() => handleTogglePhysical(dev.deviceId)}
                        className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors flex items-center gap-1.5 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                          isLoading
                            ? 'bg-surface-muted border-line-subtle text-ink-muted cursor-not-allowed'
                            : active
                            ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                            : 'bg-accent border-accent hover:bg-accent-hover text-white'
                        }`}
                      >
                        {isLoading && <Loader2 className="w-3.5 h-3.5 animate-spin" strokeWidth={1.75} />}
                        <span>
                          {isLoading
                            ? 'Starting'
                            : active
                            ? 'Stop'
                            : isMultiCamLockedByOther && activePhysicalCount >= 1
                            ? 'Switch'
                            : 'Enable'}
                        </span>
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section 2: Screen Share */}
          <div>
            <h4 className="text-xs font-semibold text-ink-secondary mb-3">
              Screen sharing
            </h4>

            <div
              className={`p-4 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-4 transition-colors ${
                isScreenShareActive
                  ? 'bg-accent-soft border-accent-border'
                  : 'bg-surface border-line-subtle hover:border-line-strong'
              }`}
            >
              <div className="flex items-start gap-3">
                <div
                  className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 border ${
                    isScreenShareActive
                      ? 'bg-accent border-accent text-white'
                      : 'bg-surface-subtle border-line-subtle text-ink-secondary'
                  }`}
                >
                  <Monitor className="w-4 h-4" strokeWidth={1.75} />
                </div>
                <div>
                  <div className="text-sm font-medium text-ink-primary flex items-center gap-2">
                    <span>Desktop screen feed</span>
                    {isScreenShareActive && (
                      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-accent">
                        <span className="w-1.5 h-1.5 rounded-full bg-emerald-600" />
                        Active
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-ink-secondary mt-0.5">
                    Share a window, browser tab, or entire screen as an independent camera tile
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => onToggleScreenShare()}
                className={`px-3.5 py-2 rounded-lg text-xs font-medium border transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent ${
                  isScreenShareActive
                    ? 'bg-red-50 border-red-200 text-red-700 hover:bg-red-100'
                    : 'bg-surface-subtle border-line-subtle hover:bg-surface-muted text-ink-primary'
                }`}
              >
                {isScreenShareActive ? 'Stop sharing' : 'Share screen'}
              </button>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-6 py-3.5 border-t border-line-subtle bg-surface flex items-center justify-between gap-4">
          <span className="text-xs text-ink-muted">
            Video streams update live without interrupting the call
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-lg bg-surface-subtle hover:bg-surface-muted border border-line-subtle text-ink-primary text-xs font-medium transition-colors shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
