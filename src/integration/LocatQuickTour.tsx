import { useEffect, useState } from "react";
import { Clapperboard, MessageCircle, ShieldCheck, Sparkles } from "lucide-react";
import { Button, Sheet } from "../ui";

const TOUR_KEY = "locat-tour-seen-v1";

const STEPS = [
  {
    icon: Sparkles,
    title: "Your Private Home Sphere",
    body: "Tap any bubble on Home to open Cinema, Music, Photos, Remote, Secrets, or Calendar — all hosted on your own hardware.",
  },
  {
    icon: Clapperboard,
    title: "Media, Folders & Docs",
    body: "Switch between Cinema, Music, Photos, and Docs & PDFs at the top. Open the top-right menu (≡) to import files or share an entire Android folder.",
  },
  {
    icon: MessageCircle,
    title: "Encrypted Chats & Calls",
    body: "Enable encrypted messaging in More → Settings, verify your friend once, then chat and make voice or video calls privately.",
  },
  {
    icon: ShieldCheck,
    title: "Vault & Remote Access",
    body: "Store Aadhaar, licences, cards, and tickets in Vault. Share your PC screen in Remote, or connect from another country using Tailscale or Cloudflare Tunnel.",
  },
];

// This event helper does not hold state across Fast Refresh.
// eslint-disable-next-line react-refresh/only-export-components
export function openLocatTour() {
  window.dispatchEvent(new Event("locat-open-tour"));
}

export function LocatQuickTour() {
  const [open, setOpen] = useState(false);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const onOpen = () => {
      setStep(0);
      setOpen(true);
    };
    window.addEventListener("locat-open-tour", onOpen);
    let timer: ReturnType<typeof setTimeout> | undefined;
    if (import.meta.env.MODE !== "test") {
      try {
        if (!localStorage.getItem(TOUR_KEY)) {
          timer = setTimeout(() => setOpen(true), 500);
        }
      } catch {
        /* ignore storage errors */
      }
    }
    return () => {
      window.removeEventListener("locat-open-tour", onOpen);
      if (timer) clearTimeout(timer);
    };
  }, []);

  function finish() {
    try {
      localStorage.setItem(TOUR_KEY, "1");
    } catch {
      /* ignore */
    }
    setOpen(false);
  }

  const current = STEPS[step];
  const Icon = current.icon;
  const last = step === STEPS.length - 1;

  return (
    <Sheet open={open} onClose={finish} title="Welcome to Locat" size="sm">
      <div className="space-y-5 text-center">
        <div className="mx-auto grid size-16 place-items-center rounded-full bg-ember/15 text-ember shadow-ember">
          <Icon className="size-8" aria-hidden />
        </div>
        <div className="space-y-2">
          <h3 className="text-lg font-extrabold tracking-tight">{current.title}</h3>
          <p className="text-sm leading-relaxed text-ink-2">{current.body}</p>
        </div>
        <div className="space-y-1.5 rounded-2xl bg-s2/60 p-3 text-left text-xs">
          <p className="font-bold uppercase tracking-wider text-ink-3">Quick Setup Checklist</p>
          {[
            { label: "1. Connect your PC or Pi server", href: "/devices" },
            { label: "2. Enable encrypted messaging", href: "/settings" },
            { label: "3. Add a media or SMB folder", href: "/admin" },
            { label: "4. Set biometric or passcode lock", href: "/settings" },
          ].map(item => (
            <a key={item.label} href={item.href} onClick={finish} className="flex items-center justify-between rounded-lg px-2 py-1 text-ink-2 hover:bg-s1 hover:text-ink">
              <span>{item.label}</span>
              <span className="text-ember">Open →</span>
            </a>
          ))}
        </div>
        <div className="flex justify-center gap-1.5">
          {STEPS.map((s, i) => (
            <span
              key={s.title}
              className={`h-1.5 rounded-full transition-all ${i === step ? "w-6 bg-ember" : "w-1.5 bg-s3"}`}
            />
          ))}
        </div>
        <div className="flex items-center justify-between gap-2 pt-1">
          <Button variant="ghost" size="sm" onClick={finish}>Skip</Button>
          <Button
            variant="primary"
            size="sm"
            onClick={() => (last ? finish() : setStep((s) => s + 1))}
          >
            {last ? "Get started" : "Next"}
          </Button>
        </div>
      </div>
    </Sheet>
  );
}
