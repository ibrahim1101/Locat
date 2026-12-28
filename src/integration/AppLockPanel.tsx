import { useState, type FormEvent } from "react";
import { Lock } from "lucide-react";
import { Button, TextField } from "../ui";
import {
  getAppLockStatus,
  removeAppLockPasscode,
  setAppLockAutoLock,
  setAppLockPasscode,
  type AppLockAutoLock,
} from "./appLock";

export function AppLockPanel({ accountId }: { accountId: string }) {
  const [status, setStatus] = useState(() => getAppLockStatus(accountId));
  const [passcode, setPasscode] = useState("");
  const [removeCode, setRemoveCode] = useState("");
  const [notice, setNotice] = useState("");

  async function handleSavePasscode(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const result = await setAppLockPasscode(accountId, passcode, status.autoLock);
    setPasscode("");
    if (result.status !== "ok") {
      setNotice(result.status === "error" ? result.message : "Could not save passcode.");
      return;
    }
    setStatus(getAppLockStatus(accountId));
    window.dispatchEvent(new Event("locat-app-lock-changed"));
    setNotice("App lock passcode saved on this device.");
  }

  async function handleRemove(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setNotice("");
    const result = await removeAppLockPasscode(accountId, removeCode);
    setRemoveCode("");
    if (result.status !== "ok") {
      setNotice(result.status === "error" ? result.message : "Could not remove app lock.");
      return;
    }
    setStatus(getAppLockStatus(accountId));
    window.dispatchEvent(new Event("locat-app-lock-changed"));
    setNotice("App lock removed.");
  }

  function handleAutoLockChange(autoLock: AppLockAutoLock) {
    setNotice("");
    if (!status.configured) {
      setStatus((old) => ({ ...old, autoLock }));
      return;
    }
    const result = setAppLockAutoLock(accountId, autoLock);
    if (result.status === "ok") {
      setStatus(getAppLockStatus(accountId));
      window.dispatchEvent(new Event("locat-app-lock-changed"));
      setNotice("Auto-lock timing updated.");
    } else if (result.status === "error") {
      setNotice(result.message);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl p-5 surface-card">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="text-base font-bold tracking-tight">App lock</h3>
          <p className="text-xs text-ink-3">
            {status.configured ? "Passcode active on this device." : "Not configured on this device."} App lock is a UI privacy screen and does not encrypt browser storage.
          </p>
        </div>
        {status.configured && (
          <Button
            size="sm"
            variant="secondary"
            icon={Lock}
            onClick={() => window.dispatchEvent(new Event("locat-app-lock-now"))}
          >
            Lock now
          </Button>
        )}
      </div>

      <label className="block text-sm font-semibold">
        Auto-lock timeout
        <select
          className="premium-select mt-2 w-full"
          value={status.autoLock}
          onChange={(e) => handleAutoLockChange(e.target.value as AppLockAutoLock)}
        >
          <option value="immediate">When tab is hidden (immediate)</option>
          <option value="1m">After 1 minute idle</option>
          <option value="5m">After 5 minutes idle</option>
          <option value="15m">After 15 minutes idle</option>
          <option value="1h">After 1 hour idle</option>
          <option value="never">Manual lock only</option>
        </select>
      </label>

      <form className="space-y-3" onSubmit={(e) => void handleSavePasscode(e)}>
        <TextField
          label={status.configured ? "Change passcode (6–128 chars)" : "Set passcode (6–128 chars)"}
          reveal
          value={passcode}
          minLength={6}
          maxLength={128}
          required
          onChange={(e) => setPasscode(e.target.value)}
        />
        <Button type="submit" size="sm" variant="primary">
          {status.configured ? "Update passcode" : "Enable app lock"}
        </Button>
      </form>

      {status.configured && (
        <form className="space-y-3 border-t border-line/60 pt-3" onSubmit={(e) => void handleRemove(e)}>
          <TextField
            label="Current passcode to disable app lock"
            reveal
            value={removeCode}
            maxLength={128}
            required
            onChange={(e) => setRemoveCode(e.target.value)}
          />
          <Button type="submit" size="sm" variant="danger">
            Disable app lock
          </Button>
        </form>
      )}

      {notice && <p role="status" className="text-xs text-ink-2">{notice}</p>}
    </div>
  );
}
