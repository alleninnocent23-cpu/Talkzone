import React from 'react';
import { X } from 'lucide-react';
import { TALKZONE_LOGO_URL, TALKZONE_UI_REF_URL } from '../data';

interface LogoBrandingModalProps {
  onClose: () => void;
}

export const LogoBrandingModal: React.FC<LogoBrandingModalProps> = ({ onClose }) => {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/80 backdrop-blur-md">
      <div className="w-full max-w-sm rounded-[28px] bg-[#181918] border border-white/[0.1] p-5 shadow-2xl max-h-[88vh] overflow-y-auto no-scrollbar">
        <div className="flex items-center justify-between mb-4">
          <h3 className="text-[17px] font-semibold text-white">TalkZone</h3>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-4">
          <div className="flex flex-col items-center p-5 rounded-2xl bg-[#0e0f0e] border border-white/[0.06]">
            <img
              src={TALKZONE_LOGO_URL}
              alt="TalkZone official logo"
              className="w-32 h-32 rounded-2xl object-cover shadow-lg mb-3"
            />
            <p className="text-[14px] font-semibold text-white">TalkZone App Icon</p>
            <p className="text-[12px] text-zinc-400 text-center mt-1">
              Used for your browser icon and incoming push notifications.
            </p>
          </div>

          <div className="flex flex-col items-center p-3 rounded-2xl bg-[#0e0f0e] border border-white/[0.06]">
            <img
              src={TALKZONE_UI_REF_URL}
              alt="TalkZone UI design reference"
              className="w-full h-56 rounded-xl object-contain bg-black"
            />
            <p className="text-[12px] text-zinc-400 text-center mt-2.5">
              Scroll down on Chats to resize your header portrait into a circular icon beside the top controls.
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="w-full h-11 rounded-full bg-white hover:bg-zinc-100 text-[#0d0e0d] font-semibold text-[13.5px] transition-colors"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
