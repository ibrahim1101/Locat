import {renderHook, waitFor, act} from "@testing-library/react";
import {vi,expect,it,afterEach} from "vitest";
import {useLocatNotifications} from "./useLocatNotifications";
const {session} = vi.hoisted(()=>({session:{user:{id:"alice"},adapter:{mode:"live"},connection:{mode:"server"}}}));
vi.mock("../app/session",()=>({useSession:()=>session}));
vi.mock("./accountRequest",()=>({accountRequest:async(path:string)=>path==="/api/calls"?
  {incoming:[{id:"ring",status:"ringing",kind:"audio",callerId:"b"}]}:{}}));
afterEach(()=>{vi.unstubAllEnvs();sessionStorage.clear();});
it("keeps dismissed incoming call alerts out of subsequent polls and remounts",async()=>{
  vi.stubEnv("MODE","development");
  const first=renderHook(()=>useLocatNotifications());
  await waitFor(()=>expect(first.result.current.notifications[0]?.id).toBe("call:ring"));
  act(()=>first.result.current.dismiss(["call:ring"]));
  await act(()=>first.result.current.refreshNotifications());
  expect(first.result.current.notifications).toHaveLength(0);
  first.unmount();
  const next=renderHook(()=>useLocatNotifications());
  await act(()=>next.result.current.refreshNotifications());
  expect(next.result.current.notifications).toHaveLength(0);
});
