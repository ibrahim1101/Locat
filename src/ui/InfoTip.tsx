import { useState } from "react";
import { HelpCircle } from "lucide-react";
import { IconButton } from "./Button";
import { Sheet } from "./Overlay";

export function InfoTip({ title, body }: { title: string; body: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <IconButton icon={HelpCircle} label={`About ${title}`} size="sm" onClick={() => setOpen(true)} />
      <Sheet open={open} onClose={() => setOpen(false)} title={title} size="sm">
        <p className="text-sm leading-relaxed text-ink-2">{body}</p>
      </Sheet>
    </>
  );
}
