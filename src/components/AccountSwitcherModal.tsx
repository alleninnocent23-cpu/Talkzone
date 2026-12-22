import React, { useState } from 'react';
import {
  Check,
  Loader2,
  LogOut,
  Mail,
  Plus,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  allocateFreeAccountSlot,
  getActiveAccountSlotId,
  getFriendlyAuthError,
  getSavedAccounts,
  registerSlotWithEmail,
  removeSavedAccountSlot,
  signInSlotWithEmail,
  signInSlotWithGoogle,
  switchToAccountSlot,
  type SavedAccountEntry,
} from '../lib/firebase';
import { Avatar } from './Avatar';

interface AccountSwitcherModalProps {
  currentUid?: string;
  onClose: () => void;
  onSwitched?: (name: string) => void;
  onNotify?: (msg: string) => void;
}

export const AccountSwitcherModal: React.FC<AccountSwitcherModalProps> = ({
  currentUid,
  onClose,
  onSwitched,
  onNotify,
}) => {
  const [accounts, setAccounts] = useState<SavedAccountEntry[]>(() => getSavedAccounts());
  const [activeSlot, setActiveSlot] = useState<string>(() => getActiveAccountSlotId());
  const [addingMode, setAddingMode] = useState<'list' | 'email'>('list');
  const [isRegister, setIsRegister] = useState(false);
  const [nameInput, setNameInput] = useState('');
  const [emailInput, setEmailInput] = useState('');
  const [passwordInput, setPasswordInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const refreshLocal = () => {
    setAccounts(getSavedAccounts());
    setActiveSlot(getActiveAccountSlotId());
  };

  const handleSwitch = async (acct: SavedAccountEntry) => {
    if (acct.slotId === activeSlot && acct.uid === currentUid) {
      onClose();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const hasSession = await switchToAccountSlot(acct.slotId);
      refreshLocal();
      if (!hasSession) {
        setError(`Session expired for ${acct.displayName}. Sign in again below.`);
        setBusy(false);
        return;
      }
      onSwitched?.(acct.displayName);
      onClose();
    } catch (err) {
      setError(getFriendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddGoogle = async () => {
    setBusy(true);
    setError(null);
    try {
      const freeSlot = allocateFreeAccountSlot();
      const res = await signInSlotWithGoogle(freeSlot);
      if (res?.user) {
        refreshLocal();
        onSwitched?.(res.user.displayName || res.user.email || 'Account');
        onClose();
      }
    } catch (err) {
      setError(getFriendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleAddEmailSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const email = emailInput.trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      setError('Enter a valid email address.');
      return;
    }
    if (passwordInput.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }
    if (isRegister && !nameInput.trim()) {
      setError('Enter your display name.');
      return;
    }
    setBusy(true);
    try {
      const freeSlot = allocateFreeAccountSlot();
      const res = isRegister
        ? await registerSlotWithEmail(freeSlot, nameInput, email, passwordInput)
        : await signInSlotWithEmail(freeSlot, email, passwordInput);
      refreshLocal();
      onSwitched?.(res.user.displayName || email);
      onClose();
    } catch (err) {
      setError(getFriendlyAuthError(err));
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async (acct: SavedAccountEntry) => {
    setBusy(true);
    try {
      await removeSavedAccountSlot(acct.slotId);
      refreshLocal();
      onNotify?.(`Signed out ${acct.displayName}`);
      if (getSavedAccounts().length === 0) {
        onClose();
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[160] bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="anim-modal-pop liquid-glass-menu w-full max-w-md rounded-[28px] border border-white/[0.14] shadow-2xl p-4 sm:p-5 space-y-4 text-white"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-[#25d366]/18 border border-[#25d366]/40 text-[#25d366] flex items-center justify-center">
              <Users className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold">Switch account</h2>
              <p className="text-[11.5px] text-zinc-400">
                Stay signed in to up to 4 accounts on this device
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {error && (
          <div className="rounded-2xl bg-red-500/15 border border-red-500/30 px-3.5 py-2.5 text-[12px] text-red-200">
            {error}
          </div>
        )}

        {addingMode === 'list' ? (
          <>
            <div className="space-y-2 max-h-64 overflow-y-auto no-scrollbar">
              {accounts.map((acct) => {
                const isActive = acct.slotId === activeSlot || acct.uid === currentUid;
                return (
                  <div
                    key={acct.slotId}
                    className={`flex items-center justify-between gap-2.5 p-2.5 rounded-2xl border transition-colors ${
                      isActive
                        ? 'bg-[#25d366]/14 border-[#25d366]/50'
                        : 'bg-white/[0.04] hover:bg-white/[0.08] border-white/[0.07]'
                    }`}
                  >
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleSwitch(acct)}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <Avatar
                        src={acct.avatarUrl || undefined}
                        name={acct.displayName}
                        size="md"
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5">
                          <p className="text-[14px] font-semibold truncate">{acct.displayName}</p>
                          {isActive && (
                            <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-[#25d366] text-[#07130a]">
                              Active
                            </span>
                          )}
                        </div>
                        <p className="text-[11.5px] text-zinc-400 truncate">
                          {acct.email || acct.uid.slice(0, 12)}
                        </p>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {!isActive && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleSwitch(acct)}
                          className="h-8 px-3 rounded-full bg-[#25d366] text-[#07130a] text-[11.5px] font-semibold"
                        >
                          Switch
                        </button>
                      )}
                      {accounts.length > 1 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleRemove(acct)}
                          aria-label={`Remove ${acct.displayName}`}
                          className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-red-500/20 text-zinc-400 hover:text-red-400 flex items-center justify-center"
                        >
                          {isActive ? <LogOut className="w-3.5 h-3.5" /> : <Trash2 className="w-3.5 h-3.5" />}
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {accounts.length < 4 ? (
              <div className="pt-1 border-t border-white/[0.08] space-y-2">
                <p className="text-[11.5px] text-zinc-400 font-medium">
                  Add another account ({accounts.length}/4 slots used)
                </p>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleAddGoogle()}
                    className="h-10 rounded-2xl liquid-glass-green text-[#07130a] text-[12.5px] font-semibold flex items-center justify-center gap-1.5"
                  >
                    {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                    Google account
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setError(null);
                      setAddingMode('email');
                    }}
                    className="h-10 rounded-2xl liquid-glass-btn text-white text-[12.5px] font-medium flex items-center justify-center gap-1.5"
                  >
                    <Mail className="w-4 h-4 text-[#25d366]" />
                    Email account
                  </button>
                </div>
              </div>
            ) : (
              <p className="text-[11.5px] text-zinc-400 text-center">
                Maximum of 4 saved accounts reached. Remove one to add another.
              </p>
            )}
          </>
        ) : (
          <form onSubmit={handleAddEmailSubmit} className="space-y-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <button
                type="button"
                onClick={() => setIsRegister((v) => !v)}
                className="text-[#25d366] hover:underline font-medium"
              >
                {isRegister ? 'Use existing email account instead' : 'Create new account instead'}
              </button>
              <button
                type="button"
                onClick={() => setAddingMode('list')}
                className="text-zinc-400 hover:text-white"
              >
                Back
              </button>
            </div>

            {isRegister && (
              <input
                type="text"
                value={nameInput}
                onChange={(e) => setNameInput(e.target.value)}
                placeholder="Display name"
                className="w-full h-10 px-3.5 rounded-xl bg-black/35 border border-white/[0.1] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
              />
            )}
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="Email address"
              className="w-full h-10 px-3.5 rounded-xl bg-black/35 border border-white/[0.1] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
            />
            <input
              type="password"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              placeholder="Password (min 6 chars)"
              className="w-full h-10 px-3.5 rounded-xl bg-black/35 border border-white/[0.1] text-[13.5px] text-white placeholder:text-zinc-500 focus:outline-none focus:border-[#25d366]"
            />
            <button
              type="submit"
              disabled={busy}
              className="w-full h-10.5 rounded-full liquid-glass-green text-[#07130a] text-[13.5px] font-semibold flex items-center justify-center gap-2"
            >
              {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
              {isRegister ? 'Create & switch account' : 'Sign in & switch'}
            </button>
          </form>
        )}
      </div>
    </div>
  );
};
