import React, { useState, useRef, useEffect } from 'react';
import { X, Send, Sparkles } from 'lucide-react';
import { api } from '../lib/api';

interface AssistantModalProps {
  initialPrompt?: string;
  onClose: () => void;
}

export const AssistantModal: React.FC<AssistantModalProps> = ({ initialPrompt, onClose }) => {
  const [turns, setTurns] = useState<Array<{ role: 'user' | 'assistant'; text: string }>>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const sentInitialRef = useRef(false);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [turns, loading]);

  const ask = async (prompt: string) => {
    const clean = prompt.trim();
    if (!clean || loading) return;
    setError(null);
    const prevTurns = turns;
    setTurns((t) => [...t, { role: 'user', text: clean }]);
    setInput('');
    setLoading(true);
    try {
      const reply = await api.askAI(clean, prevTurns.slice(-8));
      setTurns((t) => [...t, { role: 'assistant', text: reply }]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Assistant could not reply.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialPrompt && !sentInitialRef.current) {
      sentInitialRef.current = true;
      ask(initialPrompt);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPrompt]);

  return (
    <div className="anim-backdrop-fade fixed inset-0 z-[80] flex items-center justify-center p-0 md:p-4 bg-black/80 backdrop-blur-md">
      <div className="anim-modal-pop w-full md:max-w-[412px] h-[100dvh] md:h-[760px] bg-[#0e0f0e] md:rounded-[36px] border border-white/[0.1] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-4 py-3.5 bg-[#151615] border-b border-white/[0.07] flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-[#22c55e]/15 text-[#25d366] flex items-center justify-center">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-[15px] font-semibold text-white">ChatHub AI</h3>
              <p className="text-[11.5px] text-zinc-400">Draft replies, summarize, or ask anything</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close AI assistant"
            className="w-9 h-9 rounded-full bg-white/[0.06] hover:bg-white/[0.12] text-zinc-300 flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-4 space-y-3 no-scrollbar">
          {turns.length === 0 && (
            <div className="text-center py-10 space-y-3">
              <p className="text-[14px] text-zinc-300 font-medium">How can I help today?</p>
              <div className="flex flex-wrap justify-center gap-2">
                {[
                  'Draft a friendly meetup invite',
                  'Help me write a concise bio',
                  'Translate "See you tonight" to Spanish',
                ].map((sample) => (
                  <button
                    key={sample}
                    type="button"
                    onClick={() => ask(sample)}
                    className="px-3.5 py-2 rounded-full bg-[#1d1e1d] border border-white/[0.08] text-[12px] text-zinc-200 hover:bg-[#262826]"
                  >
                    {sample}
                  </button>
                ))}
              </div>
            </div>
          )}

          {turns.map((turn, i) => (
            <div
              key={i}
              className={`flex ${turn.role === 'user' ? 'justify-end' : 'justify-start'}`}
            >
              <div
                className={`max-w-[82%] rounded-2xl px-3.5 py-2.5 text-[13.5px] leading-relaxed whitespace-pre-wrap ${
                  turn.role === 'user'
                    ? 'bg-[#22c55e] text-[#08120a] font-medium rounded-br-sm'
                    : 'bg-[#1b1c1b] text-zinc-100 border border-white/[0.07] rounded-bl-sm'
                }`}
              >
                {turn.text}
              </div>
            </div>
          ))}

          {loading && (
            <div className="flex justify-start">
              <div className="rounded-2xl bg-[#1b1c1b] border border-white/[0.07] px-3.5 py-2.5 text-[13px] text-zinc-400">
                Thinking…
              </div>
            </div>
          )}
          {error && (
            <div className="rounded-xl bg-rose-500/10 border border-rose-500/25 px-3 py-2 text-[12.5px] text-rose-300">
              {error}
            </div>
          )}
          <div ref={endRef} />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            ask(input);
          }}
          className="px-3 py-3 bg-[#141514] border-t border-white/[0.06] flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask AI anything…"
            className="flex-1 h-11 bg-[#232423] border border-white/[0.08] rounded-full px-4 text-[14px] text-white placeholder-zinc-500 focus:outline-none focus:border-[#22c55e]"
          />
          <button
            type="submit"
            disabled={loading || !input.trim()}
            aria-label="Send prompt"
            className="w-11 h-11 rounded-full bg-[#22c55e] text-[#08120a] flex items-center justify-center disabled:opacity-50"
          >
            <Send className="w-4 h-4" />
          </button>
        </form>
      </div>
    </div>
  );
};
