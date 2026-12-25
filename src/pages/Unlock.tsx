import { useState, useCallback } from "react";
import { useNavigate, type NavigateFunction } from "react-router";
import { Lock, Eye, EyeOff, ChevronDown } from "lucide-react";
import { useWallet } from "../context/useWallet";
import WalletDirAdvanced from "../components/WalletDirAdvanced";
import {
  asOpenRefusal,
  openRefusalAction,
  type OpenRefusalAction,
} from "../types/wallet";
import { useOpenAttempt } from "./openAttempt";

/**
 * The button above the form for `action`. The password hint is rendered
 * with the help links, so that action has no button. A new action has to
 * name its button here: the return type leaves out `undefined`, so a
 * missing case fails the typecheck.
 */
function actionButton(
  action: OpenRefusalAction,
  navigate: NavigateFunction,
): React.ReactElement | null {
  switch (action) {
    case "new_wallet":
      return (
        <button
          onClick={() => void navigate("/create")}
          className="btn btn-primary w-full"
        >
          Create a new wallet
        </button>
      );
    case "restore":
      return (
        <button
          onClick={() => void navigate("/import")}
          className="btn btn-primary w-full"
        >
          Restore from your recovery phrase
        </button>
      );
    case "password_hint":
      return null;
  }
}

export default function Unlock() {
  const { walletFiles, openWallet, setPhase, error: ctxError } = useWallet();
  const { attempt, recordAttempt, clearAttempt } = useOpenAttempt();
  const navigate = useNavigate();

  // The name the person picked, if any. What is selected is resolved from
  // it against the files in the folder in effect on every render: the
  // folder can change under this page, and a pick that is not there is no
  // selection.
  const [pickedName, setPickedName] = useState<string | null>(null);
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [showPicker, setShowPicker] = useState(false);

  // The selected file: the person's pick while the folder in effect holds
  // it, else the folder's first file, else none. The picker shows it, the
  // Unlock button is enabled by it and opens it, so nothing on screen names
  // a file the folder does not hold. The stored attempt outlives this page.
  // It is shown only while the file it was tried against is still the one
  // on screen, by path: a change of folder with a file of the same name, or
  // a refusal that arrives after the selection has moved on, shows nothing.
  const selected =
    walletFiles.find((f) => f.name === pickedName) ?? walletFiles[0];
  const refusal =
    selected !== undefined && attempt?.path === selected.path
      ? attempt.refusal
      : null;
  const action = openRefusalAction(refusal);

  const handleUnlock = useCallback(async () => {
    if (selected === undefined || password.length === 0) return;
    const file = selected;
    clearAttempt();
    setLoading(true);
    try {
      await openWallet(file.name, password);
    } catch (e) {
      recordAttempt({ path: file.path, refusal: asOpenRefusal(e) });
    } finally {
      setLoading(false);
    }
  }, [selected, password, openWallet, clearAttempt, recordAttempt]);

  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent) => {
      if (e.key === "Enter" && !loading) {
        void handleUnlock();
      }
    },
    [handleUnlock, loading],
  );

  return (
    <div className="flex min-h-full w-full items-center justify-center bg-purple-900">
      <div className="mx-auto w-full max-w-sm space-y-6 px-6">
        {/* Icon */}
        <div className="space-y-3 text-center">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-gold-500/20">
            <Lock className="h-7 w-7 text-gold-400" />
          </div>
          <h1 className="text-xl font-bold text-white">Unlock Wallet</h1>
        </div>

        {(refusal || ctxError) && (
          <div className="rounded-lg border border-red-500/40 bg-red-900/30 p-3 text-xs text-red-200">
            {refusal ? refusal.message : ctxError}
          </div>
        )}

        {actionButton(action, navigate)}

        <div className="card space-y-4">
          {/* Wallet selector (if multiple) */}
          {walletFiles.length > 1 && (
            <div className="space-y-1.5">
              <label className="text-xs font-medium text-purple-200">
                Wallet
              </label>
              <div className="relative">
                <button
                  onClick={() => setShowPicker(!showPicker)}
                  className="input flex w-full items-center justify-between text-left"
                >
                  <span className="text-sm text-white">
                    {selected?.name ?? "Select a wallet"}
                  </span>
                  <ChevronDown className="h-4 w-4 text-purple-400" />
                </button>
                {showPicker && (
                  <div className="absolute left-0 right-0 top-full z-10 mt-1 rounded-lg border border-purple-600 bg-purple-800 shadow-xl">
                    {walletFiles.map((f) => (
                      <button
                        key={f.path}
                        onClick={() => {
                          setPickedName(f.name);
                          setShowPicker(false);
                        }}
                        className={`block w-full px-4 py-2.5 text-left text-sm transition-colors hover:bg-purple-700/60 ${
                          f.path === selected?.path
                            ? "text-gold-400"
                            : "text-white"
                        }`}
                      >
                        {f.name}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Single wallet display */}
          {walletFiles.length === 1 && (
            <div className="text-center">
              <p className="text-xs text-purple-300">Wallet</p>
              <p className="text-sm font-semibold text-white">
                {selected?.name}
              </p>
            </div>
          )}

          {/* Password */}
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-purple-200">
              Password
            </label>
            <div className="relative">
              <input
                type={showPassword ? "text" : "password"}
                className="input pr-10"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Enter your password"
                autoComplete="current-password"
                autoFocus
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-purple-400 hover:text-purple-200"
              >
                {showPassword ? (
                  <EyeOff className="h-4 w-4" />
                ) : (
                  <Eye className="h-4 w-4" />
                )}
              </button>
            </div>
          </div>

          <button
            onClick={() => void handleUnlock()}
            disabled={loading || selected === undefined || password.length === 0}
            className="btn btn-primary w-full"
          >
            {loading ? "Unlocking..." : "Unlock"}
          </button>

          <WalletDirAdvanced />
        </div>

        {/* Help links */}
        <div className="space-y-2 text-center text-[11px] text-purple-400">
          {action === "password_hint" && (
            <p>
              Forgot your password? You can restore your wallet using your
              24-word recovery phrase.
            </p>
          )}
          <button
            onClick={() => setPhase("no_wallet")}
            className="text-gold-400 hover:underline"
          >
            Import a different wallet
          </button>
        </div>
      </div>
    </div>
  );
}
