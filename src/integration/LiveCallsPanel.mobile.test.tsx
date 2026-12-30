import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { it, expect, vi, afterEach } from "vitest";
import { LiveCallsPanel } from "./LiveCallsPanel";
import { accountRequest } from "./accountRequest";

vi.mock("./accountRequest", () => ({ accountRequest: vi.fn() }));
afterEach(() => { vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each(["audio", "video"] as const)("keeps %s media mounted while chatting", async kind => {
  const stop = vi.fn(), close = vi.fn();
  const stream = { getTracks: () => [{ stop }] };
  vi.stubGlobal("navigator", {mediaDevices:{getUserMedia:async()=>stream,enumerateDevices:async()=>[]}});
  vi.stubGlobal("RTCPeerConnection", class {
    close = close;
    addTrack() {}
    createOffer() { return {type:"offer"}; }
    setLocalDescription() {}
  });
  const call = {id:"one", kind, callerId:"a",calleeId:"b",status:"ringing"};
  vi.mocked(accountRequest).mockImplementation(async path =>
    path === "/api/calls/start" ? {call} : {active:[], incoming:[], signals:[], history:[]});
  const {container} = render(<LiveCallsPanel accountId="a" contacts={[{id:"b",displayName:"Bob"}]}
    pendingStart={{calleeId:"b",kind}} onClearPendingStart={()=>{}}/>);
  const minimize = await screen.findByText("Minimize");
  const local = container.querySelectorAll("video")[1];
  await waitFor(()=>expect(local.srcObject).toBe(stream));
  fireEvent.click(minimize);
  expect(close).not.toHaveBeenCalled();
  expect(stop).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText(/Return to/));
  expect(container.querySelectorAll("video")[1]).toBe(local);
  expect(local.srcObject).toBe(stream);
  fireEvent.click(screen.getByText("Hang up"));
  expect(stop).toHaveBeenCalledOnce();
  expect(close).toHaveBeenCalledOnce();
});
