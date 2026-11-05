import { createContext, useCallback, useContext, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { Button, IconButton, Modal, DialogFooter } from '../components/ui';

const UIContext = createContext(null);

const toastStyles = {
  success: { icon: CheckCircle2, cls: 'text-success-text' },
  error: { icon: XCircle, cls: 'text-danger-text' },
  info: { icon: Info, cls: 'text-fg-3' },
};

// Toast notifications and promise-based confirmation dialogs.
export function UIProvider({ children }) {
  const [toasts, setToasts] = useState([]);
  const [dialog, setDialog] = useState(null);
  const nextId = useRef(0);

  const dismiss = useCallback((id) => {
    setToasts((t) => t.map((x) => (x.id === id ? { ...x, leaving: true } : x)));
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), 140);
  }, []);

  const toast = useCallback((message, type = 'success', action) => {
    const id = ++nextId.current;
    setToasts((t) => [...t.slice(-3), { id, message, type, action }]);
    setTimeout(() => dismiss(id), action ? 6000 : type === 'error' ? 6000 : 3500);
  }, [dismiss]);

  const confirm = useCallback((opts) => new Promise((resolve) => setDialog({ ...opts, resolve })), []);

  const closeDialog = (result) => {
    dialog?.resolve(result);
    setDialog(null);
  };

  return (
    <UIContext.Provider value={{ toast, confirm }}>
      {children}

      <div aria-live="polite" className="pointer-events-none fixed inset-x-0 bottom-4 z-[60] flex flex-col items-center gap-2 px-4 sm:inset-x-auto sm:bottom-5 sm:right-5 sm:items-end">
        {toasts.map((t) => {
          const { icon: Icon, cls } = toastStyles[t.type] || toastStyles.info;
          return (
            <div key={t.id} role="status" className={`pointer-events-auto flex w-full max-w-sm items-center gap-2.5 rounded-card border border-line bg-surface py-2 pl-3.5 pr-2 text-[13px] text-fg shadow-md ${t.leaving ? 'animate-toast-out' : 'animate-toast-in'}`}>
              <Icon size={16} className={`shrink-0 ${cls}`} aria-hidden="true" />
              <span className="min-w-0 flex-1 py-0.5 leading-snug">{t.message}</span>
              {t.action && (
                <Button variant="ghost" size="sm" className="!h-7 font-semibold !text-accent-text" onClick={() => { t.action.onClick(); dismiss(t.id); }}>
                  {t.action.label}
                </Button>
              )}
              <IconButton label="Dismiss" icon={X} iconSize={14} className="!h-7 !w-7" onClick={() => dismiss(t.id)} />
            </div>
          );
        })}
      </div>

      <Modal open={!!dialog} onClose={() => closeDialog(false)} size="sm" labelledBy="confirm-title">
        {dialog && (
          <div className="p-5">
            <div className="flex gap-3.5">
              <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${dialog.danger ? 'bg-danger-soft text-danger-text' : 'bg-accent-soft text-accent-text'}`}>
                <AlertTriangle size={17} aria-hidden="true" />
              </div>
              <div className="min-w-0 pt-0.5">
                <h3 id="confirm-title" className="title-note text-lg leading-snug">{dialog.title}</h3>
                {dialog.message && <p className="mt-1.5 text-[13px] leading-relaxed text-fg-2">{dialog.message}</p>}
              </div>
            </div>
            <DialogFooter>
              {/* Destructive dialogs focus Cancel so a stray Enter can't delete anything. */}
              <Button autoFocus={!!dialog.danger} onClick={() => closeDialog(false)}>Cancel</Button>
              <Button autoFocus={!dialog.danger} variant={dialog.danger ? 'danger' : 'primary'} onClick={() => closeDialog(true)}>
                {dialog.confirmText || 'Confirm'}
              </Button>
            </DialogFooter>
          </div>
        )}
      </Modal>
    </UIContext.Provider>
  );
}

export const useUI = () => useContext(UIContext);
