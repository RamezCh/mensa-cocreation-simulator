import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";

/** In-app replacements for window.confirm / window.prompt.
 *
 *  const dialog = useDialog();
 *  if (!(await dialog.confirm({ title: "Delete run?", body: "This cannot be undone.", ok: "Delete", danger: true }))) return;
 *  const name = await dialog.prompt({ title: "Save as", label: "Layout name", value: "My layout" });   // null when cancelled
 */
export interface ConfirmOptions {
  title: string;
  body?: ReactNode;
  ok?: string;
  cancel?: string;
  /** Red confirm button for actions that delete or throw work away. */
  danger?: boolean;
}

export interface PromptOptions extends ConfirmOptions {
  label: string;
  value?: string;
  placeholder?: string;
  /** Return an error message to keep the dialog open, or null when the value is fine. */
  validate?: (value: string) => string | null;
}

interface DialogApi {
  confirm: (o: ConfirmOptions) => Promise<boolean>;
  prompt: (o: PromptOptions) => Promise<string | null>;
}

type Open =
  | { kind: "confirm"; o: ConfirmOptions; done: (v: boolean) => void }
  | { kind: "prompt"; o: PromptOptions; done: (v: string | null) => void };

const Ctx = createContext<DialogApi | null>(null);

export function useDialog(): DialogApi {
  const api = useContext(Ctx);
  if (!api) throw new Error("useDialog must be used inside <DialogProvider>");
  return api;
}

export function DialogProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<Open | null>(null);
  const confirm = useCallback((o: ConfirmOptions) => new Promise<boolean>((done) => setOpen({ kind: "confirm", o, done })), []);
  const prompt = useCallback((o: PromptOptions) => new Promise<string | null>((done) => setOpen({ kind: "prompt", o, done })), []);
  const api = useRef<DialogApi>({ confirm, prompt });
  return (
    <Ctx.Provider value={api.current}>
      {children}
      {open && <DialogView key={open.o.title} open={open} close={() => setOpen(null)} />}
    </Ctx.Provider>
  );
}

function DialogView({ open, close }: { open: Open; close: () => void }) {
  const { o } = open;
  const isPrompt = open.kind === "prompt";
  const [value, setValue] = useState(isPrompt ? (open.o as PromptOptions).value ?? "" : "");
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const okRef = useRef<HTMLButtonElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const before = useRef<Element | null>(document.activeElement);

  const finish = (accepted: boolean) => {
    if (open.kind === "prompt") {
      if (accepted) {
        const v = value.trim();
        const err = !v ? "Please enter a value." : open.o.validate?.(v) ?? null;
        if (err) { setError(err); inputRef.current?.focus(); return; }
        open.done(v);
      } else open.done(null);
    } else open.done(accepted);
    close();
    (before.current as HTMLElement | null)?.focus?.();
  };

  useEffect(() => {
    if (isPrompt) { inputRef.current?.focus(); inputRef.current?.select(); }
    else okRef.current?.focus();
  }, []);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") { e.stopPropagation(); finish(false); }
    if (e.key === "Enter" && isPrompt) { e.preventDefault(); finish(true); }
    if (e.key === "Tab") {
      // keep keyboard focus inside the dialog
      const f = boxRef.current?.querySelectorAll<HTMLElement>("input, button");
      if (!f || !f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
      else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
    }
  };

  return (
    <div className="dialog-backdrop" onMouseDown={(e) => { if (e.target === e.currentTarget) finish(false); }}>
      <div className="dialog" role="dialog" aria-modal="true" aria-labelledby="dialog-title" ref={boxRef} onKeyDown={onKey}>
        <h2 id="dialog-title">{o.title}</h2>
        {o.body && <div className="dialog-body">{o.body}</div>}
        {open.kind === "prompt" && (
          <label className="dialog-field">
            <span>{open.o.label}</span>
            <input ref={inputRef} value={value} placeholder={open.o.placeholder} aria-invalid={!!error}
              onChange={(e) => { setValue(e.target.value); setError(null); }} />
            {error && <span className="dialog-error" role="alert">{error}</span>}
          </label>
        )}
        <div className="dialog-actions">
          <button onClick={() => finish(false)}>{o.cancel ?? "Cancel"}</button>
          <button ref={okRef} className={o.danger ? "danger-solid" : "primary"} onClick={() => finish(true)}>{o.ok ?? "OK"}</button>
        </div>
      </div>
    </div>
  );
}
